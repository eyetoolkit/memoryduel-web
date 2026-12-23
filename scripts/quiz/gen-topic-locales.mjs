#!/usr/bin/env node
/**
 * gen-topic-locales.mjs — P1-1 普通 topic 页六语本地化生成器
 * ─────────────────────────────────────────────────────────────
 * 阶段 A：题目来自 fetch-corpus-l10n.mjs 产出的六语语料（按 logic_id 索引），
 *         零翻译；页面文案用精简 UI 字典拼模板句（无精写文案的 slug 走此路径）。
 * 阶段 B：有 data/quiz-topic-copy/<slug>.json 的 slug，改用精写文案渲染
 *         精选页同款完整结构：多段 intro / covers / faq / FAQPage JSON-LD，
 *         并把对应英文页也升级为同一结构。
 *
 * 精选页（quiz-money 16 个）跳过——它们已有自己的 5 语版本。
 * 纯脚本、不联网、不写库、同一份语料 + 日期重跑字节一致。
 *
 * 用法：
 *   node scripts/quiz/gen-topic-locales.mjs --corpus /tmp/quiz-corpus-l10n.json --date YYYY-MM-DD
 *   node scripts/quiz/gen-topic-locales.mjs --corpus ... --slugs festival,internet --dry-run
 */
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
function arg(name, dflt) { const i = argv.indexOf('--' + name); return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt; }
const flag = (n) => argv.includes('--' + n);

const ROOT = process.cwd();
const CORPUS = path.resolve(ROOT, arg('corpus', '/tmp/quiz-corpus-l10n.json'));
const PUBLIC = path.resolve(ROOT, arg('out', 'public'));
const COPY_DIR = path.resolve(ROOT, arg('copy', 'data/quiz-topic-copy'));
const SITE = 'https://www.memoryduel.com';
const TODAY = arg('date', new Date().toISOString().slice(0, 10));
const LANGS = arg('langs', 'de,es,fr,zh,ja').split(',').map((s) => s.trim()).filter(Boolean);
const ALL_LANGS = ['en', ...LANGS];
const HL = { en: 'en', de: 'de', es: 'es', fr: 'fr', zh: 'zh-CN', ja: 'ja' };
const hlOf = (l) => HL[l] || l;
const MIN_Q = Number(arg('min', '10'));   // 某语种可用题少于此值则不出该语页
const DRY = flag('dry-run');

const TOPIC_L10N = JSON.parse(fs.readFileSync(path.resolve(ROOT, 'data/quiz-topic-l10n.json'), 'utf8'));
const topicLabel = (slug, lang, fallback) => (TOPIC_L10N[slug] && TOPIC_L10N[slug][lang]) || fallback;

