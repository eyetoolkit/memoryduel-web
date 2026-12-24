/**
 * G1-2 前半段：分享卡与文案「基准锚点」（Top Y% / 超过 N 人 / 小样本诚实降级）
 * ────────────────────────────────────────────────────────────────
 * 铁律验收：
 *  1. 纯函数覆盖样本 0 / 5 / 29 / 30 / 100 与六语（en/zh/ja/es/fr/de）：
 *     样本 <30（0 与 5 与 29）绝不出现百分位（无 '%'、无 'Top'），badge 为 null；
 *     样本 >=30 且服务端 mode='percent' 才出 Top Y% 与 TOP 徽章。
 *  2. 前端二次硬校验：伪造 mode='percent' 但 sampleN=5、sufficient=false、topPercent=null
 *     一律降级，不出假百分位；完全同分同 ms 并列由服务端 beaten 字段原样传递不夸大。
 *  3. 六语 i18n challenge.bm_* 与 BENCHMARK_FALLBACK 逐字一致、六语键集一致、dictVersion/VERSION=94。
 *  4. jsdom 实跑 /r/ 战报页（N=0/5/100）：页面 #chBenchmark、分享文本、PNG 卡 metaLines[0]/badge 三处一致。
 *  5. jsdom 实跑 /daily/ 主脚本（N=100 与 N=5）：#kdBmLine、复制文案、PNG 分享卡均带真实锚点且无编造分位。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';
import {
  benchmarkLine, benchmarkCardLine, benchmarkBadge,
  BENCHMARK_FALLBACK, MIN_SAMPLE,
} from '../public/js/share-benchmark.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const LANGS = ['en', 'zh', 'ja', 'es', 'fr', 'de'];
const BM_JSON_MAP = {
  bm_top_set: 'top_set', bm_top_day: 'top_day',
  bm_card_set: 'card_set', bm_card_day: 'card_day',
  bm_count_set: 'count_set', bm_count_day: 'count_day',
  bm_none: 'none', bm_streak: 'streak',
};

const NO_PERCENT = (s) => {
  assert.ok(typeof s === 'string' && s.trim().length > 0, '文案非空');
  assert.ok(!s.includes('%'), `非分位文案不得含 %: ${s}`);
  assert.ok(!/top/i.test(s), `非分位文案不得含 Top: ${s}`);
};

function makeBm({ scope = 'set', sampleN = 5, beaten = 4, rank = 2, topPercent = null, beatPercent = null, mode, sufficient, streak = 3, correct = 8, total = 10 }) {
  const m = mode || (sampleN === 0 ? 'none' : sampleN >= 30 ? 'percent' : 'count');
  const suf = sufficient !== undefined ? sufficient : sampleN >= 30;
  return {
    scope, sampleN, groupSize: sampleN + 1, sufficient: suf, mode: m,
    rank: m === 'none' ? null : rank, better: m === 'none' ? null : sampleN - beaten,
    beaten: m === 'none' ? null : beaten,
    topPercent: m === 'percent' ? topPercent : null,
    beatPercent: m === 'percent' ? beatPercent : null,
    minSample: MIN_SAMPLE, score: correct * 90, correct, total, ms: 42000, streak,
  };
}

function setGlobal(name, value) {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}
async function waitFor(fn, ms = 4000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { const v = fn(); if (v) return v; } catch (_) { /* retry */ }
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error('waitFor timeout');
}
async function until(fn, ms = 6000, step = 20) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { if (fn()) return true; } catch (_) {} await new Promise((r) => setTimeout(r, step)); }
  return false;
}

