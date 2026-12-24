/**
 * G1-3 Recall Duel 延时回忆小实验 · 前端单测与 jsdom 端到端契约
 * 覆盖：
 *  1. 六语 challenge.rc_* 与 RC_FALLBACK 逐字一致，VERSION / dictVersion=94 锁死，红线文件不改
 *  2. cardsOf 8–10 张边界与 XSS 转义；recallEnabled 代码/运行时双开关
 *  3. runRecallStudy 倒计时归零真遮盖（DOM 无正反面文本）与提前遮盖单次回调
 *  4. jsdom /r/ 完整流程：intro → 学习 10 卡（不发 start_duel）→ 遮盖 → 10 题作答（发 mode=recall start/finish）→ 战报分享文案
 *  5. /play/ 实验卡默认 hidden、开关关闭不显示、点击经 createChallengeAndGo({mode:'recall'}) 发起且首屏零 session
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';

import {
  RECALL_STUDY_MS, RECALL_FEATURE_FLAG, RC_FALLBACK,
  rcT, recallEnabled, isRecallData, cardsOf, studyHtml, runRecallStudy, mountRecallEntry,
} from '../public/js/recall-mode.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const LANGS = ['en', 'zh', 'ja', 'es', 'fr', 'de'];

function setGlobal(k, v) {
  Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: v });
}
function until(fn, timeout = 4000, step = 10) {
  const start = Date.now();
  return new Promise((resolve) => {
    (function poll() {
      try { if (fn()) return resolve(true); } catch { /* retry */ }
      if (Date.now() - start > timeout) return resolve(false);
      setTimeout(poll, step);
    })();
  });
}
function makeWindowT(dict) {
  return function t(key, vars) {
    let cur = dict;
    for (const part of key.split('.')) cur = cur && cur[part];
    let s = typeof cur === 'string' ? cur : key;
    if (vars) for (const k of Object.keys(vars)) s = s.split('{' + k + '}').join(String(vars[k]));
    return s;
  };
}
function makeCards(n = 10) {
  return Array.from({ length: n }, (_, i) => ({ qid: 'q' + i, front: 'Prompt fact ' + i + '?', back: 'AnswerFact' + i }));
}

test('G1-3: 六语 challenge.rc_* 与 RC_FALLBACK 完全一致，i18n 版本 94 锁死，不新建大厅/不碰红线文件', () => {
  assert.equal(RECALL_STUDY_MS, 35000);
  assert.ok(RECALL_STUDY_MS >= 30000 && RECALL_STUDY_MS <= 40000, '默认学习时长落在 30–40s 规范内');
  assert.equal(RECALL_FEATURE_FLAG, true);
  for (const lang of LANGS) {
    const dict = JSON.parse(read(`public/i18n/${lang}.json`));
    for (const key of Object.keys(RC_FALLBACK)) {
      assert.equal(dict.challenge['rc_' + key], RC_FALLBACK[key][lang], `${lang} rc_${key} 与兜底表一致`);
    }
    assert.equal(dict.dictVersion === undefined || dict.dictVersion === 94, true);
  }
  assert.equal(read('public/i18n/VERSION').trim(), '94');
  assert.ok(read('public/play/index.html').includes('dictVersion:94'));

  const play = read('public/play/index.html');
  assert.ok(play.includes('id="playRecallCard"') && play.includes('data-experiment="recall"'), '实验卡挂在 /play/');
  assert.ok(play.includes('id="playRecallCard" data-experiment="recall" hidden'), '实验卡默认 hidden，开关判定后再展示');
  assert.ok(!play.includes('/api/md/session'), '/play/ 首屏绝不直接请求 session');
  const recallBtnTag = play.match(/<button[^>]*id="playRecallStart"[^>]*>/)[0];
  assert.ok(!recallBtnTag.includes('data-track='), '实验按钮不带通用 data-track=start_duel，防重复计数');

  // 不新建 Recall 大厅目录，不恢复旧 7 款记忆页路由，不修改共享 share-card.js
  assert.ok(!fs.existsSync(path.join(ROOT, 'public/recall')));
  assert.ok(!fs.existsSync(path.join(ROOT, 'public/recall-duel')));
  const src = read('public/js/recall-mode.mjs') + read('public/js/challenge-report.mjs');
  assert.ok(!src.includes('color-duel') && !src.includes('memory-match'));
  const retired = read('src/pages/daily-game.ts');
  assert.ok(!retired.includes('recall-mode') && !retired.includes('mode=recall'));
});

