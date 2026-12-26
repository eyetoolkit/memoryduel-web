import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const raw = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8');

function parseBlocks(text) {
  const map = new Map();
  let cur = null;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      cur = line.trim();
      map.set(cur, []);
    } else if (cur) {
      map.get(cur).push(line.trim());
    }
  }
  return map;
}
const blocks = parseBlocks(raw);

test('B12: 6 个 HTML 页面规则为 60s + SWR 300 且不再含 must-revalidate / no-store', () => {
  for (const route of ['/', '/train', '/train/', '/train.html', '/battle', '/battle/']) {
    const lines = (blocks.get(route) || []).join('\n');
    assert.ok(lines.includes('Cache-Control: public, max-age=60, stale-while-revalidate=300'), route + ' 缺少 SWR 缓存头');
    assert.ok(!lines.includes('must-revalidate'), route + ' 仍含 must-revalidate');
    assert.ok(!lines.includes('no-store'), route + ' 仍含 no-store');
  }
});

test('B12: /sw.js 保持 no-cache，hash 资产 immutable 与非 hash 覆盖不被破坏', () => {
  assert.ok((blocks.get('/sw.js') || []).join('\n').includes('Cache-Control: no-cache, must-revalidate'));
  for (const p of ['/assets/*', '/assets/train/*']) {
    assert.ok((blocks.get(p) || []).join('\n').includes('Cache-Control: public, max-age=31536000, immutable'));
  }
  assert.ok((blocks.get('/assets/quiz-data.v9.js') || []).join('\n').includes('Cache-Control: public, max-age=300, must-revalidate'));
  assert.ok((blocks.get('/*') || []).join('\n').length > 0, '/* 安全头规则保留');
});