test('G1-2 纯函数：样本 0 / 5 / 29 / 30 / 100 在六语下严格区分计数与分位，无编造百分位', () => {
  assert.equal(MIN_SAMPLE, 30);
  for (const scope of ['set', 'daily']) {
    for (const lang of LANGS) {
      const opts = { lang };
      // 0 样本：只出正确数（+连胜），无 % 无 Top
      const b0 = makeBm({ scope, sampleN: 0, streak: 3, correct: 7 });
      const l0 = benchmarkLine(b0, opts);
      const c0 = benchmarkCardLine(b0, opts);
      NO_PERCENT(l0); NO_PERCENT(c0);
      assert.ok(l0.includes('7'), `${lang} 应含答对数 7`);
      assert.ok(l0.includes('3'), `${lang} 连胜 3 天应展示`);
      assert.equal(benchmarkBadge(b0), null);
      // 0 样本且 0 连胜：不出现 streak 段
      const l0s = benchmarkLine(makeBm({ scope, sampleN: 0, streak: 0, correct: 6 }), opts);
      NO_PERCENT(l0s);

      // 5 样本（0 < M < 30）：只出真实 beaten/sampleN 计数
      const b5 = makeBm({ scope, sampleN: 5, beaten: 4, rank: 2 });
      NO_PERCENT(benchmarkLine(b5, opts));
      NO_PERCENT(benchmarkCardLine(b5, opts));
      assert.ok(benchmarkLine(b5, opts).includes('4') && benchmarkLine(b5, opts).includes('5'));
      assert.equal(benchmarkBadge(b5), null);

      // 边界 29：仍是计数
      const b29 = makeBm({ scope, sampleN: 29, beaten: 28, rank: 2 });
      NO_PERCENT(benchmarkLine(b29, opts));
      assert.equal(benchmarkBadge(b29), null);

      // 边界 30：首次允许百分位（rank 2 / 31 → Top 7%，beat 90%）
      const b30 = makeBm({ scope, sampleN: 30, beaten: 28, rank: 2, topPercent: 7, beatPercent: 90 });
      assert.ok(benchmarkLine(b30, opts).includes('7%'), `${lang} 样本 30 应含 Top 7%`);
      assert.ok(benchmarkCardLine(b30, opts).includes('%'));
      assert.deepEqual(benchmarkBadge(b30), { icon: '🏆', text: 'TOP 7%' });

      // 100 样本：Top 6% / beat 94%
      const b100 = makeBm({ scope, sampleN: 100, beaten: 95, rank: 6, topPercent: 6, beatPercent: 94 });
      assert.ok(benchmarkLine(b100, opts).includes('6%') && benchmarkLine(b100, opts).includes('94%'));
      assert.ok(benchmarkCardLine(b100, opts).includes('6%'));
      assert.deepEqual(benchmarkBadge(b100), { icon: '🏆', text: 'TOP 6%' });
    }
  }
});

test('G1-2 前端二次硬校验：伪造小样本 percent / 空分位字段 / 空数据 均诚实降级', () => {
  // 伪造 mode=percent + sufficient=true，但 sampleN=5 → 强制 count
  const forged5 = makeBm({ scope: 'set', sampleN: 5, beaten: 5, rank: 1, mode: 'percent', sufficient: true, topPercent: 1, beatPercent: 99 });
  forged5.topPercent = 1; forged5.beatPercent = 99;
  NO_PERCENT(benchmarkLine(forged5, { lang: 'en' }));
  NO_PERCENT(benchmarkCardLine(forged5, { lang: 'zh' }));
  assert.equal(benchmarkBadge(forged5), null);

  // 伪造 mode=percent 且 sampleN=50，但 sufficient=false → 降级到正确数，不出百分位
  const forgedNotSuf = makeBm({ scope: 'set', sampleN: 50, beaten: 48, rank: 3, mode: 'percent', sufficient: false, topPercent: 6, beatPercent: 96 });
  NO_PERCENT(benchmarkLine(forgedNotSuf, { lang: 'en' }));
  assert.equal(benchmarkBadge(forgedNotSuf), null);

  // topPercent 为 null 时不能因 Number(null)=0 编出 Top 0%
  const nullPct = makeBm({ scope: 'set', sampleN: 40, beaten: 39, rank: 2, mode: 'percent', sufficient: true, topPercent: null, beatPercent: null });
  NO_PERCENT(benchmarkLine(nullPct, { lang: 'en' }));
  assert.equal(benchmarkBadge(nullPct), null);

  // 并列（完全同分同 ms）：服务端 beaten 原样展示
  const tieBm = makeBm({ scope: 'set', sampleN: 5, beaten: 4, rank: 2 });
  NO_PERCENT(benchmarkLine(tieBm, { lang: 'en' }));
  assert.ok(benchmarkLine(tieBm, { lang: 'en' }).includes('4'));

  // 无数据返回空串/null
  assert.equal(benchmarkLine(null), '');
  assert.equal(benchmarkCardLine(undefined), '');
  assert.equal(benchmarkBadge(null), null);
});