test('G1-3: cardsOf 8–10 张边界与字段校验、studyHtml 全量 HTML 转义防 XSS', () => {
  assert.equal(cardsOf({ cards: makeCards(7) }).length, 0);
  assert.equal(cardsOf({ cards: makeCards(11) }).length, 0);
  assert.equal(cardsOf({ cards: makeCards(8) }).length, 8);
  assert.equal(cardsOf({ cards: makeCards(10) }).length, 10);
  assert.equal(cardsOf({ cards: [{ qid: '', front: 'a', back: 'b' }] }).length, 0);
  assert.equal(cardsOf({}).length, 0);
  assert.ok(isRecallData({ mode: 'recall' }));
  assert.ok(isRecallData({ category: 'recall' }));
  assert.ok(!isRecallData({ mode: 'quick' }));

  const dirty = [{ qid: 'x"1', front: '<script>alert(1)</script>', back: '<img src=x onerror=1>' }];
  const html = studyHtml(dirty, 35000, { lang: 'zh' });
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('35'));
});

test('G1-3: recallEnabled 支持 localStorage.md_recall_off=1 与 ?recall=off 运行时关闭', () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://www.memoryduel.com/play/' });
  const prevWin = globalThis.window;
  try {
    globalThis.window = dom.window;
    assert.equal(recallEnabled(), true);
    dom.window.localStorage.setItem('md_recall_off', '1');
    assert.equal(recallEnabled(), false);
    dom.window.localStorage.removeItem('md_recall_off');
    assert.equal(recallEnabled(), true);

    const domOff = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://www.memoryduel.com/play/?recall=off' });
    globalThis.window = domOff.window;
    assert.equal(recallEnabled(), false);
  } finally {
    globalThis.window = prevWin;
  }
});

test('G1-3: runRecallStudy 倒计时归零自动遮盖且卡片文本彻底离开 DOM，onDone 只触发一次', async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'https://www.memoryduel.com/r/test', pretendToBeVisual: true,
  });
  const prevWin = globalThis.window;
  globalThis.window = dom.window;
  try {
    const box = dom.window.document.getElementById('root');
    const cards = makeCards(10);
    let calls = 0;
    let info = null;
    runRecallStudy(box, {
      cards, studyMs: 320, headerHtml: '<div class="ch-top">hdr</div>',
      onDone: (v) => { calls++; info = v; },
      lang: 'zh',
    });
    assert.equal(box.querySelectorAll('.rc-fcard').length, 10, '学习阶段展示 10 张卡');
    assert.ok(box.innerHTML.includes(cards[0].front) && box.innerHTML.includes(cards[0].back), '正反面同屏可见');
    assert.ok(await until(() => calls === 1, 2500), '倒计时结束自动完成');
    await new Promise((r) => setTimeout(r, 350));
    assert.equal(calls, 1, '结束后不重复触发 onDone');
    assert.equal(box.querySelector('#rcStudy'), null, '学习容器已移除');
    for (const c of cards) {
      assert.ok(!box.innerHTML.includes(c.front), `遮盖后 DOM 不含题面 ${c.front}`);
      assert.ok(!box.innerHTML.includes(c.back), `遮盖后 DOM 不含答案 ${c.back}`);
    }
    assert.ok(info && info.studyMs >= 300, '回传实际学习时长');
  } finally {
    globalThis.window = prevWin;
  }
});

