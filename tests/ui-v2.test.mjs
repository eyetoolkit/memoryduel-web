/**
 * 站级 UI 主题守卫（memoryduel · 2026-12-20 v3）
 * ------------------------------------------------------------
 * 真相源：fe-shared /shared/tokens.css (v3) + /shared/ui-kit.css (v1)
 * 站点皮肤：public/css/shared/md-skin.css（仅纹理 / mono 字体 / 主题按钮）
 *
 * 机器守卫：
 *  1) 共享 tokens v3 关键值（靛蓝 / 冷纸 / Sora / 18·11 圆角 / 暗色）且无琥珀橙
 *  2) 共享 ui-kit v1 组件完整（按钮 / 卡片 / 焦点环 / 暗色 / 减动效 / 触控）
 *  3) 全部页面恰好加载 1 次 shared/tokens?v=v3 + 1 次 shared/ui-kit?v=v1，
 *     且顺序 tokens → ui-kit、都在 </head> 前
 *  4) 引用 md-skin 的页面版本统一 v3（旧 v2 清场），tri-ui / 旧 tokens 不再出现
 *  5) 4 个题库生成器模板输出新引用
 *  6) 皮肤层不重声明品牌/中性令牌，不残留琥珀橙 / 暖纸
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const stripCssComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');
const stripHtmlComments = (s) => s.replace(/<!--[\s\S]*?-->/g, '');

function htmlFiles() {
  const out = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (['node_modules', 'dist', '.git'].includes(e.name)) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.html')) out.push(path.relative(ROOT, p));
    }
  })(ROOT);
  return out;
}

const TOKENS = read('public/shared/tokens.css');
const TOKENS_NC = stripCssComments(TOKENS);
const KIT = read('public/shared/ui-kit.css');
const SKIN = read('public/css/shared/md-skin.css');
const SKIN_NC = stripCssComments(SKIN);

test('ui-v3: shared/tokens.css 对齐 fe-shared（靛蓝 #4F46E5，无琥珀橙）', () => {
  assert.match(TOKENS_NC, /--brand-600:\s*#4F46E5/i);
  assert.match(TOKENS_NC, /--brand-700:\s*#4338CA/i);
  assert.match(TOKENS_NC, /--bg:\s*#F4F5F9/i);
  assert.match(TOKENS_NC, /--surface:\s*#FFFFFF/i);
  assert.match(TOKENS_NC, /--border:\s*#E3E6F0/i);
  assert.doesNotMatch(TOKENS_NC, /#EA580C|#FAF6F1/i, 'tokens.css 不得残留琥珀橙 / 暖纸');
  // 三站同值：不再按 data-site 分叉品牌色
  assert.doesNotMatch(TOKENS_NC, /html\[data-site=/i, 'v3 起令牌不再按 data-site 分叉');
});

test('ui-v3: shared/tokens.css 字体 Sora / Space Grotesk 双档 / 圆角 18·11 / 暗色', () => {
  assert.match(TOKENS_NC, /font-family:\s*'Sora'[^}]*\/fonts\/sora-latin\.woff2/);
  assert.match(TOKENS_NC, /font-family:\s*'Space Grotesk'[^}]*space-grotesk-latin-400\.woff2/);
  assert.match(TOKENS_NC, /font-family:\s*'Space Grotesk'[^}]*space-grotesk-latin-700\.woff2/);
  assert.match(TOKENS_NC, /--font-sans:\s*'Sora'/);
  assert.match(TOKENS_NC, /--font-display:\s*'Space Grotesk'/);
  assert.match(TOKENS_NC, /--r-card:\s*18px/);
  assert.match(TOKENS_NC, /--r-btn:\s*11px/);
  assert.match(TOKENS_NC, /--dur-base:\s*240ms/);
  assert.match(TOKENS_NC, /--focus-ring:/);
  // 暗色面
  assert.match(TOKENS_NC, /--bg:\s*#12131F/i);
  assert.match(TOKENS_NC, /--surface:\s*#1A1B2E/i);
  assert.match(TOKENS_NC, /--border:\s*#2D2E48/i);
  assert.match(TOKENS_NC, /--brand-50:\s*#1D1F45/i);
  assert.match(TOKENS_NC, /--brand-text:\s*#A5B4FC/i);
});

test('ui-v3: shared/ui-kit.css v1 组件完整（按钮 · 卡片 · 焦点 · 暗色 · 减动效 · 触控）', () => {
  for (const sel of ['.btn-primary', '.btn-secondary', '.card', '.chip', ':focus-visible', 'html[data-theme="dark"]']) {
    assert.ok(KIT.includes(sel), `ui-kit.css 缺少 ${sel}`);
  }
  assert.match(KIT, /prefers-reduced-motion:\s*no-preference/);
  assert.match(KIT, /pointer:\s*coarse/);
  assert.match(KIT, /0 3px 0 var\(--brand-800/);
  assert.ok(!KIT.includes('--tb-'), 'ui-kit 不得混入 tri-ui 的 --tb-* 命名空间');
});

test('ui-v3: 站点皮肤 md-skin.css 只留专属层（纹理 / mono / 主题按钮），不重声明品牌令牌', () => {
  assert.ok(SKIN.includes('.md-theme'), 'md-skin.css 缺少 .md-theme');
  assert.match(SKIN, /font-family:\s*'JetBrains Mono'/);
  assert.match(SKIN_NC, /background-image:/);
  assert.ok(!/--brand-\d+\s*:/i.test(SKIN_NC), 'md-skin.css 不得重声明品牌令牌');
  assert.ok(!SKIN.includes('--tb-'), 'md-skin.css 不得混入 --tb-*');
});

test('ui-v3: 全部页面恰好 1 次 tokens?v=v3 + 1 次 ui-kit?v=v1，且顺序 tokens → ui-kit 在 head 内', () => {
  const files = htmlFiles();
  assert.ok(files.length >= 280, `HTML 页面只有 ${files.length} 个`);
  const bad = [];
  for (const f of files) {
    const s = stripHtmlComments(read(f));
    const nTok = (s.match(/\/shared\/tokens\.css\?v=v3/g) || []).length;
    const nKit = (s.match(/\/shared\/ui-kit\.css\?v=v1/g) || []).length;
    if (nTok !== 1) bad.push(`${f} tokens×${nTok}`);
    if (nKit !== 1) bad.push(`${f} ui-kit×${nKit}`);
    const iTok = s.indexOf('/shared/tokens.css?v=v3');
    const iKit = s.indexOf('/shared/ui-kit.css?v=v1');
    const iHeadEnd = s.indexOf('</head>');
    if (iTok < 0 || iKit < 0 || iTok > iKit) bad.push(`${f} 顺序错`);
    if (iHeadEnd < 0 || iKit > iHeadEnd) bad.push(`${f} ui-kit 不在 </head> 前`);
    if (/md-skin\.css\?v=v2/.test(s)) bad.push(`${f} md-skin 旧版本 v2`);
    if (/tri-ui\.css|\/css\/shared\/tokens\.css/.test(s)) bad.push(`${f} 引用已退场旧层`);
  }
  assert.deepEqual(bad, [], `页面引用异常：\n${bad.slice(0, 12).join('\n')}`);
});

test('ui-v3: quiz.css 版本统一 qz4，4 个题库生成器模板输出新引用', () => {
  const files = htmlFiles();
  const quizPages = files.filter((f) => /quiz\.css\?v=/.test(read(f)));
  assert.ok(quizPages.length >= 200, `引用 quiz.css 的页面只有 ${quizPages.length} 个`);
  const qz = new Set();
  for (const f of quizPages) for (const m of read(f).matchAll(/quiz\.css\?v=([a-z0-9]+)/g)) qz.add(m[1]);
  assert.deepEqual([...qz], ['qz4'], `quiz.css 版本不统一：${[...qz].join(', ')}`);

  const gens = [
    'scripts/quiz/gen-quiz-pages.mjs',
    'scripts/quiz/gen-money-pages.mjs',
    'scripts/quiz/gen-category-pages.mjs',
    'scripts/quiz/gen-quiz-locales.mjs',
  ];
  for (const g of gens) {
    const s = read(g);
    assert.ok(s.includes('/shared/tokens.css?v=v3'), `${g} 未输出 tokens v3`);
    assert.ok(s.includes('/shared/ui-kit.css?v=v1'), `${g} 未输出 ui-kit v1`);
    assert.ok(s.includes('/css/shared/md-skin.css?v=v3'), `${g} 未输出 md-skin v3`);
  }
});

test('ui-v3: 旧层已退场（public/css/shared/tokens.css 与 public/shared/tri-ui.css 不存在）', () => {
  assert.ok(!fs.existsSync(path.join(ROOT, 'public/css/shared/tokens.css')));
  assert.ok(!fs.existsSync(path.join(ROOT, 'public/shared/tri-ui.css')));
  assert.ok(fs.existsSync(path.join(ROOT, 'public/shared/align.css')), 'public/shared/align.css 缺失');
});

test('ui-v3: 页面/皮肤不再残留琥珀橙 / 暖纸十六进制', () => {
  const LEGACY = /#(?:ea580c|c2410c|ff8a3d|ffb27a|fff7ed|faf6f1|f5f1ea)\b/i;
  const offenders = [];
  for (const f of htmlFiles()) {
    if (f.startsWith('public/shared/')) continue;
    if (LEGACY.test(stripCssComments(stripHtmlComments(read(f))))) offenders.push(f);
  }
  for (const f of ['public/css/shared/md-skin.css', 'public/quiz/quiz.css', 'src/styles/daily-challenge.css', 'src/styles/home.css']) {
    if (LEGACY.test(stripCssComments(read(f)))) offenders.push(f + ' (css)');
  }
  assert.deepEqual(offenders, [], `仍有遗留琥珀橙/暖纸：${offenders.join(', ')}`);
});