/* UI 字典（精简自 gen-quiz-locales，保证与精选页同款视觉/用词；无精写文案的 slug 使用） */
const UI = {
  en: { htmlLang: 'en', ogLocale: 'en_US', crumbHome: 'Home', crumbQuizzes: 'Quizzes', navAll: 'All quizzes', jumpPlay: 'Play', jumpAnswers: 'Answer key', playNote: 'Tap an answer to see the explanation. Number keys or A–D work too.', jsFallback: 'The interactive version needs JavaScript. The full answer key is a few lines below.', answerKeyTitle: 'Answer key', answerLabel: 'Answer:', statsExplained: 'every answer explained', statsQuestions: (n) => `${n} questions`, metaUpdated: (d, n) => `Last updated ${d} · ${n} questions, all with explanations.`, answerKeyNote: (n) => `All ${n} questions, with the correct answer and the reasoning.`, selfAssessment: 'self assessment', lead: (t, n) => `${t} quiz with ${n} questions from the MemoryDuel bank. Every answer comes with a short explanation. Play in the browser, no account needed.`, desc: (t, n) => `A free ${t} quiz: ${n} questions, instant scoring, and every answer explained.`, keepGoing: 'Keep going', liveDuel: 'Play a live duel', browseAll: 'Browse all quizzes', footerDaily: 'daily challenge', footerAbout: 'about' },
  de: { htmlLang: 'de', ogLocale: 'de_DE', crumbHome: 'Startseite', crumbQuizzes: 'Quiz', navAll: 'Alle Quiz', jumpPlay: 'Spielen', jumpAnswers: 'Lösungen', playNote: 'Tippe auf eine Antwort, um die Erklärung zu sehen. Zifferntasten oder A–D funktionieren ebenfalls.', jsFallback: 'Die interaktive Version benötigt JavaScript. Die komplette Lösung steht weiter unten.', answerKeyTitle: 'Lösungen', answerLabel: 'Antwort:', statsExplained: 'jede Antwort erklärt', statsQuestions: (n) => `${n} Fragen`, metaUpdated: (d, n) => `Zuletzt aktualisiert am ${d} · ${n} Fragen, alle mit Erklärung.`, answerKeyNote: (n) => `Alle ${n} Fragen mit richtiger Antwort und Begründung.`, selfAssessment: 'Selbsteinschätzung', lead: (t, n) => `${t}-Quiz mit ${n} Fragen aus der MemoryDuel-Fragenbank. Jede Antwort hat eine kurze Erklärung. Im Browser spielen, ohne Konto.`, desc: (t, n) => `Ein kostenloses ${t}-Quiz: ${n} Fragen, sofortige Auswertung und jede Antwort erklärt.`, keepGoing: 'Weiter geht’s', liveDuel: 'Live-Duell spielen', browseAll: 'Alle Quiz durchsuchen', footerDaily: 'Tages-Challenge', footerAbout: 'Über uns' },
  es: { htmlLang: 'es', ogLocale: 'es_ES', crumbHome: 'Inicio', crumbQuizzes: 'Quizzes', navAll: 'Todos los quizzes', jumpPlay: 'Jugar', jumpAnswers: 'Soluciones', playNote: 'Toca una respuesta para ver la explicación. También funcionan las teclas numéricas o A–D.', jsFallback: 'La versión interactiva necesita JavaScript. Las soluciones completas están unas líneas más abajo.', answerKeyTitle: 'Soluciones', answerLabel: 'Respuesta:', statsExplained: 'cada respuesta explicada', statsQuestions: (n) => `${n} preguntas`, metaUpdated: (d, n) => `Última actualización: ${d} · ${n} preguntas, todas con explicación.`, answerKeyNote: (n) => `Las ${n} preguntas, con la respuesta correcta y la explicación.`, selfAssessment: 'autoevaluación', lead: (t, n) => `Quiz de ${t} con ${n} preguntas de la banca de MemoryDuel. Cada respuesta tiene una explicación breve. Juega en el navegador, sin cuenta.`, desc: (t, n) => `Un quiz gratuito de ${t}: ${n} preguntas, puntuación instantánea y cada respuesta explicada.`, keepGoing: 'Sigue jugando', liveDuel: 'Jugar un duelo en vivo', browseAll: 'Ver todos los quizzes', footerDaily: 'reto diario', footerAbout: 'acerca de' },
  fr: { htmlLang: 'fr', ogLocale: 'fr_FR', crumbHome: 'Accueil', crumbQuizzes: 'Quiz', navAll: 'Tous les quiz', jumpPlay: 'Jouer', jumpAnswers: 'Corrigé', playNote: 'Touchez une réponse pour voir l’explication. Les touches numériques ou A–D fonctionnent aussi.', jsFallback: 'La version interactive nécessite JavaScript. Le corrigé complet se trouve quelques lignes plus bas.', answerKeyTitle: 'Corrigé', answerLabel: 'Réponse :', statsExplained: 'chaque réponse expliquée', statsQuestions: (n) => `${n} questions`, metaUpdated: (d, n) => `Dernière mise à jour : ${d} · ${n} questions, toutes expliquées.`, answerKeyNote: (n) => `Les ${n} questions, avec la bonne réponse et l’explication.`, selfAssessment: 'auto-évaluation', lead: (t, n) => `Quiz ${t} de ${n} questions tirées de la banque MemoryDuel. Chaque réponse est expliquée brièvement. Jouez dans le navigateur, sans compte.`, desc: (t, n) => `Un quiz ${t} gratuit : ${n} questions, score immédiat et chaque réponse expliquée.`, keepGoing: 'Continuer', liveDuel: 'Jouer un duel en direct', browseAll: 'Parcourir tous les quiz', footerDaily: 'défi du jour', footerAbout: 'à propos' },
  zh: { htmlLang: 'zh-CN', ogLocale: 'zh_CN', crumbHome: '首页', crumbQuizzes: '专题测验', navAll: '全部测验', jumpPlay: '开始作答', jumpAnswers: '答案与解析', playNote: '点击选项即可查看解析；也可以按数字键或 A–D 作答。', jsFallback: '交互版需要启用 JavaScript；完整答案与解析就在下方。', answerKeyTitle: '答案与解析', answerLabel: '答案：', statsExplained: '每题附解析', statsQuestions: (n) => `${n} 道题`, metaUpdated: (d, n) => `最后更新：${d} · 共 ${n} 题，全部附解析。`, answerKeyNote: (n) => `全部 ${n} 道题的正确选项与解析。`, selfAssessment: '自我测评', lead: (t, n) => `来自 MemoryDuel 题库的${t}测验，共 ${n} 题，每题附简要解析。直接在浏览器中作答，无需注册。`, desc: (t, n) => `免费的${t}测验：${n} 道题，即时评分，每题附解析。`, keepGoing: '继续挑战', liveDuel: '来一局实时知识对决', browseAll: '浏览全部测验', footerDaily: '每日挑战', footerAbout: '关于我们' },
  ja: { htmlLang: 'ja', ogLocale: 'ja_JP', crumbHome: 'ホーム', crumbQuizzes: 'クイズ', navAll: 'すべてのクイズ', jumpPlay: 'クイズを始める', jumpAnswers: '解答と解説', playNote: '選択肢をタップすると解説が表示されます。数字キーまたは A–D でも回答できます。', jsFallback: 'インタラクティブ版には JavaScript が必要です。解答と解説はこの下にすべて掲載しています。', answerKeyTitle: '解答と解説', answerLabel: '答え：', statsExplained: '全問解説つき', statsQuestions: (n) => `${n} 問`, metaUpdated: (d, n) => `最終更新：${d}・全 ${n} 問、すべて解説つき。`, answerKeyNote: (n) => `全 ${n} 問の正解と解説。`, selfAssessment: 'セルフチェック', lead: (t, n) => `MemoryDuel の問題バンクから ${n} 問の${t}クイズ。すべての解答に解説つき。アカウントなしでブラウザでプレイできます。`, desc: (t, n) => `無料の${t}クイズ：${n} 問、即時採点、全問解説つき。`, keepGoing: 'もっと挑戦する', liveDuel: 'ライブ知識バトルを始める', browseAll: 'クイズ一覧を見る', footerDaily: 'デイリーチャレンジ', footerAbout: 'このサイトについて' },
};
/* 精写文案区的纯 UI 标签（各语） */
const PLAY_HEADING = { en: 'Take the quiz', de: 'Quiz starten', es: 'Hacer el quiz', fr: 'Faire le quiz', zh: '开始作答', ja: 'クイズに挑戦' };
const JUMP_COVERS = { en: 'What it covers', de: 'Themen', es: 'Temas', fr: 'Sujets', zh: '涵盖内容', ja: '出題範囲' };
const JUMP_FAQ    = { en: 'FAQ', de: 'FAQ', es: 'Preguntas', fr: 'FAQ', zh: '常见问题', ja: 'よくある質問' };

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const urlOf = (lang, slug) => lang === 'en' ? `${SITE}/quiz/${slug}/` : `${SITE}/${lang}/quiz/${slug}/`;

