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

/** 从每个 topic 页的 qz-data 抽第 1 题，作为分类页可抓取的真实题目预览。 */
function readSampleQuestions(topics, max) {
  const out = [];
  for (const t of topics) {
    if (out.length >= max) break;
    const f = path.join(QUIZ_DIR, t.slug, 'index.html');
    if (!fs.existsSync(f)) continue;
    const h = fs.readFileSync(f, 'utf8');
    const m = h.match(/<script type="application\/json" id="qz-data">([\s\S]*?)<\/script>/);
    if (!m) continue;
    try {
      const d = JSON.parse(m[1]);
      const q = d.q && d.q[0];
      if (!q || !q[0]) continue;
      out.push({ tag: t.tag, slug: t.slug, q: q[0], answer: q[1][q[2]], explain: q[3] || '' });
    } catch {}
  }
  return out;
}

/** 分类页导语：基于真实主题数与样例题，生成 200+ 字可抓取文本（非空洞套话）。 */
function renderIntro(cat, topics, samples) {
  const names = topics.slice(0, 6).map((t) => titleCase(t.slug)).join(', ');
  const sample = samples[0];
  const ex = sample
    ? 'For example, one question asks: &ldquo;' + esc(sample.q) + '&rdquo; The correct answer is ' + esc(sample.answer) + ', and every question ships with a short explanation, so you learn why &mdash; not just whether you were right.'
    : '';
  const topicLine = topics.length >= 6
    ? 'Topics range across ' + esc(names) + ' and many more.'
    : 'Topics include ' + esc(names) + ', and the collection grows as new question sets are added.';
  return '<p class="qz-prose">' + esc(cat.desc) + ' This collection brings together <strong>' + topics.length + ' free ' + esc(cat.title.toLowerCase()) + ' quizzes</strong>, each with fifteen multiple-choice questions, instant scoring and a complete answer key you can read without signing up. ' + topicLine + ' Every page is playable in the browser on desktop or phone with no install and no account, and the questions are written so that a curious player can learn something new from a single short session.</p>\n    <p class="qz-prose">' + ex + ' These quizzes are built for quick, repeated practice: answer a set, check the explanations, then try a neighbouring topic to see how much you already know. Because the questions are short and the feedback is immediate, a single session can cover a surprising amount of ground without feeling like homework. Teachers use them as warm-ups and revision checks, curious players use them to settle trivia arguments, and the full answer keys make them useful even when you are not in a quizzing mood. All ' + topics.length + ' quizzes are linked below &mdash; pick one and start, or work through the whole collection at your own pace.</p>';
}

/** 精选题目预览：展示真实题干 + 正确答案 + 解析，供搜索引擎抓取。 */
function renderSampleQuestions(samples) {
  if (!samples.length) return '';
  const items = samples.map((s) =>
    '<li class="qz-sample"><a href="/quiz/' + esc(s.slug) + '/">' + esc(titleCase(s.slug)) + '</a>: ' + esc(s.q) +
    ' <strong>Answer: ' + esc(s.answer) + '.</strong>' + (s.explain ? ' ' + esc(s.explain) : '') + '</li>'
  ).join('\n        ');
  return '<section class="qz-samples"><h2 class="qz-eyebrow">Sample questions</h2><ul class="qz-sample-list">\n        ' + items + '\n      </ul></section>';
}

/** FAQ：从分类主题构造真实问答，配 FAQPage 结构化数据。 */
function renderFaq(cat, topics) {
  const list = [
    ['How many ' + esc(cat.title.toLowerCase()) + ' quizzes are here?', 'There are ' + topics.length + ' ' + esc(cat.title.toLowerCase()) + ' quizzes in this collection, each with fifteen questions and a full answer key.'],
    ['Do I need an account to play?', 'No. Every quiz on MemoryDuel is free to play in the browser with no sign-up, no install and no ads. Your score is calculated instantly when you finish.'],
    ['Are the answers explained?', 'Yes. Every question includes a one-line explanation shown after you answer, so you can see why an option is correct rather than only whether you got it right.'],
    ['Which topics can I practise?', 'Popular ' + esc(cat.title.toLowerCase()) + ' topics include ' + topics.slice(0, 5).map((t) => titleCase(t.slug)).join(', ') + '. Each topic page has its own fifteen-question set.'],
  ];
  const html = list.map(([q, a]) => '<div class="qz-faq-item"><h3>' + q + '</h3><p>' + a + '</p></div>').join('\n        ');
  return {
    html: '<section class="qz-faq"><h2 class="qz-eyebrow">Frequently asked questions</h2>\n        ' + html + '\n      </section>',
    json: { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: list.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
  };
}

function renderCategory(cat, topics) {
  const samples = readSampleQuestions(topics, 4);
  const intro = renderIntro(cat, topics, samples);
  const faq = renderFaq(cat, topics);
  const items = topics
    .slice()
    .sort((a, b) => a.tag.localeCompare(b.tag))
    .map((t) => `<li><a href="/quiz/${esc(t.slug)}/">${esc(titleCase(t.slug))} Quiz</a></li>`)
    .join('\n        ');
  const jsonld = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        name: `${cat.title} Quizzes`,
        description: cat.desc,
        url: `${SITE}/quiz/${cat.id}/`,
        inLanguage: 'en',
        isPartOf: { '@type': 'WebSite', name: 'MemoryDuel', url: SITE },
        numberOfItems: topics.length,
      },
      faq.json,
    ],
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
  <link rel="preload" as="font" type="font/woff2" href="/fonts/sora-latin.woff2" crossorigin>
  <link rel="preload" as="font" type="font/woff2" href="/fonts/space-grotesk-latin-700.woff2" crossorigin>
  <link rel="stylesheet" href="/shared/tokens.css?v=v3">
  <link rel="stylesheet" href="/quiz/quiz.css?v=qz4">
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
    ${intro}
    <ul class="qz-tags">
        ${items}
    </ul>
  </section>
  ${renderSampleQuestions(samples)}
  ${faq.html}
  <p class="qz-note">${topics.length} ${esc(cat.title.toLowerCase())} quizzes. <a href="/quiz/">Browse all quizzes →</a></p>
</main>
<link rel="stylesheet" href="/shared/consent.css?v=ph0-1">
<link rel="stylesheet" href="/css/consent-md.css?v=md1">
<script src="/shared/analytics.js?v=ph0-2" defer></script>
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