test('G1-2 六语词典：bm_* 与内置兜底逐字一致、键集一致、VERSION/dictVersion=94', () => {
  assert.equal(read('public/i18n/VERSION').trim(), '94');
  assert.ok(read('public/daily/index.html').includes('dictVersion:94'));
  const en = JSON.parse(read('public/i18n/en.json'));
  const enKeys = Object.keys(en.challenge).sort();
  for (const lang of LANGS) {
    const d = JSON.parse(read(`public/i18n/${lang}.json`));
    assert.deepEqual(Object.keys(d.challenge).sort(), enKeys, `${lang} challenge 键集须与 en 一致`);
    for (const [jk, fk] of Object.entries(BM_JSON_MAP)) {
      assert.equal(d.challenge[jk], BENCHMARK_FALLBACK[lang][fk], `${lang} challenge.${jk} 与兜底不一致`);
    }
  }
});

test('G1-2 jsdom 战报页：N=0/5/100 页面行、复制文案、PNG 卡 metaLines[0] 与 badge 全部一致', async () => {
  const enDict = JSON.parse(read('public/i18n/en.json'));
  const makeWindowT = (dict) => (key, vars) => {
    const [ns, ...rest] = String(key).split('.');
    let cur = dict[ns];
    for (const k of rest) cur = cur && cur[k];
    if (typeof cur !== 'string') return key;
    return cur.replace(/\{(\w+)\}/g, (_, k) => (vars && vars[k] !== undefined ? String(vars[k]) : '{' + k + '}'));
  };

  const cases = [
    { n: 0, bm: makeBm({ sampleN: 0, correct: 8, streak: 3 }), cardCheck: (c) => { NO_PERCENT(c.metaLines[0]); NO_PERCENT(typeof c.badge === 'object' && c.badge ? c.badge.text : (c.badge || 'none')); } },
    {
      n: 5, bm: makeBm({ sampleN: 5, beaten: 4, rank: 2, correct: 9, streak: 2 }),
      cardCheck: (c) => { NO_PERCENT(c.metaLines[0]); NO_PERCENT(typeof c.badge === 'object' && c.badge ? c.badge.text : (c.badge || 'none')); },
    },
    {
      n: 100, bm: makeBm({ sampleN: 100, beaten: 95, rank: 6, topPercent: 6, beatPercent: 94, correct: 10, streak: 5 }),
      cardCheck: (c) => { assert.ok(c.metaLines[0].includes('6%')); assert.deepEqual(c.badge, { icon: '🏆', text: 'TOP 6%' }); },
    },
  ];

  for (const [idx, cs] of cases.entries()) {
    const id = 'bmcase00' + cs.n;
    const q = Array.from({ length: 10 }, (_, i) => ({ qid: 'q' + i, q: 'Q' + i, options: ['A', 'B'], cat: 'general' }));
    const marks = q.map((x, i) => ({ qid: x.qid, ok: i < cs.bm.correct, pick: 0, ms: 800, answer: 0 }));
    const html = `<!doctype html><html><body data-challenge-id="${id}"><div id="chRoot"></div></body></html>`;
    let capturedCard = null;
    const clipboard = [];
    let sessionCalls = 0;
    const vc = new VirtualConsole();
    vc.on('jsdomError', () => {});
    const dom = new JSDOM(html, {
      url: `https://www.memoryduel.com/r/${id}`, pretendToBeVisual: true, virtualConsole: vc,
      beforeParse(window) {
        window.HTMLAnchorElement.prototype.click = function () {};
        Object.defineProperty(window.navigator, 'clipboard', {
          configurable: true,
          value: { writeText: async (s) => { clipboard.push(String(s)); } },
        });
      },
    });
    const w = dom.window;
    w.t = makeWindowT(enDict);
    w.ShareCard = {
      buildCardDataURL(card) { capturedCard = card; return 'data:image/png;base64,AAAA'; },
    };
    w.alert = () => {};

    setGlobal('window', w);
    setGlobal('document', w.document);
    setGlobal('navigator', w.navigator);
    setGlobal('location', w.location);
    setGlobal('localStorage', w.localStorage);
    setGlobal('alert', () => {});
    setGlobal('fetch', async (url, opts = {}) => {
      const u = String(url);
      if (u === '/api/md/session') {
        sessionCalls++;
        return { ok: true, json: async () => ({ data: { pid: 'p-self', token: 'tok' } }) };
      }
      if (u === `/api/md/challenge/${id}` && (opts.method || 'GET') === 'GET') {
        return {
          ok: true,
          json: async () => ({
            data: {
              id, questions: q, players: cs.bm.sampleN + 1, results: [], benchmark: cs.bm,
              creator: { name: 'Creator', score: 700, correct: 7, total: 10, ms: 30000, marks: marks.map((m) => ({ ...m, ok: m.qid !== 'q9' })) },
              me: { score: cs.bm.score, correct: cs.bm.correct, total: 10, ms: 30000, marks },
            },
          }),
        };
      }
      throw new Error('unexpected fetch: ' + u);
    });

    await import(pathToFileURL(path.join(ROOT, 'public/js/challenge-report.mjs')).href + `?g12=report${idx}`);
    await waitFor(() => w.document.querySelector('#chBenchmark'));

    assert.equal(sessionCalls, 0, `N=${cs.n} 首屏战报不建会话`);
    const line = w.document.querySelector('#chBenchmark').textContent.replace(/^🏆\s*/, '');
    if (cs.n < 30) {
      NO_PERCENT(line);
      assert.equal(line, benchmarkLine(cs.bm, { lang: 'en' }));
    } else {
      assert.ok(line.includes('6%'), `N=100 战报行应含 6%：${line}`);
    }

    // PNG 分享卡：card.grid 存在时引擎只画 metaLines[0]，必须正好是基准锚点
    w.document.querySelector('#chCard').click();
    assert.ok(capturedCard, '应调用 ShareCard.buildCardDataURL');
    assert.ok(Array.isArray(capturedCard.metaLines) && capturedCard.metaLines.length === 1);
    cs.cardCheck(capturedCard);

    // 复制文案：邀请语 + 锚点行 + 规范 /r/ 链接
    w.document.querySelector('#chCopy').click();
    await waitFor(() => clipboard.length >= 1);
    const lines = clipboard[0].split('\n');
    assert.equal(lines.length, 3, `复制文案应为 3 行：${clipboard[0]}`);
    assert.equal(lines[1], benchmarkLine(cs.bm, { lang: 'en' }));
    assert.equal(lines[2], `https://www.memoryduel.com/r/${id}`);
    if (cs.n < 30) NO_PERCENT(lines[1]);

    dom.window.close();
  }
});