test('G1-3: runRecallStudy 点击「立即遮盖」提前完成且只触发一次（含连续双击）', async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'https://www.memoryduel.com/r/test', pretendToBeVisual: true,
  });
  const prevWin = globalThis.window;
  globalThis.window = dom.window;
  try {
    const box = dom.window.document.getElementById('root');
    const cards = makeCards(10);
    let calls = 0;
    runRecallStudy(box, { cards, studyMs: 35000, onDone: () => { calls++; } });
    const btn = box.querySelector('#rcHideNow');
    btn.click();
    btn.click();
    await new Promise((r) => setTimeout(r, 250));
    assert.equal(calls, 1, '连续点击只回调一次');
    assert.equal(box.querySelector('#rcStudy'), null);
    assert.ok(!box.innerHTML.includes(cards[3].back));
  } finally {
    globalThis.window = prevWin;
  }
});

test('G1-3: jsdom /r/ Recall 全链路——先学习后遮盖再作答、服务端判分、mode=recall 漏斗与分享文案', async () => {
  const id = 'rcflowtest1';
  const enDict = JSON.parse(read('public/i18n/en.json'));
  const cards = makeCards(10);
  const quizOrder = [3, 0, 7, 1, 9, 2, 8, 4, 6, 5]; // 与卡片顺序不同
  const questions = quizOrder.map((ci) => ({
    qid: 'q' + ci, q: cards[ci].front, options: [cards[ci].back, 'WrongA', 'WrongB', 'WrongC'], cat: 'general',
  }));
  assert.ok(questions.every((q) => !('correct_index' in q)), '下发题面无 correct_index');
  const marks = questions.map((q, i) => ({ qid: q.qid, ok: i < 8, pick: 0, ms: 900 }));
  const bm = { scope: 'set', mode: 'count', sufficient: false, sampleN: 4, groupSize: 5, rank: 2, better: 1, beaten: 3, topPercent: null, beatPercent: null, correct: 8 };

  const html = `<!doctype html><html lang="en"><body data-challenge-id="${id}"><div id="chRoot"></div></body></html>`;
  const events = [];
  const clipboard = [];
  const submittedBodies = [];
  const fetchCalls = [];
  const dom = new JSDOM(html, {
    url: `https://www.memoryduel.com/r/${id}`, pretendToBeVisual: true, runScripts: 'outside-only',
    beforeParse(window) {
      window.t = makeWindowT(enDict);
      window.alert = () => {};
      window.MD_FUNNEL_TRACK = (ev, props) => { events.push({ ev, props }); };
      Object.defineProperty(window.navigator, 'clipboard', {
        configurable: true, value: { writeText: async (s) => { clipboard.push(String(s)); } },
      });
    },
  });
  const w = dom.window;
  const saved = {};
  for (const k of ['window', 'document', 'navigator', 'location', 'localStorage', 'fetch']) saved[k] = globalThis[k];
  setGlobal('window', w); setGlobal('document', w.document); setGlobal('navigator', w.navigator);
  setGlobal('location', w.location); setGlobal('localStorage', w.localStorage);
  // 预置匿名会话，避免测试真请求 session
  w.localStorage.setItem('md_session', JSON.stringify({ pid: 'p-challenger', token: 'tok-c' }));
  setGlobal('fetch', async (url, opts = {}) => {
    const u = String(url);
    fetchCalls.push({ url: u, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null });
    if (u === `/api/md/challenge/${id}` && (opts.method || 'GET') === 'GET') {
      return { ok: true, json: async () => ({ data: {
        id, mode: 'recall', category: 'recall', study_ms: 35000,
        cards, questions, set_hash: 'recallhash', players: 1, results: [],
        creator: { name: 'Alice', score: 80, marks }, me: null, benchmark: null,
      } }) };
    }
    if (u === `/api/md/challenge/${id}/submit` && opts.method === 'POST') {
      submittedBodies.push(JSON.parse(opts.body));
      return { ok: true, json: async () => ({ data: {
        id, mode: 'recall', score: 82, total: 10, correct: 8, ms: 11000, marks,
        results: [{ pid: 'p-challenger', rank: 2, name: 'Me', correct: 8, score: 82 }],
        players: 2, benchmark: bm, versus: { outcome: 'win', my_score: 82, creator_score: 80 },
      } }) };
    }
    if (u.includes('/revenge') && opts.method === 'POST') {
      return { ok: true, json: async () => ({ data: { id: 'rcchild001', mode: 'recall' } }) };
    }
    throw new Error('unexpected fetch ' + u + ' ' + (opts.method || 'GET'));
  });

  try {
    await import(pathToFileURL(path.join(ROOT, 'public/js/challenge-report.mjs')).href + `?g13rc=${Date.now()}`);
    assert.ok(await until(() => w.document.querySelector('#chStart')), 'intro 渲染 #chStart');
    assert.match(w.document.querySelector('.ch-sub').textContent, /35s|35 seconds/, '首屏说明 35s 学习规则');
    assert.equal(events.filter((e) => e.ev === 'start_duel').length, 0, '未点击学习前无 start_duel');

    w.document.querySelector('#chStart').click();
    assert.ok(w.document.querySelector('#rcStudy'), '点击后进入闪卡学习界面');
    assert.equal(w.document.querySelectorAll('.rc-fcard').length, 10);
    assert.equal(events.filter((e) => e.ev === 'start_duel').length, 0, '学习阶段不计 start_duel，避免把学习中途退出算作开局');

    // 提前遮盖（真实玩家路径）
    w.document.querySelector('#rcHideNow').click();
    assert.ok(await until(() => w.document.querySelector('#rcQuizBanner')), '遮盖后进入答题并显示已遮盖横幅');
    assert.equal(w.document.querySelectorAll('.rc-fcard').length, 0, '答题时闪卡 DOM 已全部移除');
    assert.equal(w.document.querySelectorAll('.rc-back').length, 0, '闪卡背面专属元素不再存在');
    assert.equal(w.document.querySelector('.ch-q').textContent, questions[0].q, '第 1 题题面为打乱后的第 1 题');
    for (const ci of quizOrder.slice(1)) {
      assert.ok(!w.document.getElementById('chRoot').innerHTML.includes(cards[ci].front), '非当前题的闪卡正面不在 DOM 中');
    }
    assert.equal(events.filter((e) => e.ev === 'start_duel').length, 1, '遮盖进入答题才发 start_duel');
    const st = events.find((e) => e.ev === 'start_duel');
    assert.equal(st.props.mode, 'recall');
    assert.equal(st.props.entry, 'recall_study_done');

    for (let i = 1; i <= 10; i++) {
      assert.ok(await until(() => w.document.querySelectorAll('.ch-opt').length === 4), `第 ${i} 题渲染`);
      w.document.querySelector('.ch-opt').click(); // 第一选项即正确选项（服务端判分 mock 8 对）
    }
    assert.ok(await until(() => w.document.querySelector('#chPlatformRow')), '完局渲染战报与分享区');
    assert.equal(submittedBodies.length, 1);
    assert.equal(submittedBodies[0].answers.length, 10, '向服务端提交 10 题作答由服务端判分');

    const fin = events.find((e) => e.ev === 'finish_duel');
    assert.ok(fin && fin.props.mode === 'recall', 'finish_duel 携带 mode=recall 供完局率口径统计');
    assert.ok(typeof fin.props.study_ms === 'number' && fin.props.study_ms >= 0);
    assert.ok(w.document.getElementById('chBenchmark').textContent.includes('Beat'), '展示基准锚点');

    w.document.querySelector('#chCopy').click();
    assert.ok(await until(() => clipboard.length === 1), '复制战书邀请文案');
    assert.ok(clipboard[0].includes('Recall Duel') && clipboard[0].includes('/r/' + id), '文案含 Recall 标识与战书链接');
    assert.ok(await until(() => events.some((e) => e.ev === 'share')), '复制完成后发出 share 事件');
    const sh = events.filter((e) => e.ev === 'share');
    assert.ok(sh.some((e) => e.props.mode === 'recall'), 'share 事件带 mode=recall 供分享率口径统计');
    assert.ok(fetchCalls.every((c) => !c.url.includes('/api/md/session')), '已有会话时不重复建 session');
  } finally {
    for (const [k, v] of Object.entries(saved)) setGlobal(k, v);
  }
});

