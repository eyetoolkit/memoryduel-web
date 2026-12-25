/**
 * G1-1 战书 2.0 复仇循环 · 前端契约 + jsdom 真实交互测试
 * ────────────────────────────────────────────────────────────────
 * 覆盖：
 *  1. 首页第二主 CTA（异步挑战直达）与 QW-2 / P1-13 既有契约兼容（ar-btn-gold=1、ar-friend-link 原位）
 *  2. /play/ 大厅主推异步战书卡 + 房码实时约战明确区分，不再埋底部虚线小按钮
 *  3. 六语 challenge.* 新键齐集、home_v3.cta_challenge / play.room_* 齐全，dictVersion 保持 94
 *  4. jsdom 实跑 /r/ 报告页：首屏零建会话 → 点「用这 10 题回敬 TA」→ 带鉴权调 /revenge →
 *     展示新链接 + 一键复制链接 + 一键复制回敬文案；点击首页挑战按钮直接发起战书
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const LANGS = ['en', 'zh', 'ja', 'es', 'fr', 'de'];
const NEW_CHALLENGE_KEYS = [
  'revenge_chip', 'revenge_title', 'revenge', 'revenge_sub', 'revenge_loading',
  'revenge_ready', 'copy_link', 'share_link', 'open_link', 'result_required',
  'share_invite', 'share_invite_reply', 'play_t', 'play_d', 'play_tag',
];

function setGlobal(name, value) {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}
async function waitFor(fn, ms = 2000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    const v = fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error('waitFor timeout');
}

test('首页：新增第二主 CTA 直达异步挑战，且不破坏 QW-2 与 P1-13 契约', () => {
  const home = read('index.html');
  assert.ok(home.includes('data-entry="home_hero_challenge"'), '缺首页挑战入口 data-entry');
  assert.ok(home.includes('data-challenge-create'), '首页挑战按钮缺 data-challenge-create');
  assert.ok(home.includes('data-i18n="home_v3.cta_challenge"'), '首页挑战按钮缺 i18n key');
  // P0-7：首页不再静态挂载 challenge-report.mjs，改挂 challenge-lazy 懒加载器（点击/带 challenge 参数才动态 import）
  assert.ok(!/<script[^>]+src=["']\/js\/challenge-report\.mjs/.test(home), '首页不得静态直载 challenge-report.mjs');
  assert.ok(home.includes('/js/challenge-lazy.mjs?v=1'), '首页未挂载 challenge-lazy 懒加载器');
  assert.ok(home.includes('analytics.js?v=ph0-2'), 'analytics.js 版本串应统一为 ph0-2');
  assert.ok(/<script src="\/i18n\/i18n\.js\?v=84" defer><\/script>/.test(home), 'i18n.js 应 defer 非阻塞加载');
  assert.ok(home.includes('dictVersion:94'), '首页 dictVersion 应为 94');
  // QW-2 / P1-13 回归锁
  const hero = home.slice(home.indexOf('ar-hero-grid'), home.indexOf('ar-stats'));
  assert.equal((hero.match(/class="btn ar-btn-gold"/g) || []).length, 1, 'hero 内 ar-btn-gold 仍应恰好 1 个');
  assert.ok(home.includes('class="ar-friend-link" href="/games/knowledge-duel/lobby/" data-stage="live"'), 'sitemap 真相源链接被改动');
  assert.ok(home.includes('id="startAiBtn"'), 'startAiBtn 丢失');
});

test('/play/：异步战书卡在主卡片区主推，房码约战明确标为同时在线', () => {
  const play = read('public/play/index.html');
  const cards = play.slice(play.indexOf('<div class="cards">'), play.indexOf('<p class="note"'));
  assert.ok(cards.includes('data-challenge-create'), '主卡片区内必须有发战书按钮（不再只埋底部）');
  assert.ok(cards.includes('data-entry="play_challenge"'), 'play 挑战卡入口标识丢失');
  assert.ok(play.includes('id="playChallengeCard"') && play.includes('challenge.play_t'), '缺挑战卡容器');
  assert.ok(play.includes('id="playFriend"') && play.includes('play.room_t') && play.includes('play.live_tag'), '房码实时卡未明确标注');
  assert.ok(play.includes('data-i18n="challenge.create"'), 'w3-4 契约 challenge.create 文本仍在');
  assert.ok(!play.includes('class="ch-cta"'), '底部虚线小按钮应已被主卡片取代');
  assert.ok(play.includes('/js/challenge-report.mjs?v=1') && play.includes('dictVersion:94'), '版本号契约保持');
});

test('六语 i18n：新键集完全一致，EN 兜底键在字典中均有定义，VERSION=94', () => {
  assert.equal(read('public/i18n/VERSION').trim(), '94');
  const en = JSON.parse(read('public/i18n/en.json'));
  for (const k of NEW_CHALLENGE_KEYS) assert.ok(en.challenge[k] && typeof en.challenge[k] === 'string', `en 缺 challenge.${k}`);
  for (const k of ['share_invite', 'share_invite_reply']) assert.ok(en.challenge[k].includes('{score}'), `${k} 应含 {score} 占位`);
  for (const lang of LANGS) {
    const d = JSON.parse(read(`public/i18n/${lang}.json`));
    for (const k of NEW_CHALLENGE_KEYS) assert.ok(typeof d.challenge[k] === 'string' && d.challenge[k].trim().length > 0, `${lang} 缺 challenge.${k}`);
    assert.ok(d.home_v3.cta_challenge && d.play.room_t && d.play.room_d && d.play.live_tag, `${lang} 缺首页/大厅新键`);
    assert.deepEqual(Object.keys(d.challenge).sort(), Object.keys(en.challenge).sort(), `${lang} challenge 键集不一致`);
  }
  // challenge-report.mjs EN 兜底表所有 challenge.* 键都在 en.json 中
  const src = read('public/js/challenge-report.mjs');
  const enBlock = src.slice(src.indexOf('const EN = {'), src.indexOf('};', src.indexOf('const EN = {')));
  const keys = [...enBlock.matchAll(/'(challenge\.[^']+)'\s*:/g)].map((m) => m[1].replace('challenge.', ''));
  for (const k of keys) assert.ok(en.challenge[k], `EN 兜底键 challenge.${k} 不在 en.json`);
});

test('jsdom 实跑报告页：首屏不建会话，一键回敬生成并复制带比分的链接', async () => {
  const q = Array.from({ length: 10 }, (_, i) => ({ qid: 'q' + i, q: 'Q' + i, options: ['A', 'B'], cat: 'general' }));
  const marks = q.map((x, i) => ({ qid: x.qid, ok: i < 9, pick: 0, ms: 800, answer: 0 }));
  const html = '<!doctype html><html><body data-challenge-id="src23456"><div id="chRoot"></div></body></html>';
  const dom = new JSDOM(html, { url: 'https://www.memoryduel.com/r/src23456', pretendToBeVisual: true });
  const calls = { session: 0, revenge: 0, revengeHeaders: null };
  const clipboard = [];

  dom.window.alert = () => {};
  dom.window.navigator.clipboard = { writeText: async (s) => { clipboard.push(String(s)); } };
  const stubFetch = async (url, opts = {}) => {
    const u = String(url);
    if (u === '/api/md/session') {
      calls.session++;
      return { ok: true, json: async () => ({ data: { pid: 'pB-player-1', token: 'tokB123' } }) };
    }
    if (u === '/api/md/challenge/src23456/revenge' && opts.method === 'POST') {
      calls.revenge++;
      calls.revengeHeaders = opts.headers || {};
      return { ok: true, json: async () => ({ data: { id: 'rev98765', revengeOf: 'src23456', reused: calls.revenge > 1, score: 95, total: 10, expires_at: Date.now() + 3600000 } }) };
    }
    if (u === '/api/md/challenge/src23456' && (opts.method || 'GET') === 'GET') {
      return {
        ok: true,
        json: async () => ({
          data: {
            id: 'src23456', questions: q, players: 2, results: [],
            creator: { name: 'PlayerA', score: 88, correct: 8, total: 10, ms: 12000, marks: marks.map((m) => ({ ...m, ok: m.qid !== 'q8' })) },
            me: { score: 95, correct: 9, total: 10, ms: 9000, marks },
            status: 'answered',
          },
        }),
      };
    }
    throw new Error('unexpected fetch: ' + u);
  };

  setGlobal('window', dom.window);
  setGlobal('document', dom.window.document);
  setGlobal('navigator', dom.window.navigator);
  setGlobal('location', dom.window.location);
  setGlobal('localStorage', dom.window.localStorage);
  setGlobal('alert', () => {});
  setGlobal('fetch', stubFetch);

  await import(pathToFileURL(path.join(ROOT, 'public/js/challenge-report.mjs')).href + '?g11=report');
  await waitFor(() => dom.window.document.querySelector('#chRevenge'));
  assert.equal(calls.session, 0, '首屏渲染战报不得创建会话');
  assert.ok(dom.window.document.body.textContent.includes('95'), '渲染本人比分');

  dom.window.document.querySelector('#chRevenge').click();
  await waitFor(() => {
    const out = dom.window.document.querySelector('#chRevOut');
    return out && !out.hidden && out.querySelector('#chRevCopy');
  });
  assert.equal(calls.session, 1, '点击回敬时按需创建一次会话');
  assert.equal(calls.revenge, 1, '调用了一次 /revenge 接口');
  assert.equal(calls.revengeHeaders['X-Player-ID'], 'pB-player-1');
  assert.equal(calls.revengeHeaders['X-Player-Token'], 'tokB123');
  const linkVal = dom.window.document.querySelector('#chRevUrl').value;
  assert.equal(linkVal, 'https://www.memoryduel.com/r/rev98765', '输入框显示新回敬链接');

  dom.window.document.querySelector('#chRevCopy').click();
  await waitFor(() => clipboard.length >= 1);
  assert.equal(clipboard[0], 'https://www.memoryduel.com/r/rev98765', '复制的是新回敬链接');

  dom.window.document.querySelector('#chRevText').click();
  await waitFor(() => clipboard.length >= 2);
  assert.ok(clipboard[1].includes('95') && clipboard[1].includes('/r/rev98765'), '回敬文案带本人比分与新链接');

  // 重复点击幂等：服务端 reused 复用同一链接，UI 仍稳定
  dom.window.document.querySelector('#chRevenge').click();
  await waitFor(() => calls.revenge === 2 && !dom.window.document.querySelector('#chRevenge').disabled);
  assert.equal(dom.window.document.querySelector('#chRevUrl').value, 'https://www.memoryduel.com/r/rev98765');
});

test('jsdom 实跑首页入口：点击挑战按钮直接发起战书并跳转 /r/<newId>（不进实时房码大厅）', async () => {
  const vc = new VirtualConsole(); // 吞掉 jsdom 预期的页面跳转日志，断言 fetch 与状态即可
  vc.on('jsdomError', () => {});
  const dom = new JSDOM('<!doctype html><html><body><button type="button" data-challenge-create data-entry="home_hero_challenge">Challenge</button></body></html>', {
    url: 'https://www.memoryduel.com/',
    pretendToBeVisual: true,
    virtualConsole: vc,
  });
  let created = 0;
  dom.window.alert = () => {};
  const stubFetch = async (url, opts = {}) => {
    const u = String(url);
    if (u === '/api/md/session') return { ok: true, json: async () => ({ data: { pid: 'pHome1', token: 'tokHome' } }) };
    if (u === '/api/md/challenge' && opts.method === 'POST') {
      created++;
      return { ok: true, json: async () => ({ data: { id: 'home23456', total: 10 } }) };
    }
    throw new Error('unexpected fetch: ' + u);
  };
  setGlobal('window', dom.window);
  setGlobal('document', dom.window.document);
  setGlobal('navigator', dom.window.navigator);
  setGlobal('location', dom.window.location);
  setGlobal('localStorage', dom.window.localStorage);
  setGlobal('alert', () => {});
  setGlobal('fetch', stubFetch);

  await import(pathToFileURL(path.join(ROOT, 'public/js/challenge-report.mjs')).href + '?g11=home');
  dom.window.document.querySelector('[data-challenge-create]').click();
  await waitFor(() => created === 1);
  assert.equal(created, 1, '首页点击直接创建异步战书');
});

test('P0-7 首页战书懒加载行为：无挑战不加载、点击才动态 import 并单次发战书、连点不双发', async () => {
  const vc = new VirtualConsole();
  vc.on('jsdomError', () => {});
  const dom = new JSDOM('<!doctype html><html><body class="home-arena"><button type="button" data-challenge-create data-entry="home_hero_challenge" data-category="science">Challenge</button></body></html>', {
    url: 'https://www.memoryduel.com/', pretendToBeVisual: true, virtualConsole: vc,
  });
  let created = 0, sessions = 0;
  const stubFetch = async (url, opts = {}) => {
    const u = String(url);
    if (u === '/api/md/session') { sessions++; return { ok: true, json: async () => ({ data: { pid: 'pLazy1', token: 'tokLazy' } }) }; }
    if (u === '/api/md/challenge' && opts.method === 'POST') { created++; return { ok: true, json: async () => ({ data: { id: 'lazy23456', total: 10 } }) }; }
    throw new Error('unexpected fetch: ' + u);
  };
  setGlobal('window', dom.window);
  setGlobal('document', dom.window.document);
  setGlobal('navigator', dom.window.navigator);
  setGlobal('location', dom.window.location);
  setGlobal('localStorage', dom.window.localStorage);
  setGlobal('alert', () => {});
  setGlobal('fetch', stubFetch);

  const { mountChallengeLazy } = await import(pathToFileURL(path.join(ROOT, 'public/js/challenge-lazy.mjs')).href + '?g11=lazy-mod');
  let importCalls = 0;
  const importFn = () => {
    importCalls++;
    return import(pathToFileURL(path.join(ROOT, 'public/js/challenge-report.mjs')).href + '?g11=lazy-real');
  };
  mountChallengeLazy({ win: dom.window, doc: dom.window.document, importFn });
  assert.equal(importCalls, 0, '无挑战首屏不得 import challenge-report.mjs');
  assert.equal(created, 0, '首屏零建战书');
  assert.equal(dom.window.MD_CHALLENGE, undefined, '模块未加载时 window.MD_CHALLENGE 不存在');

  const btn = dom.window.document.querySelector('[data-challenge-create]');
  btn.click();
  btn.click();
  await waitFor(() => created === 1);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(importCalls, 1, '首次点击只动态 import 一次');
  assert.equal(sessions, 1, '按需建一次匿名会话');
  assert.equal(created, 1, '连点与委托+原生双绑定不得造成双 POST');

  btn.click();
  await waitFor(() => created === 2);
  assert.equal(importCalls, 1, '模块加载后后续点击复用缓存不再 import');
});

test('P0-7 带 challenge 参数访问首页时无需点击即动态 import 模块', async () => {
  const dom = new JSDOM('<!doctype html><html><body><button data-challenge-create>Challenge</button></body></html>', {
    url: 'https://www.memoryduel.com/?challenge=abc', pretendToBeVisual: true,
  });
  const { mountChallengeLazy } = await import(pathToFileURL(path.join(ROOT, 'public/js/challenge-lazy.mjs')).href + '?g11=lazy-param');
  let called = 0;
  mountChallengeLazy({ win: dom.window, doc: dom.window.document, importFn: async () => { called++; return {}; } });
  await waitFor(() => called === 1);
  assert.equal(called, 1);
});
