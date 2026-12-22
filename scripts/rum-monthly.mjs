#!/usr/bin/env node
/**
 * rum-monthly.mjs — P2-3 流量监测口径校准（CF RUM）
 * ════════════════════════════════════════════════════════════════
 * 目标：用**固定窗口 + 同一口径**按月输出 PV / visits，避免被
 * CF RUM 的「按十位取整」和「1–3 天延迟」误导涨跌。
 *
 * 口径约定（写进报告抬头，连续三个月只比同口径）：
 *   · 数据源：Cloudflare GraphQL analytics `rumPageloadEventsAdaptiveGroups`
 *   · 窗口：默认最近 90 天（--days），结束日默认 = 今天 UTC − 2 天（--end 可覆盖）
 *   · 按月：自然月聚合；当前未走完的月份标注「部分月」，不计入 MoM 结论
 *   · 环比：最近 30 个完整日 vs 前 30 个完整日（等长窗口）
 *   · 站点：--hosts 默认 www.memoryduel.com,memoryduel.com（按 requestHost 精确匹配）
 *   · 取整说明：RUM 原始计数按 10 取整（如 10/20），故小幅波动 <20 不可读作涨跌
 *   · 延迟说明：最近 1–3 天数据可能未回填，窗口右端留 2 天缓冲
 *
 * 用法（需要 CLOUDFLARE_EMAIL / CLOUDFLARE_API_KEY / CLOUDFLARE_ACCOUNT_ID）：
 *   set -a; . /run/secrets/.env; set +a
 *   node scripts/rum-monthly.mjs --days 90 --out /tmp/rum-monthly.md
 *   node scripts/rum-monthly.mjs --end 2026-12-20 --hosts www.memoryduel.com
 */

import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
function arg(name, dflt) {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
}
const DAY = 86400000;
const iso = (d) => d.toISOString().slice(0, 10);
const parseDay = (s) => new Date(s + 'T00:00:00Z');
const days = Math.max(10, Math.min(180, Number(arg('days', '90'))));
const endStr = arg('end', iso(new Date(Date.now() - 2 * DAY)));
const end = parseDay(endStr);
const start = new Date(end.getTime() - (days - 1) * DAY);
const HOSTS = arg('hosts', 'www.memoryduel.com,memoryduel.com').split(',').map((s) => s.trim()).filter(Boolean);
const OUT = arg('out', '');

const ACCT = process.env.CLOUDFLARE_ACCOUNT_ID;
const EMAIL = process.env.CLOUDFLARE_EMAIL;
const KEY = process.env.CLOUDFLARE_API_KEY;
if (!ACCT || !EMAIL || !KEY) {
  console.error('缺凭据：需要 CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_EMAIL / CLOUDFLARE_API_KEY（先 source /run/secrets/.env）');
  process.exit(2);
}

