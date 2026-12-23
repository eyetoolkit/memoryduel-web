#!/usr/bin/env node
/**
 * gen-quiz-locales.mjs — /<lang>/quiz/<slug>/ 多语言精选题库页生成器（2026-12-16）
 * ────────────────────────────────────────────────────────────────
 * 输入：data/quiz-l10n/<lang>/<slug>.json（由英文精选页抽取后翻译得到，见文件内字段）
 * 输出：public/<lang>/quiz/<slug>/index.html
 *       + 给英文页补 hreflang 互链（en/de/es/fr/zh-CN/ja + x-default）
 *       + sitemap-quiz.xml 补本地化 URL 与 xhtml:link 互链
 *
 * 设计约束：
 * 1. 纯脚本、不联网；同一份 JSON 重跑字节一致（只跟 --date 有关）。
 * 2. 与 gen-money-pages.mjs 的英文页共享同一套 HTML 结构与 class，CSS 不用改。
 * 3. 英文页 hreflang 由本脚本统一维护：先跑 gen-money-pages，再跑本脚本。
 *    （gen-money-pages 重跑会把英文页 hreflang 重置为 en+x-default，需再跑一次本脚本）
 *
 * 用法：
 *   node scripts/quiz/gen-quiz-locales.mjs [--langs de,es,fr,zh,ja] [--date YYYY-MM-DD]
 */

import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
function arg(name, dflt) {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
}

const ROOT = process.cwd();
const L10N = path.resolve(ROOT, arg('src', 'data/quiz-l10n'));
const PUBLIC = path.resolve(ROOT, arg('out', 'public'));
const SITE = 'https://www.memoryduel.com';
const TODAY = arg('date', new Date().toISOString().slice(0, 10));
const LANGS = arg('langs', 'de,es,fr,zh,ja').split(',').map((s) => s.trim()).filter(Boolean);
const ALL_LANGS = ['en', ...LANGS];
/* hreflang / 路径语言码映射：zh 的路径前缀是 /zh/，hreflang 用 zh-CN（与全站核心页一致） */
const HL = { en: 'en', de: 'de', es: 'es', fr: 'fr', zh: 'zh-CN', ja: 'ja' };
const hlOf = (lang) => HL[lang] || lang;

/* 题库主题短标题多语言映射（172 个 slug，含 16 个精选题；由 gen-core-locales 共用） */
const TOPIC_L10N_PATH = path.resolve(ROOT, 'data/quiz-topic-l10n.json');
const TOPIC_L10N = fs.existsSync(TOPIC_L10N_PATH) ? JSON.parse(fs.readFileSync(TOPIC_L10N_PATH, 'utf8')) : {};
const topicLabel = (slug, lang, fallback) => (TOPIC_L10N[slug] && TOPIC_L10N[slug][lang]) || fallback;

/* ────────────────── UI 文案（6 个语言槽：en/de/es/fr/zh/ja） ────────────────── */

