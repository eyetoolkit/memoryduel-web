/* ═══════════════════════════════════════════════════════════════
   MemoryDuel 分享基准锚点格式化（G1-2 前半段）
   ───────────────────────────────────────────────────────────────
   🔴 诚实红线（服务端 D1 计算 + 前端二次硬校验，绝不编造百分位）：
     · 仅当 bm.mode === 'percent' 且 bm.sufficient === true 且 sampleN >= 30
       才输出 Top Y% / beat X%。前端不轻信 mode 字段，sampleN < 30 时强制降级。
     · 小样本（0 < sampleN < 30）：只输出真实「超过当前 beaten/sampleN 名」计数，
       文案保证不含任何 '%' 或 'Top' 字样。
     · 无对手样本（sampleN === 0 或 mode='none'）：只输出正确数 {correct}/{total}
       与连胜天数，同样不含 '%' 或 'Top'。
   纯函数、无 DOM 副作用；兼容浏览器 window.t 与离线六语内置兜底。
   ═══════════════════════════════════════════════════════════════ */

export const MIN_SAMPLE = 30;

export const BENCHMARK_FALLBACK = {

  en: {
    top_set: 'Top {top}% of same-set players · beat {beat}% (#{rank}/{group})',
    top_day: "Top {top}% of today's players · beat {beat}% (#{rank}/{group})",
    card_set: 'Top {top}% on this set · beat {beat}%',
    card_day: 'Top {top}% today · beat {beat}%',
    count_set: 'Beat {beaten} of {n} other players on this set',
    count_day: 'Beat {beaten} of {n} other players today',
    none: '{correct}/{total} correct',
    streak: ' · 🔥 {streak}-day streak',
  },
  zh: {
    top_set: '超过 {beat}% 同题挑战者 · Top {top}%（第 {rank}/{group} 名）',
    top_day: '超过 {beat}% 今日挑战者 · Top {top}%（第 {rank}/{group} 名）',
    card_set: '同题 Top {top}% · 超 {beat}%',
    card_day: '今日 Top {top}% · 超 {beat}%',
    count_set: '超过当前 {beaten}/{n} 名同题对手',
    count_day: '超过当前 {beaten}/{n} 名今日对手',
    none: '{correct}/{total} 题答对',
    streak: ' · 🔥 连胜 {streak} 天',
  },
  ja: {
    top_set: '同じ問題セットのプレイヤーの {beat}% を超え Top {top}%（{rank}/{group} 位）',
    top_day: '今日の挑戦者の {beat}% を超え Top {top}%（{rank}/{group} 位）',
    card_set: '同一セット Top {top}% · {beat}% 超',
    card_day: '本日 Top {top}% · {beat}% 超',
    count_set: '同一セットで {n} 人中 {beaten} 人を突破',
    count_day: '本日のほかの挑戦者 {n} 人中 {beaten} 人を突破',
    none: '{total} 問中 {correct} 問正解',
    streak: ' · 🔥 {streak} 日連続',
  },
  es: {
    top_set: 'Top {top}% del mismo set · superas al {beat}% (#{rank}/{group})',
    top_day: 'Top {top}% de hoy · superas al {beat}% (#{rank}/{group})',
    card_set: 'Top {top}% en este set · {beat}% superado',
    card_day: 'Top {top}% hoy · {beat}% superado',
    count_set: 'Superas a {beaten} de {n} jugadores en este set',
    count_day: 'Superas a {beaten} de {n} jugadores hoy',
    none: '{correct}/{total} aciertos',
    streak: ' · 🔥 racha de {streak} días',
  },
  fr: {
    top_set: 'Top {top}% sur cette série · devance {beat}% (#{rank}/{group})',
    top_day: "Top {top}% aujourd'hui · devance {beat}% (#{rank}/{group})",
    card_set: 'Top {top}% sur cette série · {beat}% devancés',
    card_day: 'Top {top}% du jour · {beat}% devancés',
    count_set: 'Devant {beaten} joueurs sur {n} sur cette série',
    count_day: "Devant {beaten} joueurs sur {n} aujourd'hui",
    none: '{correct}/{total} bonnes réponses',
    streak: ' · 🔥 série de {streak} j',
  },
  de: {
    top_set: 'Top {top}% im selben Set · schlägt {beat}% (#{rank}/{group})',
    top_day: 'Top {top}% heute · schlägt {beat}% (#{rank}/{group})',
    card_set: 'Top {top}% im Set · {beat}% geschlagen',
    card_day: 'Top {top}% heute · {beat}% geschlagen',
    count_set: '{beaten} von {n} anderen im selben Set geschlagen',
    count_day: '{beaten} von {n} anderen heute geschlagen',
    none: '{correct}/{total} richtig',
    streak: ' · 🔥 {streak}-Tage-Serie',
  },
};

const FALLBACK = BENCHMARK_FALLBACK;

