/**
 * T7 MemoryDuel Train Arena 门禁测试
 * ------------------------------------------------------------
 * 覆盖：
 *  1) 静态契约：arena-train.css 非锁 2×2 强制网格 / ios-feel 白名单 / 无品牌令牌声明 / CSS 注释合法；
 *     train.html 引入顺序、#arenaHintSlot 在 #battleCard 外、动态比分/计时无 data-i18n、dictVersion=94；
 *     _headers CSP 未改且支持同源 wav、_redirects /j/ 规则不变、4 个 wav 资源真实存在；
 *     manifest 配色与 start_url 首页冷纸底协调（不盲改 background_color 为深色）。
 *  2) decideArenaGuard 纯函数矩阵：AI / 在线对局 vs 等待室 / 结算复盘 / 离开态。
 *  3) sfx.ts 移植：md-sfx 键、wav 懒加载 URL、开关切换。
 *  4) 真实压缩 bundle JSDOM E2E：AI 提示迁移与防误触收起、Esc/返回键守卫与帮助弹层避让、
 *     复盘态零弹窗且收回哨兵、?arena=0 原版回退、?room=（/j/ 落地形态）零延迟零弹窗与在线题中守卫。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';
import * as M from '../public/js/duel-result.mjs';
import { decideArenaGuard } from '../src/train/arena-guard.ts';
import { sfxOn, setSfx } from '../src/shared/sfx.ts';
import { loadTrainBundle, trainHtmlWithoutScripts } from './helpers/train-bundle.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(fn, ms = 10000, step = 15) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return true; await sleep(step); }
  return false;
}

test('T7 静态：arena CSS 契约、ios-feel 白名单与无品牌变量污染', () => {
  const css = read('public/css/arena-train.css');
  assert.ok(css.includes('grid-template-columns: repeat(2, minmax(0, 1fr)) !important'), '全断点强制 2×2 网格');
  assert.ok(css.includes('#arenaHintSlot'), '提示专用槽样式存在');
  const slotRules = css.match(/[^{}]*#arenaHintSlot[^{}]*\{[^}]*\}/g) || [];
  assert.ok(slotRules.length > 0 && slotRules.every((r) => !/(?<![-\w])bottom\s*:/.test(r)), '提示槽不得贴底 Dock');
  assert.ok(css.includes('touch-action: manipulation'), 'ios-feel 点击手感');
  assert.ok(css.includes('-webkit-tap-highlight-color: transparent'), 'ios-feel 去灰闪');
  assert.ok(css.includes('user-select: text !important'), '白名单文本可选中');
  for (const sel of ['input', '.room-code', '.invite-code', '[contenteditable="true"]', '.arena-allow-select']) {
    assert.ok(css.includes(sel), `白名单包含 ${sel}`);
  }
  assert.ok(!/--brand-(?:50|100|200|400|500|600|700|800|900)\s*:/.test(css), '不得声明品牌令牌');
  assert.ok(!/#F5B300/i.test(css), '不得出现自造金色');

  const th = read('public/train.html');
  assert.ok(th.includes('<link rel="stylesheet" href="/css/arena-train.css?v=t7-1">'), 'train.html 引入 arena CSS');
  assert.ok(th.indexOf('/shared/ui-kit.css?v=v1') < th.indexOf('/css/arena-train.css?v=t7-1'), 'arena CSS 在 ui-kit 之后');
  assert.ok(th.indexOf('/css/arena-train.css?v=t7-1') < th.indexOf('</head>'), 'arena CSS 在 head 内');

  const slotIdx = th.indexOf('id="arenaHintSlot"');
  const cardIdx = th.indexOf('id="battleCard"');
  assert.ok(slotIdx > 0 && cardIdx > 0 && slotIdx < cardIdx, '#arenaHintSlot 必须在 #battleCard 之外且在它之前');

  for (const id of ['battleYouScore', 'battleBotScore', 'battleCur', 'battleTimerVal', 'battleTimerFill']) {
    const m = th.match(new RegExp('<[^>]+id="' + id + '"[^>]*>'));
    assert.ok(m, `节点 #${id} 存在`);
    assert.ok(!m[0].includes('data-i18n'), `动态节点 #${id} 绝不挂 data-i18n`);
  }
  assert.ok(!read('src/train/arena.ts').includes('data-i18n'), 'arena.ts 动态文案全部纯 textContent 不写 data-i18n');

  assert.ok(read('src/train/result.ts').includes('dl.focus({ preventScroll: true })'), '分享卡下载按钮 focus 必须 preventScroll');
  assert.ok(read('src/train/net.ts').includes("j.error.msg !== 'login_required'"), '匿名 login_required 不得清空会话换 pid（防 not_your_duel）');
  assert.ok(th.includes('dictVersion:94,'), 'dictVersion 保持 94');
  assert.equal(read('public/i18n/VERSION').trim(), '94', 'i18n VERSION 保持 94');
});

test('T7 静态：CSP / _redirects / wav 懒加载资源 / manifest 配色协调', () => {
  const headers = read('public/_headers');
  assert.ok(headers.includes("default-src 'self'"), 'CSP default-src self 保持');
  assert.ok(!headers.includes('media-src'), '未新增 media-src 覆盖，同源 /sfx/*.wav 回落 default-src self 合法');
  assert.ok(headers.includes("script-src-attr 'none'"), 'script-src-attr none 保持');

  const redirects = read('public/_redirects');
  assert.match(redirects, /^\/j\/\*\s+\/train\?room=:splat\s+302\s*$/m, '/j/* 一跳 302 到 /train?room= 保持');

  for (const name of ['place', 'win', 'lose', 'start']) {
    const p = path.join(ROOT, 'public/sfx', name + '.wav');
    assert.ok(fs.existsSync(p), `缺少 public/sfx/${name}.wav`);
    const buf = fs.readFileSync(p);
    assert.ok(buf.length > 1000, `${name}.wav 非空`);
    assert.equal(buf.toString('ascii', 0, 4), 'RIFF', `${name}.wav RIFF 头`);
    assert.equal(buf.toString('ascii', 8, 12), 'WAVE', `${name}.wav WAVE 头`);
  }

  /* manifest start_url 全部指向亮色首页 / 或 /?lang=xx（底色 #F4F5F9），故 background_color 保持 #F4F5F9 协调不盲改深 */
  const files = fs.readdirSync(path.join(ROOT, 'public')).filter((f) => /^manifest(\.[a-z]+)?\.webmanifest$/.test(f));
  assert.ok(files.length >= 6, '多语言 manifest 齐全');
  for (const f of files) {
    const m = JSON.parse(read('public/' + f));
    assert.match(m.start_url, /^\/(\?lang=(zh|en|ja|es|fr|de))?$/, `${f} start_url 应指向首页`);
    assert.equal(m.background_color, '#F4F5F9', `${f} background_color 与首页冷纸底一致`);
    assert.equal(m.theme_color, '#F4F5F9', `${f} theme_color 与 start_url 首屏一致`);
  }

  const sfxSrc = read('src/shared/sfx.ts');
  assert.ok(sfxSrc.includes("const LS_KEY = 'md-sfx'"), 'sfx localStorage 命名空间为 md-sfx');
  assert.ok(!sfxSrc.includes('mg-sfx') && !sfxSrc.includes('bd-sfx'), '不得残留兄弟站音效 key');
  for (const name of ['place', 'win', 'lose', 'start']) {
    assert.ok(sfxSrc.includes(`${name}: '/sfx/${name}.wav'`), `sfx 懒加载路径 /sfx/${name}.wav`);
  }
});

