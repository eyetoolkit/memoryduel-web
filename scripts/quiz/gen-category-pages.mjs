#!/usr/bin/env node
/**
 * gen-category-pages.mjs — /quiz/<category>/ 分类聚合页生成器（2026-12-17, Q1）
 * ────────────────────────────────────────────────────────────────
 * 背景：Worker 题库有 12 个分类（science/history/.../tech），但 quiz 静态页
 *      是按 topic slug 生成的 172 个独立页，两者命名不一致。分类名 slug
 *      （如 /quiz/tech/）在 sitemap / 分类体系里被引用，线上却 404。
 *
 * 职责：为 12 个 Worker 分类各生成一个静态聚合页，列出该分类下所有已生成的
 *      topic 页链接 + 结构化数据（CollectionPage），让 /quiz/<cat>/ 返回 200，
 *      同时把分类页 URL 幂等写入 sitemap-quiz.xml（用标记块包裹，可重跑）。
 *
 * 约束：
 *   1. 纯脚本、不联网、幂等；重跑字节一致（除 lastmod）。
 *   2. 只写 public/quiz/<cat>/index.html 这 12 个目录，绝不碰 topic 页与
 *      gen-quiz-pages.mjs 的清理逻辑（本脚本在 gen-quiz-pages 之后运行）。
 *   3. sitemap 只在标记块内替换，块外（含 6 语 hreflang 互链）原样保留。
 *
 * 用法：node scripts/quiz/gen-category-pages.mjs [--date YYYY-MM-DD]
 */

import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
function arg(name, dflt) {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
}

const ROOT = process.cwd();
const TOPICS = path.resolve(ROOT, 'data/quiz-topics.csv');
const QUIZ_DIR = path.resolve(ROOT, 'public/quiz');
const SITEMAP = path.resolve(ROOT, 'public/sitemap-quiz.xml');
const SITE = 'https://www.memoryduel.com';
const TODAY = arg('date', new Date().toISOString().slice(0, 10));

// 与 worker/src/sites/memoryduel/stores/quiz.js 的 CATS 保持一致（单一真相源的镜像）。
// 顺序与 CATS 相同；tech/general 等分类 slug 即 /quiz/<slug>/。
const CATS = [
  { id: 'science',   title: 'Science',        desc: 'Free science quizzes with answers and explanations.' },
  { id: 'history',   title: 'History',        desc: 'Free history quizzes with answers and explanations.' },
  { id: 'geography', title: 'Geography',      desc: 'Free geography quizzes with answers and explanations.' },
  { id: 'sports',    title: 'Sports',         desc: 'Free sports quizzes with answers and explanations.' },
  { id: 'movies',    title: 'Movies',         desc: 'Free movies quizzes with answers and explanations.' },
  { id: 'tech',      title: 'Technology',     desc: 'Free technology quizzes with answers and explanations.' },
  { id: 'culture',   title: 'Culture',        desc: 'Free culture quizzes with answers and explanations.' },
  { id: 'general',   title: 'General Knowledge', desc: 'Free general knowledge quizzes with answers and explanations.' },
  { id: 'games',     title: 'Games',          desc: 'Free games quizzes with answers and explanations.' },
  { id: 'music',     title: 'Music',          desc: 'Free music quizzes with answers and explanations.' },
  { id: 'nature',    title: 'Nature',         desc: 'Free nature quizzes with answers and explanations.' },
  { id: 'arts',      title: 'Arts',           desc: 'Free arts quizzes with answers and explanations.' },
];

