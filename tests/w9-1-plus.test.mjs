/**
 * W9-1 /plus/ 定价预览页 + 意愿收集 契约测试
 * ────────────────────────────────────────────────────────────────
 * 覆盖：
 *  1. 页面结构：noindex、canonical、共享层版本锁、5 项规划权益、免费权益、零支付元素
 *  2. 六语 plus.* 键齐全 + dictVersion == public/i18n/VERSION
 *  3. 纯函数：validateEmail / buildIntentProps（email 可选、perk 白名单、note 截断、UTM 透传）
 *  4. jsdom 实跑：plus_view 浏览埋点 + 表单提交 → /api/md/track 的 plus_intent；
 *     成功才提示成功并去重，网络失败不谎报成功；不调用 /api/md/session
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { validateEmail, buildIntentProps } from '../public/js/plus-intent.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const LANGS = ['en', 'zh', 'ja', 'es', 'fr', 'de'];

test('W9-1: /plus/ 页面结构与诚实边界（无支付、无收款、noindex）', () => {
  const html = read('public/plus/index.html');
  assert.match(html, /<meta name="robots" content="noindex, follow">/);
  assert.match(html, /<link rel="canonical" href="https:\/\/www\.memoryduel\.com\/plus\/">/);
  assert.match(html, /\/shared\/tokens\.css\?v=v3/);
  assert.match(html, /\/shared\/ui-kit\.css\?v=v1/);
  assert.match(html, /\/shared\/align\.css\?v=1/);
  assert.match(html, /\/css\/plus\.css\?v=1/);
  assert.match(html, /\/js\/plus-intent\.mjs\?v=1/);
  // 5 项规划权益 + 4 项现有免费权益
  for (const k of ['p1_t', 'p2_t', 'p3_t', 'p4_t', 'p5_t', 'free_f1', 'free_f2', 'free_f3', 'free_f4']) {
    assert.ok(html.includes(`data-i18n="plus.${k}"`), `缺 plus.${k}`);
  }
  assert.match(html, /data-i18n="plus\.plus_price"[^>]*>Not on sale/);
  assert.match(html, /data-i18n="plus\.banner"[^>]*>Pre-launch preview/);
  // 零支付元素
  for (const bad of ['stripe', 'checkout', 'credit card', 'type="password"', 'autocomplete="cc', 'action="/pay']) {
    assert.equal(html.toLowerCase().includes(bad), false, `不应出现支付元素：${bad}`);
  }
  const css = read('public/css/plus.css');
  assert.match(css, /html\[data-theme="dark"\]/);
});

test('W9-1: 六语 plus.* 键齐全且与 dictVersion 一致', () => {
  const version = read('public/i18n/VERSION').trim();
  const html = read('public/plus/index.html');
  assert.ok(html.includes(`dictVersion:${version}`));
  const keys = [...new Set([...html.matchAll(/data-i18n="(plus\.[a-z0-9_]+)"/g)].map((m) => m[1]))];
  assert.ok(keys.length >= 40, `页面 plus.* 键应 ≥40，实际 ${keys.length}`);
  for (const lang of LANGS) {
    const dict = JSON.parse(read(`public/i18n/${lang}.json`));
    assert.ok(dict.plus, `${lang} 缺 plus 字典段`);
    for (const k of keys) {
      const leaf = k.slice('plus.'.length);
      assert.ok(typeof dict.plus[leaf] === 'string' && dict.plus[leaf].trim(), `${lang} 缺 plus.${leaf}`);
    }
    // 关键诚实措辞不得出现「现在即可购买」
    assert.ok(dict.plus.plus_price && !/subscribe now|buy now|立即订阅|今すぐ購入/i.test(dict.plus.plus_price));
  }
});

test('W9-1: validateEmail 允许留空、拒绝非法值', () => {
  assert.equal(validateEmail(''), true);
  assert.equal(validateEmail('   '), true);
  assert.equal(validateEmail('a@b.co'), true);
  assert.equal(validateEmail('not-an-email'), false);
  assert.equal(validateEmail('a@b'), false);
  assert.equal(validateEmail('a@b.' + 'c'.repeat(160)), false);
});

test('W9-1: buildIntentProps 透传 UTM、perk 白名单、note 截断、email 可选', () => {
  const dom = new JSDOM('<!doctype html><html lang="ja"><body></body></html>', {
    url: 'https://www.memoryduel.com/plus/?utm_source=reddit&utm_medium=social&utm_campaign=launch',
  });
  const g = globalThis;
  const prev = { window: g.window, document: g.document, location: g.location, sessionStorage: g.sessionStorage };
  g.window = dom.window; g.document = dom.window.document; g.location = dom.window.location;
  g.sessionStorage = dom.window.sessionStorage;
  try {
    dom.window.sessionStorage.setItem('md_utm', JSON.stringify({
      utm_source: 'reddit', utm_medium: 'social', utm_campaign: 'launch', utm_content: 'faq',
    }));
    const p1 = buildIntentProps({ email: '  fan@example.com  ', perk: 'streak', note: 'x'.repeat(500) });
    assert.equal(p1.lang, 'ja');
    assert.equal(p1.path, '/plus/');
    assert.equal(p1.source, 'plus_page');
    assert.equal(p1.email, 'fan@example.com');
    assert.equal(p1.perk, 'streak');
    assert.equal(p1.note.length, 400);
    assert.equal(p1.utm_source, 'reddit');
    assert.equal(p1.utm_content, 'faq');
    const p2 = buildIntentProps({ perk: 'evil', note: '' });
    assert.equal(p2.perk, 'none');
    assert.equal('email' in p2, false);
    assert.equal('note' in p2, false);
  } finally {
    for (const [k, v] of Object.entries(prev)) { if (k === "navigator") continue; if (v === undefined) delete g[k]; else g[k] = v; }
  }
});

test('W9-1: jsdom 实跑表单提交 → plus_intent 落库；失败不谎报成功', async () => {
  const html = read('public/plus/index.html');
  const dom = new JSDOM(html, { url: 'https://www.memoryduel.com/plus/', runScripts: 'outside-only' });
  const calls = [];
  let okResponse = true;
  dom.window.fetch = async (url, opts) => {
    calls.push({ url, body: JSON.parse(opts.body) });
    return { ok: true, json: async () => ({ ok: okResponse, count: okResponse ? 1 : 0 }) };
  };
  const g = globalThis;
  const prev = { window: g.window, document: g.document, location: g.location, sessionStorage: g.sessionStorage, fetch: g.fetch };
  g.window = dom.window; g.document = dom.window.document; g.location = dom.window.location;
  g.sessionStorage = dom.window.sessionStorage; g.fetch = dom.window.fetch;
  try {
    const mod = await import('../public/js/plus-intent.mjs?w9-1=' + Date.now());
    mod.init();
    await new Promise((r) => setImmediate(r));
    assert.equal(calls.length, 1, '页面加载应发 1 条 plus_view');
    assert.equal(calls[0].body.events[0].event, 'plus_view');
    assert.equal(calls[0].url, '/api/md/track');

    const form = dom.window.document.getElementById('plusIntentForm');
    const msg = dom.window.document.getElementById('plusMsg');
    // 非法邮箱：不发 plus_intent
    dom.window.document.getElementById('plusEmail').value = 'bad';
    form.dispatchEvent(new dom.window.Event('submit', { cancelable: true, bubbles: true }));
    await new Promise((r) => setImmediate(r));
    assert.equal(calls.length, 1);
    assert.equal(msg.className, 'pl-msg err');

    // 网络返回 ok:false → 不谎报成功、不去重
    okResponse = false;
    dom.window.document.getElementById('plusEmail').value = 'fan@example.com';
    dom.window.document.getElementById('plusPerk').value = 'ads';
    dom.window.document.getElementById('plusNote').value = 'please';
    form.dispatchEvent(new dom.window.Event('submit', { cancelable: true, bubbles: true }));
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(calls.length, 2);
    assert.equal(calls[1].body.events[0].event, 'plus_intent');
    assert.equal(calls[1].body.events[0].props.email, 'fan@example.com');
    assert.equal(calls[1].body.events[0].props.perk, 'ads');
    assert.equal(msg.className, 'pl-msg err');
    assert.equal(dom.window.sessionStorage.getItem('md_plus_intent'), null);

    // 成功 → 去重 + 成功文案
    okResponse = true;
    form.dispatchEvent(new dom.window.Event('submit', { cancelable: true, bubbles: true }));
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(calls.length, 3);
    assert.equal(msg.className, 'pl-msg ok');
    assert.equal(dom.window.sessionStorage.getItem('md_plus_intent'), '1');
    // 再次提交被去重
    form.dispatchEvent(new dom.window.Event('submit', { cancelable: true, bubbles: true }));
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(calls.length, 3);
    assert.equal(msg.className, 'pl-msg err');
    assert.equal(calls.some((c) => c.url.includes('/api/md/session')), false, '绝不建会话');
  } finally {
    for (const [k, v] of Object.entries(prev)) { if (k === "navigator") continue; if (v === undefined) delete g[k]; else g[k] = v; }
  }
});