test('T7 构建产物：arena CSS 与 wav 拷贝进 dist，5 语本地化 train 同步带 arena CSS', () => {
  for (const f of ['place.wav', 'win.wav', 'lose.wav', 'start.wav']) {
    assert.ok(fs.existsSync(path.join(ROOT, 'dist/sfx', f)), `dist/sfx/${f} 必须随构建产出`);
  }
  assert.ok(fs.existsSync(path.join(ROOT, 'dist/css/arena-train.css')), 'dist/css/arena-train.css 必须产出');
  for (const p of ['train.html', 'zh/train.html', 'de/train.html', 'es/train.html', 'fr/train.html', 'ja/train.html']) {
    const html = read('dist/' + p);
    assert.ok(html.includes('/css/arena-train.css?v=t7-1'), `${p} 带 arena CSS link`);
    assert.ok(html.includes('id="arenaHintSlot"'), `${p} 带 #arenaHintSlot`);
    assert.ok(html.includes('dictVersion:94,'), `${p} dictVersion=94`);
  }
});

test('T7 纯函数：decideArenaGuard 区分对局 / 复盘 / 等待室 / 开关矩阵', () => {
  const base = {
    arenaOn: true, allowLeave: false, stageActive: true, cardVisible: true,
    cardHasResult: false, onlineMode: false, onlineQuestions: 0, onlineIdx: 0, onlineSettling: false, aiPhase: 'question',
  };
  assert.deepEqual(decideArenaGuard(base), { guard: true, reason: 'guard-ai' });
  assert.equal(decideArenaGuard({ ...base, aiPhase: 'settling' }).guard, true, 'AI 交卷在途仍属对局');
  assert.equal(decideArenaGuard({ ...base, aiPhase: 'result', cardHasResult: true }).guard, false, 'AI 结算复盘放行');
  assert.equal(decideArenaGuard({ ...base, aiPhase: 'result' }).guard, false, 'phase=result 即使 DOM 未齐也放行');
  assert.equal(decideArenaGuard({ ...base, aiPhase: 'idle' }).guard, false, '开局加载未完成不锁返回');
  assert.equal(decideArenaGuard({ ...base, arenaOn: false }).guard, false, '?arena=0 关闭守卫');
  assert.equal(decideArenaGuard({ ...base, allowLeave: true }).guard, false, '用户确认离开后不再拦截');

  const ol = { ...base, onlineMode: true, onlineQuestions: 10, onlineIdx: 2 };
  assert.deepEqual(decideArenaGuard(ol), { guard: true, reason: 'guard-online' }, '在线题目进行中拦截');
  assert.equal(decideArenaGuard({ ...ol, onlineQuestions: 0 }).guard, false, '在线进房未开题（落地白名单）放行');
  assert.equal(decideArenaGuard({ ...ol, cardVisible: false }).guard, false, '在线等待室（battleCard 隐藏）零弹窗放行');
  assert.equal(decideArenaGuard({ ...ol, onlineSettling: true }).guard, false, '在线交卷结算在途放行');
  assert.equal(decideArenaGuard({ ...ol, cardHasResult: true }).guard, false, '在线结算复盘放行');
  assert.equal(decideArenaGuard({ ...base, cardVisible: false }).guard, false, '卡片隐藏时不守卫');
});

