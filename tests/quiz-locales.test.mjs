/**
 * 16 个 featured quiz 的 de/es/fr/zh/ja 本地化页 + hreflang 互链 + sitemap 互链。
 * 纯静态断言：页面存在、lang/canonical 正确、hreflang 成环（en/de/es/fr/zh-CN/ja/x-default）、
 * #qz-data 结构完整且选项下标合法、与英文页题量一致、sitemap-quiz.xml 收录题干页+本地化页+分类页（动态基线）。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = 'https://www.memoryduel.com';
const SLUGS = [
  'capitals', 'christmas', 'countries', 'disney', 'flags', 'food', 'harry-potter', 'human-body',
  'marvel', 'movies', 'music', 'periodic-table', 'pokemon', 'sports', 'star-wars', 'us-presidents', 'us-states', 'world-war',
];
const LANGS = ['de', 'es', 'fr', 'zh', 'ja'];
const ALL = ['en', ...LANGS];
/* 路径语言码 → hreflang/html lang 码（zh 路径前缀 /zh/，hreflang 用 zh-CN，与核心页一致） */
const HL = { en: 'en', de: 'de', es: 'es', fr: 'fr', zh: 'zh-CN', ja: 'ja' };
const OG_LOCALE = { de: 'de_DE', es: 'es_ES', fr: 'fr_FR', zh: 'zh_CN', ja: 'ja_JP' };
const p = (...s) => path.join(root, ...s);
const read = (f) => fs.readFileSync(p(f), 'utf8');

const urlOf = (lang, slug) => (lang === 'en' ? `${SITE}/quiz/${slug}/` : `${SITE}/${lang}/quiz/${slug}/`);

function qzData(html, label) {
  const m = html.match(/<script type="application\/json" id="qz-data">([\s\S]*?)<\/script>/);
  assert.ok(m, `${label}: 缺少 #qz-data`);
  return JSON.parse(m[1]);
}

function alternates(html) {
  const out = {};
  const lines = html.split('\n').filter((l) => l.includes('rel="alternate"') && l.includes('hreflang='));
  for (const l of lines) {
    const m = l.match(/hreflang="([^"]+)"\s+href="([^"]+)"/);
    if (m) out[m[1]] = m[2];
  }
  return { map: out, count: lines.length };
}

function checkAlternates(html, slug, selfLang) {
  const { map, count } = alternates(html);
  assert.equal(count, ALL.length + 1, `${selfLang}/${slug}: alternate 行数应为 ${ALL.length + 1}，实际 ${count}`);
  for (const l of ALL) assert.equal(map[HL[l]], urlOf(l, slug), `${selfLang}/${slug}: hreflang=${HL[l]} 指向错误`);
  assert.equal(map['x-default'], urlOf('en', slug), `${selfLang}/${slug}: x-default 应指向英文页`);
  assert.equal(map[HL[selfLang]], urlOf(selfLang, slug), `${selfLang}/${slug}: 自身 hreflang 未指向自身`);
}

function checkQz(data, label, expectCount) {
  assert.ok(data && typeof data.t === 'string' && data.t.length > 0, `${label}: 缺少标题 t`);
  assert.ok(Array.isArray(data.q) && data.q.length > 0, `${label}: 题目为空`);
  if (expectCount != null) assert.equal(data.q.length, expectCount, `${label}: 题量与英文页不一致`);
  for (const [i, item] of data.q.entries()) {
    const [q, opts, c, e] = item;
    assert.ok(typeof q === 'string' && q.trim().length >= 4, `${label} #${i}: 题干过短`);
    assert.ok(Array.isArray(opts) && opts.length >= 2 && opts.length <= 6, `${label} #${i}: 选项数异常`);
    assert.ok(opts.every((o) => typeof o === 'string' && o.trim().length > 0), `${label} #${i}: 存在空选项`);
    assert.ok(Number.isInteger(c) && c >= 0 && c < opts.length, `${label} #${i}: 正确下标 c=${c} 越界`);
    assert.ok(typeof e === 'string' && e.trim().length >= 8, `${label} #${i}: 解析过短`);
  }
}

