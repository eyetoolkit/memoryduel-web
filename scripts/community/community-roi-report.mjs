#!/usr/bin/env node
/**
 * community-roi-report.mjs — W11-3 阶段验收只读报告（真实 D1 + 可选真实 GSC CSV）
 * ════════════════════════════════════════════════════════════════
 * 依据：v2 方案 §6.4 / W11-3「GSC 曝光环比翻倍；单帖带来 ≥30 次开局才复投」
 *
 * 数据源：
 *   · D1 memoryduel-events.events(id,event,session_id,timestamp,props_json) 只读查询
 *     按 utm_source + utm_content（即单帖）聚合 visit / start_duel；
 *   · 可选 --gsc-csv <GSC 导出 CSV>：仅用真实曝光行计算近 28 天 vs 前 28 天环比，
 *     无 GSC 输入则 gsc_mom=null、sufficient_signal=false，绝不主观回填。
 *
 * 用法（需要 CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_KEY / CLOUDFLARE_EMAIL）：
 *   set -a; . /run/secrets/.env; set +a
 *   node scripts/community/community-roi-report.mjs [--days 28] [--min-starts 30] [--gsc-csv <file>] [--json] [--out <file>]
 */
import fs from 'node:fs';

const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
};
const days = Math.max(1, Math.min(365, Number(arg('days', '28'))));
const minStarts = Math.max(1, Number(arg('min-starts', '30')));
const GSC_CSV = arg('gsc-csv', '');
const OUT = arg('out', '');
const JSON_OUT = argv.includes('--json');

const ACCT = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
const KEY = (process.env.CLOUDFLARE_API_KEY || '').trim();
const MAIL = (process.env.CLOUDFLARE_EMAIL || '').trim();
const DB = arg('db', '806b6768-41dc-44a0-80b2-8f231e58669e'); // memoryduel-events

const IS_CLI = process.argv[1] && /community-roi-report\.mjs$/.test(process.argv[1]);
if (IS_CLI && (!ACCT || !KEY || !MAIL)) {
  console.error('需要 CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_KEY / CLOUDFLARE_EMAIL');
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

/** 极简 RFC4180 CSV 解析（GSC 导出：表头含 date + impressions） */
export function parseGscCsv(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  const src = String(text || '').replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell.replace(/\r$/, '')); rows.push(row); }
  if (rows.length < 2) return [];
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const di = head.indexOf('date');
  const ii = head.findIndex((h) => /impressions/.test(h));
  if (di < 0 || ii < 0) return [];
  return rows.slice(1).map((r) => ({ date: (r[di] || '').trim(), impressions: Number(r[ii]) || 0 }))
    .filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.date));
}

/** 纯计算；rows: [event,timestamp,props_json]，gscRows: [{date,impressions}] 可为 null */
export function computeCommunityRoi(rows, gscRows, daysWindow = 28, postStartMin = 30) {
  const posts = {};
  let visits = 0, starts = 0;
  for (const r of rows) {
    if (r.event !== 'visit' && r.event !== 'start_duel') continue;
    const p = parse(r.props_json);
    const key = `${p.utm_source || 'direct'} / ${p.utm_content || '(no content)'}`;
    const e = posts[key] ||= { visit: 0, start_duel: 0, start_rate_pct: null, repay: false };
    if (r.event === 'visit') { e.visit++; visits++; }
    else { e.start_duel++; starts++; }
  }
  const ranked = Object.entries(posts)
    .map(([post, c]) => ({
      post,
      ...c,
      start_rate_pct: c.visit > 0 ? Number(((c.start_duel / c.visit) * 100).toFixed(1)) : null,
      repay: c.start_duel >= postStartMin,
    }))
    .sort((a, b) => b.start_duel - a.start_duel);
  const repayPosts = ranked.filter((p) => p.repay).length;

  let gsc = null;
  if (Array.isArray(gscRows) && gscRows.length) {
    const sorted = [...gscRows].sort((a, b) => a.date.localeCompare(b.date));
    const last = sorted[sorted.length - 1].date;
    const end = new Date(last + 'T00:00:00Z');
    const curFrom = new Date(end.getTime() - (daysWindow - 1) * 86400000).toISOString().slice(0, 10);
    const prevTo = new Date(end.getTime() - daysWindow * 86400000).toISOString().slice(0, 10);
    const prevFrom = new Date(end.getTime() - (2 * daysWindow - 1) * 86400000).toISOString().slice(0, 10);
    const sum = (from, to) => sorted.filter((r) => r.date >= from && r.date <= to).reduce((a, r) => a + r.impressions, 0);
    const cur = sum(curFrom, last), prev = sum(prevFrom, prevTo);
    gsc = {
      current_impressions: cur, previous_impressions: prev,
      mom_ratio: prev > 0 ? Number((cur / prev).toFixed(2)) : null,
      doubled: prev > 0 && cur >= prev * 2,
      window: { current: [curFrom, last], previous: [prevFrom, prevTo] },
    };
  }
  const gscOk = !!(gsc && gsc.doubled);
  const postOk = repayPosts >= 1;
  const sufficient_signal = gsc !== null && visits + starts > 0;
  return {
    days: daysWindow, post_start_min: postStartMin,
    counts: { visit: visits, start_duel: starts, posts: ranked.length, repay_posts: repayPosts },
    posts: ranked,
    gsc,
    gsc_doubled: gscOk,
    post_replay_ok: postOk,
    passed: gscOk && postOk,
    sufficient_signal,
    note: !sufficient_signal
      ? '缺少真实 GSC 导出或 D1 归因流量，未达标；本工具拒绝主观回填，等待真实数据。'
      : (gscOk && postOk
        ? '达标：GSC 曝光环比 ≥2× 且至少 1 帖带来 ≥30 次开局，可按 §6.4 复投。'
        : `未完全达标：GSC 环比翻倍=${gscOk}、单帖 ≥${postStartMin} 开局=${postOk}；按纪律暂不复投。`),
  };
}