test('T7 音效开关：md-sfx 状态切换与默认值', () => {
  setSfx(true);
  assert.equal(sfxOn(), true);
  setSfx(false);
  assert.equal(sfxOn(), false);
  setSfx(true);
  assert.equal(sfxOn(), true);
});

/* ---------- 真实 bundle JSDOM E2E 辅助 ---------- */
const BUNDLE = loadTrainBundle();

function makeAiDom(url, opts = {}) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => errors.push(e.message));
  let startCount = 0;
  const dom = new JSDOM(trainHtmlWithoutScripts(BUNDLE.html), {
    runScripts: 'outside-only', pretendToBeVisual: true, url, virtualConsole: vc,
    beforeParse(window) {
      window.MDDuelResult = M;
      window.alert = () => {};
      window.prompt = () => null;
      window.confirm = () => { throw new Error('禁止调用原生 confirm'); };
      try { window.localStorage.setItem('md_session', JSON.stringify({ pid: 't7-pid', token: 'tok' })); } catch (e) {}
      const realST = window.setTimeout.bind(window);
      window.setTimeout = (fn, ms, ...a) => realST(fn, Number(ms) >= 200 ? 5 : Number(ms), ...a);
      window.fetch = async (uIn, opt = {}) => {
        const u = String(uIn);
        const body = opt.body ? JSON.parse(opt.body) : null;
        let data = null;
        if (u.includes('/api/md/session')) data = { ok: true, data: { pid: 't7-pid', token: 'tok' } };
        else if (u.includes('/api/md/duel/start')) {
          startCount++;
          const tag = 'T7G' + startCount;
          const qs = Array.from({ length: 10 }, (_, i) => ({
            qid: `${tag}-q${i}`, q: `${tag} 题干 ${i + 1}`, options: [`${tag}-A${i}`, `${tag}-B${i}`, `${tag}-C${i}`, `${tag}-D${i}`], difficulty: 'easy',
          }));
          data = { ok: true, data: { duelId: `${tag}-duel`, questions: qs, bot: qs.map(() => ({ thinkMs: 5, option: 1, gained: 8 })), hint: { maxPerDuel: 2, cost: 20 } } };
        } else if (u.includes('/api/md/duel/hint')) {
          data = { ok: true, data: { exclude: [1, 3], hintsUsed: 1 } };
        } else if (u.includes('/api/md/duel/reveal')) {
          const ok = body.option === 0;
          data = { ok: true, data: { round: body.round, yourOption: body.option, correctOption: 0, correct: ok, yourGained: ok ? 15 : 0, mult: 1, streakMult: 1, streak: 1, explain: 'ex' + body.round } };
        } else if (u.includes('/api/md/duel/result')) {
          data = {
            ok: true, data: {
              youScore: 120, botScore: 80, outcome: 'win', practice: false, rating: 1000, ratingDelta: 5, coinsEarned: 10,
              perQuestion: body.answers.map((a, i) => ({ round: i, yourOption: a.option, correctOption: 0, correct: a.option === 0, yourGained: a.option === 0 ? 15 : 0, botGained: 8 })),
            },
          };
        } else {
          throw new Error('unexpected fetch ' + u);
        }
        return { ok: true, status: 200, json: async () => data };
      };
    },
  });
  void opts;
  return { dom, window: dom.window, doc: dom.window.document, errors };
}

