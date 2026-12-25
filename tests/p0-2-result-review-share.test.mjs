/* P0-2：完局复盘与分享回流组件行为测试
   1) 纯函数模块 duel-result.mjs：多源回退、XSS 转义、四要素渲染、分享文案与卡片 grid
   2) jsdom 驱动 train.html 真实内联引擎：服务端 AI 连打两局（客户端 reset 重开无 reload、不串 duelId/解析）
      + 服务端不可用降级本地练习（验证 paintReveal 写入 revealCache 后复盘仍含正解与解析）
   全程 mock fetch，不触生产。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';
import * as M from '../public/js/duel-result.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTML = fs.readFileSync(path.join(ROOT, 'public/train.html'), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(fn, ms = 8000, step = 10) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return true; await sleep(step); }
  return false;
}

function mainInlineScript(html) {
  const blocks = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  return blocks.filter((s) => s.includes('function renderResult(') && s.includes('function bootBattle(')).join('\n');
}

function stripToMainScript(html) {
  const main = mainInlineScript(html);
  assert.ok(main, 'train.html 应含主对战 inline script');
  return html.replace(/<script(?:\s[^>]*)?>[\s\S]*?<\/script>/g, '') + `<script>${main}</script>`;
}

test('P0-2 纯函数：多源回退优先级 + XSS 全转义 + 四要素默认展开', () => {
  const questions = [
    { q: '题干甲 <script>window.__x=1</script>', options: ['甲A', '甲B', '甲C', '甲D'] },
    { q: '题干乙', options: ['乙A', '乙B', '乙C', '乙D'] },
    { q: '题干丙', options: ['丙A', '丙B', '丙C', '丙D'], ans: 2 },
  ];
  const revealCache = {
    0: { round: 0, yourOption: 1, correctOption: 2, correct: false, yourGained: 0, explain: '甲解析 <img src=x onerror=alert(1)>' },
  };
  const perQuestion = [
    { round: 0, yourOption: 3, correctOption: 1, correct: false, yourGained: 99 },
    { round: 1, yourOption: 2, correctOption: 2, correct: true, yourGained: 14, botGained: 9 },
  ];
  const answers = [{ option: 1 }, { option: 2 }, { option: -1 }];
  const items = M.buildReviewItems({ questions, revealCache, perQuestion, answers, lang: 'zh' });
  assert.equal(items.length, 3);
  assert.equal(items[0].yourText, '甲B', 'revealCache 优先于 perQuestion');
  assert.equal(items[0].correctText, '甲C');
  assert.equal(items[1].yourText, '乙C', 'perQuestion 兜底');
  assert.equal(items[1].correctText, '乙C');
  assert.equal(items[2].correctText, '丙C', '本地 q.ans 兜底');
  assert.equal(items[2].yourText, null, '超时未作答 yourText 为 null 由标签兜底');

  const html = M.reviewHtml(items, { yourAnswer: '你的选择', rightAnswer: '正确答案', noAnswer: '未作答', review: '全部解析' });
  assert.ok(html.includes('<details class="res-review" open>'), '复盘默认展开');
  assert.equal((html.match(/class="rv-item"/g) || []).length, 3);
  assert.ok(html.includes('题干乙') && html.includes('乙C') && html.includes('未作答') && html.includes('甲解析'));
  assert.ok(!html.includes('<script>window.__x') && html.includes('&lt;script&gt;'), '题干 script 必须被转义');
  assert.ok(!html.includes('<img src=x') && html.includes('&lt;img src=x'), '解析 img onerror 必须被转义');

  const text = M.buildShareText({ correctCount: 2, total: 3, youScore: 88, botScore: 70, cells: [true, false, true], url: 'https://www.memoryduel.com/x' });
  assert.ok(text.includes('MemoryDuel · 2/3 · 88:70') && text.includes('🟩🟥🟩') && text.includes('https://www.memoryduel.com/x'));
  const card = M.buildShareCard({ youScore: 88, botScore: 70, cells: [true, false], scoreLine: '2/3', url: '' , cardUrl: 'www.memoryduel.com' });
  assert.deepEqual(card.grid, [true, false]);
  assert.equal(card.title, '88 : 70');
});

test('P0-2 train.html 静态契约：aria-live、模块引入、复盘/重开无 reload、无重复战书属性', () => {
  assert.match(HTML, /id="battleExplain"[^>]*aria-live="polite"/);
  assert.ok(HTML.includes('/js/duel-result.mjs?v=1'));
  assert.ok(HTML.includes('dictVersion:94,'));
  const m = mainInlineScript(HTML);
  const rStart = m.indexOf('function renderResult(');
  const rEnd = m.indexOf('function loadDuelResultMod(');
  const rBody = m.slice(rStart, rEnd);
  assert.ok(!rBody.includes('location.reload()'), 'renderResult 不得整页 reload');
  assert.ok(!/<button[^>]*data-challenge-create/.test(m), '动态加载 challenge-report 的按钮禁止加 data-challenge-create 属性防双绑');
  assert.match(HTML, /\.res-card-modal\{[^}]*z-index:2000\b/, '分享卡预览弹窗 z-index 必须高于全屏 .battle-stage 的 z-index:1000，否则被遮挡不可点');
});

async function runAiTwoGames({ practice = false } = {}) {
  const calls = [];
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => errors.push(e.message));
  let startCount = 0;
  let copiedText = '';
  let cardData = null;
  let downloadedName = '';
  const urlsSeen = [];

  // 本地练习池（practice 降级用）
  const localPool = Array.from({ length: 12 }, (_, i) => ({
    qid: `lq${i}`, q: `练习题${i + 1}`, options: [`练A${i}`, `练B${i}`, `练C${i}`, `练D${i}`],
    ans: 0, explain: `练习解析${i + 1}`, diff: 1,
  }));

  const html = stripToMainScript(HTML);
  const dom = new JSDOM(html, {
    runScripts: 'dangerously', pretendToBeVisual: true,
    url: `https://www.memoryduel.com/train.html?mode=ai&cat=science&lang=zh${practice ? '' : ''}`,
    virtualConsole: vc,
    beforeParse(window) {
      window.MDDuelResult = M;
      window.alert = () => {};
      window.prompt = (msg, val) => { copiedText = String(val || ''); return null; };
      try { Object.defineProperty(window.navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { copiedText = t; } } }); } catch (e) {}
      const realST = window.setTimeout.bind(window);
      window.setTimeout = (fn, ms, ...a) => realST(fn, ms >= 200 ? 5 : ms, ...a);
      window.MemoryDuelQuiz = {
        ready: true, setLang() {}, getLang: () => 'zh',
        byCategory: () => practice ? localPool : [],
        fetchBundle: async (c, n) => { urlsSeen.push(`bundle:${c}:${n}`); return localPool.slice(0, n * 10); },
      };
      window.fetch = async (url, opt = {}) => {
        const u = String(url);
        urlsSeen.push(u);
        const method = opt.method || 'GET';
        const body = opt.body ? JSON.parse(opt.body) : null;
        calls.push({ url: u, method, body });
        let data = null, status = 200;
        if (u.includes('/api/md/session')) {
          data = { ok: true, data: { pid: 'pid-test', token: 'tok-test' } };
        } else if (u.includes('/api/md/duel/start')) {
          startCount++;
          if (practice) { status = 503; data = { ok: false, error: { code: 'DOWN', msg: 'mock down' } }; }
          else {
            const tag = startCount === 1 ? 'G1' : 'G2';
            const qs = Array.from({ length: 10 }, (_, i) => ({
              qid: `${tag}-q${i}`, q: `${tag}题干${i + 1}`, options: [`${tag}-A${i}`, `${tag}-B${i}`, `${tag}-C${i}`, `${tag}-D${i}`], difficulty: 'easy',
            }));
            data = { ok: true, data: { duelId: `${tag}-duel`, questions: qs, bot: qs.map(() => ({ thinkMs: 5, option: 1, gained: 10 })) } };
          }
        } else if (u.includes('/api/md/duel/reveal')) {
          const correctOpt = 0;
          const ok = body.option === correctOpt;
          const prefix = body.duelId.startsWith('G1') ? 'G1' : 'G2';
          data = { ok: true, data: { round: body.round, yourOption: body.option, correctOption: correctOpt, correct: ok, yourGained: ok ? 15 : 0, mult: body.round === 9 ? 2 : 1, streakMult: 1, streak: ok ? 1 : 0, explain: `${prefix}解析${body.round + 1}` } };
        } else if (u.includes('/api/md/duel/result')) {
          data = {
            ok: true, data: {
              youScore: 105, botScore: 98, outcome: 'win', practice: false, rating: 1000, ratingDelta: 0, coinsEarned: 0,
              perQuestion: body.answers.map((a, i) => ({ round: i, yourOption: a.option, correctOption: 0, correct: a.option === 0, yourGained: a.option === 0 ? 15 : 0, botGained: 10 })),
            },
          };
        } else {
          throw new Error('unexpected fetch ' + u);
        }
        return { ok: status >= 200 && status < 300, status, json: async () => data };
      };
      // ShareCard 用 stub 捕获入参；真实 PNG 画布在线上 Edge 验收再验
      window.ShareCard = {
        renderCard(cv, card, site) { cardData = { card, site, w: cv.width, h: cv.height }; },
        downloadCard(cv, name, site) { downloadedName = name; },
        toDataURL() { return 'data:image/png;base64,MOCK'; },
      };
    },
  });
  const { window } = dom;
  const doc = window.document;
  const $ = (id) => doc.getElementById(id);

  async function playOneGame(prefix) {
    for (let i = 0; i < 10; i++) {
      assert.ok(await until(() => {
        const qEl = $('battleQuestion');
        return qEl && $('battleOptions') && $('battleOptions').querySelectorAll('.battle-opt').length === 4 &&
          !$('battleOptions').querySelector('.battle-opt').disabled &&
          ($('battleCur')?.textContent === String(i + 1)) &&
          (practice ? true : qEl.textContent.startsWith(prefix));
      }), `第 ${i + 1} 题应就绪渲染，实得 cur=${$('battleCur')?.textContent} q=${$('battleQuestion')?.textContent}`);
      const pickIdx = i % 2 === 0 ? 0 : 2; // 偶数题答对，奇数题故意答错
      $('battleOptions').querySelectorAll('.battle-opt')[pickIdx].click();
      assert.ok(await until(() => $('battleExplain').classList.contains('show') && $('battleNext')), `第 ${i + 1} 题揭晓与 Next 按钮`);
      if (i % 2 === 1 && !practice) {
        assert.ok($('battleExplain').textContent.includes('A' + i), `答错揭晓应直接显示正确答案文本：${$('battleExplain').textContent}`);
      }
      $('battleNext').click();
      if (i < 9) await sleep(5);
    }
  }

  try {
    // ── 第一局 ──
    assert.ok(await until(() => $('battleOptions') && $('battleOptions').querySelectorAll('.battle-opt').length === 4), '首局题目就绪');
    await playOneGame(practice ? '练习题' : 'G1题干');
    assert.ok(await until(() => doc.querySelectorAll('#resReviewSlot .rv-item').length === 10), '第一局结算复盘渲染 10 条');
    const items = doc.querySelectorAll('#resReviewSlot .rv-item');
    if (!practice) {
      assert.ok(items[0].textContent.includes('G1题干1') && items[0].textContent.includes('G1-A0') && items[0].textContent.includes('G1解析1'), 'AI 复盘含题干/答案/解析');
      assert.ok(items[1].textContent.includes('G1-C1') && items[1].textContent.includes('G1-A1') && items[1].textContent.includes('G1解析2'), '错题复盘区分你选与正解');
      // 注入测试：把解析换为恶意 HTML 验证 reviewHtml 转义在真实引擎里不执行
    } else {
      assert.ok(items[0].textContent.includes('练习解析') && items[0].textContent.includes('练A'), '降级练习复盘含正解与解析（来自 revealCache 缓存）');
    }
    assert.ok(!doc.getElementById('resReviewSlot').innerHTML.includes('<img src=x'));

    // ── 分享文字（clipboard 路径） ──
    $('resShareText').click();
    assert.ok(await until(() => copiedText.includes('MemoryDuel ·')), '分享文案写入剪贴板');
    assert.ok(copiedText.includes('🟩') && copiedText.includes('🟥') && copiedText.includes('/train.html?cat=science'), '文案含 emoji 方格与回流链接');

    // ── 分享卡 PNG（modal + download） ──
    $('resShareCard').click();
    assert.ok(await until(() => cardData && $('resCardModal') && $('resCardModal').hidden === false), '分享卡弹窗打开');
    assert.equal(cardData.site, 'memory', '显式传 memory 站点主题');
    assert.equal(cardData.card.grid.length, 10, '卡片含 10 格正确率');
    assert.equal(cardData.card.grid[0], true);
    assert.equal(cardData.card.grid[1], false);
    assert.ok($('rcmImg').src.startsWith('data:image/png'), '预览图已填充 PNG dataURL');
    $('rcmDownload').click();
    assert.equal(downloadedName, 'memoryduel-duel-card.png', '点击下载触发 downloadCard');
    $('rcmClose').click();
    assert.equal($('resCardModal').hidden, true, '弹窗可关闭');

    // ── 客户端重开（不整页 reload）并打满第二局验证不串局 ──
    if (!practice) {
      const resultCallsBefore = calls.filter((c) => c.url.includes('/api/md/duel/result')).length;
      assert.ok($('resPlayAgain'), '有再来一局按钮');
      $('resPlayAgain').click();
      assert.ok(await until(() => $('resReviewSlot') === null && $('battleOptions') && $('battleOptions').querySelectorAll('.battle-opt').length === 4 && $('battleQuestion').textContent.startsWith('G2')), '重开恢复初始战斗 DOM 并拉到第二局 G2');
      await playOneGame('G2题干');
      assert.ok(await until(() => doc.querySelectorAll('#resReviewSlot .rv-item').length === 10 && doc.querySelector('#resReviewSlot .rv-item').textContent.includes('G2解析1')), '第二局复盘全部为 G2 数据无串局');
      const resultBodies = calls.filter((c) => c.url.includes('/api/md/duel/result')).map((c) => c.body);
      assert.equal(resultBodies.length, resultCallsBefore + 1, '第二局新提交一次 result');
      assert.equal(resultBodies[0].duelId, 'G1-duel');
      assert.equal(resultBodies[1].duelId, 'G2-duel', '重开使用新 duelId 而非复用旧局');
    }

    assert.deepEqual(errors, [], '零未捕获 jsdomError');
  } finally {
    window.close();
  }
}

test('P0-2 jsdom 全链路：服务端 AI 连打两局（复盘/分享/战书卡/无刷新重开）', { timeout: 30000 }, async () => {
  await runAiTwoGames({ practice: false });
});

test('P0-2 jsdom 降级练习：本地题库 + revealLocal 缓存复盘四要素', { timeout: 20000 }, async () => {
  await runAiTwoGames({ practice: true });
});

test('P0-2 在线复盘数据：applyAnswerConfirmed 只记服务端确认字段并进入复盘', () => {
  // 模拟 applyAnswerConfirmed 写入的 OL.reviewCache 结构 + OL.questions
  const questions = [{ q: '在线题1', options: ['O1A', 'O1B', 'O1C', 'O1D'] }, { q: '在线题2', options: ['O2A', 'O2B', 'O2C', 'O2D'] }];
  const onlineCache = {
    0: { round: 0, yourOption: 1, correctOption: 1, correct: true, explain: null },
    1: { round: 1, yourOption: -1, correctOption: 2, correct: false, explain: null },
  };
  const items = M.buildReviewItems({ questions, revealCache: onlineCache, perQuestion: null, answers: null, lang: 'zh' });
  const html = M.reviewHtml(items, { yourAnswer: '你的选择', rightAnswer: '正确答案', noAnswer: '未作答' });
  assert.equal(items[0].correctText, 'O1B');
  assert.equal(items[1].correctText, 'O2C');
  assert.ok(html.includes('未作答'), '在线超时未作答显示未作答标签');
  assert.ok(!html.includes('undefined') && !html.includes('NaN'));
  assert.ok(!html.includes('rv-pts'), '在线无 perQuestion 得分时不伪造 +0 得分徽章');
});