test('G1-2 jsdom /daily/ 结算页：N=100 出 Top 分位与徽章、N=5 只出真实计数（卡片 metaLines[0] 与文案）', async () => {
  const HTML = read('public/daily/index.html');
  const blocks = [...HTML.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const main = blocks.filter((s) => s.includes('function boot()') && s.includes('kdaily/submit')).join('\n');
  assert.ok(main);
  const stripped = HTML.replace(/<script(?:\s[^>]*)?>[\s\S]*?<\/script>/g, '') + `<script>${main}</script>`;

  const QUESTIONS = Array.from({ length: 10 }, (_, i) => ({
    qid: `q${i + 1}`, cat: 'science', q: `Q${i + 1}?`,
    options: ['A', 'B', 'C', 'D'], answer: 0, explain: 'e',
  }));

  const scenarios = [
    {
      name: 'percent100',
      bm: makeBm({ scope: 'daily', sampleN: 100, beaten: 95, rank: 6, topPercent: 6, beatPercent: 94, correct: 10, streak: 4 }),
      percent: true,
    },
    {
      name: 'count5',
      bm: makeBm({ scope: 'daily', sampleN: 5, beaten: 3, rank: 3, correct: 7, streak: 2 }),
      percent: false,
    },
  ];

  for (const sc of scenarios) {
    const SUBMIT = {
      score: 600, correct: sc.bm.correct, ms: 40000,
      marks: QUESTIONS.map(() => ({ pick: 0, answer: 0, ok: true })),
      streak: sc.bm.streak, players: sc.bm.sampleN + 1, rank: sc.bm.rank, coins: 0,
      top: [], replayed: false, benchmark: sc.bm,
    };
    const TODAY = {
      date: '2026-12-24', questions: QUESTIONS, windowMs: 15000,
      streak: 1, players: 10, rank: null, top: [], benchmark: null,
    };
    const clipboard = [];
    let capturedCard = null;
    const vc = new VirtualConsole();
    vc.on('jsdomError', () => {});
    const dom = new JSDOM(stripped, {
      runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://www.memoryduel.com/daily/', virtualConsole: vc,
      beforeParse(window) {
        window.scrollTo = () => {};
        window.MD_BENCHMARK = { benchmarkLine, benchmarkCardLine, benchmarkBadge, MIN_SAMPLE };
        window.ShareCard = {
          renderCard: (cv, card) => { capturedCard = card; },
          downloadCard: () => {},
        };
        Object.defineProperty(window.navigator, 'clipboard', {
          configurable: true,
          value: { writeText: async (s) => { clipboard.push(String(s)); } },
        });
        window.fetch = async (url) => {
          const u = String(url);
          let data;
          if (u.includes('/api/md/session')) data = { pid: 'p-daily', token: 'tok' };
          else if (u.includes('/api/md/kdaily/today')) data = TODAY;
          else if (u.includes('/api/md/kdaily/submit')) data = SUBMIT;
          else throw new Error('unexpected fetch ' + u);
          return { ok: true, status: 200, json: async () => ({ ok: true, data }) };
        };
        const realST = window.setTimeout.bind(window);
        window.setTimeout = (fn, ms, ...a) => realST(fn, ms >= 200 ? 5 : ms, ...a);
      },
    });
    const w = dom.window;
    setGlobal('window', w);
    setGlobal('document', w.document);
    const $ = (id) => w.document.getElementById(id);
    try {
      assert.ok(await until(() => $('kdNo')?.textContent === '#358'), 'daily boot 完成');
      $('kdStart').click();
      for (let i = 0; i < 10; i++) {
        const ok = await until(() => $('viewPlay').hidden === false && $('kdIdx').textContent === String(i + 1) && $('kdOpts').children.length === 4, 4000, 15);
        assert.ok(ok, `第 ${i + 1} 题应渲染`);
        $('kdOpts').children[0].click();
      }
      assert.ok(await until(() => $('viewResult').hidden === false && !$('kdCard').disabled), '交卷完成进入成绩页');
      // 手动触发一次模块就绪后的重绘（模拟 /js/share-benchmark.mjs 加载完成）
      w.__paintKdBenchmark();

      const bmLine = $('kdBmLine').textContent.replace(/^🏆\s*/, '');
      assert.equal($('kdBmLine').hidden, false, '#kdBmLine 可见');
      if (sc.percent) {
        assert.ok(bmLine.includes('6%'), `N=100 daily 页应显示 Top 分位：${bmLine}`);
      } else {
        NO_PERCENT(bmLine);
      }

      // 分享文本（doShare 通过剪贴板）
      $('kdShare').click();
      assert.ok(await until(() => clipboard.length > 0, 2000, 10), '复制到剪贴板');
      const txt = clipboard[0];
      assert.ok(txt.startsWith('MemoryDuel Daily #'), '保留既有标题格式');
      assert.ok(txt.includes('https://www.memoryduel.com/daily/?ref=share'), '保留回流 URL');
      assert.ok(txt.includes(benchmarkLine(sc.bm, { lang: 'en' })), `分享文案应含锚点行：${txt}`);
      if (!sc.percent) {
        const anchorRow = txt.split('\n').find((l) => l === benchmarkLine(sc.bm, { lang: 'en' }));
        NO_PERCENT(anchorRow);
      }

      // PNG 分享卡
      $('kdCard').click();
      assert.ok(capturedCard, '应渲染分享卡');
      assert.equal(capturedCard.metaLines[0], benchmarkCardLine(sc.bm, { lang: 'en' }), 'metaLines[0] 必须是基准锚点');
      assert.ok(capturedCard.metaLines.length <= 4, 'metaLines 不超过引擎 4 行上限');
      if (sc.percent) assert.deepEqual(capturedCard.badge, { icon: '🏆', text: 'TOP 6%' });
      else {
        assert.ok(!JSON.stringify(capturedCard.badge || {}).includes('TOP '));
        NO_PERCENT(capturedCard.metaLines[0]);
      }
    } finally {
      w.close();
    }
  }
});
