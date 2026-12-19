/**
 * 三站统一 UI 主题守卫（2026-12-20 · fe-shared v3 + ui-kit v1）
 * ------------------------------------------------------------
 * 同一份测试在三仓（memoryduel / boardduel / numeriduel）逐字一致。
 * 守卫：
 *  1) 同步锁 shared-sync.lock.json 的 tokens.css / ui-kit.css sha256 与实际文件一致
 *  2) tokens v3 关键令牌与 ui-kit v1 关键组件存在
 *  3) 字体文件齐全且权限 644；不再引用旧单文件 space-grotesk-latin.woff2
 *  4) 旧层退场：tri-ui.css / 旧 css/shared/tokens.css 无引用、文件已删
 *  5) 派生产物与真相源逐字节一致（boardduel _shared-tokens / numeriduel vendor）
 *  6) 引用 /shared/tokens.css 的页面必须带 ?v=v3 且配一张 ui-kit?v=v1（tokens → ui-kit）
 *  7) 共享层之外不得再声明 --brand-50…900 品牌键（单一真相源）
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const exists = (p) => fs.existsSync(path.join(ROOT, p));
const stripCss = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');
const stripHtml = (s) => s.replace(/<!--[\s\S]*?-->/g, '');
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'legacy', '_tools']);

function walk(dir, ext, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name) || e.name.startsWith('dist.bak')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, ext, out);
    else if (e.name.endsWith(ext)) out.push(path.relative(ROOT, p));
  }
  return out;
}

const htmlFiles = () => walk(ROOT, '.html');
const cssFiles = () => walk(ROOT, '.css');
const sha = (s) => crypto.createHash('sha256').update(s.replace(/\r\n/g, '\n')).digest('hex');

test('ui-theme: 共享令牌 v3 与组件 kit v1 存在且核心内容完整', () => {
  const tokens = read('public/shared/tokens.css');
  assert.ok(tokens.includes('--brand-600: #4F46E5;'));
  assert.ok(tokens.includes('--r-card: 18px;') && tokens.includes('--r-btn: 11px;'));
  assert.ok(tokens.includes('--font-sans:') && tokens.includes('--font-display:'));
  assert.ok(tokens.includes('html[data-theme="dark"]'));
  const kit = read('public/shared/ui-kit.css');
  for (const sel of ['.btn-primary', ':focus-visible', 'html[data-theme="dark"]', 'prefers-reduced-motion: no-preference']) {
    assert.ok(kit.includes(sel), `ui-kit.css 缺少 ${sel}`);
  }
});

test('ui-theme: sync-shared 锁文件哈希与 public/shared 产物一致', () => {
  const lockPath = 'scripts/shared-sync.lock.json';
  assert.ok(exists(lockPath), '缺少 scripts/shared-sync.lock.json');
  const lock = JSON.parse(read(lockPath));
  assert.ok(lock.files && typeof lock.files === 'object', 'lock 缺少 files');
  for (const rel of ['public/shared/tokens.css', 'public/shared/ui-kit.css']) {
    assert.ok(lock.files[rel], `lock 未记录 ${rel}`);
    assert.equal(sha(read(rel)), lock.files[rel], `${rel} 与 lock 哈希不一致（改完请跑 npm run sync:shared 或确认产物）`);
  }
});

test('ui-theme: 字体文件齐全且权限 644，不再引用旧单文件 Space Grotesk', () => {
  const required = [
    'sora-latin.woff2',
    'space-grotesk-latin-400.woff2',
    'space-grotesk-latin-700.woff2',
    'jetbrains-mono-latin-500.woff2',
    'jetbrains-mono-latin-700.woff2',
  ];
  for (const f of required) {
    const p = path.join(ROOT, 'public/fonts', f);
    assert.ok(fs.existsSync(p), `缺少字体 public/fonts/${f}`);
    const mode = fs.statSync(p).mode & 0o777;
    assert.equal(mode, 0o644, `public/fonts/${f} 权限应为 644，实得 ${mode.toString(8)}`);
  }
  const bad = [];
  for (const f of [...htmlFiles(), ...cssFiles()]) {
    const s = read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '');
    if (/space-grotesk-latin\.woff2/.test(s)) bad.push(f);
  }
  assert.deepEqual(bad, [], `仍引用旧单文件字体：${bad.join(', ')}`);
});

test('ui-theme: 旧层 tri-ui.css 与旧 css/shared/tokens.css 已退场', () => {
  assert.ok(!exists('public/shared/tri-ui.css'), 'public/shared/tri-ui.css 应已删除');
  assert.ok(!exists('public/css/shared/tokens.css'), 'public/css/shared/tokens.css 应已删除');
  const bad = [];
  for (const f of [...htmlFiles(), ...cssFiles()]) {
    const s = stripHtml(stripCss(read(f)));
    if (/tri-ui\.css|\/css\/shared\/tokens\.css/.test(s)) bad.push(f);
  }
  assert.deepEqual(bad, [], `仍引用已退场旧层：${bad.join(', ')}`);
});

test('ui-theme: 派生产物与真相源逐字节一致（存在才检）', () => {
  const truth = read('public/shared/tokens.css');
  if (exists('src/styles/_shared-tokens.css')) {
    assert.equal(read('src/styles/_shared-tokens.css'), truth, 'src/styles/_shared-tokens.css 应与 public/shared/tokens.css 一致');
  }
  if (exists('vendor/tri-design-system/src/styles/tokens.css')) {
    assert.equal(read('vendor/tri-design-system/src/styles/tokens.css'), truth, 'vendor tokens.css 应与 public/shared/tokens.css 一致');
  }
});

test('ui-theme: 引用共享 tokens 的页面版本/顺序一致（tokens?v=v3 → ui-kit?v=v1）', () => {
  const bad = [];
  for (const f of htmlFiles()) {
    const s = stripHtml(read(f));
    if (!/\/shared\/tokens\.css/.test(s)) continue;
    if (!/\/shared\/tokens\.css\?v=v3/.test(s)) bad.push(`${f} tokens 未带 ?v=v3`);
    if ((s.match(/\/shared\/ui-kit\.css\?v=v1/g) || []).length !== 1) bad.push(`${f} 缺少/重复 ui-kit?v=v1`);
    if (s.indexOf('/shared/tokens.css?v=v3') > s.indexOf('/shared/ui-kit.css?v=v1')) bad.push(`${f} 顺序错`);
    if (/md-skin\.css\?v=v2/.test(s)) bad.push(`${f} md-skin 旧版本 v2`);
  }
  assert.deepEqual(bad, [], `页面引用异常：\n${bad.slice(0, 12).join('\n')}`);
});

test('ui-theme: 品牌色阶声明只允许出现在共享真相源/其派生副本', () => {
  const allowed = new Set([
    'public/shared/tokens.css',
    'src/styles/_shared-tokens.css',
    'vendor/tri-design-system/src/styles/tokens.css',
  ]);
  const bad = [];
  for (const f of [...cssFiles(), ...htmlFiles()]) {
    if (allowed.has(f) || f.startsWith('public/shared/')) continue;
    // 游戏局内调色板白名单（棋盘 / 对局舞台的专属血色，不改玩法视觉血统）
    if (f.startsWith('src/games/') || f.startsWith('games/')) continue;
    const s = stripHtml(stripCss(read(f)));
    if (/--brand-(?:50|100|200|400|500|600|700|800|900)\s*:/.test(s)) bad.push(f);
  }
  assert.deepEqual(bad, [], `共享层之外仍声明品牌令牌：${bad.join(', ')}`);
});
