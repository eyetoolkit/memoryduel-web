/* ═══════════════════════════════════════════════════════════════
   MemoryDuel · G1-3 延时回忆 Recall Duel 小实验（前端模块）
   ────────────────────────────────────────────────────────────────
   职责：
     · 实验开关（代码总开关 RECALL_FEATURE_FLAG + 运行时关闭 localStorage.md_recall_off='1'
       或 URL ?recall=off）——关闭只隐藏新发实验入口，已发出的 /r/<id> 链接仍可正常玩；
     · 学习阶段：展示 8–10 张事实卡（front/back 同屏可见，规范 30–40s 倒计时，默认 35s），
       支持「遮盖并立即作答」提前结束；倒计时归零自动遮盖；
     · 遮盖动作：结束时清空学习区 DOM 且不再保留 cards 引用，再进入服务端判分的 10 题作答。

   🔴 红线：不新建大厅页群、不恢复旧 7 款记忆页、不改共享 share-card.js、VERSION 锁 94。
   ═══════════════════════════════════════════════════════════════ */

export const RECALL_STUDY_MS = 35000;        // 规范 30–40s 中值 35s
export const RECALL_FEATURE_FLAG = true;     // 代码级总开关：改为 false 立即隐藏全部新发入口

const SUPPORTED_LANGS = ['en', 'zh', 'ja', 'es', 'fr', 'de'];