function langCode(opts) {
  let l = (opts && opts.lang) || '';
  if (!l) {
    try { l = (window.i18n && window.i18n.getLang && window.i18n.getLang()) || window.localStorage.getItem('memoryduel_lang') || ''; } catch (_) { l = ''; }
  }
  if (!l) {
    try { const m = String(location.pathname || '').match(/^\/(zh|ja|es|fr|de)(\/|$)/); if (m) l = m[1]; } catch (_) { /* noop */ }
  }
  l = String(l || 'en').slice(0, 2).toLowerCase();
  return FALLBACK[l] ? l : 'en';
}

function interpolate(s, vars) {
  if (!vars) return s;
  let out = String(s);
  for (const k of Object.keys(vars)) out = out.split('{' + k + '}').join(String(vars[k]));
  return out;
}

function tr(name, vars, opts) {
  const fullKey = 'challenge.bm_' + name;
  // 1) 优先走调用方注入的 t（challenge-report 的 t 已含 EN 兜底与插值）
  if (opts && typeof opts.t === 'function') {
    try { const v = opts.t(fullKey, vars); if (v && v !== fullKey) return v; } catch (_) { /* fallthrough */ }
  }
  // 2) 全局 window.t（i18n.js 字典；仅当返回值非裸 key 时采用）
  try {
    if (typeof window !== 'undefined' && typeof window.t === 'function') {
      const v = window.t(fullKey, vars);
      if (v && v !== fullKey) return v;
    }
  } catch (_) { /* fallthrough */ }
  // 3) 模块内置六语兜底
  const dict = FALLBACK[langCode(opts)] || FALLBACK.en;
  return interpolate(dict[name] || FALLBACK.en[name] || '', vars);
}

/** 二次防御：不轻信 mode 字符串，按真实字段硬判定 */
function fin(v) { return v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)); }

function resolveKind(bm) {
  if (!bm || typeof bm !== 'object') return 'empty';
  const n = Number(bm.sampleN);
  const sampleN = fin(bm.sampleN) && n >= 0 ? n : 0;
  const rank = Number(bm.rank), beaten = Number(bm.beaten);
  const top = Number(bm.topPercent), beatPct = Number(bm.beatPercent);
  if (bm.mode === 'percent' && bm.sufficient === true && sampleN >= MIN_SAMPLE
    && fin(bm.topPercent) && fin(bm.beatPercent) && fin(bm.rank)
    && top >= 1 && top <= 100 && rank >= 1) {
    return 'percent';
  }
  if (sampleN > 0 && sampleN < MIN_SAMPLE && fin(bm.beaten) && fin(bm.rank)) {
    return 'count'; // 即使上游误传 percent，只要样本 <30 也强制走计数
  }
  if (bm.mode === 'none' || fin(bm.correct)) return 'none';
  return 'empty';
}

function varsFor(bm, kind) {
  const isDay = bm.scope === 'daily';
  if (kind === 'percent') {
    return { top: bm.topPercent, beat: bm.beatPercent, rank: bm.rank, group: Number(bm.groupSize) || (Number(bm.sampleN) + 1) };
  }
  if (kind === 'count') return { beaten: bm.beaten, n: bm.sampleN };
  return { correct: Number(bm.correct) || 0, total: Number(bm.total) || 10, streak: Number(bm.streak) || 0 };
}

/** 分享文案 / 页面展示用完整锚点句（非分位时保证无 % 与 Top 字样）；无数据返回 '' */
export function benchmarkLine(bm, opts) {
  const kind = resolveKind(bm);
  if (kind === 'empty') return '';
  const v = varsFor(bm, kind);
  if (kind === 'percent') return tr(bm.scope === 'daily' ? 'top_day' : 'top_set', v, opts);
  if (kind === 'count') return tr(bm.scope === 'daily' ? 'count_day' : 'count_set', v, opts);
  let s = tr('none', v, opts);
  if (v.streak > 0) s += tr('streak', { streak: v.streak }, opts);
  return s;
}

/** PNG 分享卡 metaLines[0] 短行（grid 存在时引擎只画第 1 行，务必短而准） */
export function benchmarkCardLine(bm, opts) {
  const kind = resolveKind(bm);
  if (kind === 'empty') return '';
  const v = varsFor(bm, kind);
  if (kind === 'percent') return tr(bm.scope === 'daily' ? 'card_day' : 'card_set', v, opts);
  if (kind === 'count') return tr(bm.scope === 'daily' ? 'count_day' : 'count_set', v, opts);
  return tr('none', v, opts);
}

/** 仅样本充足且确有分位时给 Top Y% 徽章（否则 null，绝不给小样本文案顶徽章） */
export function benchmarkBadge(bm) {
  if (resolveKind(bm) !== 'percent') return null;
  return { icon: '🏆', text: 'TOP ' + bm.topPercent + '%' };
}

if (typeof window !== 'undefined') {
  window.MD_BENCHMARK = { benchmarkLine, benchmarkCardLine, benchmarkBadge, MIN_SAMPLE };
}