const UI = {
  en: {
    htmlLang: 'en', ogLocale: 'en_US',
    crumbHome: 'Home', crumbQuizzes: 'Quizzes', navAll: 'All quizzes',
    jumpPlay: 'Play', jumpAnswers: 'Answer key', jumpCovers: 'What it covers', jumpFaq: 'FAQ',
    statsExplained: 'every answer explained',
    diff: { easy: 'easy', medium: 'medium', hard: 'hard' },
    playNote: 'Tap an answer to see the explanation. Number keys or A–D work too.',
    jsFallback: 'The interactive version needs JavaScript. The full answer key is a few lines below.',
    answerKeyTitle: 'Answer key', answerLabel: 'Answer:',
    keepGoing: 'Keep going', liveDuel: 'Play a live duel', browseAll: 'Browse all quizzes',
    footerDaily: 'daily challenge', footerAbout: 'about',
    metaUpdated: (d, n) => `Last updated ${d} · ${n} questions, all with explanations.`,
    answerKeyNote: (n) => `All ${n} questions, with the correct answer and the reasoning.`,
    statsQuestions: (n) => `${n} questions`,
    selfAssessment: 'self assessment',
  },
  de: {
    htmlLang: 'de', ogLocale: 'de_DE',
    crumbHome: 'Startseite', crumbQuizzes: 'Quiz', navAll: 'Alle Quiz',
    jumpPlay: 'Spielen', jumpAnswers: 'Lösungen', jumpCovers: 'Inhalt', jumpFaq: 'FAQ',
    statsExplained: 'jede Antwort erklärt',
    diff: { easy: 'leicht', medium: 'mittel', hard: 'schwer' },
    playNote: 'Tippe auf eine Antwort, um die Erklärung zu sehen. Zifferntasten oder A–D funktionieren ebenfalls.',
    jsFallback: 'Die interaktive Version benötigt JavaScript. Die komplette Lösung steht weiter unten.',
    answerKeyTitle: 'Lösungen', answerLabel: 'Antwort:',
    keepGoing: 'Weiter geht’s', liveDuel: 'Live-Duell spielen', browseAll: 'Alle Quiz durchsuchen',
    footerDaily: 'Tages-Challenge', footerAbout: 'Über uns',
    metaUpdated: (d, n) => `Zuletzt aktualisiert am ${d} · ${n} Fragen, alle mit Erklärung.`,
    answerKeyNote: (n) => `Alle ${n} Fragen mit richtiger Antwort und Begründung.`,
    statsQuestions: (n) => `${n} Fragen`,
    selfAssessment: 'Selbsteinschätzung',
  },
  es: {
    htmlLang: 'es', ogLocale: 'es_ES',
    crumbHome: 'Inicio', crumbQuizzes: 'Quizzes', navAll: 'Todos los quizzes',
    jumpPlay: 'Jugar', jumpAnswers: 'Soluciones', jumpCovers: 'Qué cubre', jumpFaq: 'FAQ',
    statsExplained: 'cada respuesta explicada',
    diff: { easy: 'fácil', medium: 'media', hard: 'difícil' },
    playNote: 'Toca una respuesta para ver la explicación. También funcionan las teclas numéricas o A–D.',
    jsFallback: 'La versión interactiva necesita JavaScript. Las soluciones completas están unas líneas más abajo.',
    answerKeyTitle: 'Soluciones', answerLabel: 'Respuesta:',
    keepGoing: 'Sigue jugando', liveDuel: 'Jugar un duelo en vivo', browseAll: 'Ver todos los quizzes',
    footerDaily: 'reto diario', footerAbout: 'acerca de',
    metaUpdated: (d, n) => `Última actualización: ${d} · ${n} preguntas, todas con explicación.`,
    answerKeyNote: (n) => `Las ${n} preguntas, con la respuesta correcta y la explicación.`,
    statsQuestions: (n) => `${n} preguntas`,
    selfAssessment: 'autoevaluación',
  },
  fr: {
    htmlLang: 'fr', ogLocale: 'fr_FR',
    crumbHome: 'Accueil', crumbQuizzes: 'Quiz', navAll: 'Tous les quiz',
    jumpPlay: 'Jouer', jumpAnswers: 'Corrigé', jumpCovers: 'Au programme', jumpFaq: 'FAQ',
    statsExplained: 'chaque réponse expliquée',
    diff: { easy: 'facile', medium: 'moyen', hard: 'difficile' },
    playNote: 'Touchez une réponse pour voir l’explication. Les touches numériques ou A–D fonctionnent aussi.',
    jsFallback: 'La version interactive nécessite JavaScript. Le corrigé complet se trouve quelques lignes plus bas.',
    answerKeyTitle: 'Corrigé', answerLabel: 'Réponse :',
    keepGoing: 'Continuer', liveDuel: 'Jouer un duel en direct', browseAll: 'Parcourir tous les quiz',
    footerDaily: 'défi du jour', footerAbout: 'à propos',
    metaUpdated: (d, n) => `Dernière mise à jour : ${d} · ${n} questions, toutes expliquées.`,
    answerKeyNote: (n) => `Les ${n} questions, avec la bonne réponse et l’explication.`,
    statsQuestions: (n) => `${n} questions`,
    selfAssessment: 'auto-évaluation',
  },
  zh: {
    htmlLang: 'zh-CN', ogLocale: 'zh_CN',
    crumbHome: '首页', crumbQuizzes: '专题测验', navAll: '全部测验',
    jumpPlay: '开始作答', jumpAnswers: '答案与解析', jumpCovers: '考查范围', jumpFaq: '常见问题',
    statsExplained: '每题附解析',
    diff: { easy: '简单', medium: '中等', hard: '困难' },
    playNote: '点击选项即可查看解析；也可以按数字键或 A–D 作答。',
    jsFallback: '交互版需要启用 JavaScript；完整答案与解析就在下方。',
    answerKeyTitle: '答案与解析', answerLabel: '答案：',
    keepGoing: '继续挑战', liveDuel: '来一局实时知识对决', browseAll: '浏览全部测验',
    footerDaily: '每日挑战', footerAbout: '关于我们',
    metaUpdated: (d, n) => `最后更新：${d} · 共 ${n} 题，全部附解析。`,
    answerKeyNote: (n) => `全部 ${n} 道题的正确选项与解析。`,
    statsQuestions: (n) => `${n} 道题`,
    selfAssessment: '自我测评',
  },
  ja: {
    htmlLang: 'ja', ogLocale: 'ja_JP',
    crumbHome: 'ホーム', crumbQuizzes: 'クイズ', navAll: 'すべてのクイズ',
    jumpPlay: 'クイズを始める', jumpAnswers: '解答と解説', jumpCovers: '出題範囲', jumpFaq: 'よくある質問',
    statsExplained: '全問解説つき',
    diff: { easy: 'やさしい', medium: 'ふつう', hard: 'むずかしい' },
    playNote: '選択肢をタップすると解説が表示されます。数字キーまたは A–D でも回答できます。',
    jsFallback: 'インタラクティブ版には JavaScript が必要です。解答と解説はこの下にすべて掲載しています。',
    answerKeyTitle: '解答と解説', answerLabel: '答え：',
    keepGoing: 'もっと挑戦する', liveDuel: 'ライブ知識バトルを始める', browseAll: 'クイズ一覧を見る',
    footerDaily: 'デイリーチャレンジ', footerAbout: 'このサイトについて',
    metaUpdated: (d, n) => `最終更新：${d}・全 ${n} 問、すべて解説つき。`,
    answerKeyNote: (n) => `全 ${n} 問の正解と解説。`,
    statsQuestions: (n) => `${n} 問`,
    selfAssessment: 'セルフチェック',
  },
};