/* 读语料 */
const corpus = JSON.parse(fs.readFileSync(CORPUS, 'utf8'));
const { enQBySlug, enByQ, byLogic } = corpus;
const slugsArg = arg('slugs', '');
const slugs = slugsArg ? slugsArg.split(',').map((s) => s.trim()) : Object.keys(enQBySlug);

/* 精写文案（可选）：data/quiz-topic-copy/<slug>.json → { slug, copy: { lang: {...} } } */
function loadCopy(slug) {
  const p = path.join(COPY_DIR, slug + '.json');
  if (!fs.existsSync(p)) return null;
  const data = JSON.parse(fs.readFileSync(p, 'utf8'));
  return data.copy || null;
}

/* 为某 slug 某 lang 组装题目（按英文页 qz-data 顺序，缺语种跳过） */
function buildItems(slug, lang) {
  const qs = enQBySlug[slug] || [];
  const items = [];
  for (const q of qs) {
    const lid = enByQ[q];
    if (!lid) continue;
    const versions = byLogic[lid];
    if (!versions) continue;
    const v = versions[lang];
    if (!v || !Array.isArray(v.o) || !Number.isInteger(v.c) || v.c < 0 || v.c >= v.o.length) continue;
    items.push([v.q, v.o, v.c, v.e]);
  }
  return items;
}

