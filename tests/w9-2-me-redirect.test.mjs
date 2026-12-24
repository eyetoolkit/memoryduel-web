/**
 * W9-2 · /membership/ → /me/ 301 迁移 + 金币诚实降级 · 契约守卫
 * 不依赖后端下线：提示仍消耗积分，故文案只降级裂变/购买，不谎称金币已移除。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const exists = (p) => fs.existsSync(path.join(ROOT, p));

const ORIGIN = 'https://www.memoryduel.com';
const RING = [
  ['en', ''], ['de', '/de'], ['es', '/es'], ['fr', '/fr'],
  ['zh-CN', '/zh'], ['ja', '/ja'], ['x-default', ''],
];

test('W9-2: /me/ 页面存在，canonical/hreflang 环与 dictVersion 完整', () => {
  const html = read('public/me/index.html');
  assert.ok(html.includes(`rel="canonical" href="${ORIGIN}/me/"`));
  for (const [hl, prefix] of RING) {
    assert.ok(html.includes(`hreflang="${hl}" href="${ORIGIN}${prefix}/me/"`), `缺 hreflang ${hl}`);
  }
  assert.equal((html.match(/hreflang="/g) || []).length, 7);
  assert.ok(html.includes('dictVersion:94'));
  assert.ok(html.includes('/css/me.css?v=1'));
  assert.ok(html.includes('/js/funnel-track.mjs?v=1'), '保留 W1-1 统一发射器');
  assert.ok(html.includes("'signup'"), '保留 W1-1 signup 注册埋点');
});

test('W9-2: 金币诚实降级——无金币裂变/购买/加成卡，且明示提示仍消耗积分', () => {
  const html = read('public/me/index.html');
  for (const bad of ['500 coins', '100 coins', 'coin-exchange.js', 'invite-card.js', 'boosters/purchase', 'Earn Coins']) {
    assert.ok(!html.includes(bad), `/me/ 仍含金币裂变或购买痕迹：${bad}`);
  }
  assert.ok(html.includes('20 points'), '应诚实说明对局提示仍消耗 20 积分');
  assert.ok(!exists('public/membership/index.html'), '旧会员中心源页应已移除');
  assert.ok(!exists('public/js/coin-exchange.js'), '金币兑换旧脚本应已移除');
  assert.ok(!exists('public/js/invite-card.js'), '邀请裂变旧脚本应已移除');
  const bar = read('public/js/coins-bar.js');
  assert.ok(bar.includes('href="/me/"'), 'coins-bar 应指向 /me/');
  assert.ok(!bar.includes('href="/membership/"'), 'coins-bar 不应再指向 /membership/');
});

test('W9-2: _redirects 覆盖 /membership 与五语本地化路径 301 → /me/', () => {
  const rd = read('public/_redirects');
  assert.ok(/^\/membership\s+\/me\/\s+301\s*$/m.test(rd));
  assert.ok(/^\/membership\/\s+\/me\/\s+301\s*$/m.test(rd));
  for (const l of ['zh', 'ja', 'de', 'es', 'fr']) {
    assert.ok(new RegExp(`^/${l}/membership/\\s+/${l}/me/\\s+301\\s*$`, 'm').test(rd), `缺 /${l}/membership/ 301`);
  }
  // 既有关键 301 未被误删
  assert.ok(/^\/play\s+\/play\/\s+301\s*$/m.test(rd), '/play 301 丢了');
  assert.ok(/^\/j\/\*\s+\/train\.html\?room=:splat\s+302\s*$/m.test(rd), '/j/* 302 丢了');
});

test('W9-2: sitemap.xml 用 /me/ 且无 /membership/，gen-core-locales 同步', () => {
  const sm = read('public/sitemap.xml');
  assert.ok(!sm.includes('/membership/'), 'sitemap 仍含旧 /membership/');
  for (const [, prefix] of RING.slice(0, 6)) {
    assert.ok(sm.includes(`<loc>${ORIGIN}${prefix}/me/</loc>`), `sitemap 缺 ${prefix}/me/`);
  }
  const gen = read('scripts/gen-core-locales.mjs');
  assert.ok(gen.includes("out: 'me/index.html', path: '/me/'"));
  assert.ok(gen.includes("'/me/': '/me/'"));
  assert.ok(!gen.includes("out: 'membership/index.html'"));
  const i18n = read('public/i18n/i18n.js');
  assert.ok(i18n.includes("'/me/': '/me/'"));
  assert.ok(!i18n.includes("'/membership/'"));
});

test('W9-2: 六语字典均含 me.* 键且主要文案已翻译', () => {
  const dicts = {};
  for (const l of ['en', 'zh', 'ja', 'es', 'fr', 'de']) {
    dicts[l] = JSON.parse(read(`public/i18n/${l}.json`)).me;
    assert.ok(dicts[l] && Object.keys(dicts[l]).length >= 18, `${l} 缺 me.* 键`);
  }
  for (const k of ['title', 'meta_desc', 'h1', 'subtitle', 'points_note', 'quick_daily', 'foot']) {
    for (const l of ['zh', 'ja', 'es', 'fr', 'de']) {
      assert.ok(dicts[l][k] && dicts[l][k] !== dicts.en[k], `${l}.me.${k} 未翻译`);
    }
  }
});

test('W9-2: 站内活跃页面/路径映射不再指向 /membership/', () => {
  for (const p of ['index.html', 'public/daily/index.html', 'public/js/chrome-mem.js', 'public/js/coins-bar.js']) {
    assert.ok(!read(p).includes('href="/membership/"'), `${p} 仍链到 /membership/`);
  }
});
