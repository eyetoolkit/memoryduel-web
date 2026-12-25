/* ═══════════════════════════════════════════════════════════════
   MemoryDuel · 完局复盘与分享纯函数模块（P0-2，2026-12-25）
   ───────────────────────────────────────────────────────────────
   职责：只根据前端已拿到的数据拼装复盘列表、emoji 分享文案与 ShareCard 参数。
   🔴 三条红线：
     1. 绝不额外请求 reveal / result 接口（调用方传入 B.revealCache / perQuestion）。
     2. 不伪造正确答案或解析：服务端未给出的字段留空/占位，绝不瞎编文本。
     3. 所有进 innerHTML 的字符串统一 esc() 转义，杜绝题干/解析里的 HTML 注入。
   ═══════════════════════════════════════════════════════════════ */

export function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function numOr(v, dflt) {
  if (v === undefined || v === null || v === '') return dflt;
  var n = Number(v);
  return Number.isFinite(n) ? n : dflt;
}

function optText(options, idx) {
  if (!Array.isArray(options) || idx == null || idx < 0 || idx >= options.length) return null;
  var o = options[idx];
  if (o === undefined || o === null) return null;
  if (typeof o === 'object') return String(o.text || o.t || '');
  return String(o);
}

/**
 * 统一复盘数据源：服务端 AI / 本地练习降级 / 在线房间共用。
 * 优先级：revealCache[i] → perQuestion（按 round 对齐）→ answers[i] / questions[i].ans。
 */
export function buildReviewItems(opts) {
  opts = opts || {};
  var questions = Array.isArray(opts.questions) ? opts.questions : [];
  var rvCache = opts.revealCache || {};
  var answers = Array.isArray(opts.answers) ? opts.answers : [];
  var lang = opts.lang || 'en';
  var perMap = {};
  (Array.isArray(opts.perQuestion) ? opts.perQuestion : []).forEach(function (p, idx) {
    if (!p) return;
    var r = typeof p.round === 'number' ? p.round : idx;
    perMap[r] = p;
  });
  var count = Math.max(questions.length, Object.keys(perMap).length);
  var items = [];
  for (var i = 0; i < count; i++) {
    var q = questions[i] || {};
    var rv = rvCache[i] || {};
    var per = perMap[i] || {};
    var ans = answers[i] || {};
    var stem = '';
    if (q._rawLang && q._rawLang === lang && q.q) stem = String(q.q);
    else stem = String((q.qn && (q.qn[lang] || q.qn.en)) || q.q || '');
    var options = (q.options && q.options.length)
      ? q.options
      : ((q.op && (q.op[lang] || q.op.en)) || []);

    var yRaw = rv.yourOption != null ? rv.yourOption
      : (per.yourOption != null ? per.yourOption
        : (ans.option != null ? ans.option : -1));
    var yourOption = numOr(yRaw, -1);

    var cRaw = rv.correctOption != null ? rv.correctOption
      : (per.correctOption != null ? per.correctOption
        : (typeof q.ans === 'number' && q.ans >= 0 ? q.ans : null));
    var correctOption = cRaw == null ? null : numOr(cRaw, null);

    var correct;
    if (typeof rv.correct === 'boolean') correct = rv.correct;
    else if (typeof per.correct === 'boolean') correct = per.correct;
    else correct = yourOption >= 0 && correctOption != null && yourOption === correctOption;

    var explain = String(rv.explain || per.explain || q.explain || q.ex || '');
    var hasGain = rv.yourGained != null || per.yourGained != null;
    var yourGained = numOr(rv.yourGained != null ? rv.yourGained : per.yourGained, 0);
    var botRaw = rv.botGained != null ? rv.botGained : per.botGained;
    var hasBotGain = botRaw != null;

    items.push({
      round: i,
      question: stem,
      yourOption: yourOption,
      yourText: optText(options, yourOption),
      correctOption: correctOption,
      correctText: correctOption != null ? optText(options, correctOption) : null,
      correct: !!correct,
      explain: explain,
      mult: numOr(rv.mult != null ? rv.mult : per.mult, 1),
      streakMult: numOr(rv.streakMult != null ? rv.streakMult : per.streakMult, 1),
      hasGain: hasGain,
      yourGained: yourGained,
      hasBotGain: hasBotGain,
      botGained: numOr(botRaw, 0),
    });
  }
  return items;
}