const START = '<!-- CATEGORY-PAGES:START -->';
const END = '<!-- CATEGORY-PAGES:END -->';

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function titleCase(slug) {
  return slug.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

/** 读 topics.csv，返回 { cat -> [{slug,tag}] }，仅保留 dist 中真实存在产物的 slug。 */
function readTopicsByCat() {
  const raw = fs.readFileSync(TOPICS, 'utf8').replace(/^\uFEFF/, '');
  const lines = raw.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#'));
  const head = lines.shift().split(',').map((s) => s.trim().toLowerCase());
  const idx = {};
  head.forEach((h, i) => { idx[h] = i; });
  for (const need of ['tag', 'slug', 'cat']) {
    if (idx[need] == null) throw new Error('topics.csv 缺少列: ' + need);
  }
  const byCat = {};
  for (const line of lines) {
    const c = line.split(',');
    const cat = (c[idx.cat] || '').trim();
    const slug = (c[idx.slug] || '').trim();
    const tag = (c[idx.tag] || '').trim();
    if (!cat || !slug || !tag) continue;
    // 只内链到真的有产物的页面，避免制造新的死链。
    if (!fs.existsSync(path.join(QUIZ_DIR, slug, 'index.html'))) continue;
    (byCat[cat] ||= []).push({ slug, tag });
  }
  return byCat;
}

function renderCategory(cat, topics) {
  const items = topics
    .slice()
    .sort((a, b) => a.tag.localeCompare(b.tag))
    .map((t) => `<li><a href="/quiz/${esc(t.slug)}/">${esc(titleCase(t.slug))} Quiz</a></li>`)
    .join('\n        ');
  const jsonld = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: `${cat.title} Quizzes`,
    description: cat.desc,
    url: `${SITE}/quiz/${cat.id}/`,
    inLanguage: 'en',
    isPartOf: { '@type': 'WebSite', name: 'MemoryDuel', url: SITE },
    numberOfItems: topics.length,
  };
  return `<!DOCTYPE html>
<html lang="en" data-site="memory">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <title>${cat.title} Quizzes — Free Online Quiz | MemoryDuel</title>
  <meta name="description" content="${cat.desc} Browse ${topics.length} ${esc(cat.title.toLowerCase())} quizzes.">
  <link rel="canonical" href="${SITE}/quiz/${cat.id}/">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="MemoryDuel">
  <meta property="og:url" content="${SITE}/quiz/${cat.id}/">
  <meta property="og:title" content="${cat.title} Quizzes | MemoryDuel">
  <meta property="og:description" content="${cat.desc}">
  <link rel="alternate" hreflang="en" href="${SITE}/quiz/${cat.id}/">
  <link rel="alternate" hreflang="x-default" href="${SITE}/quiz/${cat.id}/">
  <link rel="stylesheet" href="/shared/tokens.css?v=v3">
  <link rel="stylesheet" href="/quiz/quiz.css?v=qz3">
  <script type="application/ld+json">${JSON.stringify(jsonld)}</script>
<link rel="stylesheet" href="/shared/ui-kit.css?v=v1">
  <link rel="stylesheet" href="/css/shared/md-skin.css?v=v3">
</head>
<body>
<nav class="qz-nav">
  <a class="qz-logo" href="/"><span class="mk"></span>MemoryDuel</a>
  <span class="sp"></span>
  <a class="qz-navlink" href="/quiz/">All quizzes</a>
</nav>
<main class="qz-wrap">
  <p class="qz-crumb"><a href="/">Home</a> / <a href="/quiz/">Quizzes</a> / ${esc(cat.title)}</p>
  <section class="qz-group">
    <h1 class="qz-eyebrow">${cat.title} Quizzes</h1>
    <p class="qz-lead">${cat.desc} Pick a quiz below — each has 15 questions with instant scoring and a full answer key.</p>
    <ul class="qz-tags">
        ${items}
    </ul>
  </section>
  <p class="qz-note">${topics.length} ${esc(cat.title.toLowerCase())} quizzes. <a href="/quiz/">Browse all quizzes →</a></p>
</main>
<link rel="stylesheet" href="/shared/consent.css?v=ph0-1">
<link rel="stylesheet" href="/css/consent-md.css?v=md1">
<script src="/shared/analytics.js?v=ph0-1" defer></script>
</body>
</html>
`;
}

function main() {
  const byCat = readTopicsByCat();
  // Q1 修正（2026-12-17）：部分分类 id 本身就是真实 topic 页 slug
  // （geography/sports/movies/music），这些 URL 早已有内容页 + 6 语 hreflang，
  // 绝不能被聚合页覆盖。收集所有真实 topic slug，命中则跳过。
  const topicSlugs = new Set();
  const raw = fs.readFileSync(TOPICS, 'utf8').replace(/^\uFEFF/, '');
  const lines = raw.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#'));
  lines.shift(); // header
  for (const line of lines) {
    const c = line.split(',');
    if (c.length >= 2 && c[1]) topicSlugs.add(c[1].trim());
  }
  // 商业精选页（data/quiz-money/*.json）也是真实主题页（sports/music/movies/geography 等），
  // 同样不能被覆盖。
  const MONEY_DIR = path.join(ROOT, 'data/quiz-money');
  if (fs.existsSync(MONEY_DIR)) {
    for (const f of fs.readdirSync(MONEY_DIR).filter((f) => f.endsWith('.json'))) {
      try {
        const j = JSON.parse(fs.readFileSync(path.join(MONEY_DIR, f), 'utf8'));
        if (j.slug) topicSlugs.add(j.slug);
      } catch {}
    }
  }
  let written = 0, skipped = 0;
  const urls = [];
  for (const cat of CATS) {
    if (topicSlugs.has(cat.id)) { skipped++; continue; } // 已有真实主题页，不覆盖
    const topics = byCat[cat.id] || [];
    const dir = path.join(QUIZ_DIR, cat.id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'index.html'), renderCategory(cat, topics));
    written++;
    urls.push(
      `  <url><loc>${SITE}/quiz/${cat.id}/</loc><changefreq>monthly</changefreq><priority>0.7</priority><lastmod>${TODAY}</lastmod></url>`
    );
  }

  // 幂等写 sitemap：只替换标记块，块外（含 gen-quiz-locales 维护的 6 语互链）不动。
  if (fs.existsSync(SITEMAP)) {
    let xml = fs.readFileSync(SITEMAP, 'utf8');
    const block = `${START}\n${urls.join('\n')}\n${END}`;
    if (xml.includes(START) && xml.includes(END)) {
      xml = xml.replace(new RegExp(START + '[\\s\\S]*?' + END), () => block);
    } else {
      xml = xml.replace('</urlset>', `  ${block}\n</urlset>`);
    }
    fs.writeFileSync(SITEMAP, xml, 'utf8');
  }

  console.log(`[category] 写出 ${written} 个分类聚合页 → ${QUIZ_DIR}/<cat>/ ; 跳过 ${skipped} 个已有真实主题页的分类 ; sitemap 追加 ${urls.length} 条`);
}

main();
