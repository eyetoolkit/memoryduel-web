/* ============================================================
   W7-1 /quiz/<slug>/ 首屏「用这个主题开一局」+ 试玩第 1 题
   ------------------------------------------------------------
   渐进增强：只向 .qz-hero 插入，不触碰 #answers / #covers /
   #faq / JSON-LD Schema；无 JS 时页面仍是一份完整答案页。
   数据来自页面自带 #qz-data（与第一题一致，不编造题）。
   诚实边界：对决 / 战书均从同类题库抽 10 题（90 秒），
   并非本页这 15 题的原文，文案据实标注。
   ============================================================ */
(function () {
  'use strict';

  var hero = document.querySelector('.qz-hero');
  var h1 = hero && hero.querySelector('h1');
  var dataEl = document.getElementById('qz-data');
  if (!hero || !h1 || !dataEl) return;

  var DATA;
  try { DATA = JSON.parse(dataEl.textContent); } catch (e) { return; }
  var QS = DATA && DATA.q;
  if (!QS || !QS.length) return;
  var Q0 = QS[0];
  if (!Q0 || !Array.isArray(Q0[1]) || !Q0[1].length) return;

  /* 样式按需注入，避免改动 689 页 <head> 与 quiz.css?qz4 版本锁 */
  if (!document.querySelector('link[href="/quiz/topic-cta.css?v=1"]')) {
    var css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = '/quiz/topic-cta.css?v=1';
    document.head.appendChild(css);
  }

  var CAT_BY_SLUG = {"20th-century":"arts","academy-awards":"movies","actors":"movies","africa":"arts","albums":"music","american-literature":"arts","anatomy":"general","ancient-history":"culture","animals":"culture","architecture":"arts","art-history":"arts","art-movements":"arts","artists":"arts","asia":"culture","astronomy":"culture","athletics":"general","atmosphere":"general","awards":"arts","bands":"music","baseball":"sports","basketball":"general","battle-royale":"games","biology":"general","birds":"general","board-games":"games","books":"arts","botany":"general","boxing":"sports","capitals":"general","card-games":"games","catan":"games","cell-biology":"nature","chemistry":"general","chess":"games","china":"culture","christmas":"culture","classic-films":"movies","classic-literature":"arts","climate":"general","climate-change":"nature","cold-war":"games","components":"games","composers":"general","conservation":"nature","countries":"culture","cricket":"sports","cubism":"arts","cybersecurity":"tech","deserts":"general","directors":"movies","disney":"movies","dota-2":"games","drama":"arts","earth-science":"general","ecology":"general","egypt":"culture","elements":"general","empire":"history","environment":"general","environmental-science":"nature","esports":"games","europe":"arts","everyday-facts":"general","famous-art":"arts","famous-artists":"arts","famous-artwork":"arts","famous-painters":"arts","famous-paintings":"arts","famous-works":"arts","famous-writers":"arts","fantasy":"arts","festival":"culture","fighting-games":"games","film":"general","flags":"geography","food":"culture","football":"games","formula-1":"sports","general-knowledge":"games","genetics":"nature","geography":"arts","geology":"general","golf":"general","grand-slam":"sports","hardware":"games","harry-potter":"movies","hinduism":"culture","human-body":"general","ice-hockey":"sports","india":"culture","innovations":"nature","insects":"general","instruments":"general","international":"games","internet":"general","islam":"culture","japan":"arts","jazz":"music","judaism":"culture","lakes":"general","latin-america":"arts","latin-american-literature":"arts","league-of-legends":"games","literature":"arts","magical-realism":"arts","mammals":"general","marine-biology":"general","marvel":"movies","medieval":"arts","medieval-history":"history","mexico":"arts","middle-east":"culture","mobile":"games","modern-art":"arts","modern-history":"history","monopoly":"games","mountains":"general","movies":"games","networking":"games","new-year":"culture","nintendo":"games","novel":"arts","oceans":"general","olympics":"games","opera":"music","painters":"arts","painting":"arts","particle-physics":"science","periodic-table":"general","philosophy":"arts","physics":"general","planets":"general","plants":"general","poetry":"arts","pokemon":"games","poker":"games","politics":"general","popular-music":"music","post-impressionism":"arts","programming":"tech","protocols":"tech","quantum-mechanics":"science","records":"games","religion":"culture","renaissance":"arts","revolution":"history","rivers":"general","rock":"music","sci-fi":"games","sculpture":"arts","security":"tech","soccer":"games","software":"tech","solar-system":"general","south-america":"culture","space":"games","star-wars":"movies","storage":"tech","strategy":"games","surrealism":"arts","swimming":"sports","tennis":"sports","terminology":"games","trees":"general","tv-series":"movies","tv-shows":"movies","us-presidents":"history","us-states":"geography","video-games":"games","water-cycle":"nature","weather":"general","works":"music","world-cup":"sports","world-war":"general","world-war-i":"history","writers":"arts"};

  var FEATURED_CATS = ['geography', 'movies', 'music', 'sports'];
  var EN_CATS = ['science','history','geography','sports','movies','tech',
    'culture','general','games','music','nature','arts'];

  var I18N = {
    en: {
      kicker: 'Play this topic', sub: '90s duel · 10 questions from this category',
      tryout: 'Try question 1', tryHint: 'Tap an answer — no account needed',
      ai: 'Play a 90s duel (vs AI)', friend: 'Send a challenge',
      ok: 'Correct!', no: 'Answer: ', seeAll: 'See all ',
      allRest: ' questions & explanations', sameCat: 'More in this category'
    },
    zh: {
      kicker: '用这个主题开一局', sub: '90 秒对决 · 同类题库 10 题',
      tryout: '试玩第 1 题', tryHint: '点一个答案即可，无需登录',
      ai: '开一局（对战 AI）', friend: '发给朋友挑战',
      ok: '答对了！', no: '正确答案：', seeAll: '查看全部 ',
      allRest: ' 题与解析', sameCat: '同分类擂台'
    },
    ja: {
      kicker: 'このテーマで対戦', sub: '90秒対戦 · 同カテゴリから10問',
      tryout: '第1問を試す', tryHint: '答えをタップするだけ、登録不要',
      ai: '90秒対戦（AI相手）', friend: '友人に挑戦状',
      ok: '正解！', no: '正解：', seeAll: '全 ',
      allRest: '問と解説を見る', sameCat: '同じカテゴリの対戦'
    },
    es: {
      kicker: 'Juega este tema', sub: 'Duelo de 90s · 10 preguntas de esta categoría',
      tryout: 'Prueba la pregunta 1', tryHint: 'Toca una respuesta, sin cuenta',
      ai: 'Duelo de 90s (vs IA)', friend: 'Enviar un reto',
      ok: '¡Correcto!', no: 'Respuesta: ', seeAll: 'Ver las ',
      allRest: ' preguntas y explicaciones', sameCat: 'Más de esta categoría'
    },
    fr: {
      kicker: 'Jouer ce thème', sub: 'Duel 90s · 10 questions de cette catégorie',
      tryout: 'Essayer la question 1', tryHint: 'Touchez une réponse, sans compte',
      ai: 'Duel de 90s (vs IA)', friend: 'Envoyer un défi',
      ok: 'Correct !', no: 'Réponse : ', seeAll: 'Voir les ',
      allRest: ' questions et explications', sameCat: 'Plus dans cette catégorie'
    },
    de: {
      kicker: 'Dieses Thema spielen', sub: '90s-Duell · 10 Fragen aus dieser Kategorie',
      tryout: 'Frage 1 testen', tryHint: 'Antwort antippen, ohne Konto',
      ai: '90s-Duell (vs KI)', friend: 'Herausforderung senden',
      ok: 'Richtig!', no: 'Antwort: ', seeAll: 'Alle ',
      allRest: ' Fragen & Erklärungen', sameCat: 'Mehr aus dieser Kategorie'
    }
  };

  var rawLang = (document.documentElement.lang || 'en').toLowerCase();
  var lang = rawLang.indexOf('zh') === 0 ? 'zh'
    : (/^(en|ja|es|fr|de)$/.test(rawLang) ? rawLang : 'en');
  var T = I18N[lang];

  var path = location.pathname.replace(/\/+$/, '');
  var segs = path.split('/').filter(Boolean);
  var slug = segs[segs.length - 1] || '';
  var prefix = /^(de|es|fr|ja|zh)$/.test(segs[0]) ? '/' + segs[0] : '';
  var cat = CAT_BY_SLUG[slug] || 'general';
  var KEY = ['A', 'B', 'C', 'D', 'E', 'F'];

  function el(tag, cls, txt) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (txt != null) n.textContent = txt;
    return n;
  }

  function lazyTrack(event, props) {
    import('/js/funnel-track.mjs?v=1').then(function (m) {
      if (m && typeof m.track === 'function') m.track(event, props);
      else if (typeof window.MD_FUNNEL_TRACK === 'function') window.MD_FUNNEL_TRACK(event, props);
    }).catch(function () {});
  }

  function bindTryout(btns, fb, seeAll) {
    var locked = false;
    btns.forEach(function (b, k) {
      b.addEventListener('click', function () {
        if (locked) return;
        locked = true;
        var ok = k === Q0[2];
        btns.forEach(function (x, xi) {
          x.disabled = true;
          if (xi === Q0[2]) x.classList.add('is-ok');
          else if (xi === k) x.classList.add('is-no');
          else x.classList.add('is-dim');
        });
        fb.className = 'qz-try-fb ' + (ok ? 'ok' : 'no');
        fb.textContent = (ok ? T.ok : T.no + (KEY[Q0[2]] || (Q0[2] + 1)))
          + (Q0[3] ? ' ' + Q0[3] : '');
        fb.hidden = false;
        seeAll.hidden = false;
      });
    });
  }

  function bindActions(ai, friend) {
    ai.addEventListener('click', function () {
      lazyTrack('start_duel', { surface: 'topic', mode: 'ai', entry: 'topic_hero_ai', category: cat, slug: slug });
    });
    friend.addEventListener('click', function () {
      lazyTrack('start_duel', { surface: 'topic', mode: 'challenge', entry: 'topic_hero_friend', category: cat, slug: slug });
      import('/js/challenge-report.mjs?v=1').then(function (m) {
        if (m && typeof m.createChallengeAndGo === 'function') {
          m.createChallengeAndGo({ category: cat, lang: lang });
        } else {
          location.href = '/play/';
        }
      }).catch(function () { location.href = '/play/'; });
    });
  }

  function ensureSameCatLink() {
    var hasCatPage = prefix === ''
      ? EN_CATS.indexOf(cat) >= 0
      : FEATURED_CATS.indexOf(cat) >= 0;
    if (!hasCatPage) return;
    var cards = document.querySelectorAll('main .qz-actions');
    var last = cards.length ? cards[cards.length - 1] : null;
    if (!last) return;
    var href = prefix + '/quiz/' + encodeURIComponent(cat) + '/';
    var links = last.querySelectorAll('a');
    for (var i = 0; i < links.length; i++) {
      if (links[i].getAttribute('href') === href) return;
    }
    var more = el('a', 'qz-btn ghost', T.sameCat + ' →');
    more.href = href;
    last.appendChild(more);
  }

  /* P0-6：构建期已预渲染静态 #qzTopicCta 时只绑定交互、不插 DOM（CLS=0）。
     无静态节点时保留原动态注入兜底（含未构建源码预览 / 旧测试路径）。 */
  var existing = document.getElementById('qzTopicCta');
  if (existing) {
    if (existing.getAttribute('data-md-bound') === '1') return;
    existing.setAttribute('data-md-bound', '1');
    bindTryout(
      Array.prototype.slice.call(existing.querySelectorAll('.qz-try-opt')),
      existing.querySelector('.qz-try-fb'),
      existing.querySelector('.qz-try-all')
    );
    bindActions(
      existing.querySelector('[data-entry="topic_hero_ai"]'),
      existing.querySelector('[data-entry="topic_hero_friend"]')
    );
    ensureSameCatLink();
    window.MD_TOPIC_CTA = { slug: slug, category: cat, lang: lang };
    return;
  }

  var box = el('div', 'qz-cta');
  box.id = 'qzTopicCta';

  var head = el('div', 'qz-cta-head');
  head.appendChild(el('p', 'qz-cta-kicker', T.kicker));
  head.appendChild(el('p', 'qz-cta-sub', T.sub));
  box.appendChild(head);

  /* ── 试玩第 1 题（与 #qz-data 首题一致） ── */
  var tryout = el('div', 'qz-tryout');
  tryout.appendChild(el('p', 'qz-try-label', T.tryout));
  tryout.appendChild(el('p', 'qz-try-q', Q0[0]));
  var opts = el('div', 'qz-try-opts');
  var btns = [];
  Q0[1].forEach(function (opt, k) {
    var b = el('button', 'qz-try-opt');
    b.type = 'button';
    b.appendChild(el('span', 'k', KEY[k] || String(k + 1)));
    b.appendChild(el('span', null, opt));
    opts.appendChild(b);
    btns.push(b);
  });
  tryout.appendChild(opts);
  var fb = el('p', 'qz-try-fb');
  fb.hidden = true;
  tryout.appendChild(fb);
  var seeAll = el('a', 'qz-try-all', T.seeAll + QS.length + T.allRest);
  seeAll.href = '#play';
  seeAll.hidden = true;
  tryout.appendChild(seeAll);
  bindTryout(btns, fb, seeAll);
  box.appendChild(tryout);

  /* ── 首屏双入口 ── */
  var acts = el('div', 'qz-cta-actions');
  var ai = el('a', 'qz-cta-btn primary', T.ai);
  ai.href = '/train?mode=ai&cat=' + encodeURIComponent(cat);
  ai.dataset.track = 'start_duel';
  ai.dataset.entry = 'topic_hero_ai';
  ai.dataset.mode = 'ai';
  acts.appendChild(ai);

  var friend = el('button', 'qz-cta-btn ghost', T.friend);
  friend.type = 'button';
  friend.dataset.track = 'start_duel';
  friend.dataset.entry = 'topic_hero_friend';
  friend.dataset.mode = 'challenge';
  acts.appendChild(friend);
  box.appendChild(acts);
  bindActions(ai, friend);

  h1.parentNode.insertBefore(box, h1.nextSibling);
  ensureSameCatLink();

  window.MD_TOPIC_CTA = { slug: slug, category: cat, lang: lang };
})();
