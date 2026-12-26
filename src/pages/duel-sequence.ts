/**
 * MemoryDuel · Sequence Memory 双人对战（P1-2 · 2026-10-12）
 * ────────────────────────────────────────────────────────────────
 * 为什么先做 Sequence 而不是另两款：
 *   它是「最天然的对决旗舰」——两人看同一串格子，谁记得准谁赢，
 *   无需翻译、无需语言，规则一眼看懂，且天然异步可比。
 *
 * 🔴 对战模型：异步对战（asynchronous duel）
 *   两人**不必同时在线**。各自在方便的时候打开房间、看同一批题、
 *   凭记忆作答，服务端按 (code, round) 保证同题、按各自耗时算速度加成。
 *   为什么不做实时同步：实时需要 WebSocket + 状态广播 + 断线重连，
 *   成本高出数倍，而「各记各的、事后比分」的记忆对战体验已成立
 *   （等价于 Golf / Wordle 的异步对战形态）。
 *
 * 🔴 服务端权威红线：
 *   · 题目只从 /room/round 拿，客户端不生成
 *   · 分数只认服务端 submit 返回的 gained / score
 *   · 客户端不把 puzzle 写进 localStorage（防刷新偷看）
 *   · 展示用 puzzle 只允许存在于内存变量，且作答后立即丢弃
 *
 * 深链：?c=ABC234 直接进入该房间（分享码）
 */

import type {} from '../shared/duel-room';
import { shareInvite } from '../games/share-card';
import { createAdaptivePoll } from '../shared/poll-gate.ts';
import type { AdaptivePollHandle } from '../shared/poll-gate.ts';

type Room = { code: string; game?: string; players?: any[]; status?: string; round?: number; totalRounds?: number };

function C(): any {
  const g = window as any;
  if (!g.DuelRoom) throw new Error('[duel-sequence] DuelRoom 未加载');
  return g.DuelRoom;
}

const $ = (s: string) => document.querySelector(s);
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
function esc(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}

/* i18n：缺 key 时 window.t 会回退成 key 原文，必须识别并改用兜底文案 */
function t(key: string, fallback: string): string {
  const g = window as any;
  const fn = (typeof g.t === 'function' && g.t)
    || (g.i18n && typeof g.i18n.t === 'function' ? g.i18n.t.bind(g.i18n) : null);
  if (fn) {
    try {
      const val = fn(key);
      if (typeof val === 'string' && val && val !== key) return val;
    } catch (_) { /* 字典未就绪：用兜底 */ }
  }
  return fallback;
}

/* ─── 游戏由 URL 决定（P1-3 Number / P1-5 Color / P2 三款新游戏共用同一套对战内核）──
   🔴 为什么不是一个 URL + 参数，而是多个独立页面：
     每个游戏一条独立 URL 才能各自进 sitemap、各自有 OG/标题，
     SEO 上是多个落地页而不是一个。但**代码只有一份** ——
     由路径推断 game，避免复制粘贴出多份会逐渐分叉的实现。
     只有「题目长什么样 + 玩家怎么作答」两处有差异，其余（建房、
     等待、轮询、提交、比分）完全共用。 */