/* ────────────────── 小工具 ────────────────── */

const esc = (s) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const urlOf = (lang, slug) =>
  lang === 'en' ? `${SITE}/quiz/${slug}/` : `${SITE}/${lang}/quiz/${slug}/`;

/* ────────────────── 读翻译数据 ────────────────── */

function loadAll() {
  const data = {}; // { lang: { slug: src } }
  for (const lang of LANGS) {
    const dir = path.join(L10N, lang);
    if (!fs.existsSync(dir)) continue;
    data[lang] = {};
    const aboutMap = fs.existsSync(path.join(dir, '_about.json'))
      ? JSON.parse(fs.readFileSync(path.join(dir, '_about.json'), 'utf8'))
      : {};
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json') && !x.startsWith('_')).sort()) {
      const slug = f.slice(0, -5);
      const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      if (d.slug !== slug || d.lang !== lang) throw new Error(`l10n 文件元数据不符: ${lang}/${f}`);
      if (!Array.isArray(d.items) || !d.items.length) throw new Error(`l10n 无题目: ${lang}/${f}`);
      for (const it of d.items) {
        if (!Array.isArray(it.o) || it.o.length < 3 || !Number.isInteger(it.c) || it.c < 0 || it.c >= it.o.length) {
          throw new Error(`l10n 选项/答案下标异常: ${lang}/${slug} -> ${String(it.q).slice(0, 40)}`);
        }
      }
      if (aboutMap[slug]) d.about = aboutMap[slug];
      data[lang][slug] = d;
    }
  }
  return data;
}

/* ────────────────── 难度分布（沿用英文页统计口径） ────────────────── */

function diffCounts(src) {
  const stat = (src.stats || []).find((s) => /\d+\s+(easy|medium|hard)/i.test(s)) || '';
  const out = {};
  for (const m of stat.matchAll(/(\d+)\s+(easy|medium|hard)/gi)) out[m[2].toLowerCase()] = Number(m[1]);
  return out;
}

/* ────────────────── 渲染一页 ────────────────── */