function render(slug, lang, items, available, copy) {
  const ui = UI[lang];
  const url = urlOf(lang, slug);
  const pref = lang === 'en' ? '' : '/' + lang;
  const t = topicLabel(slug, lang, slug);
  const n = items.length;
  const hasCopy = !!copy;
  const fill = (s) => String(s).replace(/\{n\}/g, n);
  const title = hasCopy ? fill(copy.title) : `${t} Quiz — ${n} Questions with Answers | MemoryDuel`;
  const desc  = hasCopy ? fill(copy.desc)  : ui.desc(t, n);
  const eyebrow = hasCopy ? copy.eyebrow : ui.crumbQuizzes;
  const crumbLabel = hasCopy ? copy.crumb : t;
  const h1 = hasCopy ? copy.h1 : `${t} Quiz`;
  const intro = hasCopy ? copy.intro : [ui.lead(t, n)];
  const coversTitle = hasCopy ? copy.coversTitle : null;
  const coversProse = hasCopy ? (copy.coversProse || []) : [];
  const covers = hasCopy ? (copy.covers || []) : [];
  const faqTitle = hasCopy ? copy.faqTitle : null;
  const faq = hasCopy ? (copy.faq || []) : [];
  const alternates = ALL_LANGS.filter((l) => l === 'en' || available.includes(l))
    .map((l) => `  <link rel="alternate" hreflang="${hlOf(l)}" href="${urlOf(l, slug)}">`)
    .concat([`  <link rel="alternate" hreflang="x-default" href="${urlOf('en', slug)}">`]).join('\n');
  const dataJson = JSON.stringify({ t, q: items }).replace(/</g, '\\u003c').replace(/\u2028|\u2029/g, ' ');
  const keyItems = items.map((it) => `      <li>\n        <p class="qz-kq">${esc(it[0])}</p>\n        <p class="qz-ka">${esc(ui.answerLabel)} <b>${esc(it[1][it[2]])}</b></p>\n        <p class="qz-ke">${esc(it[3])}</p>\n      </li>`).join('\n');
  const introHtml = intro.map((p) => `    <p class="qz-lead">${esc(p)}</p>`).join('\n');
  const jumpItems = ['<li><a href="#play">' + esc(ui.jumpPlay) + '</a></li>', '<li><a href="#answers">' + esc(ui.jumpAnswers) + '</a></li>']
    .concat(hasCopy ? ['<li><a href="#covers">' + esc(JUMP_COVERS[lang]) + '</a></li>', '<li><a href="#faq">' + esc(JUMP_FAQ[lang]) + '</a></li>'] : [])
    .map((s) => '    ' + s).join('\n');
  const ldGraph = [
    { '@type': 'Quiz', name: h1, description: desc, url, inLanguage: lang, about: { '@type': 'Thing', name: t }, isPartOf: { '@type': 'WebSite', name: 'MemoryDuel', url: SITE + '/' }, numberOfQuestions: n, educationalUse: ui.selfAssessment },
    { '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: ui.crumbHome, item: SITE + (pref ? pref + '/' : '/') },
      { '@type': 'ListItem', position: 2, name: ui.crumbQuizzes, item: SITE + pref + '/quiz/' },
      { '@type': 'ListItem', position: 3, name: h1, item: url },
    ] },
  ];
  if (faq.length) ldGraph.push({ '@type': 'FAQPage', mainEntity: faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) });
  const coversHtml = hasCopy ? `
  <section class="qz-card" id="covers">
    <h2>${esc(coversTitle)}</h2>
${coversProse.map((p) => `    <p class="qz-note">${esc(p)}</p>`).join('\n')}
    <ul class="qz-covers">
${covers.map((c) => `      <li>${esc(c)}</li>`).join('\n')}
    </ul>
  </section>
` : '';
  const faqHtml = hasCopy ? `
  <section class="qz-card" id="faq">
    <h2>${esc(faqTitle)}</h2>
    <dl class="qz-faq">
${faq.map(([q, a]) => `      <dt>${esc(q)}</dt>\n      <dd>${esc(a)}</dd>`).join('\n')}
    </dl>
  </section>
` : '';
  const ld = { '@context': 'https://schema.org', '@graph': ldGraph };
  return `<!DOCTYPE html>
<html lang="${ui.htmlLang}" data-site="memory">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <meta name="theme-color" content="#F4F5F9">
  <script>(function(){try{var t=localStorage.getItem('md-theme2');if(t==='dark'||(t!=='light'&&window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches)){document.documentElement.setAttribute('data-theme','dark');var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute('content','#12131F');}}catch(e){}})();</script>
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(desc)}">
  <link rel="canonical" href="${url}">
  <meta property="og:type" content="article">
  <meta property="og:site_name" content="MemoryDuel">
  <meta property="og:url" content="${url}">
  <meta property="og:locale" content="${ui.ogLocale}">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(desc)}">
  <meta property="og:image" content="${SITE}/og-default.jpg">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${esc(title)}">
  <meta name="twitter:description" content="${esc(desc)}">
  <link rel="icon" type="image/svg+xml" href="/assets/img/favicon.svg">
${alternates}
  <link rel="preload" as="font" type="font/woff2" href="/fonts/sora-latin.woff2" crossorigin>
  <link rel="preload" as="font" type="font/woff2" href="/fonts/space-grotesk-latin-700.woff2" crossorigin>
  <link rel="stylesheet" href="/shared/tokens.css?v=v3">
  <link rel="stylesheet" href="/quiz/quiz.css?v=qz4">
  <script type="application/ld+json">${JSON.stringify(ld)}</script>
<link rel="stylesheet" href="/shared/consent.css?v=ph0-1">
  <link rel="stylesheet" href="/css/consent-md.css?v=md1">
  <script src="/shared/analytics.js?v=ph0-2" defer></script>
<link rel="stylesheet" href="/shared/ui-kit.css?v=v1">
  <link rel="stylesheet" href="/css/shared/md-skin.css?v=v3">
</head>
<body>
<nav class="qz-nav">
  <a class="qz-logo" href="${pref ? pref + '/' : '/'}"><span class="mk"></span>MemoryDuel</a>
  <span class="sp"></span>
  <a class="qz-navlink" href="${pref}/quiz/">${esc(ui.navAll)}</a>
</nav>
<main class="qz-wrap">
  <p class="qz-crumb"><a href="${pref ? pref + '/' : '/'}">${esc(ui.crumbHome)}</a> / <a href="${pref}/quiz/">${esc(ui.crumbQuizzes)}</a> / ${esc(crumbLabel)}</p>
  <header class="qz-hero">
    <p class="qz-eyebrow">${esc(eyebrow)}</p>
    <h1>${esc(h1)}</h1>
${introHtml}
    <ul class="qz-stats"><li>${esc(ui.statsQuestions(n))}</li><li>${esc(ui.statsExplained)}</li></ul>
    <ul class="qz-jump">
${jumpItems}
    </ul>
  </header>
  <section class="qz-card" id="play">
    <h2>${esc(hasCopy ? PLAY_HEADING[lang] : `${t} Quiz`)}</h2>
    <p class="qz-note">${esc(ui.playNote)}</p>
    <div id="qz-app"><p class="qz-note">${esc(ui.jsFallback)}</p></div>
  </section>
  <section class="qz-card" id="answers">
    <h2>${esc(ui.answerKeyTitle)}</h2>
    <p class="qz-note">${esc(ui.answerKeyNote(n))}</p>
    <ol class="qz-key">
${keyItems}
    </ol>
  </section>
${coversHtml}${faqHtml}  <section class="qz-card">
    <h2>${esc(ui.keepGoing)}</h2>
    <div class="qz-actions">
      <a class="qz-btn" href="${pref}/games/knowledge-duel/lobby/">${esc(ui.liveDuel)}</a>
      <a class="qz-btn ghost" href="${pref}/quiz/">${esc(ui.browseAll)}</a>
    </div>
  </section>
  <p class="qz-meta">${esc(ui.metaUpdated(TODAY, n))}</p>
</main>
<footer class="qz-foot">
  MemoryDuel · <a href="${pref ? pref + '/' : '/'}">${esc(ui.crumbHome)}</a> · <a href="${pref}/quiz/">${esc(ui.crumbQuizzes)}</a> · <a href="${pref}/daily/">${esc(ui.footerDaily)}</a> · <a href="${pref}/about/">${esc(ui.footerAbout)}</a>
</footer>
<script type="application/json" id="qz-data">${dataJson}</script>
<script src="/quiz/quiz.js?v=qz2" defer></script>
<script type="module" src="/quiz/topic-cta.mjs?v=1"></script>
</body>
</html>
`;
}

