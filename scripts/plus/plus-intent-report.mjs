#!/usr/bin/env node
/**
 * plus-intent-report.mjs — W9-3 阶段验收只读报告（真实 D1 数据，绝不回填）
 * ════════════════════════════════════════════════════════════════
 * 数据源：D1 memoryduel-events.events(id, event, session_id, timestamp, props_json)
 *   POST /api/md/track 写入；与 W1-1 funnel-weekly.mjs 同表同 schema。
 *   事件：plus_view（/plus/ 浏览）、plus_intent（意愿登记，email 选填）。
 *
 * 验收线（v2 方案 §12 / W9-3）：≥100 人登记意愿；定价与权益反馈可用。
 *   本工具只计算真实 plus_intent 数并给出是否达标；样本不足时明确
 *   sufficient_signal=false，绝不主观补数、绝不模拟登记。
 *   隐私：仅输出「去重 email 数量」，不输出任何邮箱/备注原文。
 *
 * 用法（需要 CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_KEY / CLOUDFLARE_EMAIL）：
 *   set -a; . /run/secrets/.env; set +a
 *   node scripts/plus/plus-intent-report.mjs [--days 30] [--threshold 100] [--json] [--out <file>]
 */
import fs from 'node:fs';

const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
};
const days = Math.max(1, Math.min(365, Number(arg('days', '30'))));
const threshold = Math.max(1, Number(arg('threshold', '100')));
const OUT = arg('out', '');
const JSON_OUT = argv.includes('--json');

const ACCT = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
const KEY = (process.env.CLOUDFLARE_API_KEY || '').trim();
const MAIL = (process.env.CLOUDFLARE_EMAIL || '').trim();
const DB = arg('db', '806b6768-41dc-44a0-80b2-8f231e58669e'); // memoryduel-events

const IS_CLI = process.argv[1] && /plus-intent-report\.mjs$/.test(process.argv[1]);
if (IS_CLI && (!ACCT || !KEY || !MAIL)) {
  console.error('需要 CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_KEY / CLOUDFLARE_EMAIL（拒绝无凭据输出）');
  process.exit(2);
}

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

const parse = (s) => { try { return JSON.parse(s || '{}') || {}; } catch { return {}; } };
const topN = (obj, n = 10) => Object.entries(obj).sort((a, b) => b[1] - a[1]).slice(0, n);

/** 纯计算，便于无凭据单测；rows: [{event, timestamp, props_json}] */
export function computePlusIntent(rows, daysWindow = 30, passThreshold = 100) {
  const views = [], intents = [];
  for (const r of rows) {
    if (r.event === 'plus_view') views.push(parse(r.props_json));
    else if (r.event === 'plus_intent') intents.push(parse(r.props_json));
  }
  const byPerk = {}, byLang = {}, bySource = {}, byDay = {};
  const emails = new Set();
  let withEmail = 0, withNote = 0;
  for (const p of intents) {
    const perk = typeof p.perk === 'string' && p.perk ? p.perk : 'none';
    const lang = typeof p.lang === 'string' && p.lang ? p.lang : 'unknown';
    const src = typeof p.utm_source === 'string' && p.utm_source ? p.utm_source : 'direct';
    byPerk[perk] = (byPerk[perk] || 0) + 1;
    byLang[lang] = (byLang[lang] || 0) + 1;
    bySource[src] = (bySource[src] || 0) + 1;
    if (typeof p.email === 'string' && p.email.trim()) { emails.add(p.email.trim().toLowerCase()); withEmail++; }
    if (typeof p.note === 'string' && p.note.trim()) withNote++;
  }
  const rate = views.length > 0 ? (intents.length / views.length) * 100 : null;
  return {
    days: daysWindow,
    threshold: passThreshold,
    counts: { plus_view: views.length, plus_intent: intents.length },
    distinct_emails: emails.size,
    with_email: withEmail,
    with_note: withNote,
    view_to_intent_pct: rate === null ? null : Number(rate.toFixed(1)),
    by_perk: Object.fromEntries(topN(byPerk)),
    by_lang: Object.fromEntries(topN(byLang)),
    by_source: Object.fromEntries(topN(bySource)),
    passed: intents.length >= passThreshold,
    sufficient_signal: intents.length >= passThreshold,
    note: intents.length >= passThreshold
      ? '达标：真实 plus_intent ≥ 验收线；定价与权益反馈可进入人工复核。'
      : `未达标：真实 plus_intent ${intents.length} < ${passThreshold}；本工具拒绝主观回填，等待真实流量。`,
  };
}

function renderMarkdown(f) {
  const L = [];
  L.push('# MemoryDuel W9-3 · Duel Plus 意愿阶段验收（真实 D1 数据）');
  L.push('');
  L.push(`> 窗口：最近 ${f.days} 天 UTC｜数据源：D1 \`memoryduel-events.events\`（只读）｜验收线：≥${f.threshold} 人登记意愿`);
  L.push(`> 隐私：仅统计去重邮箱数量（${f.distinct_emails}），不输出邮箱/备注原文；0–6 个月不收款。`);
  L.push('');
  L.push(`- \`plus_view\`：${f.counts.plus_view}`);
  L.push(`- \`plus_intent\`：${f.counts.plus_intent}（含邮箱 ${f.with_email}、含备注 ${f.with_note}、去重邮箱 ${f.distinct_emails}）`);
  L.push(`- 浏览→意愿转化率：${f.view_to_intent_pct === null ? 'N/A' : f.view_to_intent_pct + '%'}`);
  L.push(`- 验收结论：${f.passed ? '✅ 达标' : '⏳ 未达标'}（sufficient_signal=${f.sufficient_signal}）`);
  L.push('');
  L.push('> ' + f.note);
  for (const [title, key] of [['按期望权益（perk）', 'by_perk'], ['按语言', 'by_lang'], ['按 UTM 渠道', 'by_source']]) {
    const obj = f[key];
    if (!Object.keys(obj).length) continue;
    L.push('', '## ' + title, '', '| 维度 | 数量 |', '|---|---:|');
    for (const [k, v] of Object.entries(obj)) L.push(`| ${k} | ${v} |`);
  }
  return L.join('\n') + '\n';
}

if (IS_CLI) {
  const since = new Date(Date.now() - days * 86400000).toISOString();
  const rows = await query(
    "SELECT event, timestamp, props_json FROM events WHERE event IN ('plus_view','plus_intent') AND timestamp >= ? ORDER BY timestamp ASC",
    [since],
  );
  const report = computePlusIntent(rows, days, threshold);
  const text = JSON_OUT ? JSON.stringify(report, null, 2) + '\n' : renderMarkdown(report);
  if (OUT) { fs.writeFileSync(OUT, text, 'utf8'); console.log('written', OUT); }
  else process.stdout.write(text);
}
