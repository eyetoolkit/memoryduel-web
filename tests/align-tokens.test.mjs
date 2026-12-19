/**
 * 三站对齐层守卫（2026-11-05 · 2026-12-20 升级 v3）
 * ------------------------------------------------------------
 * align.css 现在只做别名桥接：--md-* 必须指向 fe-shared v3 真相源，
 * 不得再复制任何色值；MemoryDuel 专属常量（对手色 / 高度 / 阴影）保留。
 * 纯 fs + node:assert，不联网、不启浏览器，可进 CI。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

/** 取出某选择器块内的自定义属性原始声明文本 */
function vars(src, selector) {
  const start = src.indexOf(selector);
  if (start < 0) return {};
  const open = src.indexOf('{', start);
  if (open < 0) return {};
  let depth = 0;
  let end = open;
  for (; end < src.length; end++) {
    if (src[end] === '{') depth++;
    else if (src[end] === '}') { depth--; if (depth === 0) break; }
  }
  const block = src.slice(open + 1, end);
  const out = {};
  for (const m of block.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) {
    out[m[1]] = m[2].trim();
  }
  return out;
}

const norm = (v) => String(v).replace(/\s+/g, '').toLowerCase();

const align = read('public/shared/align.css');
const truth = read('public/shared/tokens.css');
const aLight = vars(align, ':root');
const aDark = vars(align, 'html[data-theme="dark"]');

/** 亮色别名 → v3 令牌名 */
const LIGHT_MAP = {
  'md-page-bg': 'bg',
  'md-surface': 'surface',
  'md-surface-2': 'bg-subtle',
  'md-line': 'border',
  'md-line-strong': 'border-strong',
  'md-text': 'text',
  'md-text-mute': 'text-muted',
  'md-brand': 'brand-600',
  'md-brand-strong': 'brand-700',
  'md-brand-soft': 'brand-50',
  'md-brand-ring': 'brand-ring',
  'md-on-brand': 'on-brand',
  'md-ember': 'ember',
  'md-ember-soft': 'ember-soft',
  'md-success': 'success',
  'md-danger': 'danger',
  'md-r-card': 'r-card',
  'md-r-btn': 'r-btn',
  'md-disp': 'font-display',
  'md-ui': 'font-sans',
};

test('对齐层亮色别名逐项指向 fe-shared v3 真相源', () => {
  for (const [alias, source] of Object.entries(LIGHT_MAP)) {
    assert.ok(truth.includes(`--${source}:`), `tokens.css 缺少 --${source}`);
    assert.equal(norm(aLight[alias] || ''), `var(--${source})`, `--${alias} 应指向 --${source}`);
  }
});

test('对齐层暗色只覆写 brand 提亮档与阴影，其余自动跟随真相源', () => {
  assert.equal(norm(aDark['md-brand'] || ''), 'var(--brand-text)');
  assert.equal(norm(aDark['md-brand-strong'] || ''), 'var(--brand-text)');
  assert.equal(norm(aDark['md-brand-soft'] || ''), 'var(--brand-100)');
  // 除 on-brand 外，暗色块不得写死颜色字面量
  for (const [k, v] of Object.entries(aDark)) {
    if (k === 'md-on-brand' || k.startsWith('md-shadow')) continue;
    assert.ok(v.startsWith('var('), `暗色 --${k} 不应写死值：${v}`);
  }
});

test('主 CTA 亮暗两态都有成对的 on-brand 文字色，且不是琥珀配白字', () => {
  assert.equal(norm(aLight['md-on-brand']), 'var(--on-brand)');
  assert.equal(norm(aDark['md-on-brand']), '#0e1026');
  const nc = align.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/#(?:4f46e5|4338ca|3730a3|2e2588)/i.test(nc), 'align.css 不得写死品牌色');
});

test('深色舞台带占比硬上限 ≤40% 视口', () => {
  const h = aLight['md-band-max'] || '';
  const m = h.match(/^(\d+(?:\.\d+)?)vh$/);
  assert.ok(m, `--md-band-max 必须是 Nvh，实得 ${h}`);
  assert.ok(Number(m[1]) <= 40, `深色区上限 ${m[1]}vh 超过 40% 视口`);
});

const PAGES = [
  'index.html',
  'games/knowledge-duel/lobby/index.html',
  'public/train.html',
];

test('首页 / 大厅 / 对战页都消费同一份对齐层', () => {
  for (const p of PAGES) {
    assert.match(read(p), /href="\/shared\/align\.css(?:\?[^"]*)?"/, `${p} 必须引入 /shared/align.css`);
  }
});

test('三页 theme-color 统一冷纸底，且早脚本在暗色下改成同一暗底', () => {
  for (const p of PAGES) {
    const s = read(p);
    assert.match(s, /<meta name="theme-color" content="#F4F5F9">/, `${p} theme-color 必须是 #F4F5F9`);
    assert.match(s, /#12131F/, `${p} 早脚本/主题层必须在暗色下写 #12131F`);
  }
});

test('自造金色 #F5B300 已从三页皮肤层清除（统一走 --md-ember）', () => {
  const files = ['src/styles/home-arena.css', 'src/styles/knowledge-lobby.css', 'public/train.html'];
  for (const f of files) {
    assert.doesNotMatch(read(f), /#F5B300/i, `${f} 仍残留自造金色 #F5B300`);
  }
});