test('G1-3: /play/ mountRecallEntry 开关关闭保持隐藏，开启可点且调 createChallengeAndGo(mode=recall)', async () => {
  const dom = new JSDOM(`<!doctype html><html><body>
    <div class="card" id="playRecallCard" hidden><button id="playRecallStart">go</button></div>
  </body></html>`, { url: 'https://www.memoryduel.com/play/' });
  const w = dom.window;
  const prevWin = globalThis.window;
  globalThis.window = w;
  try {
    w.localStorage.setItem('md_recall_off', '1');
    assert.equal(mountRecallEntry(w.document, w), false);
    assert.equal(w.document.getElementById('playRecallCard').hidden, true, '关闭时卡片保持隐藏');

    w.localStorage.removeItem('md_recall_off');
    const got = [];
    w.MD_CHALLENGE = { createChallengeAndGo: async (opts) => { got.push(opts); return 'rc123'; } };
    assert.equal(mountRecallEntry(w.document, w), true);
    assert.equal(w.document.getElementById('playRecallCard').hidden, false);
    w.document.getElementById('playRecallStart').click();
    assert.ok(await until(() => got.length === 1), '点击调用创建函数');
    assert.deepEqual(got[0], { mode: 'recall', category: 'general', lang: 'en' });
  } finally {
    globalThis.window = prevWin;
  }
});