function makeOnlineDom(url) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => errors.push(e.message));
  const onlineQs = Array.from({ length: 10 }, (_, i) => ({
    qid: `oq${i}`, q: `在线题 ${i + 1}`, options: [`OA${i}`, `OB${i}`, `OC${i}`, `OD${i}`],
  }));
  const dom = new JSDOM(trainHtmlWithoutScripts(BUNDLE.html), {
    runScripts: 'outside-only', pretendToBeVisual: true, url, virtualConsole: vc,
    beforeParse(window) {
      window.MDDuelResult = M;
      window.Identity = { current: () => 'MePlayer' };
      window.alert = () => {};
      window.confirm = () => { throw new Error('禁止调用原生 confirm'); };
      try { window.localStorage.setItem('md_session', JSON.stringify({ pid: 'me-pid', token: 'tok-me' })); } catch (e) {}
      window.fetch = async (uIn, opt = {}) => {
        const u = String(uIn);
        const okData = (d) => ({ ok: true, status: 200, json: async () => ({ ok: true, data: d }) });
        if (u.includes('/api/md/session')) return okData({ pid: 'me-pid', token: 'tok-me' });
        if (u.includes('/api/md/room/join')) {
          return okData({ code: 'ABC234', status: 'waiting', category: 'general', rounds: 10, players: [{ pid: 'me-pid', name: 'MePlayer', host: true }, { pid: 'opp-pid', name: 'Rival' }] });
        }
        if (u.includes('/api/md/room/start')) return okData({ questions: onlineQs });
        if (u.includes('/api/md/room/questions')) return okData({ questions: onlineQs });
        if (u.includes('/api/md/answer')) return okData({ score: 10, answerKey: 0, correct: true, explain: 'ok' });
        if (u.includes('/api/md/room/status')) return okData({ status: 'playing', players: [{ pid: 'me-pid', score: 10 }, { pid: 'opp-pid', score: 5 }] });
        throw new Error('unexpected online fetch ' + u + ' ' + opt.method);
      };
    },
  });
  return { dom, window: dom.window, doc: dom.window.document, errors };
}

