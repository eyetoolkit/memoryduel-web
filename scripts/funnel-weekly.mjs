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


/** G1-2 后半段：按 session_id 串联 visit → start_duel → finish_duel → share（关页失效的标签页会话） */
export function computeSessionFunnel(rows) {
  const STAGES = ['visit', 'start_duel', 'finish_duel', 'share'];
  const stageSet = new Set(STAGES);
  const bySid = new Map();
  let coreRows = 0;
  let withSessionId = 0;

  for (const r of rows || []) {
    if (!r || !stageSet.has(r.event)) continue;
    coreRows++;
    const sid = r.session_id != null ? String(r.session_id).trim() : '';
    if (!sid) continue;
    withSessionId++;
    let props = {};
    try { props = JSON.parse(r.props_json || '{}') || {}; } catch { /* ignore */ }
    const ts = Date.parse(r.timestamp || '');
    if (!bySid.has(sid)) bySid.set(sid, []);
    bySid.get(sid).push({ event: r.event, ts: Number.isFinite(ts) ? ts : 0, seq: bySid.get(sid).length, surface: props.surface || '' });
  }

  const presence = { visit: 0, start_duel: 0, finish_duel: 0, share: 0 };
  const ordered_pairs = { visit_to_start: 0, start_to_finish: 0, finish_to_share: 0 };
  const bySurface = {};
  let full_chain = 0;
  let orphan_finish_sessions = 0;

  for (const list of bySid.values()) {
    list.sort((a, b) => (a.ts - b.ts) || (a.seq - b.seq));
    const firstTs = (ev, after = -1) => {
      const hit = list.find((x) => x.event === ev && x.ts >= after);
      return hit ? hit.ts : null;
    };
    const has = (ev) => list.some((x) => x.event === ev);
    for (const st of STAGES) if (has(st)) presence[st]++;

    const tv = firstTs('visit');
    const ts = firstTs('start_duel');
    const tf = firstTs('finish_duel');
    const tsh = firstTs('share');

    if (tv != null && firstTs('start_duel', tv) != null) ordered_pairs.visit_to_start++;
    const startAfterVisit = tv != null ? firstTs('start_duel', tv) : ts;
    const finAfterStart = ts != null ? firstTs('finish_duel', ts) : null;
    if (ts != null && finAfterStart != null) ordered_pairs.start_to_finish++;
    const shareAfterFin = finAfterStart != null ? firstTs('share', finAfterStart) : null;
    if (tsh != null && finAfterStart != null && shareAfterFin != null) ordered_pairs.finish_to_share++;
    if (tv != null && startAfterVisit != null && finAfterStart != null && shareAfterFin != null) full_chain++;
    if (has('finish_duel') && !has('start_duel')) orphan_finish_sessions++;

    const surfEv = list.find((x) => x.surface) || {};
    const surf = surfEv.surface || 'unknown';
    const b = (bySurface[surf] ||= { sessions: 0, start_duel: 0, finish_duel: 0, share: 0, start_to_finish: 0 });
    b.sessions++;
    if (ts != null) b.start_duel++;
    if (tf != null) b.finish_duel++;
    if (tsh != null) b.share++;
    if (ts != null && finAfterStart != null) b.start_to_finish++;
  }

  const sessionsTotal = bySid.size;
  return {
    sessions_total: sessionsTotal,
    presence,
    ordered_pairs,
    full_chain,
    orphan_finish_sessions,
    bySurface,
    coverage: {
      core_rows: coreRows,
      with_session_id: withSessionId,
      pct: coreRows > 0 ? Number(((withSessionId / coreRows) * 100).toFixed(1)) : 0,
    },
  };
}

function renderMarkdown(f) {
  const L = [];
  L.push('# MemoryDuel 漏斗周报（W1-1）');
  L.push('');
  L.push(`> 窗口：最近 ${f.days} 天 UTC｜数据源：D1 \`memoryduel-events.events\`（只读）｜事件总数 ${f.total}`);
  L.push('> 口径：\`visit/start_duel/finish_duel/share/signup/daily_done\` 走 \`POST /api/md/track\`，session_id 自 G1-2 后半段起由 sessionStorage 贯通（历史行仍为 NULL）；0–6 个月不收款，付费率恒 N/A。');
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
  if (f.session) {
    const s = f.session;
    L.push('## 会话级漏斗（session_id 串联，同标签页会话内按时间顺序）');
    L.push('');
    L.push(`> 非空 session_id 覆盖：${s.coverage.with_session_id}/${s.coverage.core_rows}（${s.coverage.pct}%）｜独立会话数 ${s.sessions_total}｜只有 finish_duel 没有 start_duel 的孤儿完局会话 ${s.orphan_finish_sessions} 个`);
    L.push('');
    L.push('| 指标 | 会话数 | 上一段转化率 |');
    L.push('|---|---:|---:|');
    L.push(`| 有 visit 的会话 | ${s.presence.visit} | — |`);
    L.push(`| 有 start_duel 的会话 | ${s.presence.start_duel} | — |`);
    L.push(`| 有 finish_duel 的会话 | ${s.presence.finish_duel} | — |`);
    L.push(`| 有 share 的会话 | ${s.presence.share} | — |`);
    L.push(`| visit → start_duel 顺序达成 | ${s.ordered_pairs.visit_to_start} | ${pct(s.ordered_pairs.visit_to_start, s.presence.visit)} |`);
    L.push(`| start_duel → finish_duel 顺序达成 | ${s.ordered_pairs.start_to_finish} | ${pct(s.ordered_pairs.start_to_finish, s.presence.start_duel)} |`);
    L.push(`| finish_duel → share 顺序达成 | ${s.ordered_pairs.finish_to_share} | ${pct(s.ordered_pairs.finish_to_share, s.presence.finish_duel)} |`);
    L.push(`| **全链路 visit → start → finish → share** | **${s.full_chain}** | — |`);
    L.push('');
  }
  L.push('> ⚠️ 低样本提示：真人访问量极小（RUM 30 天约 10 次），分母 <20 时百分比不可作趋势结论；先补齐 W1-1 埋点覆盖再评估。');
  return L.join('\n') + '\n';
}

if (IS_CLI) {
  const raw = await query(
    'SELECT event, session_id, timestamp, props_json FROM events WHERE timestamp >= ? ORDER BY timestamp ASC',
    [since],
  );
  const f = computeFunnel(raw, days);
  f.session = computeSessionFunnel(raw);
  const md = renderMarkdown(f);
  if (OUT) { fs.writeFileSync(OUT, md); console.log('WROTE', OUT); }
  console.log(JSON_OUT ? JSON.stringify(f, null, 2) : md);
}