function render(src, lang, available, localizedSet) {
  const ui = UI[lang];
  const slug = src.slug;
  const url = urlOf(lang, slug);
  /* 2026-12-19 第二步：本地化页内链统一走路径前缀（不再用 ?lang=xx） */
  const pref = lang === 'en' ? '' : '/' + lang;
  const homeUrl = pref ? pref + '/' : '/';
  const quizIndexUrl = pref + '/quiz/';
  const dailyUrl = pref + '/daily/';
  const aboutUrl = pref + '/about/';
  const lobbyUrl = pref + '/games/knowledge-duel/lobby/';
  const n = src.items.length;
  const dc = diffCounts(src);
  const diffChips = ['easy', 'medium', 'hard'].filter((k) => dc[k]).map((k) => `${dc[k]} ${ui.diff[k]}`).join(' · ');

  const alternates = ALL_LANGS.filter((l) => l === 'en' || available.includes(l))
    .map((l) => `  <link rel="alternate" hreflang="${hlOf(l)}" href="${urlOf(l, slug)}">`)
    .concat([`  <link rel="alternate" hreflang="x-default" href="${urlOf('en', slug)}">`])
    .join('\n');

  const data = { t: src.h1, q: src.items.map((it) => [it.q, it.o, it.c, it.e]) };
  const dataJson = JSON.stringify(data).replace(/</g, '\\u003c').replace(/\u2028|\u2029/g, ' ');

  const keyItems = src.items
    .map(
      (q) => `      <li>
        <p class="qz-kq">${esc(q.q)}</p>
        <p class="qz-ka">${esc(ui.answerLabel)} <b>${esc(q.o[q.c])}</b></p>
        <p class="qz-ke">${esc(q.e)}</p>
      </li>`
    )
    .join('\n');

  const coverItems = (src.covers || []).map((c) => `      <li>${esc(c)}</li>`).join('\n');
  const faqItems = (src.faq || []).map(([q, a]) => `      <dt>${esc(q)}</dt>\n      <dd>${esc(a)}</dd>`).join('\n');
  const relItems = (src.related || [])
    .map((r) => {
      const relHref = localizedSet && localizedSet.has(r[0]) ? `${pref}/quiz/${esc(r[0])}/` : `/quiz/${esc(r[0])}/`;
      return `        <li><a href="${relHref}">${esc(topicLabel(r[0], lang, r[1]))}<span class="n">${esc(r[2] || '')}</span></a></li>`;
    })
    .join('\n');

  const ldGraph = [
    {
      '@type': 'Quiz',
      name: src.h1,
      description: src.desc,
      url,
      inLanguage: lang,
      about: { '@type': 'Thing', name: src.about || src.crumb },
      isPartOf: { '@type': 'WebSite', name: 'MemoryDuel', url: SITE + '/' },
      numberOfQuestions: n,
      educationalUse: ui.selfAssessment,
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: ui.crumbHome, item: SITE + homeUrl },
        { '@type': 'ListItem', position: 2, name: ui.crumbQuizzes, item: SITE + quizIndexUrl },
        { '@type': 'ListItem', position: 3, name: src.h1, item: url },
      ],
    },
  ];
  if ((src.faq || []).length) {
    ldGraph.push({
      '@type': 'FAQPage',
      mainEntity: src.faq.map(([q, a]) => ({
        '@type': 'Question',
        name: q,
        acceptedAnswer: { '@type': 'Answer', text: a },
      })),
    });
  }

  return `<!DOCTYPE html>
<html lang="${ui.htmlLang}" data-site="memory">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <meta name="theme-color" content="#F4F5F9">
  <script>(function(){try{var t=localStorage.getItem('md-theme2');if(t==='dark'||(t!=='light'&&window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches)){document.documentElement.setAttribute('data-theme','dark');var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute('content','#12131F');}}catch(e){}})();</script>
  <title>${esc(src.title)}</title>
  <meta name="description" content="${esc(src.desc)}">
  <link rel="canonical" href="${url}">
  <meta property="og:type" content="article">
  <meta property="og:site_name" content="MemoryDuel">
  <meta property="og:url" content="${url}">
  <meta property="og:locale" content="${ui.ogLocale}">
  <meta property="og:title" content="${esc(src.title)}">
  <meta property="og:description" content="${esc(src.desc)}">
  <meta property="og:image" content="${SITE}/og-default.jpg">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${esc(src.title)}">
  <meta name="twitter:description" content="${esc(src.desc)}">
  <link rel="icon" type="image/svg+xml" href="/assets/img/favicon.svg">
${alternates}
  <link rel="preload" as="font" type="font/woff2" href="/fonts/sora-latin.woff2" crossorigin>
  <link rel="preload" as="font" type="font/woff2" href="/fonts/space-grotesk-latin-700.woff2" crossorigin>
  <link rel="stylesheet" href="/shared/tokens.css?v=v3">
  <link rel="stylesheet" href="/quiz/quiz.css?v=qz4">
  <script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': ldGraph })}</script>
<link rel="stylesheet" href="/shared/consent.css?v=ph0-1">
  <link rel="stylesheet" href="/css/consent-md.css?v=md1">
  <script src="/shared/analytics.js?v=ph0-2" defer></script>
<link rel="stylesheet" href="/shared/ui-kit.css?v=v1">
  <link rel="stylesheet" href="/css/shared/md-skin.css?v=v3">
</head>
<body>

<nav class="qz-nav">
  <a class="qz-logo" href="${homeUrl}"><span class="mk"></span>MemoryDuel</a>
  <span class="sp"></span>
  <a class="qz-navlink" href="${quizIndexUrl}">${esc(ui.navAll)}</a>
</nav>

<main class="qz-wrap">
  <p class="qz-crumb"><a href="${homeUrl}">${esc(ui.crumbHome)}</a> / <a href="${quizIndexUrl}">${esc(ui.crumbQuizzes)}</a> / ${esc(src.crumb)}</p>

  <header class="qz-hero">
    <p class="qz-eyebrow">${esc(src.eyebrow)}</p>
    <h1>${esc(src.h1)}</h1>
${src.intro.map((p) => `    <p class="qz-lead">${esc(p)}</p>`).join('\n')}
    <ul class="qz-stats">
      <li>${esc(ui.statsQuestions(n))}</li>
      <li>${esc(ui.statsExplained)}</li>
      <li>${esc(diffChips)}</li>
    </ul>
    <ul class="qz-jump">
      <li><a href="#play">${esc(ui.jumpPlay)}</a></li>
      <li><a href="#answers">${esc(ui.jumpAnswers)}</a></li>
      <li><a href="#covers">${esc(ui.jumpCovers)}</a></li>
      <li><a href="#faq">${esc(ui.jumpFaq)}</a></li>
    </ul>
  </header>

  <section class="qz-card" id="play">
    <h2>${esc(src.playHeading)}</h2>
    <p class="qz-note">${esc(ui.playNote)}</p>
    <div id="qz-app">
      <p class="qz-note">${esc(ui.jsFallback)}</p>
    </div>
  </section>

  <section class="qz-card" id="answers">
    <h2>${esc(ui.answerKeyTitle)}</h2>
    <p class="qz-note">${esc(ui.answerKeyNote(n))}</p>
    <ol class="qz-key">
${keyItems}
    </ol>
  </section>

  <section class="qz-card" id="covers">
    <h2>${esc(src.coversTitle)}</h2>
${(src.coversProse || []).map((p) => `    <p class="qz-note">${esc(p)}</p>`).join('\n')}
    <ul class="qz-covers">
${coverItems}
    </ul>
  </section>

  <section class="qz-card" id="faq">
    <h2>${esc(src.faqTitle)}</h2>
    <dl class="qz-faq">
${faqItems}
    </dl>
  </section>

  <section class="qz-card">
    <h2>${esc(ui.keepGoing)}</h2>
    <ul class="qz-rel">
${relItems}
    </ul>
    <div class="qz-actions">
      <a class="qz-btn" href="${lobbyUrl}">${esc(ui.liveDuel)}</a>
      <a class="qz-btn ghost" href="${quizIndexUrl}">${esc(ui.browseAll)}</a>
    </div>
  </section>

  <p class="qz-meta">${esc(ui.metaUpdated(TODAY, n))}</p>
</main>

<footer class="qz-foot">
  MemoryDuel · <a href="${homeUrl}">${esc(ui.crumbHome)}</a> · <a href="${quizIndexUrl}">${esc(ui.crumbQuizzes)}</a> · <a href="${dailyUrl}">${esc(ui.footerDaily)}</a> · <a href="${aboutUrl}">${esc(ui.footerAbout)}</a>
</footer>

<script type="application/json" id="qz-data">${dataJson}</script>
<script src="/quiz/quiz.js?v=qz2" defer></script>
<script type="module" src="/quiz/topic-cta.mjs?v=1"></script>
</body>
</html>
`;
}

