/* ═══════════════════════════════════════════════════════════════
   MemoryDuel · 多平台差异化分享文案（G1-2 后半段，2026-12-24）
   ───────────────────────────────────────────────────────────────
   支持 4 个平台：
     x       —— X/Twitter：纯文本无 Markdown（不渲染 *），总长严格 ≤280 字符，链接最后一行
     discord —— Discord：Markdown `**加粗**`，emoji 方阵 + 基准锚点 + 可预览链接
     whatsapp—— WhatsApp：WhatsApp 专用单星 `*加粗*`，口语化邀约 + 方阵 + 链接
     wechat  —— 中文社交（微信/朋友圈/QQ）：纯文本无星号，中文语感短句 + emoji 方阵 + 裸链接
   红线：
     · 锚点只走 benchmarkLine()（M>=30 才出百分位，否则真实计数/正确数，绝不编造）
     · 各平台均带 utm_source 渠道参数（符合 utm 字段白名单 /^[a-z0-9_-]{1,40}$/）
     · 纯函数为主 + 幂等 DOM 绑定器，不改共享 share-card.js、不碰退役 daily-game.ts
   ═══════════════════════════════════════════════════════════════ */

import { benchmarkLine } from './share-benchmark.mjs?v=1';

export const PLATFORMS = ['x', 'discord', 'whatsapp', 'wechat'];

const SUPPORTED_LANGS = ['en', 'zh', 'ja', 'es', 'fr', 'de'];

function normLang(lang) {
  const l = String(lang || 'en').toLowerCase().slice(0, 2);
  return SUPPORTED_LANGS.includes(l) ? l : 'en';
}

function fill(tpl, vars) {
  let s = String(tpl || '');
  for (const k of Object.keys(vars || {})) s = s.split('{' + k + '}').join(String(vars[k]));
  return s;
}

const I18N = {
  x_challenge: {
    en: 'I got {score} on this 10-question duel. Can you beat it?',
    zh: '10 题脑力对决我拿了 {score} 分，来挑战我！',
    ja: '10問のデュエルで {score} 点獲得。挑戦できる？',
    es: 'Saqué {score} en este duelo de 10 preguntas. ¿Puedes superarme?',
    fr: '{score} points au duel de 10 questions. Tu peux faire mieux ?',
    de: '{score} Punkte im 10-Fragen-Duell. Schaffst du mehr?',
  },
  x_daily: {
    en: 'MemoryDuel Daily #{dayNo}: {correct}/{total} · {score} pts',
    zh: '每日挑战 #{dayNo} · 答对 {correct}/{total} · {score} 分',
    ja: 'デイリー #{dayNo} · {correct}/{total} · {score}点',
    es: 'Diario #{dayNo} · {correct}/{total} · {score} pts',
    fr: 'Quotidien #{dayNo} · {correct}/{total} · {score} pts',
    de: 'Tagesquiz #{dayNo} · {correct}/{total} · {score} Pkt.',
  },
  wa_challenge: {
    en: 'Can you beat my {score}? Same 10 questions 👇',
    zh: '我这 10 题拿了 {score} 分，来比比看你能拿多少？👇',
    ja: '10問で {score} 点！あなたはいくつ取れる？👇',
    es: '¿Superas mi marca de {score}? Las mismas 10 preguntas 👇',
    fr: 'Tu peux battre mon score de {score} ? Les mêmes 10 questions 👇',
    de: 'Schaffst du mehr als meine {score} Punkte? Die gleichen 10 Fragen 👇',
  },
  wa_daily: {
    en: 'Daily #{dayNo}: I got {correct}/{total} ({score} pts) — beat that 👇',
    zh: '今日挑战 #{dayNo} 我答对 {correct}/{total}（{score} 分），你敢来战吗 👇',
    ja: 'デイリー #{dayNo}：{correct}/{total} 正解（{score}点）。君なら？👇',
    es: 'Reto diario #{dayNo}: acerté {correct}/{total} ({score} pts). ¿Puedes más? 👇',
    fr: 'Défi du jour #{dayNo} : {correct}/{total} pour moi ({score} pts). Et toi ? 👇',
    de: 'Tages-Challenge #{dayNo}: {correct}/{total} richtig ({score} Pkt.). Schaffst du mehr? 👇',
  },
  cta: {
    en: 'Same 10 questions — play here 👇',
    zh: '同一套题，点下面链接直接开战 👇',
    ja: '同じ10問で対戦しよう 👇',
    es: 'Las mismas 10 preguntas — juega aquí 👇',
    fr: 'Les mêmes 10 questions — à toi de jouer 👇',
    de: 'Die gleichen 10 Fragen — spiel hier 👇',
  },
  streak_unit: {
    en: 'day streak', zh: '天连胜', ja: '日連続', es: 'días seguidos', fr: 'jours de suite', de: 'Tage in Folge',
  },
};

const WECHAT_LEAD = { challenge: '⚔️ ', daily: '🧠 ' };

export function gridRows(marks, perRow = 5) {
  const cells = [];
  const list = Array.isArray(marks) ? marks.slice(0, 20) : [];
  for (const m of list) {
    if (typeof m === 'string') { cells.push(m); continue; }
    if (typeof m === 'boolean') { cells.push(m ? '🟩' : '🟥'); continue; }
    if (m && typeof m === 'object') {
      cells.push(m.pick === -1 || m.pick == null ? '⬜' : (m.ok ? '🟩' : '🟥'));
    } else cells.push('⬜');
  }
  if (!cells.length) return '';
  const rows = [];
  for (let i = 0; i < cells.length; i += perRow) rows.push(cells.slice(i, i + perRow).join(''));
  return rows.join('\n');
}