function inferGame(): string {
  const p = location.pathname;
  if (/\/games\/number-recall\//.test(p)) return 'number-recall';
  if (/\/games\/color-recall\//.test(p)) return 'color-recall';
  if (/\/games\/emoji-ghost\//.test(p)) return 'emoji-ghost';
  if (/\/games\/chimp-test\//.test(p)) return 'chimp-test';
  if (/\/games\/word-recall\//.test(p)) return 'word-recall';
  return 'sequence-memory';
}
const GAME: string = inferGame();

/* ═══════ 难度档（2026-10-29）═══════
   🔴 原先 ROUNDS 恒为 3，六款记忆游戏的难度被锁死在
      number/sequence 3→5、chimp 5→7、emoji 4→8、word 6→14
      这类对成年人几乎不构成挑战的区间，一局 40–90 秒打完，
      既没有难度选择，也没有个人最佳 —— 记忆类游戏留存的第一驱动力完全缺失。
   现在按难度决定轮数：**轮次越多，后面轮次越长**（服务端 roundLen 按轮递增、
   受 maxLen 封顶），所以服务端不需要改契约，rounds 本来就是建房参数。
     easy   = 3 轮（原行为）
     normal = 4 轮
     hard   = 5 轮（配合服务端把 chimp maxLen 提到 9、word 提到 18）
   🔴 color-recall 例外：共享题库里它只有 1 轮（1 轮 = 5 个颜色，本身就是一整套），
      原先为凑 3 轮把**同一组颜色**重复练三遍 —— 那是机械重复，不是难度递增。
      对战侧不受影响（服务端按房间 seed 生成多组互不相同的颜色）。 */
type Diff = 'easy' | 'normal' | 'hard';
const DIFF_ROUNDS: Record<Diff, number> = { easy: 3, normal: 4, hard: 5 };
let DIFF: Diff = 'normal';
try {
  const q = new URLSearchParams(location.search).get('difficulty');
  const saved = sessionStorage.getItem('duel-diff');
  const pick = String(q || saved || 'normal');
  if (pick === 'easy' || pick === 'hard' || pick === 'normal') DIFF = pick;
} catch (_) { /* sessionStorage 不可用（隐私模式）时退回 normal */ }

function roundsOf(): number {
  if (GAME === 'color-recall') return 1;
  return DIFF_ROUNDS[DIFF];
}
const LIT_MS = 600;
const GAP_MS = 240;
/** 颜色阵列的展示时长。与 daily 的 playColor 保持一致，玩家不必在两种玩法间换预期。 */
const COLOR_SHOW_MS = 4200;
/** 三款新游戏的展示时长。与 daily-game.ts 的同名常量逐字一致，
    免得玩家在同一款游戏的两处体验到不同时长、以为其中一处坏了。 */
const CHIMP_LIT_MS = 700;
const CHIMP_GAP_MS = 180;
const WORD_STEP_MS = 760;

/* 🔴 2026-10-29：Emoji Ghost 的闪现时长改为**随集合大小缩放**。
   原先写死 3400ms，而 hard 档第 5 轮集合已扩到 12 个符号（服务端 maxLen
   8→12）——12 个符号只给 3.4 秒等于把难度靠「看不清」而非「记不住」堆上去，
   玩家只会觉得被坑。基线 2200ms + 每个符号 280ms：
   4 个 ≈ 3.3s（与原值基本一致，每日挑战体感不变）、8 个 ≈ 4.4s、12 个 ≈ 5.6s。 */
function emojiShowMs(n: number): number {
  return 2200 + 280 * Math.max(0, n);
}

/** 每个游戏的专属文案前缀，避免在多款游戏间写 if 分支 */
const ICON = GAME === 'number-recall' ? '🔢'
  : GAME === 'color-recall' ? '🎨'
  : GAME === 'emoji-ghost' ? '👻'
  : GAME === 'chimp-test' ? '🐒'
  : GAME === 'word-recall' ? '📝'
  : '⚡';

/** 站内跳转必须回本页，不能硬编码 sequence-memory */
function gameHome(g: string): string {
  return g === 'sequence-memory' ? '/games/sequence-memory/' : `/games/${g}/`;
}

/** 本游戏的大厅页地址（无效 mode 深链的回退目标）。
    🔴 用 gameHome() 推导而非手写六份，否则新增游戏时必然漏一处。 */
const LOBBY_URL = gameHome(GAME).replace(/\/$/, '') + '/lobby/';
const GAME_HOME = gameHome(GAME);

/* ─── HSB → CSS（Color Recall 用，P1-5）────────────
   🔴 必须与 daily-game.ts 的 hsbToCss **逐字一致**，不要「顺手优化」。
     玩家在每日挑战里看到的颜色和在对决里看到的颜色若是两个值，
     「同一套东西」的说法当场破产；而且这种分叉极难被肉眼发现 ——
     只在两个页面来回切、盯着同一个色号对比时才看得出来。
     故此处直接照搬，不做 RGB 转换之���的「更好」实现。
     为什么复制而不抽公共 util：两个文件是各自独立的 Vite 入口
     （daily-game / duel-sequence），抽 util 会多出一条跨入口依赖链，
     而这段只有一行。 */
function hsbToCss(h: number, s: number, b: number): string {
  return `hsl(${Math.round(h)} ${Math.round(s)}% ${Math.round(b)}%)`;
}

/* 当前房间快照。🔴 保留它不只是为了存 code：
   结果页与轮询都要读 status/round/totalRounds，
   若每次都重新拉接口，会出现「刚开完局又渲染成等待中」的闪回。 */
let room: Room | null = null;
let myPid = '';
/* 🔴 是否房主必须在 **create 响应里**判定并记住：
   /room/status 返回的 players 不带 host 字段（后端有意不对外暴露谁是房主），
   等进房后再靠 p.host 判断会恒为 false —— 房主看不到「开始对决」按钮，
   房间永远停在等待中，整局打不起来。 */
let iAmHost = false;

/* ═══════════ 单人模式（?mode=solo · 2026-10-14）═══════════
   🔴 边界必须写死，否则会变成生产事故：
   · **不建房、不 join、不调任何房间端点**（尤其绝不调 submitAnswer ——
     那条路径会为真实房间记账并可能触发发币）
   · 题目走**公开取题端点** `/api/md/puzzle`（与每日挑战同一条），
     不在本地编题 —— 本地编题一旦与题库脱节，玩家练的是不存在的内容
   · 判分在本地做，**只用于本局展示**：不写库、不发币、不排行

   🔴 判分口径与对战不同（单人部分分 / 对战服务端权威）。
     两套口径不能混，否则同一题在两处得分不同，那种「说不清哪里怪」
     的体感比缺功能更伤（用户记忆：判分模型要分档）。

   实现方式：只替换 playRound 的**取题**与**提交**两处，
   全部题目渲染/交互代码一行不动 —— 复制一份渲染必然与对战侧分叉。 */
let SOLO = false;

/** 单人模式的正确答案缓存。🔴 只存内存，绝不写 localStorage/sessionStorage：
   写盘就等于刷新可偷看，对战侧明令禁止的事，单人侧也不能开先例。 */
const soloTruth: Record<number, unknown> = {};

/** 取题：走服务端公开端点，与每日挑战共用一套题目生成与词库。
    端点返回的 puzzle 形状与对战 /room/round 一致，故渲染代码可原样复用。
    🔴 lang 必须带：word-recall 题目按语言分裂，不传会拿到默认语言词库，
       界面会出现「英文题配中文界面」。
    🔴🔴 round 基准不一致，这是线上真事故：
       对战内核的 round 是 **0-based**（0..roundsOf()-1），
       而 /api/md/daily/puzzle 的 round 是 **1-based**（1..meta.rounds）。
       直接把对战 round 透传过去，第一轮会拿到 HTTP 400 BAD_PARAM bad_round，
       整个单人模式在第 1 轮就卡死报错 —— 而只测「进得去」的验收完全测不到。
       所以这里必须 +1 转成 1-based。 */
async function soloFetchRound(round: number): Promise<{ puzzle: any }> {
  const W = (window as any).DailyClient;
  if (!W || typeof W.fetchPuzzleInLang !== 'function') {
    throw new Error('[duel] solo 模式需要 DailyClient 取题契约');
  }
  /* 🔴🔴 各游戏在共享题库里的轮次数**不一样**，实测（2026-10-14）：
       sequence-memory / number-recall / emoji-ghost / chimp-test / word-recall → 3 轮
       color-recall                                  → **只有 1 轮**（1 轮 = 5 色，满分 50）
     直接用 round+1 去取，第 2 轮起就吃 HTTP 400 BAD_PARAM bad_round，
     表现为「color-recall 单人模式第一轮后直接报错」。
     这里对 color-recall 固定复用第 1 轮那组颜色 —— 它本身就是 5 色一整套，
     重复三轮只是把同一组颜色再练两遍，不影响判分口径，也不伪造题目。 */
  const isSinglePuzzle = GAME === 'color-recall';
  const puzzleRound = isSinglePuzzle ? 1 : round + 1;
  /* 🔴 2026-10-29：练习模式带 practice=1。
     难度 hard 档要跑 5 轮，而 /api/md/daily/puzzle 的 round 上界
     默认是**每日赛程长度** level.rounds（3），第 4/5 轮会被挡成 400 bad_round。
     practice=1 让服务端把上界放宽到 10（真实长度仍受 maxLen 封顶）。
     每日挑战的取题与提交都不带该参数，赛程与满分口径不受影响。 */
  const data = await W.fetchPuzzleInLang(GAME, puzzleRound, W.fetchAnswerLang(), { practice: 1 });
  const puzzle = data && data.puzzle;
  if (!puzzle) throw new Error('[duel] solo 取题响应缺少 puzzle');

  /* 真值按渲染层能读到的形状存档，供本地判分。
     🔴 对战接口下发的是 publicView（已脱敏，不含答案），而公开 puzzle 端点
        会带答案字段 —— 所以这里只取**能确定是真值**的字段，
        取不到就判 0 分，绝不猜。 */
  if (GAME === 'emoji-ghost' && Array.isArray(puzzle.grid)) {
    /* 🔴 必须同时存 options：判分拿到的是 options 下标，得反查 emoji 本体
       才能与 grid（闪现集合）比对 —— 只存 grid 会让判分永远对不上。 */
    soloTruth[round] = {
      kind: 'emoji',
      set: puzzle.grid.map(String),
      options: Array.isArray(puzzle.options) ? puzzle.options.map(String) : [],
    };
  } else if (GAME === 'color-recall' && Array.isArray(puzzle.colors)) {
    soloTruth[round] = {
      kind: 'color',
      colors: puzzle.colors.map((c: any) => ({ h: Number(c && c.h) || 0, s: Number(c && c.s) || 0, b: Number(c && c.b) || 0 })),
    };
  } else if (GAME === 'chimp-test' && Array.isArray(puzzle.positions)) {
    soloTruth[round] = {
      kind: 'chimp',
      grid: Number(puzzle.grid) || 5,
      positions: puzzle.positions.map(Number),
    };
  } else if (GAME === 'word-recall' && Array.isArray(puzzle.words)) {
    soloTruth[round] = { kind: 'word', words: puzzle.words.map(String) };
  } else if (GAME === 'sequence-memory' && Array.isArray(puzzle.seq)) {
    soloTruth[round] = { kind: 'seq', seq: puzzle.seq.map(Number) };
  } else if (GAME === 'number-recall') {
    const digits = Array.isArray(puzzle.digits) ? puzzle.digits.join('') : String(puzzle.digits || '');
    if (digits) soloTruth[round] = { kind: 'num', digits };
  }

  return { puzzle };
}

/* 单人本地判分：分档给分（部分正确也拿分），与对战的「服务端权威」口径不同。
   🔴 这里的 gained 只用于本局展示，不写任何后端、不发币、不排行。
      取不到真值的轮次一律 0 分 —— 宁可少给，不可乱给。 */
function soloJudge(round: number, answer: unknown): any {
  const tr = soloTruth[round] as any;
  let score = 0;
  let perfect = false;

  if (!tr) return { correct: false, gained: 0, score: soloTotal };

  if (tr.kind === 'seq' || tr.kind === 'num') {
    const right: any[] = tr.kind === 'seq' ? tr.seq : tr.digits.split('');
    const got: any[] = tr.kind === 'seq'
      ? (Array.isArray(answer) ? answer.map(Number) : [])
      : String(answer ?? '').split('');
    const n = Math.min(right.length, got.length);
    let hit = 0;
    let firstMiss = -1;
    for (let i = 0; i < n; i++) {
      if (right[i] === got[i]) hit++;
      else if (firstMiss < 0) firstMiss = i;
    }
    if (tr.kind === 'seq') {
      /* 顺序题：首个错位之后的一律不算分（记位置记忆不是记集合）。
         与服务端 judgeAgainst 的「按错即停」前缀比对同一口径。 */
      score = firstMiss >= 0
        ? Math.round((firstMiss / right.length) * 100)
        : Math.round((hit / right.length) * 100);
    } else {
      /* 🔴 2026-10-29：数字串改为**逐位计分**，与服务端 judgeAgainst 对齐。
         原实现「首个错位之后一律不算分」会让同一串数字在练习与对战里
         拿到两个不同的分（服务端是逐位给分），玩家无从判断自己的真实水平。 */
      score = Math.round((hit / right.length) * 100);
    }
    perfect = hit === right.length && got.length === right.length;
  } else if (tr.kind === 'color') {
    /* 🔴 2026-10-29：改用与服务端**完全相同**的加权欧氏公式
       （S/B 权重 0.6、dist/1.2 截断到 0）。原实现是 (dh+ds+db)/3 无权重，
       与 judgeAgainst 算出的分数对不上。 */
    const got = Array.isArray(answer) ? answer : [];
    let total = 0;
    tr.colors.forEach((c: any, i: number) => {
      const g = got[i] || { h: 0, s: 50, b: 50 };
      const hd = Math.abs(c.h - g.h);
      const dh = Math.min(hd, 360 - hd) / 180;
      const ds = Math.abs(c.s - g.s) / 100;
      const db = Math.abs(c.b - g.b) / 100;
      const dist = Math.sqrt(dh * dh + ds * ds * 0.6 + db * db * 0.6);
      total += Math.max(0, 10 * (1 - dist / 1.2));
    });
    score = Math.round(total);            // 满分 = 色数 × 10，与服务端 maxScoreOf 一致
    perfect = score >= tr.colors.length * 10 * 0.95;
  } else if (tr.kind === 'emoji') {
    /* 🔴 渲染层回传的是 options 里的**下标**（与每日挑战同构，playEmojiGhost
       也 resolve(pick) 下标），不是 emoji 本体。
       这里若直接 String(answer) 去 set 里找，下标 "0" 永远不在 emoji 集合里，
       emoji-ghost 的单人模式会恒为 0 分 —— 且不报任何错。 */
    const pick = Number(answer);
    const got = (tr.options || [])[pick];
    const ok = typeof got === 'string' && tr.set.indexOf(got) >= 0;
    score = ok ? 100 : 0;
    perfect = ok;
  } else if (tr.kind === 'chimp') {
    const got = (Array.isArray(answer) ? answer.map(Number) : []).slice().sort((a, b) => a - b);
    const right = tr.positions.slice().sort((a: number, b: number) => a - b);
    const hit = got.filter((p) => right.indexOf(p) >= 0).length;
    /* 漏选与误选都扣：只算命中会让「全点一遍」得满分 */
    score = Math.max(0, Math.round(((hit - (got.length - hit)) / Math.max(1, right.length)) * 100));
    perfect = hit === right.length && got.length === right.length;
  } else if (tr.kind === 'word') {
    const got = Array.isArray(answer) ? answer : [];
    let ok = 0;
    tr.words.forEach((w: string, i: number) => { if (got[i] === w) ok++; });
    score = Math.round((ok / Math.max(1, tr.words.length)) * 100);
    perfect = score === 100;
  }

  /* 速度加成：纯前端计时，仅本局展示；口径与对战一致（最多 +20%）。
     口径 = 玩家从「题面出现」到「提交」的耗时，60 秒线性衰减到 0。 */
  const elapsed = soloT0 ? Math.round(performance.now() - soloT0) : 0;
  soloElapsed[round] = elapsed;
  const bonus = Math.round(score * 0.2 * Math.max(0, 1 - elapsed / 60000));
  const gained = Math.round((score + bonus) / 10);
  soloTotal += gained;
  return { correct: perfect, gained, score: soloTotal };
}

/** 单人模式计时器：每轮由 playRound 在「题面就绪」时重置 */
let soloT0 = 0;
/** 每轮本地耗时（毫秒），由 soloJudge 在提交瞬间写入 */
const soloElapsed: Record<number, number> = {};
let soloTotal = 0;

/** 单人模式的完整赛程：复用 playRound 的全部渲染，只换判分与终局。 */
async function runSolo() {
  SOLO = true;
  const card = $('#card')!;
  soloTotal = 0;

  card.innerHTML = `
    <h2 class="dc-h2">${esc(cp.title)}</h2>
    <p class="dc-help">${esc(t('duel.solo_help', 'Practice against the clock — nothing is scored, ranked or shared.'))}</p>
    <button class="dc-btn" id="soloGo" type="button">${esc(t('duel.solo_start', 'Start practice'))}</button>
    <p class="duel-note">${esc(t('duel.solo_note', 'Practice runs entirely in your browser. No room is created and no result is sent anywhere.'))}</p>`;

  await new Promise<void>((resolve) => {
    document.getElementById('soloGo')!.addEventListener('click', () => resolve(), { once: true });
  });

  for (let round = 0; round < roundsOf(); round++) {
    showRoundTag(round + 1, roundsOf());
    /* 计时不在这里管：由 playRound 在题面就绪时置 soloT0，
       soloJudge 在提交瞬间写 soloElapsed[round]。 */
    const played = await playRound('', round);
    if (!played) return;
  }

  renderSoloResult();
}

function renderSoloResult() {
  const card = $('#card')!;
  const tag = document.getElementById('roundTag');
  if (tag) tag.hidden = true;

  card.innerHTML = `
    <h2 class="dc-h2">${esc(t('duel.solo_done', 'Practice complete'))}</h2>
    <div class="dc-result-score">${esc(soloTotal)}</div>
    <div class="dc-result-of">${esc(t('duel.solo_total', 'practice points'))}</div>
    <p class="duel-note">${esc(t('duel.solo_nosave', 'Practice is never recorded. Play a real duel to have your score count.'))}</p>
    <div class="duel-or"><span>${esc(t('duel.or', 'or'))}</span></div>
    <div class="duel-join" style="flex-direction:column;gap:10px">
      <button class="dc-btn" id="soloAgain" type="button">${esc(t('duel.solo_again', 'Practise again'))}</button>
      <a class="dc-btn ghost" href="${esc(LOBBY_URL)}">${esc(t('duel.back_modes', '← All modes'))}</a>
      <a class="dc-btn ghost" href="${esc(gameHome(GAME))}">${esc(t('duel.create', 'Create a duel'))}</a>
    </div>`;

  document.getElementById('soloAgain')!.addEventListener('click', () => { void runSolo(); });
}

/* ═══════════ 错误卡（不静默留白）═══════════ */
function renderError(msg: string, retry?: () => void) {
  const card = $('#card')!;
  card.innerHTML = `
    <h2 class="dc-h2">${esc(t('duel.err_title', 'Something went wrong'))}</h2>
    <p class="dc-help error">${esc(msg)}</p>
    ${retry ? `<button class="dc-btn" id="retryBtn" type="button">${esc(t('duel.retry', 'Try again'))}</button>` : ''}`;
  if (retry) {
    document.getElementById('retryBtn')!.addEventListener('click', () => retry());
  }
}

/* ═══════════ 阶段 1：建房 or 加入 ═══════════ */

/** 每个游戏一组文案。新增游戏只改这张表，不改渲染代码。 */
const COPY: Record<string, { title: string; help: string; readyHint: string }> = {
  'sequence-memory': {
    title: t('duel.seq_title', 'Sequence Memory Duel'),
    help: t('duel.seq_help', 'Memorise the tile sequence, then tap it back. Your opponent gets the exact same sequence — whoever recalls more wins.'),
    readyHint: t('duel.seq_ready_hint', 'Tap start, watch the tiles light up, then tap them back in the same order.'),
  },
  'number-recall': {
    title: t('duel.num_title', 'Number Recall Duel'),
    help: t('duel.num_help', 'Memorise the digits, then type them back. Your opponent gets the exact same number — whoever recalls more wins.'),
    readyHint: t('duel.num_ready_hint', 'Tap start, watch the digits flash, then type them from memory.'),
  },
  'color-recall': {
    title: t('duel.col_title', 'Colour Recall Duel'),
    help: t('duel.col_help', 'Memorise the colours, then rebuild them on the wheel. Your opponent gets the exact same colours — closest match wins.'),
    readyHint: t('duel.col_ready_hint', 'Tap start, watch the colours appear, then rebuild each one as closely as you can.'),
  },
  /* 🔴 P2（2026-10-13）三款新游戏的对战文案。
     ⚠️ 键前缀用 duel.* 而不是 dc.*：每日挑战与对战是两套文案体系，
        共用 dc.* 会让「每日挑战的措辞」反过来约束对战页。
        六语字典两套都要有，缺一则该页显示英文兜底（不报错，极难发现）。 */
  'emoji-ghost': {
    title: t('duel.emoji_title', 'Emoji Ghost Duel'),
    help: t('duel.emoji_help', 'A row of symbols flashes, then one is missing. Your opponent gets the exact same set — pick the ghost correctly.'),
    readyHint: t('duel.emoji_ready_hint', 'Tap start, watch the symbols appear, then pick the one that was in the set.'),
  },
  'chimp-test': {
    title: t('duel.chimp_title', 'Chimp Test Duel'),
    help: t('duel.chimp_help', 'Numbers flash on the grid, then vanish. Your opponent gets the exact same grid — tap every cell that held a number.'),
    readyHint: t('duel.chimp_ready_hint', 'Tap start, watch the numbers flash, then tap every cell that held one.'),
  },
  'word-recall': {
    title: t('duel.word_title', 'Word Recall Duel'),
    help: t('duel.word_help', 'Words appear one by one. Your opponent gets the exact same words — mark each as seen or new.'),
    readyHint: t('duel.word_ready_hint', 'Tap start, watch the words appear, then mark each as seen or new.'),
  },
};
const cp = COPY[GAME] || COPY['sequence-memory'];

function renderEntry() {
  const card = $('#card')!;
  const diffBtns = (['easy', 'normal', 'hard'] as Diff[]).map((d) => `
      <button class="duel-diff-btn${d === DIFF ? ' on' : ''}" type="button" role="radio"
              aria-checked="${d === DIFF ? 'true' : 'false'}" data-d="${d}">${esc(t(`duel.diff_${d}`, d.charAt(0).toUpperCase() + d.slice(1)))}</button>`).join('');
  card.innerHTML = `
    <h2 class="dc-h2">${esc(cp.title)}</h2>
    <p class="dc-help">${esc(cp.help)}</p>

    <div class="duel-diff" role="radiogroup" aria-label="${esc(t('duel.difficulty', 'Difficulty'))}">
      <span class="duel-diff-label">${esc(t('duel.difficulty', 'Difficulty'))}</span>
      ${diffBtns}
      <span class="duel-diff-hint">${esc(t('duel.diff_hint', 'Higher difficulty adds rounds — each round gets longer.'))}</span>
    </div>

    <button class="dc-btn" id="createBtn" type="button">${esc(t('duel.create', 'Create a duel'))}</button>

    <div class="duel-or"><span>${esc(t('duel.or', 'or'))}</span></div>

    <div class="duel-join">
      <label class="duel-label" for="codeIn">${esc(t('duel.join_label', 'Enter room code'))}</label>
      <input class="dc-input duel-code" id="codeIn" maxlength="6" autocomplete="off"
             spellcheck="false" placeholder="ABC234" aria-label="Room code">
      <div class="duel-err" id="codeErr" role="alert"></div>
      <button class="dc-btn ghost" id="joinBtn" type="button">${esc(t('duel.join', 'Join duel'))}</button>
    </div>`;

  document.getElementById('createBtn')!.addEventListener('click', () => doCreate());
  document.getElementById('joinBtn')!.addEventListener('click', () => doJoin());
  /* 难度切换：改完立刻重渲染入口卡（按钮选中态 + 后续建房/开局的轮数都跟着变）。 */
  document.querySelectorAll('.duel-diff-btn').forEach((b) => {
    b.addEventListener('click', () => {
      const d = (b as HTMLElement).dataset.d as Diff;
      if (!d || d === DIFF) return;
      DIFF = d;
      try { sessionStorage.setItem('duel-diff', d); } catch (_) {}
      renderEntry();
    });
  });
  const codeIn = document.getElementById('codeIn') as HTMLInputElement;
  codeIn.addEventListener('keydown', (e) => {
    if ((e as KeyboardEvent).key === 'Enter') doJoin();
  });
}

async function doCreate() {
  try {
    // 先确保有会话，才能把「自己」和 create 响应里的房主 pid 对上
    await C().ensureSession();
    const r = await C().createRoom(GAME, { rounds: roundsOf() });
    room = { code: r.code };
    /* 建房的那一刻自己必然是房主。把 create 响应里 host=true 的 pid 记下来，
       enterRoom 里与自己的 pid 比对即可 —— 不依赖 status 是否回传 host。 */
    const hostPid = (r.players || []).find((p: any) => p.host)?.pid || '';
    const cred = C().loadCred();
    iAmHost = !!(hostPid && cred && hostPid === cred.pid);
    await enterRoom(r.code);
    /* 🔴 2026-10-29：建房者进房后立刻弹邀请卡（对齐 BoardDuel 的「邀请好友」弹窗：
       Canvas 600×760 大图 + 二维码 + 6 位房码 + 链接 + 复制/保存/分享）。
       guest 深链进来时 iAmHost=false，不会弹。 */
    if (iAmHost) shareInvite(GAME, (COPY[GAME] || COPY['sequence-memory']).title, r.code, 'indigo');
  } catch (e) {
    renderError((e as Error).message, () => doCreate());
  }
}

async function doJoin() {
  const errEl = document.getElementById('codeErr')!;
  const raw = (document.getElementById('codeIn') as HTMLInputElement).value;
  const code = C().normalizeCode(raw);
  if (!C().validCode(code)) {
    errEl.textContent = t('duel.bad_code', 'Room codes are 6 letters or digits.');
    return;
  }
  try {
    await C().joinRoom(code, {});
    room = { code };
    await enterRoom(code);
  } catch (e) {
    const err = e as any;
    // 房码不存在 / 房间已满：给具体原因，不要笼统「出错了」
    const why = err.code === 'ROOM_NOT_FOUND'
      ? t('duel.no_such_room', 'No duel found with that code.')
      : err.code === 'ROOM_FULL'
        ? t('duel.room_full', 'That duel is already full.')
        : err.message;
    errEl.textContent = why;
  }
}

/* ═══════════ 阶段 2：房间内（等人 / 开局）═══════════ */
async function enterRoom(code: string) {
  const cred = await C().ensureSession();
  myPid = cred.pid;

  let st: any;
  try {
    st = await C().roomStatus(code);
  } catch (e) {
    renderError((e as Error).message, () => enterRoom(code));
    return;
  }
  room = { code, ...st };

  // 深链落盘：刷新后仍在房间内。
  // 🔴 房主身份也要一起存：status 不回传 host，刷新后不恢复就再也开不了局。
  try {
    sessionStorage.setItem('duel-code', code);
    if (iAmHost) sessionStorage.setItem('duel-host', '1');
  } catch (_) {}

  /* 🔴 2026-10-13 深度审核：status 必须三分支处理。
   原实现是 `waiting ? 等待页 : 作答页` —— 于是 finished 的房间
   （服务端已结算）会被当成 playing 重新进入对战循环：
   玩家刷新页面 → 又要重打全部轮次 → 提交全部 already=true 拿 0 分。
   此前服务端 finish() 只写 finished 不改 status，所以这里根本
   收不到 finished；status 机修复后必须同步处理，否则漏洞从后门回来。 */
  if (st.status === 'finished') renderFinalScore(code, st, true);
  else if (st.status === 'waiting') renderWaiting(code, st);
  else renderPlay(code, st);
}

function renderWaiting(code: string, st: any) {
  const card = $('#card')!;
  const isHost = iAmHost;

  card.innerHTML = `
    <h2 class="dc-h2">${esc(t('duel.waiting_title', 'Waiting for your opponent'))}</h2>
    <p class="dc-help">${esc(t('duel.share_hint', 'Share this code — your opponent gets the same sequence.'))}</p>
    <div class="duel-code-box">
      <span class="duel-code-big" id="codeBig">${esc(code)}</span>
      <button class="dc-btn ghost small" id="copyBtn" type="button">${esc(t('duel.copy', 'Copy'))}</button>
      ${isHost ? `<button class="dc-btn ghost small" id="inviteBtn" type="button">${esc(t('duel.invite', 'Invite'))}</button>` : ''}
    </div>
    <p class="duel-players" id="playersLine">${esc(t('duel.players_in', 'In the duel: '))}${esc((st.players || []).map((p: any) => p.name).join(', '))}</p>
    ${isHost ? `<button class="dc-btn" id="startBtn" type="button">${esc(t('duel.start', 'Start duel'))}</button>` : ''}
    <p class="duel-note">${esc(t('duel.polling', 'This page checks for your opponent automatically.'))}</p>`;

  const copyBtn = document.getElementById('copyBtn');
  if (copyBtn) {
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(code);
        copyBtn.textContent = t('duel.copied', 'Copied!');
      } catch (_) {
        // 剪贴板不可用（http / 无权限）：选中文本让用户手动复制
        const el = document.getElementById('codeBig');
        if (el) {
          const range = document.createRange();
          range.selectNodeContents(el);
          const sel = window.getSelection();
          sel?.removeAllRanges();
          sel?.addRange(range);
        }
        copyBtn.textContent = t('duel.copy_manual', 'Select and copy');
      }
    });
  }

  /* host 随时能重新唤出邀请卡（建房瞬间弹过一次，刷新后也能再开） */
  const inviteBtn = document.getElementById('inviteBtn');
  if (inviteBtn) {
    inviteBtn.addEventListener('click', () => {
      shareInvite(GAME, (COPY[GAME] || COPY['sequence-memory']).title, code, 'indigo');
    });
  }

  const startBtn = document.getElementById('startBtn');
  if (startBtn) {
    startBtn.addEventListener('click', async () => {
      try {
        const r = await C().startRoom(code, { game: GAME, rounds: roundsOf() });
        /* 🔴 只有服务端确认 started 才渲染作答界面。
           原写法 `await start(); renderPlay()` 把失败都吞进 catch 之外的路径：
           限流 429 / 网络抖动时 start 实际没生效，房间仍是 waiting，
           但页面已经跳到「轮到你了」，玩家点半天提交不上去
           （服务端回 WRONG_TURN: game not playing）。
           必须先看服务端返回值，不盲信「没抛异常就等于成功」。 */
        if (!r || r.started !== true) {
          renderError(t('duel.start_failed', 'Could not start the duel. Please try again.'),
            () => enterRoom(code));
          return;
        }
        renderPlay(code, { status: 'playing', round: 0, totalRounds: roundsOf() });
      } catch (e) {
        renderError((e as Error).message, () => enterRoom(code));
      }
    });
  }

  pollStatus(code);
}

/* 轮询等对手：房间是异步对战，客人可能几分钟后才进来 */
let pollTimer: AdaptivePollHandle | null = null;
function stopPolling(): void {
  if (pollTimer) { pollTimer.stop(); pollTimer = null; }
}
function pollStatus(code: string) {
  // B11B：等待开局前台 3s / 后台 15s 自适应，回前台立即补拉；30 分钟墙钟超时保护（对齐服务端 30min 超时）
  stopPolling();
  pollTimer = createAdaptivePoll({
    visibleMs: 3000,
    hiddenMs: 15000,
    maxDurationMs: 30 * 60 * 1000,
    run: async () => {
      const st = await C().roomStatus(code);
      const line = document.getElementById('playersLine');
      if (line) {
        line.textContent = t('duel.players_in', 'In the duel: ') + (st.players || []).map((p: any) => p.name).join(', ');
      }
      if (st.status === 'playing' && pollTimer) {
        stopPolling();
        renderPlay(code, st);
      }
    },
    onTimeout: () => {
      stopPolling();
      renderError(t('duel.timeout', 'Time up'), () => enterRoom(code));
    },
  });
}

/* ═══════════ 阶段 3：逐轮记忆对战 ═══════════ */
async function renderPlay(code: string, st: any) {
  stopPolling();
  const total = Number(st.totalRounds || roundsOf());

  /* 🔴 2026-10-13 深度审核：刷新/重进要从**已答轮次之后**继续。
     原实现恒从 round=0 开始，而 /answer 是幂等的（重复提交 already=true、
     gained=0），于是玩家刷新后会被迫把全部轮次重看一遍题目、
     再点一遍提交，最后一题还是拿 0 分 —— 表现为「打完没得分」
     且完全看不出是刷新导致的。
     服务端 /room/status 不返回个人作答进度（那是隐私：不能告诉对手
     你答到第几轮），所以这里用 room.round 作**保守下界**：
     room.round 只在「本轮全员完成」时前进，作为起点不会漏答、
     最坏多打一轮（那一轮幂等返回 already）。 */
  const from = Math.max(0, Math.min(Number(st.round) || 0, total));

  for (let round = from; round < total; round++) {
    showRoundTag(round + 1, total);
    const played = await playRound(code, round);
    if (!played) return;   // 出错已在 playRound 内渲染
  }

  await showResult(code);
}

function showRoundTag(cur: number, total: number) {
  const tag = document.getElementById('roundTag') as HTMLElement | null;
  if (!tag) return;
  tag.hidden = false;
  tag.textContent = `${cur} / ${total}`;
}

async function playRound(code: string, round: number): Promise<boolean> {
  const card = $('#card')!;
  const isNumber = GAME === 'number-recall';
  const isColor = GAME === 'color-recall';
  const isEmoji = GAME === 'emoji-ghost';
  const isChimp = GAME === 'chimp-test';
  const isWord = GAME === 'word-recall';
  const isSeq = GAME === 'sequence-memory';

  /* 🔴 取题：必须点「开始记忆」才请求 /room/round。
     服务端在返回题目时才开始计时（速度加成按各自真实耗时算），
     所以不能提前把题取好放在页面上。 */
  card.innerHTML = `
    <h2 class="dc-h2">${esc(t('duel.round', 'Round'))} ${round + 1}</h2>
    <p class="dc-help">${esc(cp.readyHint)}</p>
    <button class="dc-btn" id="go" type="button">${esc(t('duel.start_round', 'Start round'))}</button>`;

  await new Promise<void>((resolve) => {
    document.getElementById('go')!.addEventListener('click', () => resolve(), { once: true });
  });

  let data: any;
  try {
    data = SOLO ? await soloFetchRound(round) : await C().fetchRound(code, round, GAME);
  } catch (e) {
    const nw2 = C().netwatch;
    // 🔴 区分"网络层失败"（fetch 超时/TypeError，msg 含"网络失败"/"请求超时"）
    // 与"业务层失败"（HTTP 4xx/5xx，服务端明确回了错）：前者才计入弱网判定。
    const msg = String((e as Error).message || '');
    const isNet = /网络失败|请求超时|AbortError|TypeError/.test(msg);
    if (nw2 && typeof nw2.noteFailure === 'function') nw2.noteFailure(isNet);
    // 网络层失败 → 明确文案 + 常驻内联重试按钮（只重拉当前轮，不整卡换 error 页）；
    // 业务层失败 → 走既有 renderError（含具体原因），语义不变。
    if (isNet) {
      const card = $('#card')!;
      card.innerHTML = `
        <h2 class="dc-h2">${esc(t('duel.net_int', 'Network interrupted'))}</h2>
        <p class="dc-help error">${esc(t('duel.net_int_hint', 'You are in round ' + (round + 1) + '. Retry re-fetches this round only — earlier rounds are safe.'))}</p>
        <button class="dc-btn" id="netRetryBtn" type="button">${esc(t('duel.net_retry', 'Retry this round'))}</button>
        <p class="duel-note" id="netRetryNote"></p>`;
      const btn = document.getElementById('netRetryBtn')!;
      const note = document.getElementById('netRetryNote')!;
      let clicks = 0;
      btn.addEventListener('click', () => {
        clicks++;
        note.textContent = t('duel.net_retrying', 'Retrying…') + (clicks > 1 ? ' (' + clicks + ')' : '');
        void playRound(code, round);  // 只重拉当前轮，幂等
      });
      return false;
    }
    renderError(msg, () => playRound(code, round));
    return false;
  }
  // 成功 → 清零弱网计数（仅真实对战，solo 走本地判定不经过 /room/）
  if (!SOLO) {
    const nw3 = C().netwatch;
    if (nw3 && typeof nw3.noteSuccess === 'function') nw3.noteSuccess();
  }

  /* 🔴 速度加成的计时起点：题目刚到手、玩家即将开始作答这一刻。
     不能放在 runSolo 的循环头 —— 那样会把取题等待也算进耗时，
     而且 soloJudge 是在 playRound 内部同步调用的，
     那时循环头写的值还是上一轮的旧值（第一轮恒为 0）。 */
  if (SOLO) soloT0 = performance.now();

  /* ── 按游戏解析题目（三款游戏唯一的差异点之一）── */
  /* 🔴 `puzzle.grid` 是**按游戏多态**的字段，不是统一的「网格」：
       sequence-memory / chimp-test → 数字边长（3 / 5）
       emoji-ghost                 → 字符串数组（闪现集合）
     所以绝对不能无条件 `.map()`——sequence 下会拿到数字 3 并抛
     `TypeError: (q.grid || []).map is not a function`。每个游戏各自按需解析。 */
  const pz: any = data.puzzle || {};
  const seq: number[] = isSeq
    ? (Array.isArray(pz.seq) ? pz.seq : []).map((n: unknown) => Number(n))
    : [];
  const seqGrid: number = isSeq ? (Number(pz.grid) || 3) : 3;
  const digits: string = GAME === 'number-recall'
    ? String((data.puzzle && data.puzzle.digits || []).join(''))
    : '';
  /* 🔴 颜色关的契约是 HSB **对象数组** [{h,s,b}]，不是颜色名字符串。
     喂字符串会让下游 hsbToCss 算出 NaN 度色，界面变成一团黑。 */
  const colors: Array<{ h: number; s: number; b: number }> =
    isColor && Array.isArray(data.puzzle && data.puzzle.colors)
      ? data.puzzle.colors.map((c: any) => ({ h: Number(c && c.h) || 0, s: Number(c && c.s) || 0, b: Number(c && c.b) || 0 }))
      : [];

  /* 🔴 P2 三款新游戏的题目字段。publicView 已按游戏脱敏下发，
     这里只做「拿到就解析、拿不到就报明确错」，不自行生成任何内容。 */
  const emojiSet: string[] = isEmoji && Array.isArray(pz.grid)
    ? pz.grid.map((e: unknown) => String(e))
    : [];
  const emojiOptions: string[] = isEmoji && Array.isArray(pz.options)
    ? pz.options.map((e: unknown) => String(e))
    : [];
  const chimpGrid: number = isChimp ? (Number(pz.grid) || 5) : 5;
  const chimpPositions: number[] = isChimp && Array.isArray(pz.positions)
    ? pz.positions.map((n: unknown) => Number(n))
    : [];
  const words: string[] = isWord && Array.isArray(pz.words)
    ? pz.words.map((w: unknown) => String(w))
    : [];

  const target = isNumber ? digits : '';
  const noPuzzle = isNumber ? !target.length
    : isColor ? !colors.length
    : isEmoji ? (!emojiSet.length || emojiOptions.length !== 4)
    : isChimp ? !chimpPositions.length
    : isWord ? !words.length
    : !seq.length;
  if (noPuzzle) {
    renderError(`[duel] 服务端未下发 ${GAME} 题目`, () => playRound(code, round));
    return false;
  }

  /* ── 作答：两个游戏的交互不同，但「发玩家真实作答」这一条完全相同 ── */
  let answer: unknown;

  if (isNumber) {
    /* Number Recall：逐位闪现 → 输入整串 */
    card.innerHTML = `
      <h2 class="dc-h2">${esc(t('duel.watch', 'Watch carefully…'))}</h2>
      <div class="dc-num-stage hide" id="stage" aria-live="off"></div>`;
    const stage = $('#stage') as HTMLElement;

    for (let i = 0; i < target.length; i++) {
      stage.textContent = target[i];
      stage.classList.remove('hide', 'show');
      void stage.offsetWidth;   // 强制重排以重启动画
      stage.classList.add('show');
      await sleep(LIT_MS);
    }
    /* 🔴 P0 修复（2026-10-29）：删掉「逐位闪完后再把整串显示 1.1 秒」这一段。
       原实现在循环结束后执行 `stage.textContent = target; await sleep(1100)`，
       实测截图里中央直接显示完整数字串（454），玩家只要等最后一眼就能抄下答案，
       数字广度训练与对战公平性同时失效。背诵阶段结束即抹除，不再回显。 */
    stage.textContent = '';
    stage.classList.add('hide');
    stage.classList.remove('show');

    card.innerHTML = `
      <h2 class="dc-h2">${esc(t('duel.your_turn_num', 'Your turn — type the digits'))}</h2>
      <p class="dc-help">${esc(t('duel.num_tip', 'Type as many as you remember, then submit.'))}</p>
      <input class="dc-input" id="ans" inputmode="numeric" autocomplete="off"
             maxlength="${target.length}" placeholder=""
             aria-label="${esc(t('dc.num_aria', 'Digits you remember'))}" />
      <button class="dc-btn" id="numSubmit" type="button" style="margin-top:14px">${esc(t('duel.submit', 'Submit'))}</button>`;

    const ans = $('#ans') as HTMLInputElement;
    ans.focus();
    // 🔴 同样先声明再进 Promise，避免 TDZ（见下方 sequence 分支的说明）
    const typedRef: { v: string } = { v: '' };
    await new Promise<void>((resolve) => {
      const settle = () => { typedRef.v = ans.value; resolve(); };
      ans.addEventListener('input', () => {
        /* 🔴 不再「输满位数即自动提交」：那样玩家没有确认/退格的机会，
           而且记不清时必须硬凑满位数才能推进。改为显式提交（回车亦可）。 */
        ans.value = ans.value.replace(/\D/g, '').slice(0, target.length);
      });
      ans.addEventListener('keydown', (e) => {
        if ((e as KeyboardEvent).key === 'Enter') settle();
      });
      document.getElementById('numSubmit')!.addEventListener('click', settle);
    });
    answer = typedRef.v;
  } else if (isColor) {
    /* ── Color Recall：颜色闪现 → 逐色在色轮/滑块上还原 ──
       交互与 daily 的 playColor 同构（色轮定色相+明度，滑块定饱和度），
       但**目标色初值不再等于答案**：daily 里滑块默认值就是目标色
       （单人练习，玩家只是走个形式）；对战里默认给中性值，
       否则玩家什么都不动就能满分，比赛直接失去意义。 */
    card.innerHTML = `
      <h2 class="dc-h2">${esc(t('duel.watch', 'Watch carefully…'))}</h2>
      <div class="dc-color-row" id="row"></div>`;

    const row = $('#row')!;
    row.innerHTML = colors
      .map((c) => `<div class="dc-color-swatch" style="background:${hsbToCss(c.h, c.s, c.b)}"></div>`)
      .join('');
    await sleep(COLOR_SHOW_MS);
    row.innerHTML = '';

    const answers: Array<{ h: number; s: number; b: number }> = [];

    for (let i = 0; i < colors.length; i++) {
      const tgt = colors[i];
      const target = hsbToCss(tgt.h, tgt.s, tgt.b);

      card.innerHTML = `
        <h2 class="dc-h2">${esc(t('duel.col_pick', `Colour ${i + 1} of {total} — match it as closely as you can.`)
          .replace('{n}', String(i + 1)).replace('{total}', String(colors.length)))}</h2>
        <div class="dc-color-target" style="width:100%;height:120px;background:${target}" aria-label="${esc(t('dc.col_target', 'Target colour'))}"></div>
        <div class="dc-wheel" id="wheel" role="application" aria-label="${esc(t('dc.col_wheel', 'Colour wheel'))}"
             style="background:radial-gradient(closest-side,#ffffff 0%,rgba(255,255,255,0) 40%,rgba(0,0,0,0.5) 85%,rgba(0,0,0,0.85) 100%),conic-gradient(from 0deg,#FF0000,#FFFF00,#00FF00,#00FFFF,#0000FF,#FF00FF,#FF0000)"></div>
        <p class="dc-wheel-hint">${esc(t('dc.col_hint', 'Click or drag on the wheel to set hue and lightness; use the sliders for saturation.'))}</p>
        <div class="dc-sliders">
          <div class="dc-slider-row"><span>H</span><input type="range" id="h" min="0" max="359" value="0" /><output id="ho">0</output></div>
          <div class="dc-slider-row"><span>S</span><input type="range" id="s" min="20" max="100" value="50" /><output id="so">50</output></div>
          <div class="dc-slider-row"><span>B</span><input type="range" id="b" min="10" max="95" value="50" /><output id="bo">50</output></div>
        </div>
        <div class="dc-color-swatch" id="preview" style="width:100%;height:64px;background:${target}"></div>
        <button class="dc-btn" id="lock" type="button" style="margin-top:14px">${esc(t('dc.col_lock', 'Lock this colour'))}</button>`;

      const h = document.getElementById('h') as HTMLInputElement;
      const s = document.getElementById('s') as HTMLInputElement;
      const b = document.getElementById('b') as HTMLInputElement;
      const ho = document.getElementById('ho') as HTMLOutputElement;
      const so = document.getElementById('so') as HTMLOutputElement;
      const bo = document.getElementById('bo') as HTMLOutputElement;
      const preview = $('#preview') as HTMLElement;
      const wheel = $('#wheel') as HTMLElement;

      const sync = () => {
        ho.textContent = h.value; so.textContent = s.value; bo.textContent = b.value;
        preview.style.background = hsbToCss(+h.value, +s.value, +b.value);
      };
      [h, s, b].forEach((el) => el.addEventListener('input', sync));

      const wheelPick = (e: PointerEvent) => {
        const r = wheel.getBoundingClientRect();
        const dx = e.clientX - (r.left + r.width / 2);
        const dy = e.clientY - (r.top + r.height / 2);
        const dist = Math.hypot(dx, dy) / (r.width / 2);
        if (dist < 0.08) return;   // 中心是灰盘，忽略
        let deg = Math.atan2(dy, dx) * (180 / Math.PI);
        if (deg < 0) deg += 360;
        h.value = String(Math.round(deg) % 360);
        const nv = Math.round(95 - Math.min(dist, 1) * 85);
        b.value = String(Math.max(10, Math.min(95, nv)));
        sync();
      };
      wheel.addEventListener('pointerdown', (e) => {
        wheel.setPointerCapture((e as PointerEvent).pointerId);
        wheelPick(e as PointerEvent);
      });
      wheel.addEventListener('pointermove', (e) => {
        if (e.buttons === 1) wheelPick(e);
      });

      await new Promise<void>((resolve) => {
        document.getElementById('lock')!.addEventListener('click', () => resolve(), { once: true });
      });

      answers.push({ h: +h.value, s: +s.value, b: +b.value });
    }
    answer = answers;
  } else if (isEmoji) {
    /* ── Emoji Ghost：集合闪现 → 四选一挑出「刚才在里面」的那个 ──
       与每日挑战的 playEmojiGhost 同构。DOM 结构（.dc-emoji-row /
       .dc-emoji / .dc-emoji-options / .dc-emoji-opt）刻意保持一致，
       于是两处共用同一套 duel.css 样式，不需要再写一份。 */
    card.innerHTML = `
      <h2 class="dc-h2">${esc(t('duel.watch', 'Watch carefully…'))}</h2>
      <div class="dc-emoji-row" id="row" aria-live="off"></div>`;

    const row = $('#row')!;
    row.innerHTML = emojiSet.map((e) => `<span class="dc-emoji">${esc(e)}</span>`).join('');
    await sleep(emojiShowMs(emojiSet.length));
    row.innerHTML = '';

    card.innerHTML = `
      <h2 class="dc-h2">${esc(t('duel.emoji_pick', 'Which one was in the set?'))}</h2>
      <div class="dc-emoji-options" id="opts" role="radiogroup" aria-label="${esc(t('duel.emoji_pick', 'Which one was in the set?'))}">
        ${emojiOptions.map((e, i) => `<button class="dc-emoji-opt" type="button" role="radio" aria-checked="false" data-i="${i}">${esc(e)}</button>`).join('')}
      </div>`;

    const opts = $('#opts')!;
    answer = await new Promise<number>((resolve) => {
      opts.addEventListener('click', (e) => {
        const el = (e.target as HTMLElement).closest('.dc-emoji-opt') as HTMLElement | null;
        if (!el) return;
        opts.querySelectorAll('.dc-emoji-opt').forEach((n) => {
          n.setAttribute('aria-checked', 'false');
          n.classList.remove('picked');
        });
        el.setAttribute('aria-checked', 'true');
        el.classList.add('picked');
        const pick = Number(el.dataset.i);
        setTimeout(() => resolve(pick), 180);
      });
    });
  } else if (isChimp) {
    /* ── Chimp Test：数字逐格闪现 → 消失 → 点出所有数字格 ── */
    const size = chimpGrid * chimpGrid;
    const cell = (i: number) => `<div class="dc-chimp-cell" data-i="${i}"></div>`;

    card.innerHTML = `
      <h2 class="dc-h2">${esc(t('duel.watch', 'Watch carefully…'))}</h2>
      <div class="dc-chimp-grid" id="grid" style="grid-template-columns:repeat(${chimpGrid},1fr)">
        ${Array.from({ length: size }, (_, i) => cell(i)).join('')}
      </div>`;

    const showGrid = $('#grid')!;
    const nodes = Array.from(showGrid.querySelectorAll<HTMLElement>('.dc-chimp-cell'));
    for (let k = 0; k < chimpPositions.length; k++) {
      const pos = chimpPositions[k];
      const n = nodes[pos];
      if (!n) continue;
      n.textContent = String(k + 1);
      n.classList.add('lit');
      await sleep(CHIMP_LIT_MS);
      /* 🔴 P0 修复（2026-10-29）：闪完**立刻**清空该格，而不是等全部闪完再统一清。
         原实现只做 `remove('lit')`，而 `.dc-chimp-cell.lit` 只改背景/边框/字色、
         不承担可见性 —— 于是数字一直留在格子里，直到最后一格闪完才被清掉。
         实测：5 个数字时，玩家在第 3 个数字出现时就能看到 1/2/3 三个数字
         同时停在网格上，扫一眼即可抄下全部位置，记忆环节形同不存在。
         京都大学原范式就是「闪一下就消失」，此处必须逐格即清。 */
      n.classList.remove('lit');
      n.textContent = '';
      await sleep(CHIMP_GAP_MS);
    }
    await sleep(500);
    nodes.forEach((n) => { n.textContent = ''; });   // 兜底：确保无残留

    card.innerHTML = `
      <h2 class="dc-h2">${esc(t('duel.chimp_pick', 'Tap every cell that held a number.'))}</h2>
      <p class="dc-help" id="chimpCount">${esc(t('duel.chimp_count_live', 'Selected: {n}').replace('{n}', '0'))}</p>
      <div class="dc-chimp-grid" id="grid" style="grid-template-columns:repeat(${chimpGrid},1fr)">
        ${Array.from({ length: size }, (_, i) => cell(i)).join('')}
      </div>
      <button class="dc-btn" id="done" type="button" style="margin-top:14px">${esc(t('dc.chimp_done', 'Done'))}</button>`;

    const grid2 = $('#grid')!;
    const countEl = document.getElementById('chimpCount') as HTMLElement | null;
    /* 🔴 数组必须在 Promise **外部**声明：写成
       `const picked = await new Promise(r => { ...picked.push(i) })`
       会让回调里的 picked 处于暂时性死区，点第一格就抛 ReferenceError，
       页面停在「轮到你」且点击无反应。 */
    const picked: number[] = [];
    /* 🔴 2026-10-29 改动：不再把「有几个数字」直接印在提示里，
       也不再限制最多只能选 N 格 —— 那两件事合起来把「回忆数量」这一维
       难度彻底移除，玩家只要数着点满 N 个即可。
       现在改为：已选计数实时显示、可再点一次取消、允许超点，
       超点由服务端 judgeAgainst 按误点扣分（服务端同步补上了惩罚）。 */
    grid2.addEventListener('click', (e) => {
      const el = (e.target as HTMLElement).closest('.dc-chimp-cell') as HTMLElement | null;
      if (!el) return;
      const i = Number(el.dataset.i);
      const at = picked.indexOf(i);
      if (at >= 0) { picked.splice(at, 1); el.classList.remove('lit'); }
      else { picked.push(i); el.classList.add('lit'); }
      if (countEl) countEl.textContent = t('duel.chimp_count_live', 'Selected: {n}').replace('{n}', String(picked.length));
      /* 用 .lit（daily-challenge.css 里已定义）而不是自造 .picked ——
         另起类名就得再补一条样式，漏补时选中态完全不可见，
         玩家会以为点击没生效。.wrong 是每日挑战的即时反馈，
         对战里不给（判分在提交后统一给，避免中途泄露对错）。 */
      el.classList.add('lit');
    });

    await new Promise<void>((resolve) => {
      document.getElementById('done')!.addEventListener('click', () => resolve(), { once: true });
    });
    answer = picked;
  } else if (isWord) {
    /* ── Word Recall：词逐个出现 → 逐词判断见过 / 没见过 ──
       🔴 语言一致性红线（已核过服务端契约，这里**不要**多此一举传 lang）：
         房间题的 lang 在**题目生成时已固化** —— buildRoomPuzzles(game, seed, n, lang)
         把建房端传来的 lang 传进 buildPuzzle，publicView 再把 puzzle.lang 随题目下发，
         服务端 judgeAgainst 直接读 room.bundle[r].words 复算。
         即判分基准与题目来自**同一个已固化的 bundle**，与前端传什么无关。
         若在此处再从 <html lang> 猜一个值上传，反而可能与题目语言不一致，
         把本来正确的判分搞错。故只提交 marks。 */
    card.innerHTML = `
      <h2 class="dc-h2">${esc(t('duel.watch', 'Watch carefully…'))}</h2>
      <div class="dc-word-stage" id="stage" aria-live="off"></div>`;

    const stage = $('#stage')!;
    stage.innerHTML = `<div class="dc-word-now" id="now"></div><div class="dc-word-prog" id="prog"></div>`;
    const now = document.getElementById('now') as HTMLElement;
    const prog = document.getElementById('prog') as HTMLElement;
    for (let i = 0; i < words.length; i++) {
      now.textContent = words[i];
      prog.textContent = `${i + 1} / ${words.length}`;
      await sleep(WORD_STEP_MS);
    }
    now.textContent = '';
    prog.textContent = '';
    await sleep(350);

    card.innerHTML = `
      <h2 class="dc-h2">${esc(t('duel.word_judge', 'Your turn — mark each word'))}</h2>
      <div class="dc-word-list" id="list">
        ${words.map((w, i) => `
          <div class="dc-word-row" data-i="${i}">
            <span class="w">${esc(w)}</span>
            <span class="opts">
              <button class="dc-word-btn" type="button" data-i="${i}" data-v="new">${esc(t('dc.word_new', 'New'))}</button>
              <button class="dc-word-btn" type="button" data-i="${i}" data-v="seen">${esc(t('dc.word_seen', 'Seen'))}</button>
            </span>
          </div>`).join('')}
      </div>
      <button class="dc-btn" id="lock" type="button" style="margin-top:14px">${esc(t('dc.word_lock', 'Submit answers'))}</button>`;

    const marks = new Array(words.length).fill('');
    const list = document.getElementById('list')!;
    list.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('.dc-word-btn') as HTMLElement | null;
      if (!btn) return;
      const i = Number(btn.dataset.i);
      marks[i] = btn.dataset.v || '';
      const row = list.querySelector(`.dc-word-row[data-i="${i}"]`);
      if (row) row.classList.toggle('answered', !!marks[i]);
      list.querySelectorAll(`.dc-word-btn[data-i="${i}"]`).forEach((b) => {
        b.classList.toggle('on', (b as HTMLElement).dataset.v === marks[i]);
      });
    });

    await new Promise<void>((resolve) => {
      document.getElementById('lock')!.addEventListener('click', () => resolve(), { once: true });
    });
    // 未判定的词按 'new' 提交：与每日挑战同一兜底，服务端按比例计分而非判零
    answer = marks.map((v) => v || 'new');
  } else {
    /* Sequence Memory：格子依次点亮 → 按序点回 */
    const cells = Array.from({ length: seqGrid * seqGrid },
      (_, i) => `<button class="dc-seq-cell" type="button" data-i="${i}" aria-label="${i + 1}"></button>`).join('');
    card.innerHTML = `
      <h2 class="dc-h2">${esc(t('duel.watch', 'Watch carefully…'))}</h2>
      <div class="dc-seq-grid" id="grid" style="grid-template-columns:repeat(${seqGrid},1fr)">${cells}</div>`;

    const nodes = Array.from(document.querySelectorAll<HTMLElement>('.dc-seq-cell'));
    nodes.forEach((n) => n.setAttribute('disabled', ''));

    for (const idx of seq) {
      nodes[idx]?.classList.add('lit');
      await sleep(LIT_MS);
      nodes[idx]?.classList.remove('lit');
      await sleep(GAP_MS);
    }
    await sleep(400);

    /* ── 作答阶段：🔴 必须解除 disabled，否则点了没反应 ── */
    nodes.forEach((n) => n.removeAttribute('disabled'));
    card.querySelector('.dc-h2')!.textContent = t('duel.your_turn', 'Your turn — tap them back');

    /* 🔴 2026-10-29：作答阶段补「已点计数 + 显式提交出口」。
       原实现只有「点满 N 个才自动推进」一条路径 —— 玩家记不清后面几步时，
       既看不到已经点了几个，也没有提前结束的办法，只能乱点凑数或刷新页面。 */
    const seqProg = document.createElement('p');
    seqProg.className = 'dc-help';
    seqProg.textContent = t('duel.seq_progress', 'Tapped {n} of {m}')
      .replace('{n}', '0').replace('{m}', String(seq.length));
    card.querySelector('.dc-h2')!.after(seqProg);
    const seqSubmit = document.createElement('button');
    seqSubmit.className = 'dc-btn';
    seqSubmit.id = 'seqSubmit';
    seqSubmit.type = 'button';
    seqSubmit.style.marginTop = '14px';
    seqSubmit.textContent = t('duel.submit', 'Submit');
    card.appendChild(seqSubmit);

    /* 🔴 先在 Promise **外部**声明数组再传入：
       若写成 `const picked = await new Promise(r => { ... picked.push(i) ... })`，
       回调里访问 picked 时它还处在暂时性死区（TDZ），
       点第一下就抛 ReferenceError: Cannot access 'picked' before initialization
       —— 页面停在「轮到你了」且点了没反应，极难从表象定位。 */
    const picked: number[] = [];
    await new Promise<void>((resolve) => {
      const gridEl = document.getElementById('grid')!;
      function done() {
        gridEl.removeEventListener('click', onClick);
        resolve();
      }
      const onClick = (e: Event) => {
        const el = (e.target as HTMLElement).closest('.dc-seq-cell') as HTMLElement | null;
        if (!el) return;
        const i = Number(el.dataset.i);
        picked.push(i);
        seqProg.textContent = t('duel.seq_progress', 'Tapped {n} of {m}')
          .replace('{n}', String(picked.length)).replace('{m}', String(seq.length));
        if (picked.length >= seq.length) done();
      };
      gridEl.addEventListener('click', onClick);
      seqSubmit.addEventListener('click', done);
    });
    answer = picked;
  }

  /* ── 提交：🔴 发的是玩家真实作答，不是正确答案 ── */
  let res: any;
  if (SOLO) {
    /* 单人模式在本地判分，**绝不调 submitAnswer** ——
       服务端会为真实房间记账，误调会污染对手比分与金币账本。
       这是「前端我做完了 ≠ 这局该结算」的另一面（RULES-FE #88）。 */
    res = soloJudge(round, answer);
  } else {
    try {
      res = await C().submitAnswer(code, round, answer, {});
    } catch (e) {
      renderError((e as Error).message, () => playRound(code, round));
      return false;
    }
  }

  card.innerHTML = `
    <h2 class="dc-h2">${esc(res.correct ? t('duel.perfect', 'Perfect!') : t('duel.round_done', 'Round complete'))}</h2>
    <div class="dc-result-score">${esc(res.gained)}</div>
    <div class="dc-result-of">${esc(t('duel.points', 'points this round'))}</div>
    <div class="dc-rank">
      <div class="dc-rank-row"><span class="ico">${ICON}</span><span class="nm">${esc(t('duel.your_total', 'Your total'))}</span><span class="sc">${esc(res.score)}</span></div>
    </div>
    <button class="dc-btn" id="nextBtn" type="button">${esc(t('duel.next', 'Continue'))}</button>`;

  await new Promise<void>((resolve) => {
    document.getElementById('nextBtn')!.addEventListener('click', () => resolve(), { once: true });
  });
  return true;
}