/* 六语兜底文案：与 public/i18n/{lang}.json 的 challenge.rc_* 逐字一致（有专门测试锁死） */
export const RC_FALLBACK = {
  card_t: {
    en: 'Recall Duel · Memory experiment',
    zh: '延时回忆战 · 记忆实验',
    ja: 'リコール対決 · 記憶実験',
    es: 'Duelo de recuerdo · Experimento',
    fr: 'Duel de rappel · Expérience mémoire',
    de: 'Erinnerungsduell · Gedächtnis-Experiment',
  },
  card_d: {
    en: 'Study 10 flashcards for 35 seconds, then the cards are hidden and you answer 10 shuffled questions from memory. Challenge a friend with the exact same cards.',
    zh: '先用 35 秒记住 10 张事实卡，随后卡片遮盖，凭记忆作答打乱的 10 道题。同一套卡片和题目发给你朋友，看谁记得更准。',
    ja: '10枚のフラッシュカードを35秒で暗記。その後カードは隠され、シャッフルされた10問に記憶だけで答えます。同じカードと問題を友達にも。',
    es: 'Estudia 10 tarjetas durante 35 segundos; luego se ocultan y respondes 10 preguntas mezcladas de memoria. Envía las mismas cartas a un amigo.',
    fr: 'Étudie 10 cartes pendant 35 secondes, puis elles sont masquées et tu réponds à 10 questions mélangées de mémoire. Défie un ami avec les mêmes cartes.',
    de: 'Lerne 10 Karteikarten für 35 Sekunden. Danach sind sie verdeckt und du beantwortest 10 gemischte Fragen aus dem Gedächtnis. Fordere einen Freund mit denselben Karten heraus.',
  },
  card_tag: {
    en: 'Beta experiment',
    zh: '小实验 · 可关闭',
    ja: 'ベータ実験',
    es: 'Experimento beta',
    fr: 'Expérience bêta',
    de: 'Beta-Experiment',
  },
  chip: {
    en: 'Recall Duel',
    zh: '延时回忆战',
    ja: 'リコール対決',
    es: 'Duelo de recuerdo',
    fr: 'Duel de rappel',
    de: 'Erinnerungsduell',
  },
  sub: {
    en: 'Study 10 flashcards for 35s. The cards are then covered and you answer 10 shuffled questions from memory.',
    zh: '先用 35 秒记住 10 张事实卡正反面，随后卡片遮盖，凭记忆作答打乱的 10 题。',
    ja: '10枚のカードの表裏を35秒で記憶。終わるとカードは隠され、シャッフルされた10問に記憶で答えます。',
    es: 'Estudia el anverso y reverso de 10 tarjetas durante 35s. Luego se ocultan y respondes 10 preguntas mezcladas de memoria.',
    fr: 'Mémorise recto et verso de 10 cartes pendant 35s. Elles sont ensuite masquées et tu réponds à 10 questions mélangées de mémoire.',
    de: 'Lerne Vorder- und Rückseite von 10 Karten 35s lang. Danach werden sie abgedeckt und du beantwortest 10 gemischte Fragen aus dem Gedächtnis.',
  },
  start_study: {
    en: 'Study the 10 flashcards (35s) →',
    zh: '开始学习 10 张闪卡（35 秒）→',
    ja: '10枚のカードを学習する（35秒）→',
    es: 'Estudiar las 10 tarjetas (35s) →',
    fr: 'Étudier les 10 cartes (35s) →',
    de: '10 Karteikarten lernen (35s) →',
  },
  study_title: {
    en: 'Memorize the facts · Cards hide in {s}s',
    zh: '记住下面的事实 · {s} 秒后自动遮盖',
    ja: '内容を暗記 · あと{s}秒でカードを隠します',
    es: 'Memoriza los datos · Se ocultan en {s}s',
    fr: 'Mémorise les faits · Cartes masquées dans {s}s',
    de: 'Fakten merken · Karten weg in {s}s',
  },
  study_hint: {
    en: 'Each card shows prompt (top) and answer (bottom). After the countdown, the same facts return in a shuffled order.',
    zh: '每张卡上方是问题、下方是答案。倒计时结束后，同样的事实会打乱顺序重新提问。',
    ja: '各カードの上が問題、下が答えです。終了後、同じ内容が順番を変えて出題されます。',
    es: 'Arriba la pregunta y abajo la respuesta. Al terminar, los mismos datos vuelven en otro orden.',
    fr: 'En haut la question, en bas la réponse. À la fin du chrono, les mêmes faits reviennent dans un ordre mélangé.',
    de: 'Oben die Frage, unten die Antwort. Nach dem Countdown erscheinen dieselben Fakten in gemischter Reihenfolge.',
  },
  hide_now: {
    en: 'Cover cards & start answering now',
    zh: '遮盖卡片，立即开始作答',
    ja: 'カードを隠して今すぐ解答開始',
    es: 'Ocultar tarjetas y empezar ahora',
    fr: 'Masquer les cartes et commencer',
    de: 'Karten abdecken & jetzt antworten',
  },
  quiz_banner: {
    en: 'Cards covered · Answer from memory',
    zh: '卡片已遮盖 · 请凭记忆作答',
    ja: 'カードは隠されています · 記憶で回答',
    es: 'Tarjetas ocultas · Responde de memoria',
    fr: 'Cartes masquées · Réponds de mémoire',
    de: 'Karten verdeckt · Aus dem Gedächtnis antworten',
  },
  share_invite: {
    en: 'I scored {score} in Recall Duel after memorizing 10 flashcards. Can you recall more than me?',
    zh: '我用 35 秒记住 10 张闪卡后，在延时回忆战拿了 {score} 分。你能比我记得更多吗？',
    ja: '10枚のカードを暗記してリコール対決で {score} 点を取ったよ。僕より覚えられる？',
    es: 'Memoricé 10 tarjetas y saqué {score} en el Duelo de recuerdo. ¿Puedes superarme?',
    fr: "J'ai mémorisé 10 cartes et marqué {score} au Duel de rappel. Tu peux faire mieux ?",
    de: 'Ich habe 10 Karten gelernt und {score} Punkte im Erinnerungsduell geholt. Schaffst du mehr?',
  },
  share_invite_reply: {
    en: 'My Recall Duel score on these exact 10 flashcards is {score}. Think your memory is better?',
    zh: '同一套闪卡，我的延时回忆得分是 {score}。不服来比比记忆力？',
    ja: '同じ10枚のカードでリコール対決のスコアは {score}。記憶力に自信ある？',
    es: 'Con estas mismas 10 tarjetas saqué {score} en Recuerdo. ¿Tu memoria es mejor?',
    fr: 'Sur les mêmes 10 cartes, mon score en rappel est de {score}. Ta mémoire est meilleure ?',
    de: 'Mit denselben 10 Karten habe ich im Erinnerungsduell {score} geholt. Ist dein Gedächtnis besser?',
  },
};

