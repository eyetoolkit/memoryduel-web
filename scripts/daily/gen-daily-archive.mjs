#!/usr/bin/env node
/**
 * W7-2 每日挑战归档页生成器
 * ────────────────────────────────────────────────────────────────
 * 由 data/daily-archive.json（fetch-daily-archive.mjs 从生产 D1 拉取的
 * 已过期真实题集）生成：
 *   · /daily/archive/                归档索引
 *   · /daily/YYYY-MM-DD/             每日答案页（英文主版）
 *   · /<lang>/daily/YYYY-MM-DD/      有真实题集的语种版本（zh/de/es/fr/ja）
 *   · public/sitemap-daily.xml       独立 sitemap（不动 78 条主 sitemap 锁）
 *
 * 🔴 不提前泄题硬闸：只生成 date < min(snapshot.cutoff, 今天UTC) 的日期；
 *    即便快照未及时刷新，也绝不会产出当天或未来的答案页。
 * 🔴 幂等：同一快照 + 同一 --today 重跑字节一致。
 *
 * 用法：node scripts/daily/gen-daily-archive.mjs [--today YYYY-MM-DD] [--snapshot path]
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const ORIGIN = 'https://www.memoryduel.com';
const LANGS = ['en', 'zh', 'ja', 'es', 'fr', 'de'];
const HL = { en: 'en', zh: 'zh-CN', ja: 'ja', es: 'es', fr: 'fr', de: 'de' };

const UI = {
  en: {
    archiveKicker: 'Daily Challenge Archive', archiveH1: 'Daily Quiz Answers',
    archiveLead: 'Every past Daily Challenge, with all 10 questions, correct answers and explanations. Missed a day? Look it up here — today’s set is never revealed early.',
    kicker: 'Daily Quiz Answer', today: 'Play today’s challenge', archive: 'All past answers',
    questions: 'Today’s 10 questions & answers', board: 'Top scores that day',
    boardEmpty: 'No recorded scores for this day yet.', answers: 'Answer key & explanation',
    datePublished: 'Published', prev: '← Previous day', next: 'Next day →',
    langNote: 'Available in', home: 'Home', daily: 'Daily',
    titleDay: (d) => `Daily Quiz Answer — ${d}`,
    titleArchive: 'Daily Quiz Answers — MemoryDuel Archive',
    descDay: (d) => `All 10 questions, correct answers and explanations for the MemoryDuel Daily Challenge on ${d}.`,
  },
  zh: {
    archiveKicker: '每日挑战归档', archiveH1: '每日挑战答案库',
    archiveLead: '往期每日挑战的 10 道题、正确答案与解析全部可查。错过了一天？来这里复习——当天题目绝不提前泄露。',
    kicker: '每日挑战答案', today: '挑战今天的题目', archive: '全部往期答案',
    questions: '当天 10 题与答案', board: '当日最高分',
    boardEmpty: '这一天暂无成绩记录。', answers: '答案与解析',
    datePublished: '发布日期', prev: '← 前一天', next: '后一天 →',
    langNote: '提供语种', home: '首页', daily: '每日挑战',
    titleDay: (d) => `每日挑战答案 — ${d}`,
    titleArchive: '每日挑战答案库 — MemoryDuel',
    descDay: (d) => `MemoryDuel ${d} 每日挑战全部 10 题、正确答案与解析。`,
  },
  ja: {
    archiveKicker: 'デイリー挑戦アーカイブ', archiveH1: 'デイリー回答一覧',
    archiveLead: '過去のデイリー挑戦 10 問・正解・解説をすべて掲載。見逃した日はここで復習できます。当日の問題は早公開しません。',
    kicker: 'デイリー回答', today: '今日の挑戦へ', archive: '過去の回答一覧',
    questions: '当日の 10 問と回答', board: '当日のトップスコア',
    boardEmpty: 'この日の記録はまだありません。', answers: '正解と解説',
    datePublished: '公開日', prev: '← 前の日', next: '次の日 →',
    langNote: '対応言語', home: 'ホーム', daily: 'デイリー',
    titleDay: (d) => `デイリー回答 — ${d}`,
    titleArchive: 'デイリー回答一覧 — MemoryDuel',
    descDay: (d) => `MemoryDuel ${d} のデイリー挑戦 10 問・正解・解説。`,
  },
  es: {
    archiveKicker: 'Archivo del desafío diario', archiveH1: 'Respuestas del desafío diario',
    archiveLead: 'Todos los desafíos diarios pasados, con sus 10 preguntas, respuestas y explicaciones. ¿Perdiste un día? Consúltalo aquí; el set de hoy nunca se adelanta.',
    kicker: 'Respuestas diarias', today: 'Jugar el desafío de hoy', archive: 'Todas las respuestas',
    questions: 'Las 10 preguntas y respuestas', board: 'Mejores puntuaciones del día',
    boardEmpty: 'Aún no hay puntuaciones registradas este día.', answers: 'Respuesta y explicación',
    datePublished: 'Publicado', prev: '← Día anterior', next: 'Día siguiente →',
    langNote: 'Idiomas', home: 'Inicio', daily: 'Diario',
    titleDay: (d) => `Respuestas del desafío diario — ${d}`,
    titleArchive: 'Respuestas del desafío diario — MemoryDuel',
    descDay: (d) => `Las 10 preguntas, respuestas correctas y explicaciones del desafío diario de MemoryDuel del ${d}.`,
  },
  fr: {
    archiveKicker: 'Archives du défi quotidien', archiveH1: 'Réponses du défi quotidien',
    archiveLead: 'Tous les défis quotidiens passés, avec leurs 10 questions, réponses et explications. Un jour manqué ? Retrouvez-le ici — les questions du jour ne sont jamais dévoilées à l’avance.',
    kicker: 'Réponses du jour', today: 'Jouer au défi du jour', archive: 'Toutes les réponses',
    questions: 'Les 10 questions et réponses', board: 'Meilleurs scores du jour',
    boardEmpty: 'Aucun score enregistré pour ce jour.', answers: 'Réponse et explication',
    datePublished: 'Publié', prev: '← Jour précédent', next: 'Jour suivant →',
    langNote: 'Langues', home: 'Accueil', daily: 'Quotidien',
    titleDay: (d) => `Réponses du défi quotidien — ${d}`,
    titleArchive: 'Réponses du défi quotidien — MemoryDuel',
    descDay: (d) => `Les 10 questions, bonnes réponses et explications du défi quotidien MemoryDuel du ${d}.`,
  },
  de: {
    archiveKicker: 'Archiv der täglichen Herausforderung', archiveH1: 'Antworten der Tages-Challenge',
    archiveLead: 'Alle vergangenen Tages-Challenges mit 10 Fragen, richtigen Antworten und Erklärungen. Einen Tag verpasst? Hier nachschlagen — die Fragen des heutigen Tages werden nie vorab verraten.',
    kicker: 'Tagesantworten', today: 'Heutige Challenge spielen', archive: 'Alle Antworten',
    questions: 'Die 10 Fragen und Antworten', board: 'Bestwerte an diesem Tag',
    boardEmpty: 'Für diesen Tag sind noch keine Ergebnisse gespeichert.', answers: 'Antwort und Erklärung',
    datePublished: 'Veröffentlicht', prev: '← Vorheriger Tag', next: 'Nächster Tag →',
    langNote: 'Sprachen', home: 'Start', daily: 'Täglich',
    titleDay: (d) => `Antworten der Tages-Challenge — ${d}`,
    titleArchive: 'Antworten der Tages-Challenge — MemoryDuel',
    descDay: (d) => `Alle 10 Fragen, richtigen Antworten und Erklärungen zur MemoryDuel-Tages-Challenge am ${d}.`,
  },
};

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const KEY = ['A', 'B', 'C', 'D', 'E', 'F'];
const prefixOf = (lang) => (lang === 'en' ? '' : '/' + lang);
const dayPath = (lang, date) => `${prefixOf(lang)}/daily/${date}/`;

function head({ lang, title, desc, canonical, alternates, jsonLd }) {
  const altLinks = alternates.map(([l, url]) =>
    `  <link rel="alternate" hreflang="${HL[l]}" href="${ORIGIN}${url}">`).join('\n');
  return `<!DOCTYPE html>
<html lang="${HL[lang]}" data-site="memory">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <meta name="theme-color" content="#F4F5F9">
  <script>(function(){try{var t=localStorage.getItem('md-theme2');if(t==='dark'||(t!=='light'&&window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches)){document.documentElement.setAttribute('data-theme','dark');var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute('content','#12131F');}}catch(e){}})();</script>
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(desc)}">
  <link rel="canonical" href="${ORIGIN}${canonical}">
${altLinks}
  <link rel="icon" type="image/svg+xml" href="/assets/img/favicon.svg">
  <meta property="og:type" content="article">
  <meta property="og:site_name" content="MemoryDuel">
  <meta property="og:url" content="${ORIGIN}${canonical}">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(desc)}">
  <meta property="og:image" content="${ORIGIN}/og-default.jpg">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${esc(title)}">
  <meta name="twitter:description" content="${esc(desc)}">
  <link rel="preload" as="font" type="font/woff2" href="/fonts/sora-latin.woff2" crossorigin>
  <link rel="preload" as="font" type="font/woff2" href="/fonts/space-grotesk-latin-700.woff2" crossorigin>
  <link rel="stylesheet" href="/shared/tokens.css?v=v3">
  <link rel="stylesheet" href="/shared/ui-kit.css?v=v1">
  <link rel="stylesheet" href="/css/shared/md-skin.css?v=v3">
  <link rel="stylesheet" href="/css/daily-archive.css?v=1">
  <script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
</head>`;
}

function nav(lang, u) {
  return `<nav class="da-nav">
  <a class="da-logo" href="${prefixOf(lang) || '/'}"><span class="mk"></span>MemoryDuel</a>
  <span class="da-sp"></span>
  <a href="${prefixOf(lang)}/daily/">${esc(u.daily)}</a>
  <a href="/daily/archive/">${esc(u.archive)}</a>
</nav>`;
}

function foot(lang, u) {
  return `<footer class="da-foot">
  MemoryDuel · <a href="${prefixOf(lang) || '/'}">${esc(u.home)}</a> · <a href="${prefixOf(lang)}/daily/">${esc(u.daily)}</a> · <a href="/daily/archive/">${esc(u.archive)}</a>
</footer>`;
}

function renderDay(day, lang, allDays, todayStr) {
  const u = UI[lang];
  const qs = day.sets[lang];
  const date = day.date;
  const canonical = dayPath(lang, date);
  const available = LANGS.filter((l) => day.sets[l]);
  const alternates = available.map((l) => [l, dayPath(l, date)]);
  alternates.push(['x-default', dayPath('en', date)]);
  const stamp = date + 'T00:00:00Z';
  const qaEntities = qs.map((q) => ({
    '@type': 'Question',
    name: q.q,
    datePublished: stamp,
    answerCount: 1,
    acceptedAnswer: {
      '@type': 'Answer',
      text: [q.options[q.correct_index], q.explain].filter(Boolean).join(' — '),
      datePublished: stamp,
    },
  }));
  const ldGraph = [
    {
      '@type': 'FAQPage',
      name: u.titleDay(date),
      datePublished: date,
      dateModified: stamp,
      inLanguage: HL[lang],
      url: ORIGIN + canonical,
      isPartOf: { '@id': ORIGIN + '/#website' },
      publisher: { '@id': ORIGIN + '/#organization' },
      mainEntity: qaEntities,
    },
    {
      '@type': 'QAPage',
      '@id': ORIGIN + canonical + '#qa',
      name: u.titleDay(date),
      datePublished: stamp,
      dateModified: stamp,
      inLanguage: HL[lang],
      url: ORIGIN + canonical,
      isPartOf: { '@id': ORIGIN + '/#website' },
      publisher: { '@id': ORIGIN + '/#organization' },
      mainEntity: qaEntities,
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: u.home, item: ORIGIN + (prefixOf(lang) || '/') },
        { '@type': 'ListItem', position: 2, name: u.archive, item: ORIGIN + '/daily/archive/' },
        { '@type': 'ListItem', position: 3, name: date, item: ORIGIN + canonical },
      ],
    },
  ];
  const sorted = allDays.map((d) => d.date).sort();
  const idx = sorted.indexOf(date);
  const prev = idx > 0 ? sorted[idx - 1] : null;
  const next = idx >= 0 && idx < sorted.length - 1 ? sorted[idx + 1] : null;

  const qHtml = qs.map((q, i) => {
    const opts = (q.options || []).map((o, k) =>
      `        <li class="${k === q.correct_index ? 'ok' : ''}"><b>${KEY[k] || k + 1}.</b> ${esc(o)}</li>`).join('\n');
    const ans = `${esc(q.options[q.correct_index] || '')}`;
    const exp = q.explain ? `\n      <p class="da-exp">${esc(q.explain)}</p>` : '';
    return `    <div class="da-q">
      <p class="da-qn">#${i + 1}${q.cat ? ' · ' + esc(q.cat) : ''}</p>
      <p class="da-qt">${esc(q.q)}</p>
      <ul class="da-opts">
${opts}
      </ul>
      <p class="da-ans">${esc(u.answers)}: ${ans}</p>${exp}
    </div>`;
  }).join('\n');

  const boardHtml = day.top && day.top.length
    ? `<ol class="da-board">${day.top.map((r, i) =>
        `  <li><span class="da-rank">${i + 1}</span><span class="da-name">${esc(r.name || 'Anonymous')}</span><span class="da-sc">${r.score} pts · ${r.correct}/10</span></li>`).join('\n')}</ol>`
    : `<p class="da-empty">${esc(u.boardEmpty)}</p>`;

  const langLinks = available.length > 1
    ? `<p class="da-lead" style="margin-top:12px">${esc(u.langNote)}: ${available.map((l) =>
        l === lang ? `<b>${HL[l]}</b>` : `<a href="${dayPath(l, date)}">${HL[l]}</a>`).join(' · ')}</p>`
    : '';

  const navLinks = [
    prev ? `<a class="da-btn ghost" href="${dayPath(lang, prev)}">${esc(u.prev)}</a>` : '',
    next ? `<a class="da-btn ghost" href="${dayPath(lang, next)}">${esc(u.next)}</a>` : '',
  ].filter(Boolean).join('\n      ');

  return `${head({
    lang, title: u.titleDay(date), desc: u.descDay(date), canonical, alternates,
    jsonLd: { '@context': 'https://schema.org', '@graph': ldGraph },
  })}
<body>
${nav(lang, u)}
<main class="da-wrap">
  <header class="da-hero">
    <p class="da-kicker">${esc(u.kicker)}</p>
    <h1 class="da-h1">${esc(u.titleDay(date))}</h1>
    <p class="da-lead">${esc(u.datePublished)}: <time datetime="${date}">${date}</time> · ${qs.length} ${esc(u.questions.toLowerCase().split(' ')[0])}</p>
    ${langLinks}
    <div class="da-cta-row">
      <a class="da-btn" href="${prefixOf(lang)}/daily/">${esc(u.today)} &rarr;</a>
      <a class="da-btn ghost" href="/daily/archive/">${esc(u.archive)}</a>
    </div>
  </header>
  <section class="da-card">
    <h2>${esc(u.questions)}</h2>
${qHtml}
  </section>
  <section class="da-card">
    <h2>${esc(u.board)}</h2>
${boardHtml}
  </section>
  <div class="da-cta-row">
      ${navLinks}
  </div>
</main>
${foot(lang, u)}
</body>
</html>
`;
}

function renderIndex(days, todayStr) {
  const lang = 'en';
  const u = UI.en;
  const canonical = '/daily/archive/';
  const alternates = [['en', canonical], ['x-default', canonical]];
  const items = days.map((d) => {
    const langs = LANGS.filter((l) => d.sets[l]);
    const badges = langs.map((l) => `<span class="da-lang">${HL[l]}</span>`).join(' ');
    return `    <li><a href="${dayPath('en', d.date)}">
      <span class="da-date">${d.date}</span>
      <span class="da-meta">${d.sets.en.length} questions &amp; answers</span>
      <span class="da-sp"></span>${badges}
    </a></li>`;
  }).join('\n');

  return `${head({
    lang, title: u.titleArchive,
    desc: u.archiveLead, canonical, alternates,
    jsonLd: {
      '@context': 'https://schema.org', '@type': 'CollectionPage',
      name: u.titleArchive, url: ORIGIN + canonical,
      description: u.archiveLead,
      numberOfItems: days.length,
    },
  })}
<body>
${nav(lang, u)}
<main class="da-wrap">
  <header class="da-hero">
    <p class="da-kicker">${esc(u.archiveKicker)}</p>
    <h1 class="da-h1">${esc(u.archiveH1)}</h1>
    <p class="da-lead">${esc(u.archiveLead)}</p>
    <div class="da-cta-row">
      <a class="da-btn" href="/daily/">${esc(u.today)} &rarr;</a>
    </div>
  </header>
  <section class="da-card">
    <h2>${days.length} past sets · newest first</h2>
    <ul class="da-list">
${items}
    </ul>
  </section>
</main>
${foot(lang, u)}
</body>
</html>
`;
}

export function generate(snapshot, todayStr) {
  if (!snapshot || !Array.isArray(snapshot.days)) throw new Error('快照格式错误');
  const cutoff = snapshot.cutoff < todayStr ? snapshot.cutoff : todayStr;
  const days = snapshot.days
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d.date) && d.date < cutoff && d.sets && d.sets.en)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const files = new Map();
  files.set('public/daily/archive/index.html', renderIndex(days, todayStr));
  const urls = [['/daily/archive/', cutoff]];
  for (const d of days) {
    for (const lang of LANGS.filter((l) => d.sets[l])) {
      const rel = 'public' + dayPath(lang, d.date) + 'index.html';
      files.set(rel, renderDay(d, lang, days, todayStr));
      urls.push([dayPath(lang, d.date), cutoff]);
    }
  }
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(([p, lm]) => `  <url><loc>${ORIGIN}${p}</loc><lastmod>${lm}</lastmod><changefreq>monthly</changefreq></url>`).join('\n')}
</urlset>
`;
  files.set('public/sitemap-daily.xml', xml);
  return { files, days, urls };
}

export async function main() {
  const a = process.argv.slice(2);
  const get = (k, d) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : d; };
  const todayStr = get('--today', new Date().toISOString().slice(0, 10));
  const snapPath = resolve(ROOT, get('--snapshot', 'data/daily-archive.json'));
  const snap = JSON.parse(await readFile(snapPath, 'utf8'));
  const { files, days, urls } = generate(snap, todayStr);
  for (const [rel, content] of files) {
    const out = resolve(ROOT, rel);
    await mkdir(dirname(out), { recursive: true });
    await writeFile(out, content, 'utf8');
  }
  console.log(`[gen-daily-archive] today=${todayStr} cutoff=${snap.cutoff} | ${days.length} 天 / ${files.size} 个文件 / sitemap ${urls.length} 条`);
  return { days, urls };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error('[gen-daily-archive] 失败:', e.message); process.exit(1); });
}