/* ═══════════ 阶段 4：终局等待 / 比分 ═══════════ */
/* 🔴 2026-10-13 深度审核：这一段经历了「从不结算」→「提前结算」两次修正，
   现在的正确形态是**服务端权威终局 + 前端等待**。

   ① 最初：showResult 只读比分、从不调 finishRoom。
      而 /room/finish 是唯一发币入口 → 六款记忆游戏打完整局，金币 0 增长。

   ② 首次修复：showResult 直接调 finishRoom()。
      但异步对战里**每位玩家跑完自己的轮次就调** —— 手快的一方会在
      对手还没开始打时把整局按当前比分固化：winner 定错、对手后续得分
      永久丢失、第二次 finish 被 ALREADY_FINISHED 挡死无法补救。
      （服务端当时也不校验赛程进度，两边叠加才形成生产漏洞。）

   ③ 现在：终局判定在服务端 —— 所有真人玩家答满全部轮次时，
      由触发最后一答的那个 /answer 请求就地结算并发币。
      前端完成个人轮次后**不再主动固化**，改为轮询 /room/status 等 finished。
      finishRoom() 仍保留为兜底重试（响应丢失时用），
      服务端对「赛程未完成」回 WAITING_FOR_OPPONENT，属正常形态而非错误。 */
async function showResult(code: string) {
  showRoundTag(roundsOf(), roundsOf());
  const card = $('#card')!;
  card.innerHTML = `<div class="dc-loading">${esc(t('duel.scoring', 'Scoring…'))}</div>`;

  /* ① 先问一次服务端：这局是否已经结算。
     正常情况下「自己跑完全部轮次」时，对手若也已跑完，最后一答就已结算；
     否则这里拿到 playing → 进入等待界面。 */
  let st: any = null;
  try {
    st = await C().roomStatus(code);
    room = { code, ...st };
  } catch (e) {
    st = room && room.code === code ? room : null;
    if (!st) {
      renderError((e as Error).message, () => showResult(code));
      return;
    }
  }

  if (st.status !== 'finished') {
    await waitOpponent(code);
    return;
  }

  renderFinalScore(code, st, true);
}

