/**
 * G1-2 后半段 · session_id 跨页贯通漏斗 + 多平台差异化分享文案 · 单测
 * 验证：
 *  1. sessionStorage 标签页会话 ID 跨页共享、新标签页隔离、storage 异常降级
 *  2. computeSessionFunnel 严格按时间顺序串联 visit → start_duel → finish_duel → share
 *  3. 4 平台文案格式/长度/百分位诚实性六语全矩阵
 *  4. jsdom 真实跑 /r/ 与 /daily/ 整局，产出真实 funnel-track 事件，同 session_id 全链路 + 4 平台文案可绑定复制
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

import { benchmarkLine, MIN_SAMPLE } from '../public/js/share-benchmark.mjs';
import { platformCopy, platformButtonsHtml, bindPlatformButtons, PLATFORMS } from '../public/js/share-platform-copy.mjs';

const WEEKLY = await import(pathToFileURL(path.join(ROOT, 'scripts/funnel-weekly.mjs')).href);

const FT_SRC = read('public/js/funnel-track.mjs').replace(/^export\s+/gm, '');
const HF_SRC = read('public/js/home-funnel.mjs');
const LANGS = ['en', 'zh', 'ja', 'es', 'fr', 'de'];

function makeBm(over) {
  return Object.assign({
    scope: 'set', mode: 'count', sufficient: false, sampleN: 5, groupSize: 6,
    rank: 3, better: 2, beaten: 3, topPercent: null, beatPercent: null, correct: 7, streak: 2,
  }, over);
}

function setGlobal(k, v) {
  Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: v });
}
function until(fn, timeout = 3000, step = 10) {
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
    for (const part of key.split('.')) { cur = cur && cur[part]; }
    let s = typeof cur === 'string' ? cur : key;
    if (vars) for (const k of Object.keys(vars)) s = s.split('{' + k + '}').join(String(vars[k]));
    return s;
  };
}
function beaconCollector(win) {
  const beacons = [];
  win.Blob = class { constructor(parts) { this.text = parts.join(''); } };
  win.navigator.sendBeacon = (url, blob) => { beacons.push({ url, body: JSON.parse(blob.text) }); return true; };
  return beacons;
}
function toD1Rows(beacons) {
  const out = [];
  for (const b of beacons) {
    for (const e of b.body.events || []) {
      out.push({
        event: e.event, session_id: e.sessionId, timestamp: e.timestamp,
        props_json: JSON.stringify(e.props || {}),
      });
    }
  }
  return out;
}

test('G1-2P2: session_id 存 sessionStorage 跨页贯通、新标签页隔离、storage 异常降级', () => {
  // 页面 1：首页 home-funnel.mjs 发 visit + 点击 data-track CTA 发 start_duel
  const dom1 = new JSDOM('<!doctype html><html lang="zh"><body><button id="cta" data-track="start_duel" data-entry="home_hero_ai" data-mode="ai"></button></body></html>', {
    url: 'https://www.memoryduel.com/?utm_source=reddit&utm_medium=social', runScripts: 'outside-only',
  });
  const b1 = beaconCollector(dom1.window);
  dom1.window.eval(FT_SRC);
  dom1.window.eval(HF_SRC);
  dom1.window.document.getElementById('cta').click();
  dom1.window.MD_FUNNEL_TRACK('share', { surface: 'home', type: 'cta_share' });

  const ev1 = b1.flatMap((b) => b.body.events);
  assert.equal(ev1.length, 3, 'visit + start_duel + share 共 3 条');
  const sid = ev1[0].sessionId;
  assert.match(sid, /^[A-Za-z0-9_-]{10,64}$/, 'sessionId 为非空字符串 ID');
  for (const e of ev1) assert.equal(e.sessionId, sid, '同页三个事件同一 sessionId');
  assert.equal(dom1.window.sessionStorage.getItem('md_funnel_sid_v1'), sid);
  assert.equal(ev1[1].props.utm_source, 'reddit', 'UTM 归因保留');
  assert.equal(typeof dom1.window.MD_FUNNEL_SID.get(), 'string');

  // 页面 2：模拟同标签页跳转到 /daily/（真实浏览器携带 sessionStorage，这里显式拷贝 storage 项）
  const dom2 = new JSDOM('<!doctype html><html lang="zh"><body></body></html>', {
    url: 'https://www.memoryduel.com/daily/', runScripts: 'outside-only',
  });
  for (let i = 0; i < dom1.window.sessionStorage.length; i++) {
    const k = dom1.window.sessionStorage.key(i);
    dom2.window.sessionStorage.setItem(k, dom1.window.sessionStorage.getItem(k));
  }
  const b2 = beaconCollector(dom2.window);
  dom2.window.eval(FT_SRC);
  dom2.window.MD_FUNNEL_TRACK('start_duel', { surface: 'daily', mode: 'daily' });
  dom2.window.MD_FUNNEL_TRACK('finish_duel', { surface: 'daily', mode: 'daily' });
  const ev2 = b2.flatMap((b) => b.body.events);
  for (const e of ev2) assert.equal(e.sessionId, sid, '跨页面后 finish_duel 仍复用同一 session_id');

  // 页面 3：新标签页（全新 sessionStorage）→ 不同 session_id
  const dom3 = new JSDOM('<!doctype html><html lang="en"><body></body></html>', {
    url: 'https://www.memoryduel.com/', runScripts: 'outside-only',
  });
  const b3 = beaconCollector(dom3.window);
  dom3.window.eval(HF_SRC);
  assert.notEqual(b3[0].body.events[0].sessionId, sid, '新标签页 session_id 不同');

  // storage 禁用（getItem/setItem 抛错）时降级内存且两次一致、不抛异常
  const dom4 = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://www.memoryduel.com/', runScripts: 'outside-only' });
  const b4 = beaconCollector(dom4.window);
  Object.defineProperty(dom4.window, 'sessionStorage', {
    configurable: true,
    get() { throw new Error('SecurityError'); },
  });
  dom4.window.eval(FT_SRC);
  dom4.window.MD_FUNNEL_TRACK('start_duel', {});
  dom4.window.MD_FUNNEL_TRACK('finish_duel', {});
  const ev4 = b4.flatMap((b) => b.body.events);
  assert.equal(ev4.length, 2);
  assert.ok(ev4[0].sessionId && ev4[0].sessionId === ev4[1].sessionId, 'storage 禁用时页面内仍保持一致');
});

test('G1-2P2: computeSessionFunnel 严格按时间顺序与 NULL 兼容', () => {
  const rows = [
    // S1：完整四段链
    { event: 'visit', session_id: 's_one_123456', timestamp: '2026-12-24T00:00:01Z', props_json: '{"surface":"challenge"}' },
    { event: 'start_duel', session_id: 's_one_123456', timestamp: '2026-12-24T00:00:03Z', props_json: '{"surface":"challenge"}' },
    { event: 'finish_duel', session_id: 's_one_123456', timestamp: '2026-12-24T00:00:10Z', props_json: '{"surface":"challenge"}' },
    { event: 'share', session_id: 's_one_123456', timestamp: '2026-12-24T00:00:12Z', props_json: '{"surface":"challenge"}' },
    // S2：finish 早于 start（乱序），不算顺序转化，且没有 visit/share
    { event: 'finish_duel', session_id: 's_two_234567', timestamp: '2026-12-24T00:01:01Z', props_json: '{"surface":"daily"}' },
    { event: 'start_duel', session_id: 's_two_234567', timestamp: '2026-12-24T00:01:05Z', props_json: '{"surface":"daily"}' },
    // S3：孤儿完局（有 finish 无 start）
    { event: 'finish_duel', session_id: 's_thre_345678', timestamp: '2026-12-24T00:02:00Z', props_json: '{"surface":"train"}' },
    // 历史 NULL session_id 行：不计入独立会话，计入 coverage 分母
    { event: 'finish_duel', session_id: null, timestamp: '2026-12-24T00:03:00Z', props_json: '{"surface":"daily"}' },
    { event: 'search', session_id: 's_othr_456789', timestamp: '2026-12-24T00:04:00Z', props_json: '{}' },
  ];
  const f = WEEKLY.computeSessionFunnel(rows);
  assert.equal(f.sessions_total, 3);
  assert.deepEqual(f.presence, { visit: 1, start_duel: 2, finish_duel: 3, share: 1 });
  assert.equal(f.ordered_pairs.visit_to_start, 1);
  assert.equal(f.ordered_pairs.start_to_finish, 1, 'S1 顺序满足；S2 finish 在 start 前不算');
  assert.equal(f.ordered_pairs.finish_to_share, 1);
  assert.equal(f.full_chain, 1);
  assert.equal(f.orphan_finish_sessions, 1, '只有 S3 是孤儿完局');
  assert.equal(f.coverage.core_rows, 8, 'search 不计入核心漏斗行');
  assert.equal(f.coverage.with_session_id, 7);
  assert.equal(f.bySurface.challenge.start_to_finish, 1);
});

test('G1-2P2: 4 平台文案六语 × 三档样本 × 两表面：格式差异、X≤280 无星号、非分位零 %', () => {
  const bms = [
    { name: 'percent', bm: makeBm({ mode: 'percent', sufficient: true, sampleN: 100, groupSize: 101, rank: 6, beaten: 95, topPercent: 6, beatPercent: 94 }), pct: true },
    { name: 'count', bm: makeBm({ sampleN: 5, beaten: 3, rank: 3 }), pct: false },
    { name: 'none', bm: makeBm({ mode: 'none', sampleN: 0, groupSize: 1, rank: null, beaten: null, correct: null }), pct: false },
  ];
  const marks = Array.from({ length: 10 }, (_, i) => ({ ok: i < 6, pick: i === 9 ? -1 : 0 }));

  for (const lang of LANGS) {
    for (const surface of ['challenge', 'daily']) {
      for (const { bm, pct } of bms) {
        const outs = {};
        for (const pf of PLATFORMS) {
          const baseUrl = surface === 'challenge' ? 'https://www.memoryduel.com/r/abc123xyz' : 'https://www.memoryduel.com/daily/';
          const text = platformCopy(pf, {
            surface, lang, score: 125, total: 10, correct: 6, streak: 3, dayNo: 358,
            marks, benchmark: bm, baseUrl,
          });
          outs[pf] = text;
          assert.ok(text.includes(`utm_source=${pf}`), `${lang}/${pf} 带渠道 utm_source`);
          const lines = text.split('\n');
          assert.ok(lines[lines.length - 1].startsWith('https://www.memoryduel.com/'), `${lang}/${pf} 末行是链接`);
          const bmText = benchmarkLine(bm, { lang });
          assert.ok(text.includes(bmText), `${lang}/${pf} 含诚实基准行：${bmText}`);
          assert.ok(gridHasEmoji(text), `${lang}/${pf} 含 emoji 方阵`);
          if (!pct) assert.ok(!text.includes('%'), `${lang}/${pf} 非分位模式全篇零 %：${text}`);

          if (pf === 'x') {
            assert.ok(!text.includes('*'), `X 文案绝不含 Markdown 星号：${text}`);
            assert.ok(text.length <= 280, `X 文案不超过 280 字符（实际 ${text.length}）：${text}`);
          } else if (pf === 'whatsapp') {
            assert.ok(text.includes('*'), 'WhatsApp 用单星加粗');
            assert.ok(!text.includes('**'), `WhatsApp 绝不用双星：${text}`);
          } else if (pf === 'discord') {
            assert.ok(text.includes('**'), 'Discord 用 Markdown **加粗**');
          } else if (pf === 'wechat') {
            assert.ok(!text.includes('*'), `微信纯文本无星号：${text}`);
          }
          if (pct) assert.ok(text.includes('%'), `${lang}/${pf} 分位模式确实包含 Top 百分比`);
        }
        assert.equal(new Set(Object.values(outs)).size, 4, `${lang}/${surface} 四个平台文案互不相同`);
      }
    }
  }
});

function gridHasEmoji(text) {
  return text.includes('🟩') || text.includes('🟥');
}

test('G1-2P2 jsdom /r/ 整局：真实 funnel-track 产生同 session_id 的 visit→start→finish→4 平台 share，full_chain=1', async () => {
  const id = 'g12p2flow01';
  const enDict = JSON.parse(read('public/i18n/en.json'));
  const q = Array.from({ length: 10 }, (_, i) => ({ qid: 'q' + i, q: 'Question ' + i + '?', options: ['A', 'B', 'C', 'D'] }));
  const marks = q.map((x, i) => ({ qid: x.qid, ok: i < 7, pick: 0, ms: 1200 }));
  const bm = makeBm({ scope: 'set', sampleN: 4, beaten: 3, rank: 2, correct: 7 });
  const html = `<!doctype html><html lang="en"><body data-challenge-id="${id}"><div id="chRoot"></div></body></html>`;
  const beacons = [];
  const clipboard = [];

  const dom = new JSDOM(html, {
    url: `https://www.memoryduel.com/r/${id}`, pretendToBeVisual: true, runScripts: 'outside-only',
    beforeParse(window) {
      window.scrollTo = () => {};
      window.t = makeWindowT(enDict);
      window.alert = () => {};
      window.Blob = class { constructor(parts) { this.text = parts.join(''); } };
      window.navigator.sendBeacon = (url, blob) => { beacons.push({ url, body: JSON.parse(blob.text) }); return true; };
      Object.defineProperty(window.navigator, 'clipboard', {
        configurable: true,
        value: { writeText: async (s) => { clipboard.push(String(s)); } },
      });
      // 在脚本执行前注入真实 funnel-track（非 mock，产出真实 session_id）
      window.eval(FT_SRC);
    },
  });
  const w = dom.window;
  setGlobal('window', w); setGlobal('document', w.document); setGlobal('navigator', w.navigator);
  setGlobal('location', w.location); setGlobal('localStorage', w.localStorage); setGlobal('alert', () => {});
  setGlobal('fetch', async (url, opts = {}) => {
    const u = String(url);
    if (u.includes('/track')) return { ok: true, json: async () => ({ ok: true, count: 1 }) };
    if (u === '/api/md/session') return { ok: true, json: async () => ({ data: { pid: 'p-self', token: 'tok' } }) };
    if (u === `/api/md/challenge/${id}` && (opts.method || 'GET') === 'GET') {
      return { ok: true, json: async () => ({ data: { id, questions: q, players: 5, results: [], benchmark: null, creator: { name: 'C', score: 80, marks }, me: null } }) };
    }
    if (u === `/api/md/challenge/${id}/submit` && opts.method === 'POST') {
      return { ok: true, json: async () => ({ data: { id, score: 70, total: 10, correct: 7, ms: 12000, marks, results: [], players: 5, benchmark: bm } }) };
    }
    throw new Error('unexpected fetch ' + u);
  });

  try {
    await import(pathToFileURL(path.join(ROOT, 'public/js/challenge-report.mjs')).href + `?g12p2=${Date.now()}`);
    assert.ok(await until(() => w.document.querySelector('#chStart')), 'intro 渲染 #chStart');
    const visitBeacons = beacons.filter((b) => b.body.events[0].event === 'visit');
    assert.equal(visitBeacons.length, 1, '/r/ 首屏恰好 1 条 visit');
    const sid = visitBeacons[0].body.events[0].sessionId;
    assert.ok(sid);

    w.document.querySelector('#chStart').click();
    for (let i = 1; i <= 10; i++) {
      assert.ok(await until(() => w.document.querySelectorAll('.ch-opt').length === 4), `第 ${i} 题渲染`);
      w.document.querySelector('.ch-opt').click();
    }
    assert.ok(await until(() => w.document.querySelector('#chPlatformRow')), '战报页渲染 #chPlatformRow');
    assert.ok(await until(() => w.document.querySelector('#chBenchmark')), '#chBenchmark 渲染');

    // 标准复制文案保持 3 行契约不变
    w.document.querySelector('#chCopy').click();
    assert.ok(await until(() => clipboard.length === 1), '标准复制成功');

    // 点击 4 个平台按钮
    const pfBtns = [...w.document.querySelectorAll('#chPlatformRow [data-platform]')];
    assert.equal(pfBtns.length, 4);
    for (const btn of pfBtns) btn.click();
    assert.ok(await until(() => clipboard.length === 5), '4 个平台文案均复制');
    for (let i = 0; i < 4; i++) {
      const pf = PLATFORMS[i];
      const txt = clipboard[i + 1];
      assert.ok(txt.includes(`utm_source=${pf}`), `第 ${i} 个复制文本对应该平台 utm`);
      assert.ok(txt.includes(benchmarkLine(bm, { lang: 'en' })), '平台文案带小样本计数锚点');
      assert.ok(!txt.includes('%'), '小样本平台文案无 %');
    }

    await new Promise((r) => setTimeout(r, 30)); // 等所有异步 click handler 完成 track
    const rows = toD1Rows(beacons);
    const f = WEEKLY.computeSessionFunnel(rows);
    assert.equal(f.orphan_finish_sessions, 0);
    assert.equal(f.full_chain, 1, 'visit → start_duel → finish_duel → share 在同一 session_id 全链路达成');
    for (const r of rows) if (['visit', 'start_duel', 'finish_duel', 'share'].includes(r.event)) {
      assert.equal(r.session_id, sid, `事件 ${r.event} 使用同一 session_id`);
    }
    const shareRows = rows.filter((r) => r.event === 'share' && JSON.parse(r.props_json).type === 'platform_copy');
    assert.equal(shareRows.length, 4, '4 个平台分享埋点各一条且带 platform 维度');
  } finally {
    dom.window.close();
  }
});

test('G1-2P2 jsdom /daily/ 整局：start_duel 补齐 + 同 session_id 四段贯通 + 平台按钮上下文与复制', async () => {
  const HTML = read('public/daily/index.html');
  assert.ok(HTML.includes("bindPlatformButtons(document.getElementById('kdPlatformRow')"), 'daily 内联 module 绑定平台按钮');

  const blocks = [...HTML.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const main = blocks.filter((s) => s.includes('function boot()') && s.includes('kdaily/submit')).join('\n');
  const stripped = HTML.replace(/<script(?:\s[^>]*)?>[\s\S]*?<\/script>/g, '') + `<script>${main}</script>`;

  const QUESTIONS = Array.from({ length: 10 }, (_, i) => ({
    qid: `q${i + 1}`, cat: 'science', q: `Q${i + 1}?`, options: ['A', 'B', 'C', 'D'], answer: 0, explain: 'e',
  }));
  const bm = makeBm({ scope: 'daily', sampleN: 6, beaten: 4, rank: 3 });
  const SUBMIT = {
    score: 420, correct: 7, ms: 30000,
    marks: QUESTIONS.map((_, i) => ({ pick: 0, answer: 0, ok: i < 7 })),
    streak: 2, players: 7, rank: 3, coins: 0, top: [], replayed: false, benchmark: bm,
  };
  const TODAY = {
    date: '2026-12-24', questions: QUESTIONS, windowMs: 15000, streak: 2, players: 7, rank: null, top: [], benchmark: null,
  };

  const beacons = [];
  const clipboard = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', () => {});
  const dom = new JSDOM(stripped, {
    runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://www.memoryduel.com/daily/?utm_source=unit',
    virtualConsole: vc,
    beforeParse(window) {
      window.scrollTo = () => {};
      window.Blob = class { constructor(parts) { this.text = parts.join(''); } };
      window.navigator.sendBeacon = (url, blob) => { beacons.push({ url, body: JSON.parse(blob.text) }); return true; };
      Object.defineProperty(window.navigator, 'clipboard', {
        configurable: true,
        value: { writeText: async (s) => { clipboard.push(String(s)); } },
      });
      window.fetch = async (url) => {
        const u = String(url);
        let data;
        if (u.includes('/api/md/session')) data = { pid: 'p-d', token: 'tok' };
        else if (u.includes('/api/md/kdaily/today')) data = TODAY;
        else if (u.includes('/api/md/kdaily/submit')) data = SUBMIT;
        else throw new Error('unexpected fetch ' + u);
        return { ok: true, status: 200, json: async () => ({ ok: true, data }) };
      };
      // 注入真实 funnel-track（module 级，不读尚未解析的 documentElement）
      window.eval(FT_SRC);
      const realST = window.setTimeout.bind(window);
      window.setTimeout = (fn, ms, ...a) => realST(fn, ms >= 200 ? 5 : ms, ...a);
    },
  });
  const w = dom.window;
  // DOM 解析完成后注入真实 home-funnel 发射 visit（用户点 Start 之前，模拟线上模块先执行）
  w.eval(HF_SRC);
  setGlobal('window', w); setGlobal('document', w.document); setGlobal('navigator', w.navigator);
  const $ = (id) => w.document.getElementById(id);
  try {
    assert.ok(await until(() => $('kdNo')?.textContent === '#358', 4000, 15), 'daily boot 完成');
    $('kdStart').click();
    for (let i = 0; i < 10; i++) {
      assert.ok(await until(() => $('viewPlay').hidden === false && $('kdIdx').textContent === String(i + 1) && $('kdOpts').children.length === 4, 4000, 10), `第 ${i + 1} 题`);
      $('kdOpts').children[0].click();
    }
    assert.ok(await until(() => $('viewResult').hidden === false && !$('kdCard').disabled), '交卷完成');

    // 绑定生产导出的同一套 binding（内联 module 在 jsdom 不执行，这里用同一函数与生产 ctx/copy hook 驱动）
    const { bindPlatformButtons: bindFn } = await import(pathToFileURL(path.join(ROOT, 'public/js/share-platform-copy.mjs')).href);
    // 注意测试模块作用域 window 需指向当前 w，保证 benchmarkLine 读到相同 window
    const bound = bindFn($('kdPlatformRow'), () => w.__kdPlatformData(), {
      copy: (text) => new Promise((resolve) => w.__kdCopyText(text, () => resolve(true))),
      onTrack: (pf, ok) => {
        if (ok && typeof w.MD_FUNNEL_TRACK === 'function') w.MD_FUNNEL_TRACK('share', { surface: 'daily', type: 'platform_copy', platform: pf });
      },
    });
    assert.equal(bound, 4, '绑定 4 个平台按钮');
    w.document.querySelector('#kdPlatformRow [data-platform="discord"]').click();
    assert.ok(await until(() => clipboard.length >= 1), '平台按钮复制文本');
    assert.ok(clipboard[0].includes('**') && clipboard[0].includes('utm_source=discord'));
    assert.ok(clipboard[0].includes(benchmarkLine(bm, { lang: 'en' })));

    await new Promise((r) => setTimeout(r, 30));
    const rows = toD1Rows(beacons);
    const f = WEEKLY.computeSessionFunnel(rows);
    assert.equal(f.orphan_finish_sessions, 0, 'daily 补齐 start_duel 后无孤儿完局');
    assert.equal(f.full_chain, 1, '/daily/ 同一 session_id 完成 visit→start→finish→share');
    assert.ok(f.presence.visit >= 1 && f.presence.start_duel >= 1 && f.presence.finish_duel >= 1 && f.presence.share >= 1);
  } finally {
    dom.window.close();
  }
});

test('G1-2P2 契约：train/battle 补齐开局与 visit、i18n 六语键集一致且 VERSION=94、按钮 HTML 安全', () => {
  const train = read('public/train.html');
  assert.ok(train.includes('/js/home-funnel.mjs?v=2'), 'train 加载 home-funnel 发 visit');
  const trainAi = read('src/train/ai.ts');
  assert.ok(/MD_FUNNEL_TRACK\('start_duel'/.test(trainAi), 'train 开局发 start_duel');
  assert.ok(/MD_FUNNEL_TRACK\('finish_duel'/.test(trainAi), 'train 完局发 finish_duel');
  assert.ok(read('battle.html').includes('/js/home-funnel.mjs?v=2'), 'battle.html 加载 home-funnel');
  assert.ok(read('src/pages/battle.ts').includes("'start_duel'"), 'battle.ts 发 start_duel');

  const sets = LANGS.map((l) => Object.keys(JSON.parse(read(`public/i18n/${l}.json`)).challenge).sort().join(','));
  for (const s of sets) assert.equal(s, sets[0], '六语 challenge 键集完全一致');
  assert.ok(sets[0].includes('pf_label') && sets[0].includes('pf_wechat'));
  assert.equal(read('public/i18n/VERSION').trim(), '94');
  assert.ok(read('index.html').includes('dictVersion:94'));

  const h = platformButtonsHtml({ wechatLabel: '<b>W</b>' });
  assert.ok(!h.includes('<b>W</b>') && h.includes('&lt;b&gt;'), '按钮标签 HTML 转义');
  assert.equal((h.match(/data-platform=/g) || []).length, 4);
  void platformButtonsHtml; void MIN_SAMPLE;
});
