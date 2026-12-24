/**
 * G2-2 · Embed Widget 安全头、页面契约与 UTM 白名单 · 单测
 * 红线：只允许 /embed/daily/ 精确放开第三方 iframe，绝不整站放开。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const UTIL = await import(pathToFileURL(path.join(ROOT, 'scripts/utm-link.mjs')).href);

const HEADERS = read('public/_headers');
const EMBED_INDEX = read('public/embed/index.html');
const EMBED_DAILY = read('public/embed/daily/index.html');

test('G2-2: 全局 /* 仍锁 SAMEORIGIN 与 frame-ancestors self', () => {
  const globalBlock = HEADERS.match(/\/\*\s*\n([\s\S]*?)(?=\n\n)/);
  assert.ok(globalBlock, '缺少 /* 全局头规则');
  assert.match(globalBlock[1], /X-Frame-Options: SAMEORIGIN/);
  assert.match(globalBlock[1], /frame-ancestors 'self'/);
});

test('G2-2: 仅 /embed/daily 与 /embed/daily/ 精确放开嵌入，且位于全局规则之后', () => {
  const globalAt = HEADERS.indexOf('/*');
  for (const p of ['/embed/daily', '/embed/daily/']) {
    const at = HEADERS.indexOf('\n' + p + '\n');
    assert.ok(at > globalAt, `${p} 规则必须位于 /* 之后以覆盖同名头`);
    const block = HEADERS.slice(at, HEADERS.indexOf('\n\n', at));
    assert.match(block, /! X-Frame-Options/, p + ' 必须先 detach 全局 X-Frame-Options');
    assert.match(block, /! Content-Security-Policy/, p + ' 必须先 detach 全局 CSP');
    assert.match(block, /X-Frame-Options: ALLOWALL/);
    assert.match(block, /frame-ancestors \*/);
    assert.match(block, /X-Robots-Tag: noindex, follow/);
    // CSP 其余指令与全局一致，不得放宽 script-src/connect-src
    assert.match(block, /script-src 'self' 'unsafe-inline' https:\/\/static\.cloudflareinsights\.com/);
    assert.match(block, /connect-src 'self' https:\/\/cloudflareinsights\.com/);
  }
  assert.equal((HEADERS.match(/X-Frame-Options: ALLOWALL/g) || []).length, 2, 'ALLOWALL 只能出现 2 次');
  assert.equal((HEADERS.match(/frame-ancestors \*/g) || []).length, 2, 'frame-ancestors * 只能出现 2 次');
  assert.ok(!HEADERS.includes('/embed/\n'), '/embed/ 说明页不得放开嵌入');
});

test('G2-2: 站长说明页提供分类/语言参数、iframe 代码与一键复制', () => {
  assert.match(EMBED_INDEX, /<meta name="robots" content="noindex, follow">/);
  assert.match(EMBED_INDEX, /\/embed\/daily\/\?cat=/);
  assert.match(EMBED_INDEX, /<iframe src="/);
  assert.match(EMBED_INDEX, /utm_source=embed/);
  for (const cat of ['general', 'science', 'history', 'geography', 'tech']) {
    assert.ok(EMBED_INDEX.includes(`value="${cat}"`), `缺分类 ${cat}`);
  }
  assert.match(EMBED_INDEX, /getElementById\('copy'\)/);
});

test('G2-2: 嵌入视图 5 题、真实题库、UTM 归因与 Powered by 链接', () => {
  assert.match(EMBED_DAILY, /<meta name="robots" content="noindex, follow">/);
  assert.match(EMBED_DAILY, /\/api\/md\/quiz\/bundle\?category=/);
  assert.match(EMBED_DAILY, /&count=' \+ N/);
  assert.match(EMBED_DAILY, /var N = 5;/);
  assert.match(EMBED_DAILY, /\/api\/md\/track/);
  assert.match(EMBED_DAILY, /beacon\('visit'\)/);
  assert.match(EMBED_DAILY, /beacon\('start_duel'\)/);
  assert.match(EMBED_DAILY, /beacon\('finish_duel'/);
  assert.match(EMBED_DAILY, /utm_source:'embed',utm_medium:'widget',utm_campaign:'embed_widget'/);
  assert.match(EMBED_DAILY, /Powered by MemoryDuel/);
  assert.match(EMBED_DAILY, /Duel me/);
  assert.match(EMBED_DAILY, /Questions are temporarily unavailable/);
});

test('G2-2: 新渠道在 UTM 规范与白名单内', () => {
  const u = UTIL.buildUtmUrl('/play/', {
    utm_source: 'embed', utm_medium: 'widget', utm_campaign: 'embed_widget', utm_content: 'science',
  });
  assert.ok(u.includes('utm_source=embed&utm_medium=widget&utm_campaign=embed_widget'));
  assert.equal(UTIL.CHANNELS.embed_widget.utm_source, 'embed');
  assert.equal(UTIL.CHANNELS.boardduel_cross_site.utm_medium, 'cross_site');
  assert.deepEqual(UTIL.validateUtm({
    utm_source: 'boardduel', utm_medium: 'cross_site', utm_campaign: 'g2_cross_site',
  }), []);
});
