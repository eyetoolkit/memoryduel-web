/* P0-5：链接规范化 /train + /j 短链一跳直达 + /train 缓存规则
   1) _redirects 静态契约：/j/* 恰好一条且 302 直达 /train?room=:splat（不再经 /train.html 二跳），其余规则不回退
   2) _headers 静态契约：/train 命中 Cache-Control max-age=60，P0-4 CSP 与 embed 安全头不回退
   3) 运行时链接源清零：站内对外链接不再产出 /train.html；train.html 内部分享/房链统一 /train，dictVersion=94 不变
   4) jsdom 行为：sidebar.js 渲染的 Solo Train 链接 href=/train */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

function parseHeaderBlocks(text) {
  const blocks = new Map();
  let cur = null;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      cur = { headers: [] };
      if (!blocks.has(line.trim())) blocks.set(line.trim(), cur);
      else cur = blocks.get(line.trim());
    } else if (cur) {
      cur.headers.push(line.trim());
    }
  }
  return blocks;
}

test('P0-5 _redirects：/j/* 302 一跳直达 /train?room=:splat 且其余关键规则保留', () => {
  const txt = read('public/_redirects');
  const lines = txt.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('/j/'));
  assert.equal(lines.length, 1, '/j/ 规则必须恰好一条');
  assert.deepEqual(lines[0].split(/\s+/), ['/j/*', '/train?room=:splat', '302']);
  assert.ok(!txt.split('\n').some((l) => l.trim().startsWith('/') && l.includes('/train.html')), '_redirects 活跃规则不得再引用 /train.html');
  assert.match(txt, /^\/play\s+\/play\/\s+301\s*$/m);
  assert.match(txt, /^\/en\/\*\s+\/:splat\s+301\s*$/m);
});

test('P0-5 _headers：/train 命中 60s 短缓存且 P0-4 CSP / embed 头不回退', () => {
  const blocks = parseHeaderBlocks(read('public/_headers'));
  assert.ok(blocks.has('/train'), '必须有 /train 路径块');
  assert.ok(blocks.get('/train').headers.includes('Cache-Control: public, max-age=60, stale-while-revalidate=300'));
  assert.ok(blocks.has('/train/'), '必须有 /train/ 路径块');
  assert.ok(blocks.get('/train/').headers.includes('Cache-Control: public, max-age=60, stale-while-revalidate=300'));
  const all = [...blocks.values()].flatMap((b) => b.headers).join('\n');
  assert.ok(blocks.get('/*').headers.some((h) => h.includes("script-src-attr 'none'")), '全局 CSP 保留 script-src-attr');
  assert.ok(blocks.get('/embed/daily/')?.headers.some((h) => h.includes('frame-ancestors *')), 'embed 覆盖保留 frame-ancestors *');
  assert.ok(all.includes("script-src-attr 'none'"));
});

test('P0-5 源码契约：运行时对外链接统一 /train，不再产出 /train.html 链接', () => {
  const cleanFiles = [
    'index.html',
    'public/assets/js/home.mjs',
    'public/how-to-play/index.html',
    'public/play/index.html',
    'games/knowledge-duel/lobby/index.html',
    'src/pages/knowledge-lobby.ts',
    'public/quiz/topic-cta.mjs',
    'public/js/sidebar.js',
    'public/css/js/sidebar.js',
    'public/shared/site-header.nav.js',
    'public/js/chrome-mem.js',
  ];
  for (const f of cleanFiles) {
    assert.ok(!read(f).includes('/train.html'), `${f} 不应再含 /train.html`);
  }
  const train = read('public/train.html');
  const trainTs = ['src/train/result.ts', 'src/train/online.ts'].map(read).join('\n');
  assert.ok(!train.includes('/train.html?') && !trainTs.includes('/train.html?'), 'train 内部分享/房链不应再含 /train.html?');
  assert.ok(read('src/train/result.ts').includes("location.origin + '/train?cat='"));
  assert.ok(read('src/train/online.ts').includes("url: location.origin + '/train?room='"));
  assert.ok(trainTs.includes('/train?room='), 'P1-1 房链保留 /train?room=');
  assert.ok(train.includes('dictVersion:94,'), 'dictVersion 保持 94');
});

test('P0-5 jsdom sidebar.js：Solo Train 链接为 /train', () => {
  const vc = new VirtualConsole();
  const dom = new JSDOM('<!doctype html><html data-site="memory"><body><main></main></body></html>', {
    runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://www.memoryduel.com/', virtualConsole: vc,
  });
  try {
    dom.window.eval(read('public/js/sidebar.js'));
    const doc = dom.window.document;
    assert.ok(doc.querySelector('#triSidebar a.sb-link[href="/train"]'), '侧栏存在 href=/train 链接');
    assert.equal(doc.querySelectorAll('#triSidebar a[href*="train.html"]').length, 0);
  } finally {
    dom.window.close();
  }
});