function renderMarkdown(f) {
  const L = [];
  L.push('# MemoryDuel W11-3 · 社区冷启动阶段验收（真实数据）');
  L.push('');
  L.push(`> 窗口：最近 ${f.days} 天 UTC｜数据源：D1 \`memoryduel-events.events\`（只读）${f.gsc ? ' + 真实 GSC CSV' : '（未提供 GSC CSV）'}`);
  L.push(`> 复投纪律：GSC 曝光环比 ≥2× 且单帖带来 ≥${f.post_start_min} 次开局才复投；拒绝主观回填。`);
  L.push('');
  L.push(`- D1 归因：visit ${f.counts.visit}｜start_duel ${f.counts.start_duel}｜有归因帖子 ${f.counts.posts}｜达标帖 ${f.counts.repay_posts}`);
  if (f.gsc) L.push(`- GSC 曝光：近 ${f.days} 天 ${f.gsc.current_impressions} vs 前 ${f.days} 天 ${f.gsc.previous_impressions}（环比 ${f.gsc.mom_ratio === null ? 'N/A' : f.gsc.mom_ratio + '×'}，翻倍=${f.gsc.doubled}）`);
  else L.push('- GSC 曝光：无真实导出（需 `--gsc-csv <GSC 导出 CSV>`），环比未计算');
  L.push(`- 验收结论：${f.passed ? '✅ 达标' : '⏳ 未达标'}（sufficient_signal=${f.sufficient_signal}）`);
  L.push('', '> ' + f.note);
  if (f.posts.length) {
    L.push('', '## 单帖归因（utm_source / utm_content）', '', '| 帖子 | visit | start_duel | 开局率 | ≥阈值复投 |', '|---|---:|---:|---:|---|');
    for (const p of f.posts.slice(0, 20)) {
      L.push(`| ${p.post} | ${p.visit} | ${p.start_duel} | ${p.start_rate_pct === null ? 'N/A' : p.start_rate_pct + '%'} | ${p.repay ? '✅' : '—'} |`);
    }
  }
  return L.join('\n') + '\n';
}

if (IS_CLI) {
  const since = new Date(Date.now() - days * 86400000).toISOString();
  const rows = await query(
    "SELECT event, timestamp, props_json FROM events WHERE event IN ('visit','start_duel') AND timestamp >= ? ORDER BY timestamp ASC",
    [since],
  );
  const gscRows = GSC_CSV ? parseGscCsv(fs.readFileSync(GSC_CSV, 'utf8')) : null;
  const report = computeCommunityRoi(rows, gscRows, days, minStarts);
  const text = JSON_OUT ? JSON.stringify(report, null, 2) + '\n' : renderMarkdown(report);
  if (OUT) { fs.writeFileSync(OUT, text, 'utf8'); console.log('written', OUT); }
  else process.stdout.write(text);
}