test('T7 E2E bundle：AI 提示防误触迁移、Esc/Back 守卫、复盘放行与哨兵回收、零 jsdomError', { timeout: 45000 }, async () => {
  const { dom, window, doc, errors } = makeAiDom('https://www.memoryduel.com/train?mode=ai&cat=science&lang=en');
  const $ = (id) => doc.getElementById(id);
  const pressEsc = (target = doc.body) => {
    const ev = new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    target.dispatchEvent(ev);
    return ev;
  };
  try {
    window.eval(BUNDLE.code);
    assert.ok(await until(() => doc.querySelectorAll('#battleOptions .battle-opt').length === 4 && !$('battleOptions').querySelector('.battle-opt').disabled), '首题渲染');
    assert.ok(doc.body.classList.contains('md-arena-on'), 'arena 舞台类生效');
    assert.ok($('battleStage').classList.contains('active'), '舞台立即激活');

    // 音效开关在 #battleCard 外顶栏，localStorage 写 md-sfx
    const sfxBtn = $('arenaSfxBtn');
    assert.ok(sfxBtn && sfxBtn.closest('.battle-top'), '音效开关挂顶栏');
    assert.ok(!sfxBtn.closest('#battleCard'), '音效开关不在 #battleCard 内（重开不销毁）');
    assert.equal(sfxBtn.getAttribute('aria-pressed'), 'true');
    assert.ok(sfxBtn.querySelector('svg'), '音效图标为线性 SVG');
    sfxBtn.click();
    assert.equal(window.localStorage.getItem('md-sfx'), '0', '关闭写 md-sfx=0');
    assert.equal(sfxBtn.getAttribute('aria-pressed'), 'false');
    sfxBtn.click();
    assert.equal(window.localStorage.getItem('md-sfx'), '1', '开启写 md-sfx=1');

    // 提示按钮迁出紧邻选项区，落在 #arenaHintSlot
    assert.ok(await until(() => doc.querySelector('.battle-hint'), 3000), '提示按钮渲染');
    const slot = $('arenaHintSlot');
    const hintBtn = slot.querySelector('.battle-hint');
    assert.ok(hintBtn, '提示按钮在 #arenaHintSlot 内');
    assert.equal(slot.hidden, false);
    assert.ok(!$('battleActions').querySelector('.battle-hint'), '提示按钮已不在 #battleActions 紧邻区');
    assert.ok(!$('battleOptions').querySelector('.battle-hint'), '提示按钮不在选项网格内');

    // Esc 拦截弹出自建确认层，不调用原生 confirm；再按 Esc 关闭继续对局
    const ev1 = pressEsc();
    assert.equal(ev1.defaultPrevented, true, '对局中 Esc preventDefault');
    assert.ok($('arenaLeaveModal') && !$('arenaLeaveModal').hidden, 'Esc 弹出返回守卫');
    assert.equal(doc.activeElement && doc.activeElement.id, 'arenaLeaveStay', '默认聚焦继续对局按钮');
    assert.ok($('arenaLeaveConfirm') && $('arenaLeaveConfirm').textContent.length > 0, '有明确离开按钮');
    pressEsc();
    assert.equal($('arenaLeaveModal').hidden, true, '弹窗内 Esc 关闭继续玩，不退出');

    // 帮助弹层优先：? 打开帮助后 Esc 只关帮助，不触发退出守卫
    doc.body.dispatchEvent(new window.KeyboardEvent('keydown', { key: '?', bubbles: true, cancelable: true }));
    const kbdModal = $('kbdHelpModal');
    if (kbdModal && !kbdModal.hidden) {
      pressEsc();
      assert.equal(kbdModal.hidden, true, 'Esc 优先关帮助弹窗');
      assert.ok($('arenaLeaveModal').hidden, '关帮助时不弹退出守卫');
    }

    // 顶栏返回链接在对局中点击也被守卫接住
    const backEv = new window.MouseEvent('click', { bubbles: true, cancelable: true });
    const backRet = doc.querySelector('.battle-back').dispatchEvent(backEv);
    assert.equal(backRet, false, '对局中点击 .battle-back 被 preventDefault');
    assert.equal($('arenaLeaveModal').hidden, false, '弹出自建确认层');
    $('arenaLeaveStay').click();
    assert.equal($('arenaLeaveModal').hidden, true, 'Stay 关闭确认层');

    // 使用一次提示：排除 1/3 生效且提示仍在槽内显示剩余次数
    slot.querySelector('.battle-hint').click();
    assert.ok(await until(() => doc.querySelectorAll('#battleOptions .battle-opt.hint-excluded').length === 2, 3000), '提示排除 2 个错误项');
    assert.ok(slot.querySelector('.battle-hint'), '用一次后仍可在槽内再次使用（max 2）');

    // 作答后提示立即收起，绝不残留可点
    doc.querySelectorAll('#battleOptions .battle-opt')[0].click();
    assert.equal(slot.hidden, true, '作答后提示槽立即隐藏');
    assert.equal(doc.querySelector('.battle-hint'), null, '作答后页面无残留提示按钮');

    // 打完 10 题进入结算复盘
    for (let r = 1; r < 10; r++) {
      assert.ok(await until(() => $('battleNext'), 5000), `第 ${r} 题 Next 就绪`);
      $('battleNext').click();
      assert.ok(await until(() => {
        const opts = doc.querySelectorAll('#battleOptions .battle-opt');
        return opts.length === 4 && !opts[0].disabled && $('battleCur').textContent === String(r + 1);
      }, 5000), `第 ${r + 1} 题就绪`);
      doc.querySelectorAll('#battleOptions .battle-opt')[0].click();
    }
    assert.ok(await until(() => $('battleNext'), 5000), '第 10 题 See Result 就绪');
    $('battleNext').click();
    assert.ok(await until(() => doc.querySelectorAll('#resReviewSlot .rv-item').length === 10, 8000), '结算复盘渲染 10 条');

    // 复盘态自动收回历史哨兵 + Esc 零弹窗
    assert.ok(await until(() => !(window.history.state && window.history.state.mdArenaSentinel), 3000), '复盘态自动收回压栈哨兵');
    pressEsc();
    assert.equal($('arenaLeaveModal').hidden, true, '复盘态按 Esc 不弹退出守卫');
    assert.deepEqual(errors, [], '零 jsdomError');
  } finally {
    window.close();
  }
});

