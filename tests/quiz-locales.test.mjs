/**
 * N4: 16 个 featured quiz 的 de/es/fr 本地化页 + hreflang 互链 + sitemap 互链。
 * 纯静态断言：页面存在、lang/canonical 正确、hreflang 成环（en/de/es/fr/x-default）、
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
  'marvel', 'movies', 'music', 'periodic-table', 'sports', 'us-presidents', 'us-states', 'world-war',
];
const LANGS = ['de', 'es', 'fr'];
const ALL = ['en', ...LANGS];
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
  for (const l of ALL) assert.equal(map[l], urlOf(l, slug), `${selfLang}/${slug}: hreflang=${l} 指向错误`);
  assert.equal(map['x-default'], urlOf('en', slug), `${selfLang}/${slug}: x-default 应指向英文页`);
  assert.equal(map[selfLang], urlOf(selfLang, slug), `${selfLang}/${slug}: 自身 hreflang 未指向自身`);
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
    assert.ok(html.includes(`<html lang="${lang}"`), `${label}: html lang 应为 ${lang}`);
    assert.ok(html.includes(`<link rel="canonical" href="${urlOf(lang, slug)}">`), `${label}: canonical 未指向自身`);
    assert.ok(html.includes(`<meta property="og:locale" content="${lang === 'de' ? 'de_DE' : lang === 'es' ? 'es_ES' : 'fr_FR'}">`), `${label}: og:locale 缺失`);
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
assert.equal(pageCount, SLUGS.length * LANGS.length, '本地化页数量应为 48');

// sitemap-quiz.xml：221 条、含 xhtml 命名空间、本地化 URL 全部收录、featured 页互链
const sm = read('public/sitemap-quiz.xml');
assert.ok(sm.includes('xmlns:xhtml="http://www.w3.org/1999/xhtml"'), 'sitemap 缺 xhtml 命名空间');
const locs = [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
// Q1 回归修复（2026-12-17）：分类聚合页（gen-category-pages.mjs 生成，包在
// CATEGORY-PAGES 标记块内）会让总数从 221 增长。用动态基线：题干页/本地化页/hub
// 的稳定部分 221 + 标记块内实际的分类页 URL 数，避免新增/删除分类页时再打破断言。
const categoryBlock = sm.match(/<!-- CATEGORY-PAGES:START -->[\s\S]*?<!-- CATEGORY-PAGES:END -->/);
const categoryUrlCount = categoryBlock
  ? [...categoryBlock[0].matchAll(/<loc>([^<]+)<\/loc>/g)].length
  : 0;
assert.equal(locs.length, 221 + categoryUrlCount, `sitemap-quiz 应有 ${221 + categoryUrlCount} 条 URL（221 基线 + ${categoryUrlCount} 分类页），实际 ${locs.length}`);
assert.equal(new Set(locs).size, locs.length, 'sitemap-quiz 存在重复 URL');
for (const slug of SLUGS) {
  for (const l of ALL) assert.ok(locs.includes(urlOf(l, slug)), `sitemap 缺 ${urlOf(l, slug)}`);
  const block = sm.split('\n').find((ln) => ln.includes(`<loc>${urlOf('en', slug)}</loc>`));
  assert.ok(block, `sitemap 缺 ${urlOf('en', slug)} 行`);
  for (const l of ALL) {
    assert.ok(block.includes(`hreflang="${l}" href="${urlOf(l, slug)}"`), `sitemap ${slug} 缺 hreflang=${l}`);
  }
  assert.ok(block.includes(`hreflang="x-default" href="${urlOf('en', slug)}"`), `sitemap ${slug} 缺 x-default`);
}
// 未本地化的 topic 页不应出现 xhtml:link
const topicLine = sm.split('\n').find((ln) => ln.includes('<loc>https://www.memoryduel.com/quiz/festival/</loc>'));
assert.ok(topicLine && !topicLine.includes('xhtml:link'), '未本地化的 topic 页不应带 xhtml:link');

console.log(`quiz-locales: ${pageCount} 本地化页 + ${SLUGS.length} 英文页 hreflang + sitemap ${locs.length} 条 OK`);