/* 主流程：生成非英语本地化页 */
const langOfSlug = {};   // lang -> Set(slug) 已生成
for (const l of LANGS) langOfSlug[l] = new Set();
let written = 0, upgradedCopy = 0;
const skippedLow = [];
const copyCache = {};
for (const slug of slugs) {
  if (!(slug in copyCache)) copyCache[slug] = loadCopy(slug);
  const copy = copyCache[slug];
  for (const lang of LANGS) {
    const items = buildItems(slug, lang);
    if (items.length < MIN_Q) { skippedLow.push(`${slug}/${lang}=${items.length}`); continue; }
    const available = LANGS.filter((l) => buildItems(slug, l).length >= MIN_Q);
    const copyForLang = copy ? copy[lang] : null;
    const html = render(slug, lang, items, available, copyForLang);
    if (!DRY) {
      const dir = path.join(PUBLIC, lang, 'quiz', slug);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'index.html'), html);
    }
    langOfSlug[lang].add(slug);
    written++;
  }
}

/* 英文页：有精写文案者整体升级为精选页结构；其余仅补 hreflang */
function upgradeEnglish() {
  let upgraded = 0, patched = 0;
  const allSlugs = new Set(); for (const l of LANGS) for (const s of langOfSlug[l]) allSlugs.add(s);
  for (const slug of allSlugs) {
    const p = path.join(PUBLIC, 'quiz', slug, 'index.html');
    if (!fs.existsSync(p)) continue;
    const available = LANGS.filter((x) => langOfSlug[x].has(slug));
    const copy = copyCache[slug] ? copyCache[slug].en : null;
    if (copy) {
      const h = fs.readFileSync(p, 'utf8');
      const m = h.match(/<script type="application\/json" id="qz-data">([\s\S]*?)<\/script>/);
      if (!m) continue;
      const d = JSON.parse(m[1]);
      const items = (d.q || []).map((it) => [it[0], it[1], it[2], it[3]]);
      const html = render(slug, 'en', items, available, copy);
      if (!DRY && html !== h) fs.writeFileSync(p, html);
      upgraded++;
      continue;
    }
    const html = fs.readFileSync(p, 'utf8');
    const lines = html.split('\n').filter((l2) => {
      if (!l2.includes('<link rel="alternate"')) return true;
      return !ALL_LANGS.some((l3) => l2.includes(`href="${urlOf(l3, slug)}"`));
    });
    const idx = lines.findIndex((l2) => l2.includes(`<link rel="canonical" href="${urlOf('en', slug)}">`));
    if (idx < 0) continue;
    const block = ALL_LANGS.filter((x) => x === 'en' || available.includes(x))
      .map((x) => `  <link rel="alternate" hreflang="${hlOf(x)}" href="${urlOf(x, slug)}">`)
      .concat([`  <link rel="alternate" hreflang="x-default" href="${urlOf('en', slug)}">`]);
    const out = lines.slice(0, idx + 1).concat(block, lines.slice(idx + 1)).join('\n');
    if (out !== html) { if (!DRY) fs.writeFileSync(p, out); patched++; }
  }
  return { upgraded, patched };
}
const en = upgradeEnglish();