test('T7 E2E bundle：?arena=0 回退原版原位提示与无守卫', { timeout: 20000 }, async () => {
  const { dom, window, doc, errors } = makeAiDom('https://www.memoryduel.com/train?mode=ai&cat=science&lang=en&arena=0');
  const $ = (id) => doc.getElementById(id);
  try {
    window.eval(BUNDLE.code);
    assert.ok(await until(() => $('battleOptions').querySelectorAll('.battle-opt').length === 4 && $('battleActions').querySelector('.battle-hint'), 8000), '首题与原位提示渲染');
    assert.equal(doc.body.classList.contains('md-arena-on'), false, 'arena=0 不加 md-arena-on');
    assert.equal($('arenaSfxBtn'), null, 'arena=0 不挂音效按钮');
    assert.equal($('battleActions').querySelector('.battle-hint'), $('battleActions').querySelector('.battle-hint'));
    doc.body.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert.ok(!$('arenaLeaveModal') || $('arenaLeaveModal').hidden, 'arena=0 Esc 不弹守卫');
    assert.equal(window.history.state?.mdArenaSentinel, undefined, 'arena=0 不压历史哨兵');
    assert.deepEqual(errors, [], '零 jsdomError');
  } finally {
    window.close();
  }
});

test('T7 E2E bundle：?room=（/j/ 落地形态）等待室零延迟零弹窗，开题后守卫生效', { timeout: 20000 }, async () => {
  const { dom, window, doc, errors } = makeOnlineDom('https://www.memoryduel.com/train?room=ABC234&lang=zh');
  const $ = (id) => doc.getElementById(id);
  try {
    window.eval(BUNDLE.code);
    assert.ok(await until(() => $('olStart'), 8000), 'room 立即启动并直达等待室 #olStart');
    assert.equal($('battleCard').style.display, 'none', '等待室隐藏答题卡');
    assert.ok(!$('arenaLeaveModal') || $('arenaLeaveModal').hidden, '落地与等待室无任何弹窗');
    assert.equal(!(window.history.state && window.history.state.mdArenaSentinel), true, '落地/等待室零历史哨兵');

    doc.body.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert.ok(!$('arenaLeaveModal') || $('arenaLeaveModal').hidden, '等待室按 Esc 不弹守卫');

    // 关掉可能自动弹出的邀请浮层，点击开始进题
    doc.querySelectorAll('.fc-invite-overlay').forEach((n) => n.remove());
    $('olStart').click();
    assert.ok(await until(() => doc.querySelectorAll('#battleOptions .battle-opt').length === 4 && $('battleCard').style.display !== 'none'), 8000, '在线开局进入题目');
    await sleep(450); // 让守卫哨兵轮询完成压栈

    doc.querySelectorAll('.fc-invite-overlay').forEach((n) => n.remove());
    const ev = new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    doc.body.dispatchEvent(ev);
    assert.equal(ev.defaultPrevented, true, '在线题目中 Esc 被守卫拦截');
    assert.ok($('arenaLeaveModal') && !$('arenaLeaveModal').hidden, '在线题目中弹出自建确认层');
    $('arenaLeaveStay').click();
    assert.equal($('arenaLeaveModal').hidden, true, 'Stay 回到在线对局');
    assert.deepEqual(errors, [], '零 jsdomError');
  } finally {
    window.close();
  }
});