let pageCount = 0;
for (const slug of SLUGS) {
  const enHtml = read(`public/quiz/${slug}/index.html`);
  const enData = qzData(enHtml, `en/${slug}`);
  assert.equal((enHtml.match(/<html lang="en"/g) || []).length, 1, `en/${slug}: html lang 应为 en`);
  assert.ok(enHtml.includes(`<link rel="canonical" href="${urlOf('en', slug)}">`), `en/${slug}: canonical 未指向自身`);
  checkAlternates(enHtml, slug, 'en');

  for (const lang of LANGS) {
    const rel = `public/${lang}/quiz/${slug}/index.html`;
    assert.ok(fs.existsSync(p(rel)), `${rel} 不存在`);
    const html = read(rel);
    const label = `${lang}/${slug}`;
    assert.ok(html.includes(`<html lang="${HL[lang]}"`), `${label}: html lang 应为 ${HL[lang]}`);
    assert.ok(html.includes(`<link rel="canonical" href="${urlOf(lang, slug)}">`), `${label}: canonical 未指向自身`);
    assert.ok(html.includes(`<meta property="og:locale" content="${OG_LOCALE[lang]}">`), `${label}: og:locale 缺失`);
    checkAlternates(html, slug, lang);
    assert.ok(html.includes('id="qz-data"'), `${label}: 无 qz-data`);
    assert.ok(html.includes('/quiz/quiz.js?v=qz2'), `${label}: 未引用 quiz.js`);
    // JSON-LD 的 inLanguage 与语言一致
    assert.ok(/"inLanguage":"(de|de-DE|es|es-ES|fr|fr-FR)"/.test(html) || html.includes(`"inLanguage":"${lang}`), `${label}: JSON-LD 缺 inLanguage`);
    const data = qzData(html, label);
    checkQz(data, label, enData.q.length);
    pageCount++;
  }
}
assert.equal(pageCount, SLUGS.length * LANGS.length, `本地化页数量应为 ${SLUGS.length * LANGS.length}`);