/* sitemap-quiz.xml 补本地化 URL + 互链（与 gen-quiz-locales 同款） */
function patchSitemap() {
  const p = path.join(PUBLIC, 'sitemap-quiz.xml');
  if (!fs.existsSync(p)) return 'skip';
  let xml = fs.readFileSync(p, 'utf8');
  if (!xml.includes('xmlns:xhtml=')) xml = xml.replace('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">');
  let added = 0, updated = 0;
  const slugs = new Set(); for (const l of LANGS) for (const s of langOfSlug[l]) slugs.add(s);
  for (const slug of slugs) {
    const available = LANGS.filter((l) => langOfSlug[l].has(slug));
    const all = ['en', ...available];
    const alts = all.map((l) => [hlOf(l), urlOf(l, slug)]).concat([['x-default', urlOf('en', slug)]]);
    const links = alts.map(([l, u]) => `<xhtml:link rel="alternate" hreflang="${l}" href="${u}"/>`).join('');
    for (const lang of all) {
      const loc = urlOf(lang, slug);
      const entry = `  <url><loc>${loc}</loc>${links}<lastmod>${TODAY}</lastmod><changefreq>monthly</changefreq><priority>0.8</priority></url>`;
      const re = new RegExp(`  <url><loc>${loc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</loc>[\\s\\S]*?</url>`);
      if (re.test(xml)) { const next = xml.replace(re, entry); if (next !== xml) { xml = next; updated++; } }
      else { xml = xml.replace(/\n<\/urlset>/, '\n' + entry + '\n</urlset>'); added++; }
    }
  }
  if (!DRY) fs.writeFileSync(p, xml);
  return `+${added} 新增 / ${updated} 更新（total loc ${(xml.match(/<loc>/g) || []).length}）`;
}
const sm = patchSitemap();
console.log(`[topic-locales] slugs=${slugs.length} langs=${LANGS.join(',')} · 写出 ${written} 页 · 英文页精写升级 ${en.upgraded} / 补链 ${en.patched} · sitemap ${sm}${DRY ? ' [DRY-RUN 未落盘]' : ''}`);
if (skippedLow.length) console.log(`[topic-locales] 低题量跳过 ${skippedLow.length}: ${skippedLow.slice(0, 12).join(', ')}${skippedLow.length > 12 ? '…' : ''}`);