/* ─── 等待对手完成（异步对战的常态，不是错误）─── */
function waitOpponent(code: string) {
  const card = $('#card')!;
  card.innerHTML = `
    <h2 class="dc-h2">${esc(t('duel.wait_title', 'All your rounds are done'))}</h2>
    <p class="dc-help">${esc(t('duel.wait_body', 'Your opponent still has rounds to play. The duel settles as soon as they finish — stay on this page or come back later with your code.'))}</p>
    <div class="dc-loading" id="waitSpin">${esc(t('duel.checking', 'Checking your opponent…'))}</div>
    <div class="dc-rank" id="waitScores"></div>
    <div class="duel-code-box">
      <span class="duel-code-big">${esc(code)}</span>
      <button class="dc-btn ghost small" id="copyBtnW" type="button">${esc(t('duel.copy', 'Copy'))}</button>
    </div>
    <a class="dc-btn ghost" href="/" style="margin-top:10px;display:block;text-align:center;text-decoration:none">${esc(t('duel.back_home', '← MemoryDuel'))}</a>`;

  const cb = document.getElementById('copyBtnW');
  if (cb) {
    cb.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(code); cb.textContent = t('duel.copied', 'Copied!'); }
      catch (_) { cb.textContent = code; }
    });
  }

  // B11B：终局等待前台 3s / 后台 15s 自适应；按真实墙钟满 5 分钟兜底触发一次 finish（不受后台降频拉长影响）
  stopPolling();
  const waitStart = Date.now();
  let finishTriggered = false;
  pollTimer = createAdaptivePoll({
    visibleMs: 3000,
    hiddenMs: 15000,
    run: async () => {
      if (pollTimer === null) return;
      try {
        const st = await C().roomStatus(code);
        // 期间比分会变（对手在打）——顺手刷新，让玩家看到进度
        const box = document.getElementById('waitScores');
        if (box && st.players) {
          box.innerHTML = st.players.slice()
            .sort((a: any, b: any) => (b.score || 0) - (a.score || 0))
            .map((p: any) => `
            <div class="dc-rank-row ${p.pid === myPid ? 'me' : ''}">
              <span class="ico">${ICON}</span>
              <span class="nm">${esc(p.name)}${p.pid === myPid ? ' · ' + esc(t('duel.you', 'you')) : ''}</span>
              <span class="sc">${esc(p.score || 0)}</span>
            </div>`).join('');
        }
        if (st.status === 'finished' && pollTimer) {
          stopPolling();
          room = { code, ...st };
          renderFinalScore(code, st, true);
          return;
        }
      } catch (_) { /* 下一拍再试 */ }

      /* 🔴 兜底：真实时间等待满 5 分钟仍没结束，主动调一次 finish（原 ticks>=100 在后台降频后会拖到 25 分钟）。
         服务端此时已能判定赛程完成 → 正常结算；若对手确实还没打完 → 回 WAITING_FOR_OPPONENT，继续等。 */
      if (!finishTriggered && (Date.now() - waitStart) >= 5 * 60 * 1000) {
        finishTriggered = true;
        stopPolling();
        void tryFinish(code);
      }
    },
  });
}

