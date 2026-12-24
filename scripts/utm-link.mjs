/**
 * W1-6 · MemoryDuel 站外链接 UTM 生成器 / 校验器（对齐 v2 方案 §6.4 / §8）
 * ────────────────────────────────────────────────────────────────
 * 用法：
 *   node scripts/utm-link.mjs --list
 *   node scripts/utm-link.mjs --channel reddit_trivia --path /play/ [--content r_trivia]
 *   node scripts/utm-link.mjs --source reddit --medium social --campaign community_launch --path /play/
 *
 * 规范（详见 outputs/memoryduel-utm-spec-2026-12-23.md）：
 *   · 三必填字段：utm_source / utm_medium / utm_campaign；utm_content 可选
 *   · 仅 ASCII 小写 [a-z0-9_-]，≤40 字符，不得含空格或 PII
 *   · 禁止给自然搜索 / 直接访问 / 站内链接打 UTM（防自归因污染 GSC 与漏斗）
 *   · 默认落地 /play/（到开局 ≤1 次点击）；每日 campaign 可落 /daily/
 */

export const BASE = 'https://www.memoryduel.com';
export const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'];
const FIELD_RE = /^[a-z0-9_-]{1,40}$/;

/** §6.4 渠道表映射：channel_key → 默认 UTM 三元组 + 推荐落地页 */
export const CHANNELS = {
  reddit_trivia:    { utm_source: 'reddit',      utm_medium: 'social',    utm_campaign: 'community_launch', path: '/play/' },
  reddit_quiz:      { utm_source: 'reddit',      utm_medium: 'social',    utm_campaign: 'community_launch', path: '/play/' },
  reddit_puzzles:   { utm_source: 'reddit',      utm_medium: 'social',    utm_campaign: 'community_launch', path: '/play/' },
  producthunt:      { utm_source: 'producthunt', utm_medium: 'referral',  utm_campaign: 'launch',           path: '/play/' },
  local_community:  { utm_source: null,          utm_medium: 'social',    utm_campaign: 'community_launch', path: '/play/' },
  whatsapp:         { utm_source: 'whatsapp',    utm_medium: 'share',     utm_campaign: 'daily_challenge',  path: '/daily/' },
  telegram:         { utm_source: 'telegram',    utm_medium: 'share',     utm_campaign: 'daily_challenge',  path: '/daily/' },
  discord:          { utm_source: 'discord',     utm_medium: 'share',     utm_campaign: 'daily_challenge',  path: '/daily/' },
  async_challenge:  { utm_source: 'challenge',   utm_medium: 'share',     utm_campaign: 'async_duel',       path: '/play/' },
  holiday:          { utm_source: null,          utm_medium: 'social',    utm_campaign: null,               path: '/play/' },
  kol:              { utm_source: null,          utm_medium: 'influencer',utm_campaign: null,               path: '/play/' },
  embed_widget:     { utm_source: 'embed',       utm_medium: 'widget',     utm_campaign: 'embed_widget',      path: '/embed/' },
  boardduel_cross_site: { utm_source: 'boardduel', utm_medium: 'cross_site', utm_campaign: 'g2_cross_site',       path: '/play/' },
};

export function validateUtm(utm) {
  const errs = [];
  for (const k of ['utm_source', 'utm_medium', 'utm_campaign']) {
    const v = utm && utm[k];
    if (!v || typeof v !== 'string' || !FIELD_RE.test(v)) {
      errs.push(`${k} 必须是 1-40 位小写 [a-z0-9_-]（实得 ${JSON.stringify(v)}）`);
    }
  }
  if (utm && utm.utm_content && !FIELD_RE.test(utm.utm_content)) {
    errs.push('utm_content 必须是 1-40 位小写 [a-z0-9_-]');
  }
  const src = utm && String(utm.utm_source || '').toLowerCase();
  if (['google', 'bing', 'duckduckgo', 'memoryduel'].includes(src)) {
    errs.push(`utm_source=${src} 属于自然搜索/自有域名，禁止打 UTM（会污染归因）`);
  }
  return errs;
}

/** 生成带 UTM 的站外链接；保留 path 自带 query，重复 UTM 以本参数覆盖 */
export function buildUtmUrl(path, utm, base = BASE) {
  const errs = validateUtm(utm);
  if (errs.length) throw new Error(errs.join('; '));
  const u = new URL(path || '/play/', base);
  if (u.host.replace(/^www\./, '') !== 'memoryduel.com') {
    throw new Error('只允许生成 memoryduel.com 站外分发链接');
  }
  for (const k of UTM_KEYS) {
    if (utm[k]) u.searchParams.set(k, utm[k]);
  }
  return u.toString();
}

export function parseUtm(input) {
  const u = new URL(String(input), BASE);
  const out = {};
  for (const k of UTM_KEYS) {
    const v = u.searchParams.get(k);
    if (v) out[k] = v;
  }
  return out;
}

/* ── CLI ── */
if (process.argv[1] && process.argv[1].endsWith('utm-link.mjs')) {
  const args = process.argv.slice(2);
  const get = (name) => {
    const i = args.indexOf('--' + name);
    return i >= 0 ? args[i + 1] : null;
  };
  if (args.includes('--list') || args.length === 0) {
    console.log('channel_key       utm_source    utm_medium    utm_campaign       默认落地');
    for (const [key, c] of Object.entries(CHANNELS)) {
      console.log(
        key.padEnd(17),
        String(c.utm_source || '<必填>').padEnd(14),
        c.utm_medium.padEnd(14),
        String(c.utm_campaign || '<必填>').padEnd(20),
        c.path,
      );
    }
    process.exit(0);
  }
  const ch = get('channel');
  const base = ch ? CHANNELS[ch] : null;
  if (ch && !base) { console.error('未知渠道:', ch, '（用 --list 查看）'); process.exit(2); }
  const utm = {
    utm_source: get('source') || (base && base.utm_source),
    utm_medium: get('medium') || (base && base.utm_medium),
    utm_campaign: get('campaign') || (base && base.utm_campaign),
    utm_content: get('content') || undefined,
  };
  try {
    console.log(buildUtmUrl(get('path') || (base && base.path) || '/play/', utm));
  } catch (e) {
    console.error('UTM 校验失败:', e.message);
    process.exit(2);
  }
}