export function platformUrl(baseUrl, platform) {
  const pf = PLATFORMS.includes(platform) ? platform : 'x';
  const u = new URL(baseUrl || 'https://www.memoryduel.com/', 'https://www.memoryduel.com');
  if (!u.searchParams.get('ref')) u.searchParams.set('ref', 'share');
  u.searchParams.set('utm_source', pf);
  u.searchParams.set('utm_medium', 'social');
  return u.toString();
}

export function platformCopy(platform, data = {}) {
  const p = PLATFORMS.includes(platform) ? platform : 'x';
  const d = data || {};
  const lang = normLang(d.lang);
  const surface = d.surface === 'daily' ? 'daily' : 'challenge';
  const vars = {
    score: Number(d.score) || 0,
    correct: d.correct != null ? Number(d.correct) || 0 : 0,
    total: d.total != null ? Number(d.total) || 0 : 10,
    dayNo: String(d.dayNo != null ? d.dayNo : '').replace(/^#/, '') || '',
  };
  const kindKey = surface === 'daily' ? 'daily' : 'challenge';
  const grid = gridRows(d.marks);
  const bmPlain = d.benchmark ? benchmarkLine(d.benchmark, { lang }) : '';
  const bmLine = bmPlain ? '🏆 ' + bmPlain : '';
  const streak = Number(d.streak) || 0;
  const streakUnit = d.streakUnit || I18N.streak_unit[lang];
  const streakLine = streak > 0 ? '🔥 ' + streak + ' ' + streakUnit : '';
  const url = platformUrl(d.baseUrl || 'https://www.memoryduel.com/', p);

  let hook = '';
  if (p === 'whatsapp') {
    hook = fill(I18N[surface === 'daily' ? 'wa_daily' : 'wa_challenge'][lang], vars);
    return [
      '*' + hook + '*',
      streakLine,
      grid,
      bmPlain ? '*' + bmPlain + '*' : '',
      url,
    ].filter(Boolean).join('\n');
  }
  if (p === 'discord') {
    hook = fill(I18N[surface === 'daily' ? 'x_daily' : 'x_challenge'][lang], vars);
    return [
      '**' + hook + '**',
      streakLine,
      grid,
      bmPlain ? '🏆 **' + bmPlain + '**' : '',
      url,
    ].filter(Boolean).join('\n');
  }
  if (p === 'wechat') {
    /* 中文社交纯文本语感：用口语邀约句而非短标签 */
    hook = fill(I18N[surface === 'daily' ? 'wa_daily' : 'wa_challenge'][lang], vars).replace(/👇$/, '');
    return [
      WECHAT_LEAD[surface] + hook,
      streakLine,
      grid,
      bmLine,
      I18N.cta[lang],
      url,
    ].filter(Boolean).join('\n');
  }
  /* x：纯文本、无星号、严格 <= 280 字符 */
  hook = fill(I18N[surface === 'daily' ? 'x_daily' : 'x_challenge'][lang], vars);
  const text = [hook, grid, bmLine, streakLine, url].filter(Boolean).join('\n');
  return text.length <= 280 ? text : text.slice(0, 260).trimEnd() + '\n' + url;
}

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function platformButtonsHtml({ className = 'ch-btn secondary', wechatLabel = 'WeChat' } = {}) {
  const labels = { x: 'X', discord: 'Discord', whatsapp: 'WhatsApp', wechat: wechatLabel };
  return PLATFORMS.map((p) =>
    `<button type="button" class="${escapeHtml(className)}" data-platform="${p}">${escapeHtml(labels[p])}</button>`
  ).join('');
}

async function defaultCopy(text) {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (_) { /* fall through to textarea */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = typeof document.execCommand === 'function' && document.execCommand('copy');
    ta.remove();
    return !!ok;
  } catch (_) { return false; }
}

/* 幂等绑定容器内 [data-platform] 按钮；getData() 每次点击实时取最新成绩/基准 */
export function bindPlatformButtons(el, getData, opts = {}) {
  if (!el || typeof el.querySelectorAll !== 'function') return 0;
  let n = 0;
  el.querySelectorAll('[data-platform]').forEach((btn) => {
    if (btn.__mdPfBound) return;
    btn.__mdPfBound = true;
    n++;
    btn.addEventListener('click', async () => {
      const pf = btn.getAttribute('data-platform') || 'x';
      const text = platformCopy(pf, getData());
      const copyFn = opts.copy || defaultCopy;
      const ok = await Promise.resolve(copyFn(text)).catch(() => false);
      if (typeof opts.onFeedback === 'function') {
        opts.onFeedback(ok, btn, text);
      } else {
        if (!btn.__mdPfOrig) btn.__mdPfOrig = btn.textContent;
        btn.textContent = ok ? '✓' : 'Copy failed';
        setTimeout(() => { btn.textContent = btn.__mdPfOrig; }, 1600);
      }
      if (typeof opts.onTrack === 'function') opts.onTrack(pf, ok, btn);
    });
  });
  return n;
}

if (typeof window !== 'undefined') {
  window.MD_SHARE_PLATFORMS = { PLATFORMS, platformCopy, platformButtonsHtml, bindPlatformButtons };
}