/* ────────────────── 英文页 hreflang 互链 ────────────────── */

function patchEnglish(langData) {
  const slugs = new Set();
  for (const lang of LANGS) for (const s of Object.keys(langData[lang] || {})) slugs.add(s);
  let patched = 0;
  for (const slug of slugs) {
    const available = LANGS.filter((l) => langData[l] && langData[l][slug]);
    const p = path.join(PUBLIC, 'quiz', slug, 'index.html');
    if (!fs.existsSync(p)) continue;
    const html = fs.readFileSync(p, 'utf8');
    const existing = `${SITE}/quiz/${slug}/`;
    // 先摘掉本页所有旧的 alternate 行（无论原位置在哪），再统一插到 canonical 之后
    const lines = html.split('\n').filter((l) => {
      if (!l.includes('<link rel="alternate"')) return true;
      return !ALL_LANGS.some((l2) => l.includes(`href="${urlOf(l2, slug)}"`));
    });
    const idx = lines.findIndex((l) => l.includes(`<link rel="canonical" href="${existing}">`));
    if (idx < 0) continue;
    const block = ALL_LANGS.filter((l) => l === 'en' || available.includes(l))
      .map((l) => `  <link rel="alternate" hreflang="${hlOf(l)}" href="${urlOf(l, slug)}">`)
      .concat([`  <link rel="alternate" hreflang="x-default" href="${urlOf('en', slug)}">`]);
    const out = lines.slice(0, idx + 1).concat(block, lines.slice(idx + 1)).join('\n');
    if (out !== html) {
      fs.writeFileSync(p, out);
      patched++;
    }
  }
  return patched;
}