/** 兜底结算：只在「服务端判定赛程已完成」时才算成功 */
async function tryFinish(code: string) {
  let st: any = null;
  try {
    await C().finishRoom(code);
    st = await C().roomStatus(code);
  } catch (e) {
    const err = e as any;
    if (err.code === 'WAITING_FOR_OPPONENT') {
      // 正常：对手还没打完，回到等待界面
      waitOpponent(code);
      return;
    }
    if (err.code === 'BAD_PARAM' && /ALREADY_FINISHED/i.test((e as Error).message || '')) {
      st = await C().roomStatus(code).catch(() => null);
    } else {
      console.warn('[duel] finish failed:', (e as Error).message);
    }
  }
  if (st && st.status === 'finished') {
    room = { code, ...st };
    renderFinalScore(code, st, false);
  } else {
    waitOpponent(code);
  }
}

/** 终局比分。settledByMe=false 时不谎称「已结算」 */
function renderFinalScore(code: string, st: any, settledByOk: boolean) {
  const card = $('#card')!;
  const players = (st.players || []).slice().sort((a: any, b: any) => (b.score || 0) - (a.score || 0));
  const rows = players.map((p: any, i: number) => `
    <div class="dc-rank-row ${p.pid === myPid ? 'me' : ''}">
      <span class="ico">${i === 0 ? '🏆' : '⚡'}</span>
      <span class="nm">${esc(p.name)}${p.pid === myPid ? ' · ' + esc(t('duel.you', 'you')) : ''}</span>
      <span class="sc">${esc(p.score || 0)}</span>
    </div>`).join('');

  card.innerHTML = `
    <h2 class="dc-h2">${esc(t('duel.result_title', 'Duel complete'))}</h2>
    ${settledByOk ? '' : `<p class="dc-help error">${esc(t('duel.settle_failed', 'Scores saved, but rewards could not be issued this time. Play again later.'))}</p>`}
    <div class="dc-rank">${rows}</div>
    <div class="duel-code-box">
      <span class="duel-code-big">${esc(code)}</span>
      <button class="dc-btn ghost small" id="copyBtn2" type="button">${esc(t('duel.copy', 'Copy'))}</button>
    </div>
    <p class="duel-note">${esc(t('duel.async_hint', 'Your opponent can still finish their rounds — scores update as they play.'))}</p>
    <button class="dc-btn" id="againBtn" type="button">${esc(t('duel.again', 'New duel'))}</button>
    <a class="dc-btn ghost" href="/" style="margin-top:10px;display:block;text-align:center;text-decoration:none">${esc(t('duel.back_home', '← MemoryDuel'))}</a>`;

  document.getElementById('againBtn')!.addEventListener('click', () => {
    try {
      sessionStorage.removeItem('duel-code');
      sessionStorage.removeItem('duel-host');
    } catch (_) {}
    location.href = GAME_HOME;
  });

  const cb2 = document.getElementById('copyBtn2');
  if (cb2) {
    cb2.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(code); cb2.textContent = t('duel.copied', 'Copied!'); }
      catch (_) { cb2.textContent = code; }
    });
  }
}