async function gql(query) {
  const r = await fetch('https://api.cloudflare.com/client/v4/graphql', {
    method: 'POST',
    headers: { 'X-Auth-Email': EMAIL, 'X-Auth-Key': KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  const j = await r.json();
  if (!r.ok || (j.errors && j.errors.length)) {
    throw new Error('GraphQL 失败: ' + JSON.stringify(j.errors || j).slice(0, 500));
  }
  return j.data.viewer.accounts[0];
}

async function rumRows(dims, from, to, limit = 5000, host = null) {
  const hostFilter = host ? `, requestHost:"${host}"` : '';
  const q = `query {
    viewer { accounts(filter:{accountTag:"${ACCT}"}) {
      rumPageloadEventsAdaptiveGroups(limit:${limit}, filter:{date_geq:"${from}",date_leq:"${to}"${hostFilter}}${dims.includes('date') ? ', orderBy:[date_ASC]' : ''}) {
        count sum { visits } dimensions { ${dims} }
      }
    } }
  }`;
  const acct = await gql(q);
  return acct.rumPageloadEventsAdaptiveGroups || [];
}

const hostOk = (h) => HOSTS.some((x) => h === x || (x.startsWith('www.') && h === x.slice(4)) || h.endsWith('.' + x));

function pct(cur, prev) {
  if (!prev) return cur ? 'new' : '0%';
  const v = ((cur - prev) / prev) * 100;
  return (v >= 0 ? '+' : '') + v.toFixed(0) + '%';
}

const lines = [];
const push = (s = '') => lines.push(s);

try {
  // 1) 日 × 主机（月表 + 30 天对比）
  const daily = [];
  for (const h of HOSTS) daily.push(...(await rumRows('date requestPath', iso(start), iso(end), 5000, h)));
  const byDay = new Map(); // date -> {pv, visits}
  for (const r of daily) {
    const d = r.dimensions.date;
    const cur = byDay.get(d) || { pv: 0, visits: 0 };
    cur.pv += r.count;
    cur.visits += (r.sum && r.sum.visits) || 0;
    byDay.set(d, cur);
  }

  const monthMap = new Map();
  for (const [d, v] of byDay) {
    const m = d.slice(0, 7);
    const cur = monthMap.get(m) || { pv: 0, visits: 0, days: 0 };
    cur.pv += v.pv; cur.visits += v.visits; cur.days++;
    monthMap.set(m, cur);
  }
  const months = [...monthMap.entries()].sort((a, b) => a[0].localeCompare(b[0]));

  const sumWindow = (fromDate, toDate) => {
    let pv = 0, visits = 0, n = 0;
    for (let t = fromDate.getTime(); t <= toDate.getTime(); t += DAY) {
      const v = byDay.get(iso(new Date(t)));
      if (v) { pv += v.pv; visits += v.visits; n++; }
    }
    return { pv, visits, n };
  };
  const w1To = end;
  const w1From = new Date(end.getTime() - 29 * DAY);
  const w2To = new Date(end.getTime() - 30 * DAY);
  const w2From = new Date(end.getTime() - 59 * DAY);
  const w1 = sumWindow(w1From, w1To);
  const w2 = sumWindow(w2From, w2To);

  // 2) 最新 30 天：页面 Top / 来源 Host Top（仅 memoryduel 主机）
  const paths = [];
  const refs = [];
  for (const h of HOSTS) {
    paths.push(...(await rumRows('requestPath', iso(w1From), iso(w1To), 5000, h)));
    refs.push(...(await rumRows('refererHost', iso(w1From), iso(w1To), 500, h)));
  }
  const pathMap = new Map();
  for (const r of paths) {
    const p = r.dimensions.requestPath || '(none)';
    const cur = pathMap.get(p) || { pv: 0, visits: 0 };
    cur.pv += r.count; cur.visits += (r.sum && r.sum.visits) || 0;
    pathMap.set(p, cur);
  }
  const topPaths = [...pathMap.entries()].sort((a, b) => b[1].pv - a[1].pv).slice(0, 12);

  const refMap = new Map();
  for (const r of refs) {
    const h = r.dimensions.refererHost || '(direct / none)';
    const cur = refMap.get(h) || { pv: 0, visits: 0 };
    cur.pv += r.count; cur.visits += (r.sum && r.sum.visits) || 0;
    refMap.set(h, cur);
  }
  const topRefs = [...refMap.entries()].sort((a, b) => b[1].pv - a[1].pv).slice(0, 10);

  // ── 报告 ──
  push('# MemoryDuel 流量月报（CF RUM 固定口径）');
  push('');
  push(`生成时间（UTC）：${new Date().toISOString().slice(0, 16).replace('T', ' ')} · 窗口：${iso(start)} → ${iso(end)}（${days} 天） · 主机：${HOSTS.join(', ')}`);
  push('');
  push('> 口径说明：CF RUM `rumPageloadEventsAdaptiveGroups`；PV = `count`（页面加载），visits = `sum.visits`；计数按 10 取整，单日不足阈值的小流量会被归零/省略（空白日 ≠ 零访问）。最近 1–3 天可能未回填（窗口右端已留 2 天缓冲）。不同窗口/不同取整粒度的数字不可直接相减。');
  push('');
  push('## 1. 按月 PV / visits');
  push('');
  push('| 月份 | 天数 | PV | visits | PV/visit | 备注 |');
  push('|---|---:|---:|---:|---:|---|');
  let prevM = null;
  for (const [m, v] of months) {
    const isFull = m !== iso(start).slice(0, 7) && m !== iso(end).slice(0, 7) && v.days > 0;
    let note = isFull ? '完整月' : '部分月';
    if (prevM && isFull) note += ` · 环比 PV ${pct(v.pv, prevM.pv)} / visits ${pct(v.visits, prevM.visits)}`;
    push(`| ${m} | ${v.days} | ${v.pv} | ${v.visits} | ${v.pv && v.visits ? (v.pv / v.visits).toFixed(2) : '—'} | ${note} |`);
    if (isFull) prevM = v;
  }
  if (!months.length) push('| — | 0 | 0 | 0 | — | 窗口内无 RUM 数据 |');
  push('');
  push('## 2. 等长 30 天对比（同口径环比）');
  push('');
  push(`- 最近 30 天（${iso(w1From)} → ${iso(w1To)}，有数据 ${w1.n}/30 天）：PV **${w1.pv}** · visits **${w1.visits}**`);
  push(`- 前一个 30 天（${iso(w2From)} → ${iso(w2To)}，有数据 ${w2.n}/30 天）：PV **${w2.pv}** · visits **${w2.visits}**`);
  push(`- 变化：PV ${pct(w1.pv, w2.pv)} · visits ${pct(w1.visits, w2.visits)}（样本量小/取整到十位时，差值小于 20 视为噪声）`);
  if (w1.n < 5 || w2.n < 5) {
    push('');
    push(`> ⚠️ 本期有效数据日过少（最近 30 天 ${w1.n} 天 / 前 30 天 ${w2.n} 天）。RUM 对小流量按十位取整并省略低量日，此时百分比变化不可读作真实趋势；请结合第一方 /__uv 计数与 Search Console 交叉核对。`);
  }
  push('');
  push(`## 3. 最近 30 天页面 Top（${iso(w1From)} → ${iso(w1To)}）`);
  push('');
  push('| 页面 | PV | visits |');
  push('|---|---:|---:|');
  if (topPaths.length) for (const [p, v] of topPaths) push(`| \`${p}\` | ${v.pv} | ${v.visits} |`);
  else push('| —（无数据） | 0 | 0 |');
  push('');
  push('## 4. 最近 30 天来源 Host（refererHost）');
  push('');
  push('| 来源 | PV | visits |');
  push('|---|---:|---:|');
  if (topRefs.length) for (const [h, v] of topRefs) push(`| ${h === '(direct / none)' ? '直接访问 / 无来源' : h} | ${v.pv} | ${v.visits} |`);
  else push('| —（无数据） | 0 | 0 |');
  push('');
  push('---');
  push('复现命令：`set -a; . /run/secrets/.env; set +a; node scripts/rum-monthly.mjs' + (days !== 90 ? ` --days ${days}` : '') + (arg('end', '') ? ` --end ${endStr}` : '') + '`');

  const md = lines.join('\n') + '\n';
  if (OUT) {
    fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true });
    fs.writeFileSync(OUT, md);
    console.log(`written ${OUT} (${md.length} chars)`);
  }
  console.log(md);
} catch (e) {
  console.error('✗ ' + e.message);
  process.exit(1);
}