// sitemap-quiz.xml：252 条、含 xhtml 命名空间、本地化 URL 全部收录、featured 页互链
const sm = read('public/sitemap-quiz.xml');
assert.ok(sm.includes('xmlns:xhtml="http://www.w3.org/1999/xhtml"'), 'sitemap 缺 xhtml 命名空间');
const locs = [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
// Q1 回归修复（2026-12-17）：分类聚合页（gen-category-pages.mjs 生成，包在
// CATEGORY-PAGES 标记块内）会让总数从 221 增长。用动态基线：题干页/本地化页/hub
// 的稳定部分 252 + 标记块内实际的分类页 URL 数，避免新增/删除分类页时再打破断言。
// 2026-12-19：/quiz/ 题库索引（含 5 个本地化版本）移入主 sitemap.xml（核心 14 页 × 6 语言），
// sitemap-quiz.xml 不再重复收录该 hub，故基线 253 → 252。
const categoryBlock = sm.match(/<!-- CATEGORY-PAGES:START -->[\s\S]*?<!-- CATEGORY-PAGES:END -->/);
const categoryUrlCount = categoryBlock
  ? [...categoryBlock[0].matchAll(/<loc>([^<]+)<\/loc>/g)].length
  : 0;
// P1-1（2026-12-22）：普通 topic 页多语版本由 gen-topic-locales.mjs 生成，数量随试点范围变化。
// 用磁盘上实际存在的 <lang>/quiz/<slug>/ 页面（排除 featured SLUGS）动态计基线，避免硬编码 URL 数。
const featuredSet = new Set(SLUGS);
let topicLocaleUrlCount = 0;
for (const l of LANGS) {
  const d = p('public', l, 'quiz');
  if (!fs.existsSync(d)) continue;
  for (const name of fs.readdirSync(d)) {
    if (!featuredSet.has(name) && fs.existsSync(p('public', l, 'quiz', name, 'index.html'))) topicLocaleUrlCount++;
  }
}
const FEATURED_CORE = 252 - 16 * (LANGS.length + 1); // 252 基线 = 核心页 + 16 个 featured topic 的 96 页
const expectedLocs = FEATURED_CORE + SLUGS.length * (LANGS.length + 1) + categoryUrlCount + topicLocaleUrlCount;
assert.equal(locs.length, expectedLocs, `sitemap-quiz 应有 ${expectedLocs} 条 URL（252 基线 + ${categoryUrlCount} 分类页 + ${topicLocaleUrlCount} topic 多语页），实际 ${locs.length}`);
assert.ok(!locs.includes(`${SITE}/quiz/`), 'sitemap-quiz 不应再收录 /quiz/ hub（已由 sitemap.xml 收录 6 语言版本）');
assert.equal(new Set(locs).size, locs.length, 'sitemap-quiz 存在重复 URL');
for (const slug of SLUGS) {
  for (const l of ALL) assert.ok(locs.includes(urlOf(l, slug)), `sitemap 缺 ${urlOf(l, slug)}`);
  const block = sm.split('\n').find((ln) => ln.includes(`<loc>${urlOf('en', slug)}</loc>`));
  assert.ok(block, `sitemap 缺 ${urlOf('en', slug)} 行`);
  for (const l of ALL) {
    assert.ok(block.includes(`hreflang="${HL[l]}" href="${urlOf(l, slug)}"`), `sitemap ${slug} 缺 hreflang=${HL[l]}`);
  }
  assert.ok(block.includes(`hreflang="x-default" href="${urlOf('en', slug)}"`), `sitemap ${slug} 缺 x-default`);
}
// 未本地化的 topic 页不应出现 xhtml:link。
// P1-1 后 festival 已本地化，改用一个确实未本地化的 topic（如 20th-century）作样本。
const unlocalizedSlug = '20th-century';
const stillUnlocalized = !fs.existsSync(p('public', LANGS[0], 'quiz', unlocalizedSlug, 'index.html'));
if (stillUnlocalized) {
  const topicLine = sm.split('\n').find((ln) => ln.includes(`<loc>${SITE}/quiz/${unlocalizedSlug}/</loc>`));
  assert.ok(!topicLine || !topicLine.includes('xhtml:link'), '未本地化的 topic 页不应带 xhtml:link');
}

// 2026-12-19 第二步：本地化专题页内链全部走路径前缀，不再出现 ?lang=xx
const sampleZh = read('public/zh/quiz/capitals/index.html');
assert.ok(!sampleZh.includes('?lang='), '本地化专题页不应再出现 ?lang= 链接');
assert.ok(sampleZh.includes('href="/zh/"'), 'zh 专题页 logo/首页应指向 /zh/');
assert.ok(sampleZh.includes('href="/zh/quiz/"'), 'zh 专题页「全部测验」应指向 /zh/quiz/（本地化题库索引）');
assert.ok(sampleZh.includes('href="/zh/daily/"'), 'zh 专题页页脚应指向 /zh/daily/');
for (const lang of LANGS) {
  for (const slug of SLUGS) {
    const html = read('public/' + lang + '/quiz/' + slug + '/index.html');
    assert.ok(!html.includes('?lang='), lang + '/' + slug + ' 仍含 ?lang= 链接');
    assert.ok(html.includes('href="/' + lang + '/quiz/"'), lang + '/' + slug + ' 缺 /' + lang + '/quiz/ 链接');
  }
}

// 2026-12-19：题库索引 172 个主题名 + 16 个精选短标题本地化（data/quiz-topic-l10n.json + data-quiz-label）
const topicL10n = JSON.parse(read('data/quiz-topic-l10n.json'));
const topicKeys = Object.keys(topicL10n);
assert.equal(topicKeys.length, 174, `data/quiz-topic-l10n.json 应有 174 个主题，实际 ${topicKeys.length}`);
for (const [slug, rec] of Object.entries(topicL10n)) {
  for (const l of ALL) {
    const v = rec[l];
    assert.ok(typeof v === 'string' && v.trim().length > 0, `quiz-topic-l10n 缺 ${slug}.${l}`);
  }
}
// 抽样：确认非英文语言确实翻译了（不是英文复制）
for (const [slug, lang, expectText] of [
  ['movies', 'zh', '电影'],
  ['movies', 'ja', '映画'],
  ['capitals', 'zh', '世界各国首都'],
  ['periodic-table', 'zh', '元素周期表'],
  ['human-body', 'de', 'Menschlicher Körper'],
  ['world-war', 'es', 'Segunda Guerra Mundial'],
  ['food', 'fr', 'Nourriture'],
]) {
  assert.equal(topicL10n[slug][lang], expectText, `${slug}.${lang} 应为 ${expectText}`);
}
// 16 个 featured 的本地化短标题必须与 quiz 详情页 crumb 一致
for (const lang of ['zh', 'ja', 'de', 'es', 'fr']) {
  for (const slug of SLUGS) {
    const l10n = JSON.parse(read(`data/quiz-l10n/${lang}/${slug}.json`));
    assert.equal(topicL10n[slug][lang], l10n.crumb, `${lang}/${slug} 短标题与 topicL10n 不一致`);
  }
}
// 英文 hub 的 172 个 chip 全部带 data-quiz-label，且 slug 与字典一一对应
const hub = read('public/quiz/index.html');
const labels = [...hub.matchAll(/<span data-quiz-label="([a-z0-9-]+)">([^<]*)<\/span>/g)];
assert.equal(labels.length, 174, `public/quiz/index.html 应有 174 个 data-quiz-label，实际 ${labels.length}`);
const labelMap = new Map(labels.map((m) => [m[1], m[2]]));
assert.equal(labelMap.size, 174, 'public/quiz/index.html 存在重复的 data-quiz-label slug');
for (const slug of topicKeys) {
  assert.ok(labelMap.has(slug), `public/quiz/index.html 缺 data-quiz-label=${slug}`);
  assert.equal(topicL10n[slug].en, labelMap.get(slug), `quiz-topic-l10n.${slug}.en 应与英文 hub 标签一致`);
}
// 生成器模板必须保留 data-quiz-label（否则重建 hub 会丢失翻译锚点）
for (const genFile of ['scripts/quiz/gen-quiz-pages.mjs', 'scripts/quiz/gen-money-pages.mjs']) {
  const gen = read(genFile);
  assert.ok(gen.includes('data-quiz-label='), `${genFile} 应输出 data-quiz-label`);
}
// 本地化专题页相关列表标题已用本地化短标题
const zhCapitals = read('public/zh/quiz/capitals/index.html');
assert.ok(zhCapitals.includes('>美国各州<span'), 'zh/capitals 相关列表应显示本地化短标题（美国各州）');
assert.ok(!zhCapitals.includes('>US states<'), 'zh/capitals 相关列表不应再出现英文主题名');

console.log(`quiz-locales: ${pageCount} 本地化页 + ${SLUGS.length} 英文页 hreflang + sitemap ${locs.length} 条 OK`);