/* ═══════════ 主流程 ═══════════ */
async function main() {
  /* ─── 离线韧性（2026-10-20）：netwatch 驱动横幅 + 切后台快路径 ───
     🔴 设计红线：
       · 横幅**只读状态、不改对战循环**，网络恢复前所有 fetch 仍会失败，
         横幅不会"假装好了"，恢复后 failStreak 自动清零。
       · 重试按钮**只重拉当前轮**（playRound(code, round)），不会从头打。
       · visibilitychange 快路径**只在 waiting 态生效**，playing 态不插队。 */
  const nw = C().netwatch;
  if (nw && typeof nw.watch === 'function') {
    nw.watch();
    const banner = document.getElementById('netBanner') as HTMLElement | null;
    const unsub = nw.onChange((snap: { online: boolean; weak: boolean }) => {
      if (!banner) return;
      if (!snap.online) {
        banner.className = 'duel-net-offline';
        banner.textContent = t('duel.net_offline', 'Offline — rounds unavailable until connection restored.');
        banner.hidden = false;
      } else if (snap.weak) {
        banner.className = 'duel-net-weak';
        banner.textContent = t('duel.net_weak', 'Weak connection — retrying…');
        banner.hidden = false;
      } else {
        banner.hidden = true;
      }
    });
    // 首帧也刷一次（页面已离线时直接亮横幅）
    const s0 = nw.snapshot();
    if (banner && (!s0.online || s0.weak)) {
      banner.className = !s0.online ? 'duel-net-offline' : 'duel-net-weak';
      banner.textContent = !s0.online
        ? t('duel.net_offline', 'Offline — rounds unavailable until connection restored.')
        : t('duel.net_weak', 'Weak connection — retrying…');
      banner.hidden = false;
    }
    // 页面卸载前取消订阅，避免跨 SPA 路由残留
    window.addEventListener('pagehide', unsub, { once: true });

    /* 🔴 切后台快路径（2026-10-20）：
         只在 waiting 态（pollTimer 运行中）生效。
         从后台回来且"切走期间出过网络失败"（lastFailAt 在 30s 内）
         → 立即再拉一次 roomStatus，不必等下一拍 3s 轮询。
         playing 态不插队（题目 lit/gap 计时不能被打断）。 */
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      if (!pollTimer) return;
      const snap = nw.snapshot();
      if (snap.lastFailAt > 0 && Date.now() - snap.lastFailAt < 30000 && room && room.code) {
        const codeNow = room.code;
        C().roomStatus(codeNow)
          .then((st: any) => {
            if (st.status === 'playing' && pollTimer) {
              stopPolling();
              renderPlay(codeNow, st);
            }
          })
          .catch(() => { /* 仍失败 → 下一拍 3s 轮询会再试，不插队 */ });
      }
    });
  }

  const params = new URLSearchParams(location.search);


  /* 🔴 深链优先级（2026-10-14）：邀请码 ?c= **必须先判**。
     ?c=ABC234&mode=solo 同时存在时，用户意图是「进这个房」而不是「去练手」。
     顺序颠倒会出现：点别人分享的链接却被拉进单人模式，
     玩家看不到自己那局的比分，且 URL 里的房码被消费掉了。 */
  const invite = params.get('c') || params.get('room');

  if (!invite) {
    const mode = (params.get('mode') || '').toLowerCase();
    if (mode) {
      /* 无效 mode 一律回大厅，绝不停在什么都不做的页面。
         （合法值集合就是下面三个 —— 大厅页也只有这三张真卡。） */
      if (mode !== 'create' && mode !== 'join' && mode !== 'solo') {
        location.replace(LOBBY_URL);
        return;
      }
      if (mode === 'create') { await doCreate(); return; }
      if (mode === 'solo')   { await runSolo(); return; }
      /* mode=join：先渲染入口页再把焦点交给输码框。
         🔴 不用 autofocus —— iOS Safari 无头与部分浏览器会忽略它，
         且读完式渲染前设焦点会丢。用 JS 显式 focus + scrollIntoView。 */
      renderEntry();
      const codeIn = document.getElementById('codeIn') as HTMLInputElement | null;
      if (codeIn) { codeIn.focus(); codeIn.scrollIntoView({ block: 'center' }); }
      return;
    }
  }

  let code = invite ? C().normalizeCode(invite) : '';

  if (!code) {
    try {
      code = sessionStorage.getItem('duel-code') || '';
      if (sessionStorage.getItem('duel-host') === '1') iAmHost = true;
    } catch (_) {}
  }

  if (code && C().validCode(code)) {
    // 深链进入：先尝试加入（已在房内则 join 幂等返回）
    try {
      await C().joinRoom(code, {});
      /* 🔴 加入后必须**回读一次状态确认自己真在房里**。
         只看「join 没抛异常」不够：限流/重试路径下它可能静默没生效，
         于是页面显示等待页、玩家干等，而服务端根本不认这个 pid
         （后续取题直接 FORBIDDEN: not_in_room）。 */
      const cred = await C().ensureSession();
      const st = await C().roomStatus(code);
      const inRoom = (st.players || []).some((p: any) => p.pid === cred.pid);
      if (!inRoom) {
        renderError(t('duel.join_failed', 'Could not join that duel. Check the code and try again.'),
          () => { location.href = GAME_HOME; });
        return;
      }
      await enterRoom(code);
      return;
    } catch (e) {
      const err = e as any;
      /* 🔴 限流 429 必须显式告诉用户「稍后再试」：
         原逻辑把它兜进 renderEntry()，用户以为房码错了反复重试，
         反而继续撞限流 —— 错误提示要能指导下一步动作。 */
      if (err.status === 429) {
        renderError(t('duel.rate_limited', 'Too many requests. Wait a moment and try again.'),
          () => { location.reload(); });
        return;
      }
      if (err.code === 'ROOM_FULL' || err.code === 'UNAUTHORIZED') {
        renderError(err.message, () => { location.href = GAME_HOME; });
        return;
      }
      /* 🔴 房码不存在必须**明确告知**，不能兜进 renderEntry()。
         2026-10-13 实测：后端 room.js:110 抛 {code:'ROOM_NOT_FOUND'}，
         而这里的分支只认 ROOM_FULL / UNAUTHORIZED，于是「房码不存在」
         落进最后的 renderEntry() —— 用户看到的是**完整入口页**，
         既不知道自己的房码已失效，URL 上还挂着 ?c=ZZZZZZZZ，
         看起来像页面坏了。表现与「点了没反应」几乎无法区分。
         注意：此时 URL 仍带失效房码，必须先清掉再跳，否则刷新会再次失败。 */
      if (err.code === 'ROOM_NOT_FOUND' || err.status === 404) {
        renderError(t('duel.room_not_found', 'That duel code does not exist. Check the code, or start a new duel.'),
          () => {
            try { history.replaceState(null, '', GAME_HOME); } catch (_) {}
            location.href = GAME_HOME;
          });
        return;
      }
      // 其余未知错误：也给出可读提示，不要无声吞掉
      renderError(t('duel.join_failed', 'Could not join that duel. Check the code and try again.'),
        () => { location.href = GAME_HOME; });
      return;
    }
  }

  renderEntry();
}

main().catch((e) => renderError((e as Error).message, () => location.reload()));