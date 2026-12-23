#!/usr/bin/env node
/**
 * funnel-weekly.mjs — W1-1 漏斗周报（对齐 v2 方案 §8 / §5.5）
 * ════════════════════════════════════════════════════════════════
 * 数据源：D1 memoryduel-events.events(id, event, session_id, timestamp, props_json)
 *   通过 Cloudflare D1 REST API 只读查询（不改表、不改共享 Worker）。
 *   与 POST /api/md/track（search.js / home-funnel.mjs / funnel-track.mjs）同表同 schema。
 *
 * 事件：visit / start_duel / finish_duel / share / signup / daily_done / plus_view
 * 输出 5 个转化率（§8）：
 *   1. 访问→开局率    = start_duel / visit
 *   2. 开局→完局率    = finish_duel / start_duel
 *   3. 完局→分享率    = share / finish_duel
 *   4. 分享→注册率    = signup / share
 *   5. 注册→付费率    = plus_paid / signup（0–6 个月不收款，恒为 0 / N/A）
 * 按语言与入口拆分；另给 UTM 渠道（§6.4）与完局表面维度。
 *
 * 用法（需要 CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_KEY / CLOUDFLARE_EMAIL）：
 *   set -a; . /run/secrets/.env; set +a
 *   node scripts/funnel-weekly.mjs [--days 7] [--out /tmp/funnel-weekly.md] [--json]
 */

import fs from 'node:fs';

const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
};
const days = Math.max(1, Math.min(90, Number(arg('days', '7'))));
const OUT = arg('out', '');
const JSON_OUT = argv.includes('--json');

const ACCT = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
const KEY = (process.env.CLOUDFLARE_API_KEY || '').trim();
const MAIL = (process.env.CLOUDFLARE_EMAIL || '').trim();
const DB = arg('db', '806b6768-41dc-44a0-80b2-8f231e58669e'); // memoryduel-events

const IS_CLI = process.argv[1] && process.argv[1].endsWith('funnel-weekly.mjs');
if (IS_CLI && (!ACCT || !KEY || !MAIL)) {
  console.error('需要 CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_KEY / CLOUDFLARE_EMAIL');
  process.exit(2);
}

const since = new Date(Date.now() - days * 86400000).toISOString();
const URL = `https://api.cloudflare.com/client/v4/accounts/${ACCT}/d1/database/${DB}/query`;

