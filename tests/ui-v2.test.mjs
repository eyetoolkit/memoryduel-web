/**
 * 站级 UI v2 守卫（2026-12-19）
 * ------------------------------------------------------------
 * 背景：记忆对决首页早已是「靛蓝 + 冷纸 + Sora/Space Grotesk」，
 * 但 274 个旧 DUEL-DS 页面（题库页 / 每日挑战 / 会员 / 关于 / 条款 等）
 * 还停在琥珀橙 #EA580C + 暖纸 #FAF6F1 + Inter，两边视觉割裂。
 * UI v2 把旧令牌文件对齐到 fe-shared 靛蓝体系，并新增站级皮肤层
 * public/css/shared/md-skin.css 注入全部旧页面。
 *
 * 本测试机器守卫：
 *  1) tokens.css 已是靛蓝 / 冷纸 / Sora，且无遗留琥珀橙（注释除外）
 *  2) md-skin.css 存在且包含关键皮肤层（按钮、卡片、焦点环、暗色、减动效）
 *  3) 所有引用 tokens.css 的页面都恰好注入一次 md-skin.css?v=v2
 *  4) quiz.css 缓存版本统一 qz3；4 个题库生成器模板带皮肤层
 *  5) 不触碰三站共享 public/shared/*（fe-shared 真相源）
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
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.html')) out.push(path.relative(ROOT, p));
    }
  })(path.join(ROOT, 'public'));
  out.push('index.html', 'battle.html');
  return out;
}

const TOKENS = read('public/css/shared/tokens.css');
const TOKENS_NC = stripCssComments(TOKENS);
const SKIN = read('public/css/shared/md-skin.css');

test('ui-v2: tokens.css 对齐 fe-shared 靛蓝（品牌槽位 #4F46E5，无琥珀橙）', () => {
  const memIdx = TOKENS_NC.indexOf('html[data-site="memory"]');
  assert.ok(memIdx > 0, 'tokens.css 缺少 html[data-site="memory"] 块');
  const memBlock = TOKENS_NC.slice(memIdx, memIdx + 1400);
  assert.match(memBlock, /--brand-600:\s*#4F46E5/i, 'memory 品牌 600 必须是 #4F46E5');
  assert.match(memBlock, /--brand-700:\s*#4338CA/i, 'memory 品牌 700 必须是 #4338CA');
  assert.match(memBlock, /--bg:\s*#F4F5F9/i, 'memory 冷纸底必须是 #F4F5F9');
  assert.doesNotMatch(memBlock, /#EA580C|#FAF6F1/i, 'memory 块内不得残留琥珀橙 / 暖纸');
  assert.doesNotMatch(TOKENS_NC, /#EA580C/i, 'tokens.css 正文不得残留 #EA580C（仅允许历史注释）');
});

test('ui-v2: tokens.css 字体 Sora / 圆角 18·11 / 暗色面与 fe-shared 一致', () => {
  assert.match(TOKENS_NC, /@font-face\s*\{[^}]*font-family:\s*'Sora'[^}]*\/fonts\/sora-latin\.woff2/, '缺少 Sora @font-face');
  assert.match(TOKENS_NC, /--font-sans:\s*'Sora'/, '缺少 --font-sans: Sora');
  assert.match(TOKENS_NC, /--font-display:\s*'Space Grotesk'/, '缺少 --font-display: Space Grotesk');
  assert.match(TOKENS_NC, /--r-card:\s*18px/, '缺少 --r-card: 18px');
  assert.match(TOKENS_NC, /--r-btn:\s*11px/, '缺少 --r-btn: 11px');
  assert.match(TOKENS_NC, /--dur-base:\s*240ms/, '缺少动效节奏令牌 --dur-base');
  assert.match(TOKENS_NC, /--focus-ring:/, '缺少焦点环令牌 --focus-ring');
  // 暗色面
  assert.match(TOKENS_NC, /--bg:\s*#12131F/i);
  assert.match(TOKENS_NC, /--surface:\s*#1A1B2E/i);
  assert.match(TOKENS_NC, /--border:\s*#2D2E48/i);
  // 暗色品牌浅槽必须是深靛蓝面（否则浅底上的 --brand-50 会变成刺眼亮块）
  assert.match(TOKENS_NC, /--brand-50:\s*#1D1F45/i);
  assert.match(TOKENS_NC, /--brand-text:\s*#A5B4FC/i);
});

test('ui-v2: md-skin.css 皮肤层完整（按钮 · 卡片 · 焦点 · 暗色 · 减动效 · 触控）', () => {
  assert.ok(SKIN.length > 3000, 'md-skin.css 内容过短');
  for (const sel of ['.btn-primary', '.btn-outline', '.card', '.chip', ':focus-visible', 'html[data-theme="dark"]']) {
    assert.ok(SKIN.includes(sel), `md-skin.css 缺少 ${sel}`);
  }
  assert.match(SKIN, /prefers-reduced-motion:\s*no-preference/, '皮肤层过渡动画需包在 reduced-motion 保护内');
  assert.match(SKIN, /pointer:\s*coarse/, '缺少触控 44px 最小高度兜底');
  assert.match(SKIN, /0 3px 0 var\(--brand-800/, '主按钮缺少 3D 下沿');
});

test('ui-v2: 所有旧令牌页面恰好注入一次 md-skin.css?v=v2 且 tokens.css 版本为 v2', () => {
  const files = htmlFiles();
  const tokPages = files.filter((f) => read(f).includes('/css/shared/tokens.css'));
  assert.ok(tokPages.length >= 270, `引用 tokens.css 的页面只有 ${tokPages.length} 个，疑似批量注入回退`);
  const bad = [];
  for (const f of tokPages) {
    const s = read(f);
    const skins = (s.match(/md-skin\.css\?v=v2/g) || []).length;
    if (skins !== 1) bad.push(`${f} md-skin×${skins}`);
    if (/tokens\.css\?v=(?!v2)/.test(s)) bad.push(`${f} tokens 旧版本`);
    if (!s.includes('</head>') || s.indexOf('md-skin.css') > s.indexOf('</head>')) bad.push(`${f} md-skin 不在 </head> 前`);
  }
  assert.deepEqual(bad, [], `皮肤层注入异常：\n${bad.slice(0, 10).join('\n')}`);
});

test('ui-v2: quiz.css 版本统一 qz3，4 个题库生成器模板带皮肤层', () => {
  const files = htmlFiles();
  const quizPages = files.filter((f) => /quiz\.css\?v=/.test(read(f)));
  assert.ok(quizPages.length >= 250, `引用 quiz.css 的页面只有 ${quizPages.length} 个`);
  const qz = new Set();
  for (const f of quizPages) for (const m of read(f).matchAll(/quiz\.css\?v=([a-z0-9]+)/g)) qz.add(m[1]);
  assert.deepEqual([...qz], ['qz3'], `quiz.css 版本不统一：${[...qz].join(', ')}`);

  const gens = [
    'scripts/quiz/gen-quiz-pages.mjs',
    'scripts/quiz/gen-money-pages.mjs',
    'scripts/quiz/gen-category-pages.mjs',
    'scripts/quiz/gen-quiz-locales.mjs',
  ];
  for (const g of gens) {
    const s = read(g);
    assert.ok(s.includes('md-skin.css?v=v2'), `${g} 未输出 md-skin.css?v=v2`);
    assert.ok(s.includes('tokens.css?v=v2'), `${g} 未输出 tokens.css?v=v2`);
  }
});

test('ui-v2: 内容页内联样式不再含遗留琥珀橙 / 暖纸十六进制', () => {
  const LEGACY = /#(?:ea580c|c2410c|ff8a3d|ffb27a|fff7ed|faf6f1|f5f1ea)\b/i;
  const offenders = [];
  for (const f of htmlFiles()) {
    if (f.startsWith('public/shared/')) continue;
    if (LEGACY.test(stripCssComments(stripHtmlComments(read(f))))) offenders.push(f);
  }
  for (const f of ['public/css/shared/tokens.css', 'public/quiz/quiz.css', 'src/styles/daily-challenge.css', 'src/styles/home.css']) {
    const s = stripCssComments(read(f));
    if (LEGACY.test(s)) offenders.push(f + ' (css)');
  }
  assert.deepEqual(offenders, [], `仍有遗留琥珀橙/暖纸：${offenders.join(', ')}`);
});

test('ui-v2: 三站共享 public/shared/* 未被改动（fe-shared 真相源）', () => {
  const shared = read('public/shared/tokens.css');
  assert.match(shared, /--brand-600:\s*#4F46E5/i, 'public/shared/tokens.css 应仍是 fe-shared 靛蓝真相源');
  assert.doesNotMatch(stripCssComments(shared), /#FAF6F1/i, 'public/shared/tokens.css 不应被改成暖纸');
  assert.ok(fs.existsSync(path.join(ROOT, 'public/shared/align.css')), 'public/shared/align.css 缺失');
  assert.ok(fs.existsSync(path.join(ROOT, 'public/shared/tri-ui.css')), 'public/shared/tri-ui.css 缺失');
  // 皮肤层不得重新声明 --tb-* 令牌（那是 tri-ui 的领地）
  assert.doesNotMatch(SKIN, /--tb-[a-z0-9-]+\s*:/, 'md-skin.css 不得声明 --tb-* 令牌');
});