/* ────────────────── sitemap ────────────────── */

function patchSitemap(langData) {
  const p = path.join(PUBLIC, 'sitemap-quiz.xml');
  if (!fs.existsSync(p)) return 'skip (no sitemap-quiz.xml)';
  let xml = fs.readFileSync(p, 'utf8');
  if (!xml.includes('xmlns:xhtml=')) {
    xml = xml.replace('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">');
  }
  const slugs = new Set();
  for (const lang of LANGS) for (const s of Object.keys(langData[lang] || {})) slugs.add(s);
  let added = 0;
  let updated = 0;
  const buildEntry = (loc, alternates, prio) => {
    const links = alternates.map(([l, u]) => `<xhtml:link rel="alternate" hreflang="${l}" href="${u}"/>`).join('');
    return `  <url><loc>${loc}</loc>${links}<lastmod>${TODAY}</lastmod><changefreq>monthly</changefreq><priority>${prio}</priority></url>`;
  };
  for (const slug of slugs) {
    const available = LANGS.filter((l) => langData[l] && langData[l][slug]);
    const all = ['en', ...available];
    const alternates = all.map((l) => [hlOf(l), urlOf(l, slug)]).concat([['x-default', urlOf('en', slug)]]);
    for (const lang of all) {
      const loc = urlOf(lang, slug);
      const entry = buildEntry(loc, alternates, '0.8');
      const re = new RegExp(`  <url><loc>${loc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</loc>[\\s\\S]*?</url>`);
      if (re.test(xml)) {
        const next = xml.replace(re, entry);
        if (next !== xml) { xml = next; updated++; }
      } else {
        xml = xml.replace(/\n<\/urlset>/, '\n' + entry + '\n</urlset>');
        added++;
      }
    }
  }
  fs.writeFileSync(p, xml);
  return `+${added} 新增 / ${updated} 更新；(total loc ${(xml.match(/<loc>/g) || []).length})`;
}

/* ────────────────── 主流程 ────────────────── */

const langData = loadAll();
let written = 0;
for (const lang of LANGS) {
  for (const [slug, src] of Object.entries(langData[lang] || {})) {
    const available = LANGS.filter((l) => langData[l] && langData[l][slug]);
    const dir = path.join(PUBLIC, lang, 'quiz', slug);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'index.html'), render(src, lang, available, new Set(Object.keys(langData[lang] || {}))));
    written++;
  }
}
const patched = patchEnglish(langData);
const sm = patchSitemap(langData);
console.log(`生成完成：${written} 个本地化页；英文页 hreflang 更新 ${patched} 个；sitemap：${sm}`);