export function reviewHtml(items, labels) {
  var L = labels || {};
  var list = Array.isArray(items) ? items : [];
  var lis = list.map(function (it) {
    var badge = '<span class="rv-badge ' + (it.correct ? 'ok' : 'bad') + '">' +
      (it.correct ? '✓ ' : '✕ ') + esc(it.correct ? (L.correct || 'Correct') : (L.wrong || 'Wrong')) + '</span>';
    var mult = Number(it.mult) > 1 ? ' <b class="ex-x2">×' + esc(it.mult) + '</b>' : '';
    var stk = Number(it.streakMult) > 1 ? ' <b class="ex-streak">🔥 ×' + esc(it.streakMult) + '</b>' : '';
    var gain = it.hasGain
      ? '<span class="rv-pts">' + esc(L.youScore || 'You') + ' +' + esc(it.yourGained) +
        (it.hasBotGain ? ' / ' + esc(L.botScore || 'AI') + ' +' + esc(it.botGained) : '') + '</span>'
      : '';
    var yourVal = it.yourText != null && it.yourText !== '' ? it.yourText : (L.noAnswer || 'No answer');
    var ansVal = it.correctText != null && it.correctText !== '' ? it.correctText : '—';
    var clsYou = 'rv-row rv-you ' + (it.correct ? 'is-ok' : 'is-bad');
    return '<li class="rv-item">' +
      '<div class="rv-head"><span class="rv-no">#' + esc(it.round + 1) + '</span>' + mult + stk + badge + gain + '</div>' +
      '<div class="rv-q">' + esc(it.question || '—') + '</div>' +
      '<div class="' + clsYou + '"><span class="rv-lbl">' + esc(L.yourAnswer || 'Your pick') + ':</span> <b>' + esc(yourVal) + '</b></div>' +
      '<div class="rv-row rv-ans"><span class="rv-lbl">' + esc(L.rightAnswer || 'Correct') + ':</span> <b>' + esc(ansVal) + '</b></div>' +
      (it.explain ? '<div class="rv-ex">' + esc(it.explain) + '</div>' : '') +
    '</li>';
  }).join('');
  return '<details class="res-review" open><summary>' + esc(L.review || 'Review all questions') +
    '</summary><ul class="rv-list">' + lis + '</ul></details>';
}

export function buildShareText(opts) {
  opts = opts || {};
  var total = Number(opts.total) || (Array.isArray(opts.cells) ? opts.cells.length : 0) || 10;
  var cells = (Array.isArray(opts.cells) ? opts.cells : []).slice(0, total);
  while (cells.length < total && cells.length < 10) cells.push(false);
  var correctCount = Number.isFinite(Number(opts.correctCount)) && opts.correctCount != null
    ? Number(opts.correctCount)
    : cells.filter(Boolean).length;
  var emojis = cells.map(function (ok) { return ok ? '🟩' : '🟥'; });
  var rows = [];
  for (var i = 0; i < emojis.length; i += 5) rows.push(emojis.slice(i, i + 5).join(''));
  var lines = ['MemoryDuel · ' + correctCount + '/' + total + ' · ' + (Number(opts.youScore) || 0) + ':' + (Number(opts.botScore) || 0)];
  lines = lines.concat(rows);
  if (opts.ctaLabel) lines.push(String(opts.ctaLabel));
  if (opts.url) lines.push(String(opts.url));
  return lines.join('\n');
}

export function buildShareCard(opts) {
  opts = opts || {};
  var cells = (Array.isArray(opts.cells) ? opts.cells : []).slice(0, 10).map(function (v) { return !!v; });
  return {
    game: 'quiz',
    icon: '🧠',
    gameName: 'MemoryDuel',
    title: (Number(opts.youScore) || 0) + ' : ' + (Number(opts.botScore) || 0),
    subtitle: opts.subtitle || 'MemoryDuel',
    cta: opts.ctaLabel || 'Can you beat my score?',
    metaLines: opts.scoreLine ? [String(opts.scoreLine)] : [],
    grid: cells,
    url: opts.cardUrl || 'www.memoryduel.com',
  };
}

if (typeof window !== 'undefined') {
  window.MDDuelResult = { buildReviewItems, reviewHtml, buildShareText, buildShareCard };
}
