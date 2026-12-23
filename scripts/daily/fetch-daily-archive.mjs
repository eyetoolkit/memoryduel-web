#!/usr/bin/env node
/**
 * W7-2 每日挑战归档 · 从生产 D1 拉取已过期题集快照
 * ────────────────────────────────────────────────────────────────
 * 数据源：D1 memoryduel-main 的 md_kdaily_set / md_kdaily_result
 *   （与 Worker lib/kdaily.js 同源，答案与解析为当日真实题，不编造）
 *
 * 🔴 不提前泄题硬闸：
 *   cutoff = 当天 UTC 日期（YYYY-MM-DD），SQL 只取 date < cutoff，
 *   今天的题集在 UTC 00:00 结束前绝不落进快照。
 *
 * 用法（在 cf-games 容器内）：
 *   set -a; . /run/secrets/.env; set +a
 *   node scripts/daily/fetch-daily-archive.mjs [--out data/daily-archive.json]
 *
 * 离线自测：--fixture <json> 跳过网络，直接写快照（供单测使用）。
 */
import { writeFile, mkdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const DB_ID = '177c911f-1945-43a6-8026-bc652fcb0537'; // memoryduel-main（与 tri-sites/wrangler.toml 一致）

function args() {
  const a = process.argv.slice(2);
  const get = (k, d) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : d; };
  return {
    out: resolve(ROOT, get('--out', 'data/daily-archive.json')),
    fixture: get('--fixture', null),
    cutoff: get('--cutoff', null),
  };
}

/** 当天 UTC 日期，也是归档可见性的硬上界（只允许严格早于它的日期）。 */
export function utcToday(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

export function validDateKey(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))) return false;
  const t = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === s;
}

async function queryD1(sql, params) {
  const acct = process.env.CLOUDFLARE_ACCOUNT_ID;
  const email = process.env.CLOUDFLARE_EMAIL;
  const key = process.env.CLOUDFLARE_API_KEY;
  if (!acct || !email || !key) throw new Error('缺少 CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_EMAIL / CLOUDFLARE_API_KEY');
  const url = `https://api.cloudflare.com/client/v4/accounts/${acct}/d1/database/${DB_ID}/query`;
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'X-Auth-Email': email, 'X-Auth-Key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ sql, params }),
  });
  if (!r.ok) throw new Error(`D1 query HTTP ${r.status}`);
  const j = await r.json();
  if (!j.success) throw new Error('D1 error: ' + JSON.stringify(j.errors));
  return (j.result && j.result[0] && j.result[0].results) || [];
}

/** 由 D1 行组装快照；重复调用幂等。 */
export function buildSnapshot(sets, results, cutoff) {
  if (!validDateKey(cutoff)) throw new Error('非法 cutoff 日期: ' + cutoff);
  const byDate = new Map();
  for (const row of sets) {
    const d = row.date;
    if (!validDateKey(d) || d >= cutoff) continue; // 硬闸：当天及未来一律不进快照
    let payload;
    try { payload = JSON.parse(row.payload); } catch (_) { continue; }
    if (!Array.isArray(payload) || !payload.length) continue;
    if (!byDate.has(d)) byDate.set(d, { date: d, sets: {}, top: [] });
    byDate.get(d).sets[row.lang] = payload;
  }
  const topByDate = new Map();
  for (const row of results) {
    const d = row.date;
    if (!validDateKey(d) || d >= cutoff) continue;
    if (!topByDate.has(d)) topByDate.set(d, []);
    topByDate.get(d).push({
      name: String(row.name || ''),
      score: Number(row.score) || 0,
      correct: Number(row.correct) || 0,
      ms: Number(row.ms) || 0,
    });
  }
  const days = [...byDate.keys()].sort().reverse().map((d) => {
    const item = byDate.get(d);
    item.top = (topByDate.get(d) || [])
      .sort((a, b) => (b.score - a.score) || (a.ms - b.ms))
      .slice(0, 5);
    return item;
  });
  return { cutoff, days };
}

export async function main() {
  const a = args();
  const today = utcToday();
  let cutoff = a.cutoff || today;
  // 即使用户显式传 --cutoff，也不允许越过当天 UTC（防误操作泄题）
  if (cutoff > today) cutoff = today;
  if (!validDateKey(cutoff)) throw new Error('非法 cutoff 日期: ' + cutoff);

  let sets, results;
  if (a.fixture) {
    const fx = JSON.parse(await readFile(a.fixture, 'utf8'));
    sets = fx.sets || [];
    results = fx.results || [];
  } else {
    [sets, results] = await Promise.all([
      queryD1('SELECT date, lang, payload FROM md_kdaily_set WHERE date < ? ORDER BY date DESC, lang', [cutoff]),
      queryD1('SELECT date, name, score, correct, ms FROM md_kdaily_result WHERE date < ? ORDER BY date, score DESC, ms ASC', [cutoff]),
    ]);
  }
  const snap = buildSnapshot(sets, results, cutoff);
  await mkdir(dirname(a.out), { recursive: true });
  await writeFile(a.out, JSON.stringify(snap, null, 2) + '\n', 'utf8');
  const nSets = snap.days.reduce((n, d) => n + Object.keys(d.sets).length, 0);
  console.log(`[daily-archive] cutoff=${cutoff}（今天 UTC=${today}，严格早于当天）| ${snap.days.length} 天 / ${nSets} 套题 → ${a.out}`);
  return snap;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error('[daily-archive] 失败:', e.message); process.exit(1); });
}