async function query(sql, params = []) {
  const r = await fetch(URL, {
    method: 'POST',
    headers: { 'X-Auth-Email': MAIL, 'X-Auth-Key': KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ sql, params }),
  });
  if (!r.ok) throw new Error(`D1 HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const j = await r.json();
  if (!j.success) throw new Error('D1 error: ' + JSON.stringify(j.errors));
  return j.result?.[0]?.results || [];
}

const pct = (a, b) => (b > 0 ? ((a / b) * 100).toFixed(1) + '%' : 'N/A');
const count = (rows, ev, match = () => true) =>
  rows.filter((r) => r.event === ev && match(r.props)).length;

/** 纯计算函数，便于无凭据单测 */
export function computeFunnel(rows, daysWindow = 7) {
  const rowsP = rows.map((r) => ({
    event: r.event,
    timestamp: r.timestamp,
    props: (() => { try { return JSON.parse(r.props_json || '{}') || {}; } catch { return {}; } })(),
  }));
  const n = (ev, pred) => count(rowsP, ev, pred);
  const rates = {
    visit_to_start: { num: n('start_duel'), den: n('visit'), label: '访问→开局率' },
    start_to_finish: { num: n('finish_duel'), den: n('start_duel'), label: '开局→完局率' },
    finish_to_share: { num: n('share'), den: n('finish_duel'), label: '完局→分享率' },
    share_to_signup: { num: n('signup'), den: n('share'), label: '分享→注册率' },
    signup_to_paid: { num: 0, den: n('signup'), label: '注册→付费率' },
  };
  const byLang = {};
  const byEntry = {};
  const bySource = {};
  for (const r of rowsP) {
    const lang = r.props.lang || 'unknown';
    (byLang[lang] ||= { visit: 0, start_duel: 0, finish_duel: 0, share: 0, signup: 0 });
    if (['visit', 'start_duel', 'finish_duel', 'share', 'signup'].includes(r.event)) {
      byLang[lang][r.event]++;
    }
    if (r.event === 'start_duel') {
      const e = r.props.entry || 'unknown';
      byEntry[e] = (byEntry[e] || 0) + 1;
    }
    const s = r.props.utm_source;
    if (s && ['visit', 'start_duel', 'finish_duel'].includes(r.event)) {
      (bySource[s] ||= { visit: 0, start_duel: 0, finish_duel: 0 })[r.event]++;
    }
  }
  const surfaces = {};
  for (const r of rowsP) if (r.event === 'finish_duel') {
    const s = r.props.surface || 'unknown';
    surfaces[s] = (surfaces[s] || 0) + 1;
  }
  return { days: daysWindow, total: rowsP.length, counts: {
    visit: n('visit'), start_duel: n('start_duel'), finish_duel: n('finish_duel'),
    share: n('share'), signup: n('signup'), daily_done: n('daily_done'), plus_view: n('plus_view'),
  }, rates, byLang, byEntry, bySource, surfaces };
}

function renderMarkdown(f) {
  const L = [];
  L.push('# MemoryDuel 漏斗周报（W1-1）');
  L.push('');
  L.push(`> 窗口：最近 ${f.days} 天 UTC｜数据源：D1 \`memoryduel-events.events\`（只读）｜事件总数 ${f.total}`);
  L.push('> 口径：\`visit/start_duel/finish_duel/share/signup/daily_done\` 走 \`POST /api/md/track\`，sessionId=null；0–6 个月不收款，付费率恒 N/A。');
  L.push('');
  L.push('## 五段转化率');
  L.push('');
  L.push('| 阶段 | 分子 | 分母 | 转化率 |');
  L.push('|---|---:|---:|---:|');
  for (const r of Object.values(f.rates)) {
    L.push(`| ${r.label} | ${r.num} | ${r.den} | ${pct(r.num, r.den)} |`);
  }
  L.push('');
  L.push('## 事件计数');
  L.push('');
  L.push('| 事件 | 数量 |');
  L.push('|---|---:|');
  for (const [k, v] of Object.entries(f.counts)) L.push(`| ${k} | ${v} |`);
  L.push('');
  L.push('## 按语言拆分（visit / start_duel / finish_duel / 开局率）');
  L.push('');
  L.push('| 语言 | visit | start | finish | 访问→开局 |');
  L.push('|---|---:|---:|---:|---:|');
  for (const [lang, c] of Object.entries(f.byLang).sort((a, b) => b[1].visit - a[1].visit)) {
    L.push(`| ${lang} | ${c.visit} | ${c.start_duel} | ${c.finish_duel} | ${pct(c.start_duel, c.visit)} |`);
  }
  L.push('');
  L.push('## 按入口拆分（start_duel.entry）');
  L.push('');
  L.push('| 入口 | 开局次数 |');
  L.push('|---|---:|');
  for (const [e, c] of Object.entries(f.byEntry).sort((a, b) => b[1] - a[1])) L.push(`| ${e} | ${c} |`);
  L.push('');
  if (Object.keys(f.bySource).length) {
    L.push('## 按 UTM 渠道拆分（§6.4）');
    L.push('');
    L.push('| utm_source | visit | start | finish | 访问→开局 |');
    L.push('|---|---:|---:|---:|---:|');
    for (const [s, c] of Object.entries(f.bySource).sort((a, b) => b[1].visit - a[1].visit)) {
      L.push(`| ${s} | ${c.visit} | ${c.start_duel} | ${c.finish_duel} | ${pct(c.start_duel, c.visit)} |`);
    }
    L.push('');
  }
  L.push('## 完局表面（finish_duel.surface）');
  L.push('');
  for (const [s, c] of Object.entries(f.surfaces).sort((a, b) => b[1] - a[1])) L.push(`- ${s}: ${c}`);
  L.push('');
  L.push('> ⚠️ 低样本提示：真人访问量极小（RUM 30 天约 10 次），分母 <20 时百分比不可作趋势结论；先补齐 W1-1 埋点覆盖再评估。');
  return L.join('\n') + '\n';
}

if (IS_CLI) {
  const raw = await query(
    'SELECT event, timestamp, props_json FROM events WHERE timestamp >= ? ORDER BY timestamp ASC',
    [since],
  );
  const f = computeFunnel(raw, days);
  const md = renderMarkdown(f);
  if (OUT) { fs.writeFileSync(OUT, md); console.log('WROTE', OUT); }
  console.log(JSON_OUT ? JSON.stringify(f, null, 2) : md);
}