function fillVars(tpl, vars) {
  let s = String(tpl == null ? '' : tpl);
  if (vars) for (const k of Object.keys(vars)) s = s.split('{' + k + '}').join(String(vars[k]));
  return s;
}

function langCode(opts = {}) {
  let raw = opts.lang;
  if (!raw) {
    try { raw = (window.localStorage.getItem('memoryduel_lang') || document.documentElement.lang || 'en'); } catch (_) { raw = 'en'; }
  }
  const l = String(raw || 'en').toLowerCase().slice(0, 2);
  return SUPPORTED_LANGS.includes(l) ? l : 'en';
}

/** 读取 i18n 词条 challenge.rc_<key>，未加载或缺键时回退 RC_FALLBACK（六语一致） */
export function rcT(key, vars = {}, opts = {}) {
  const fullKey = 'challenge.rc_' + key;
  const tFn = opts.t || (typeof window !== 'undefined' ? window.t : null);
  let s = null;
  if (typeof tFn === 'function') {
    try { s = tFn(fullKey, vars); } catch (_) { s = null; }
    if (s && s !== fullKey) return fillVars(s, {}); // i18n.js 已完成插值
  }
  const dict = RC_FALLBACK[key] || {};
  return fillVars(dict[langCode(opts)] || dict.en || fullKey, vars);
}

/** 代码总开关 + 运行时开关（关闭只挡新发入口，不影响已分享的 /r/ 链接） */
export function recallEnabled() {
  if (!RECALL_FEATURE_FLAG) return false;
  try {
    if (typeof window !== 'undefined') {
      if (window.localStorage.getItem('md_recall_off') === '1') return false;
      if (new URLSearchParams(window.location.search || '').get('recall') === 'off') return false;
    }
  } catch (_) { /* 隐私模式忽略存储异常 */ }
  return true;
}

export function isRecallData(data) {
  return !!(data && (data.mode === 'recall' || data.category === 'recall'));
}