test('G1-3: createChallengeAndGo 对 recall 传 mode 且受开关拦截，普通战书请求体不变', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://www.memoryduel.com/play/' });
  const w = dom.window;
  const prev = { window: globalThis.window, document: globalThis.document, navigator: globalThis.navigator, location: globalThis.location, localStorage: globalThis.localStorage, fetch: globalThis.fetch };
  const bodies = [];
  try {
    globalThis.window = w; globalThis.document = w.document; globalThis.navigator = w.navigator;
    globalThis.location = w.location; globalThis.localStorage = w.localStorage;
    w.localStorage.setItem('md_session', JSON.stringify({ pid: 'p1', token: 't1' }));
    w.alert = () => {};
    globalThis.fetch = async (url, opts = {}) => {
      bodies.push(JSON.parse(opts.body || '{}'));
      return { ok: true, json: async () => ({ data: { id: 'newid123' } }) };
    };
    const mod = await import(pathToFileURL(path.join(ROOT, 'public/js/challenge-report.mjs')).href + `?g13cc=${Date.now()}`);

    await mod.createChallengeAndGo({ category: 'general', lang: 'en' });
    assert.deepEqual(bodies[0], { category: 'general', lang: 'en' }, '普通战书 body 无 mode 字段保持兼容');

    w.localStorage.setItem('md_recall_off', '1');
    const offRes = await mod.createChallengeAndGo({ mode: 'recall', category: 'general', lang: 'en' });
    assert.equal(offRes, null, '开关关闭时 recall 创建直接返回 null');
    assert.equal(bodies.length, 1, '开关关闭时不发网络请求');

    w.localStorage.removeItem('md_recall_off');
    await mod.createChallengeAndGo({ mode: 'recall', category: 'general', lang: 'en' });
    assert.deepEqual(bodies[1], { category: 'general', lang: 'en', mode: 'recall' }, '开启时透传 mode=recall');
  } finally {
    for (const [k, v] of Object.entries(prev)) setGlobal(k, v);
  }
});
