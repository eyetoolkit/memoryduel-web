/**
 * W5-2 /leaderboard/ 周榜契约测试
 * ────────────────────────────────────────────────────────────────
 * 覆盖：
 *  1. 页面结构与诚实边界：noindex、canonical、共享层版本锁、仅 全球/语言 两个真 Tab（无假国家/好友 Tab）
 *  2. 六语 leaderboard.* 键齐全（含 tier_*）+ dictVersion 一致
 *  3. 纯函数：buildWeeklyUrl 规范化；meSummary 四态；readSession 只读不建会话
 *  4. jsdom 实跑：匿名可读不建 session；带会话头高亮「我」+ 差额文案；切 Tab 发起 scope=lang；失败态不空白
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import {
  buildWeeklyUrl, meSummary, readSession, API_WEEKLY,
} from '../public/js/leaderboard-weekly.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const LANGS = ['en', 'zh', 'ja', 'es', 'fr', 'de'];
const tick = () => new Promise((r) => setTimeout(r, 10));

test('W5-2: /leaderboard/ 页面结构与诚实边界', () => {
  const html = read('public/leaderboard/index.html');
  assert.match(html, /<meta name="robots" content="noindex, follow">/);
  assert.match(html, /<link rel="canonical" href="https:\/\/www\.memoryduel\.com\/leaderboard\/">/);
  assert.match(html, /\/shared\/tokens\.css\?v=v3/);
  assert.match(html, /\/shared\/ui-kit\.css\?v=v1/);
  assert.match(html, /\/shared\/align\.css\?v=1/);
  assert.match(html, /\/js\/leaderboard-weekly\.mjs\?v=1/);
  assert.match(html, /id="lb-root"/);
  assert.match(html, /id="lb-me-text"/);
  // 仅两个真 Tab，不放无数据源的「国家/好友」假 Tab
  const scopes = [...html.matchAll(/class="lb-tab[^"]*"[^>]*data-scope="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(scopes, ['global', 'lang']);
  assert.equal(/data-scope="(country|friends|topic)"/.test(html), false);
  // 旧的「全时段总榜」字面不得残留
  assert.equal(/all-time|Top 50 by rating/i.test(html), false);
  // 页面/模块绝不创建 session
  assert.equal(html.includes('/api/md/session'), false);
  const mod = read('public/js/leaderboard-weekly.mjs');
  assert.equal(mod.includes('/api/md/session'), false);
  assert.equal(/method:\s*['"]POST['"]/.test(mod), false);
  assert.ok(mod.includes(API_WEEKLY));
});

test('W5-2: 六语 leaderboard.* 键齐全且与 dictVersion 一致', () => {
  const version = read('public/i18n/VERSION').trim();
  const html = read('public/leaderboard/index.html');
  assert.ok(html.includes(`dictVersion:${version}`));
  const keys = new Set([...html.matchAll(/data-i18n="(leaderboard\.[a-z0-9_]+)"/g)].map((m) => m[1]));
  for (const k of ['leaderboard.title', 'leaderboard.sub', 'leaderboard.tab_global', 'leaderboard.tab_lang',
    'leaderboard.points', 'leaderboard.tier', 'leaderboard.note', 'leaderboard.me', 'leaderboard.cta_play']) {
    assert.ok(keys.has(k), `页面缺 ${k}`);
  }
  // 模块里用到的静态 key 也要在字典里
  const mod = read('public/js/leaderboard-weekly.mjs');
  for (const m of mod.matchAll(/['"](leaderboard\.[a-z0-9_]+)['"]/g)) { if (!m[1].endsWith('_')) keys.add(m[1]); }
  const tierKeys = ['tier_bronze', 'tier_silver', 'tier_gold', 'tier_platinum', 'tier_diamond', 'tier_master'];
  for (const lang of LANGS) {
    const dict = JSON.parse(read(`public/i18n/${lang}.json`));
    assert.ok(dict.leaderboard, `${lang} 缺 leaderboard 段`);
    for (const k of keys) {
      const leaf = k.slice('leaderboard.'.length);
      assert.ok(typeof dict.leaderboard[leaf] === 'string' && dict.leaderboard[leaf].trim(), `${lang} 缺 ${k}`);
    }
    for (const tk of tierKeys) {
      assert.ok(typeof dict.leaderboard[tk] === 'string' && dict.leaderboard[tk].trim(), `${lang} 缺 leaderboard.${tk}`);
    }
    // 诚实措辞：不得宣称国家/好友榜已上线
    assert.ok(!/already live|已上线/i.test(dict.leaderboard.note));
  }
});

test('W5-2: buildWeeklyUrl / meSummary 纯函数', () => {
  assert.equal(buildWeeklyUrl(), '/api/md/leaderboard/weekly?scope=global&lang=en&limit=100');
  assert.equal(buildWeeklyUrl({ scope: 'lang', lang: 'zh', limit: 20 }), '/api/md/leaderboard/weekly?scope=lang&lang=zh&limit=20');
  assert.equal(buildWeeklyUrl({ scope: 'country', lang: 'EVIL!' }), '/api/md/leaderboard/weekly?scope=global&lang=en&limit=100');
  assert.equal(buildWeeklyUrl({ limit: 999 }), '/api/md/leaderboard/weekly?scope=global&lang=en&limit=200');

  const g = meSummary(null, false);
  assert.equal(g.kind, 'guest'); assert.equal(g.cta, true);
  const z = meSummary({ rank: null, points: 0, gap_to_top100: 1 }, true);
  assert.equal(z.kind, 'zero');
  const r = meSummary({ rank: 7, points: 150, gap_to_top100: 0 }, true);
  assert.equal(r.kind, 'ranked'); assert.equal(r.cta, false); assert.equal(r.vars.rank, 7);
  const gap = meSummary({ rank: 101, points: 10, gap_to_top100: 11 }, true);
  assert.equal(gap.kind, 'gap'); assert.equal(gap.vars.gap, 11);
});

function withDom(html, { session = null } = {}) {
  const dom = new JSDOM(html, { url: 'https://www.memoryduel.com/leaderboard/', runScripts: 'outside-only' });
  if (session) dom.window.localStorage.setItem('md_session', JSON.stringify(session));
  const g = globalThis;
  const prev = {
    window: g.window, document: g.document, location: g.location, localStorage: g.localStorage,
    sessionStorage: g.sessionStorage, fetch: g.fetch,
  };
  g.window = dom.window; g.document = dom.window.document; g.location = dom.window.location;
  g.localStorage = dom.window.localStorage; g.sessionStorage = dom.window.sessionStorage;
  const restore = () => {
    for (const [k, v] of Object.entries(prev)) { if (v === undefined) delete g[k]; else g[k] = v; }
  };
  return { dom, restore };
}

test('W5-2: readSession 只读 localStorage，不创建会话', () => {
  const { dom, restore } = withDom('<!doctype html><html><body></body></html>');
  try {
    assert.equal(readSession(), null);
    dom.window.localStorage.setItem('md_session', JSON.stringify({ pid: 'p123', token: 'tk' }));
    assert.deepEqual(readSession(), { pid: 'p123', token: 'tk' });
  } finally { restore(); }
});

test('W5-2: jsdom 匿名访问不建会话、不发认证头、显示占位态', async () => {
  const html = read('public/leaderboard/index.html');
  const { dom, restore } = withDom(html);
  const calls = [];
  dom.window.fetch = async (url, opts) => {
    calls.push({ url: String(url), headers: (opts && opts.headers) || {} });
    return {
      ok: true,
      json: async () => ({
        ok: true,
        data: { week: '2026-12-21', week_end: '2026-12-28T00:00:00.000Z', scope: 'global', lang: null, top_n: 100, total: 1,
          entries: [{ rank: 1, name: 'Alice', tier: 'gold', points: 120 }], me: null },
      }),
    };
  };
  globalThis.fetch = dom.window.fetch;
  try {
    await import('../public/js/leaderboard-weekly.mjs?w5-2=anon-' + Date.now());
    await tick(); await tick();
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /\/api\/md\/leaderboard\/weekly\?scope=global&lang=en&limit=100$/);
    assert.equal('X-Player-ID' in calls[0].headers, false);
    assert.equal('X-Player-Token' in calls[0].headers, false);
    assert.ok(calls.every((c) => !c.url.includes('/api/md/session')));
    const body = dom.window.document.getElementById('lb-body');
    assert.equal(body.querySelectorAll('tr').length, 1);
    assert.match(body.innerHTML, /Alice/);
    assert.match(body.innerHTML, /Gold/);
    assert.equal(dom.window.document.getElementById('lb-table').hidden, false);
    assert.match(dom.window.document.getElementById('lb-me-text').textContent, /Play to join/i);
    assert.equal(dom.window.document.getElementById('lb-me-cta').hidden, false);
  } finally { restore(); }
});

test('W5-2: jsdom 带会话高亮「我」+ 差额文案 + 切语言榜发起 scope=lang', async () => {
  const html = read('public/leaderboard/index.html');
  const { dom, restore } = withDom(html, { session: { pid: 'me1', token: 'tok1' } });
  const calls = [];
  dom.window.fetch = async (url, opts) => {
    const u = String(url);
    calls.push({ url: u, headers: (opts && opts.headers) || {} });
    if (u.includes('scope=lang')) {
      return {
        ok: true,
        json: async () => ({
          ok: true,
          data: { week: '2026-12-21', week_end: '2026-12-28T00:00:00.000Z', scope: 'lang', lang: 'en', top_n: 100, total: 1,
            entries: [{ rank: 1, name: 'Bob', tier: 'silver', points: 80 }], me: { rank: 1, points: 80, gap_to_top100: 0 } },
        }),
      };
    }
    return {
      ok: true,
      json: async () => ({
        ok: true,
        data: { week: '2026-12-21', week_end: '2026-12-28T00:00:00.000Z', scope: 'global', lang: null, top_n: 100, total: 101,
          entries: [{ rank: 1, name: 'Alice', tier: 'gold', points: 120 }],
          me: { rank: 101, points: 10, gap_to_top100: 11 } },
      }),
    };
  };
  globalThis.fetch = dom.window.fetch;
  try {
    await import('../public/js/leaderboard-weekly.mjs?w5-2=session-' + Date.now());
    await tick(); await tick();
    assert.equal(calls[0].headers['X-Player-ID'], 'me1');
    assert.equal(calls[0].headers['X-Player-Token'], 'tok1');
    const meTxt = dom.window.document.getElementById('lb-me-text').textContent;
    assert.match(meTxt, /#101/);
    assert.match(meTxt, /11 pts to Top 100/);
    // 差 11 分进前 100：给 CTA 去拿分，不是藏起来
    assert.equal(dom.window.document.getElementById('lb-me-cta').hidden, false);

    // 切到语言榜
    const tabLang = dom.window.document.querySelector('.lb-tab[data-scope="lang"]');
    tabLang.click();
    await tick(); await tick();
    assert.equal(calls.length, 2);
    assert.match(calls[1].url, /scope=lang&lang=en/);
    assert.equal(dom.window.document.querySelector('.lb-tab[data-scope="lang"]').getAttribute('aria-selected'), 'true');
    assert.equal(dom.window.document.querySelector('.lb-tab[data-scope="global"]').getAttribute('aria-selected'), 'false');
    assert.match(dom.window.document.getElementById('lb-body').innerHTML, /Bob/);
    assert.match(dom.window.document.getElementById('lb-me-text').textContent, /#1/);
  } finally { restore(); }
});

test('W5-2: jsdom 拉取失败显示错误态且不谎报空榜', async () => {
  const html = read('public/leaderboard/index.html');
  const { dom, restore } = withDom(html);
  dom.window.fetch = async () => { throw new Error('network'); };
  globalThis.fetch = dom.window.fetch;
  try {
    await import('../public/js/leaderboard-weekly.mjs?w5-2=err-' + Date.now());
    await tick(); await tick();
    const st = dom.window.document.getElementById('lb-state');
    assert.equal(st.hidden, false);
    assert.match(st.textContent, /unavailable/i);
    assert.equal(dom.window.document.getElementById('lb-table').hidden, true);
  } finally { restore(); }
});