/** 校验并规范化闪卡（规范 8–10 张；非该区间视为异常空数组，绝不渲染伪造卡片） */
export function cardsOf(data) {
  const raw = data && data.cards;
  if (!Array.isArray(raw) || raw.length < 8 || raw.length > 10) return [];
  const out = [];
  for (const c of raw) {
    if (!c || typeof c.front !== 'string' || typeof c.back !== 'string' || !c.qid) return [];
    out.push({ qid: String(c.qid), front: c.front, back: c.back });
  }
  return out;
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** 纯函数：学习阶段 HTML（正反面同屏显示，便于 35s 内扫读记忆；含倒计时与提前遮盖按钮） */
export function studyHtml(cards, studyMs = RECALL_STUDY_MS, opts = {}) {
  const list = Array.isArray(cards) ? cards : [];
  const secs = Math.max(1, Math.ceil(Number(studyMs) / 1000));
  const cardsHtml = list.map((c, i) => `<div class="rc-fcard" data-card-index="${i}" data-card-qid="${esc(c.qid)}">
      <div class="rc-fnum">#${i + 1}</div>
      <div class="rc-f front rc-front">${esc(c.front)}</div>
      <div class="rc-divider" aria-hidden="true"></div>
      <div class="rc-f back rc-back">${esc(c.back)}</div>
    </div>`).join('');
  return `<div class="ch-card" id="rcStudy" data-role="recall-study">
    <span class="ch-chip">🧠 ${esc(rcT('chip', {}, opts))}</span>
    <h1 class="ch-h1" id="rcStudyTitle" style="font-size:20px;margin-top:8px">${esc(rcT('study_title', { s: secs }, opts))}</h1>
    <div class="ch-timer" id="rcTimer" aria-live="polite">${secs}s</div>
    <div class="ch-progress" aria-hidden="true"><i id="rcBar" style="width:100%"></i></div>
    <p class="ch-sub">${esc(rcT('study_hint', {}, opts))}</p>
    <div class="rc-grid" id="rcStudyGrid">${cardsHtml}</div>
    <div class="ch-actions" style="margin-top:14px">
      <button type="button" class="ch-btn" id="rcHideNow">${esc(rcT('hide_now', {}, opts))}</button>
    </div>
  </div>`;
}

/**
 * 运行学习倒计时：倒计时归零或点击「立即遮盖」时清空学习区 DOM（卡片内容从页面彻底移除），
 * 随后调用一次 onDone({ studyMs: 实际学习毫秒数 })。
 */
export function runRecallStudy(container, { cards, studyMs = RECALL_STUDY_MS, headerHtml = '', onDone, t, lang } = {}) {
  if (!container) throw new Error('study_container_required');
  const list = Array.isArray(cards) ? cards.slice() : [];
  const opts = { t, lang };
  container.innerHTML = (headerHtml || '') + studyHtml(list, studyMs, opts);
  const startAt = Date.now();
  let done = false;
  let timer = null;

  function finish() {
    if (done) return;
    done = true;
    if (timer !== null) clearInterval(timer);
    timer = null;
    const actualMs = Math.max(0, Math.min(Number(studyMs) * 4 + 5000, Date.now() - startAt));
    // 真遮盖：学习区 DOM 直接清空，卡片 front/back 文本在答题期间不再出现在 DOM 里
    container.innerHTML = headerHtml || '';
    if (typeof onDone === 'function') onDone({ studyMs: actualMs });
  }

  const btn = container.querySelector('#rcHideNow');
  if (btn) btn.addEventListener('click', (e) => { e.preventDefault(); finish(); });

  timer = setInterval(() => {
    const elapsed = Date.now() - startAt;
    const remainMs = Math.max(0, Number(studyMs) - elapsed);
    const secs = Math.ceil(remainMs / 1000);
    const timerEl = container.querySelector('#rcTimer');
    if (timerEl) {
      timerEl.textContent = secs + 's';
      if (typeof rcT === 'function') {
        const titleEl = container.querySelector('#rcStudyTitle');
        if (titleEl) titleEl.textContent = rcT('study_title', { s: secs }, opts);
      }
    }
    const bar = container.querySelector('#rcBar');
    if (bar) bar.style.width = Math.max(0, Math.round((remainMs / Number(studyMs)) * 100)) + '%';
    if (remainMs <= 0) finish();
  }, 100);

  return {
    cancel() { if (timer !== null) clearInterval(timer); timer = null; done = true; },
    finishEarly() { finish(); },
  };
}

/** /play/ 实验卡挂载：开关开启才显示并绑定创建 Recall 战书（首屏零 session 请求） */
export function mountRecallEntry(doc = (typeof document !== 'undefined' ? document : null), win = (typeof window !== 'undefined' ? window : null)) {
  if (!doc || !win) return false;
  const card = doc.getElementById('playRecallCard');
  if (!card) return false;
  const btn = doc.getElementById('playRecallStart');
  if (!recallEnabled()) {
    card.hidden = true;
    return false;
  }
  card.hidden = false;
  if (btn && !btn.__rcBound) {
    btn.__rcBound = true;
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      if (!recallEnabled() || btn.disabled) return;
      if (win.MD_CHALLENGE && typeof win.MD_CHALLENGE.createChallengeAndGo === 'function') {
        btn.disabled = true;
        const lang = (win.localStorage && win.localStorage.getItem('memoryduel_lang')) || 'en';
        Promise.resolve(win.MD_CHALLENGE.createChallengeAndGo({ mode: 'recall', category: 'general', lang }))
          .finally(() => { btn.disabled = false; });
      }
    });
  }
  return true;
}

if (typeof window !== 'undefined') {
  window.MD_RECALL_MODE = { RECALL_STUDY_MS, recallEnabled, rcT, cardsOf, isRecallData, runRecallStudy };
}
