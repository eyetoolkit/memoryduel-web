#!/usr/bin/env node
/**
 * fetch-corpus-l10n.mjs — 为 P1-1 多语 topic 页拉取「所需题目的六语版本」
 * ─────────────────────────────────────────────────────────────
 * 只读 D1，不写库。走 Cloudflare REST（同 snapshot-qbank），不依赖 wrangler。
 *
 * 思路：gen-quiz-pages 生成的英文 topic 页 qz-data 里每题题干 q 可精确匹配
 * D1 的英文 verified 行 → 拿到 logic_id → 再按 logic_id 拉六语版本。
 * 只拉 Tier A（或 --slugs 指定）页面实际引用的题，避免全量 406k 行。
 *
 * 输出 JSON：
 *   { date, slugs, enQuestions, byQid: { logic_id: { en:{q,o,c,e}, de:{...}, ... } }, enByQ: {题干: logic_id} }
 *
 * 用法：
 *   set -a; . /run/secrets/.env; set +a
 *   node scripts/quiz/fetch-corpus-l10n.mjs --out /tmp/quiz-corpus-l10n.json
 *   node scripts/quiz/fetch-corpus-l10n.mjs --slugs movies,capitals,countries --out /tmp/x.json
 */
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
function arg(name, dflt) { const i = argv.indexOf('--' + name); return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt; }
const ROOT = process.cwd();
const PUBLIC = path.resolve(ROOT, arg('out-dir', 'public'));
const TOPICS = path.resolve(ROOT, arg('topics', 'data/quiz-topics.csv'));
const OUT = path.resolve(ROOT, arg('out', '/tmp/quiz-corpus-l10n.json'));
const TIER = arg('tier', 'A');
const LANGS = arg('langs', 'en,de,es,fr,zh,ja').split(',').map((s) => s.trim()).filter(Boolean);
const DB = arg('db', '177c911f-1945-43a6-8026-bc652fcb0537');
const TODAY = arg('date', new Date().toISOString().slice(0, 10));

const A = process.env.CLOUDFLARE_ACCOUNT_ID;
const E = process.env.CLOUDFLARE_EMAIL;
const K = process.env.CLOUDFLARE_API_KEY;
if (!A || !E || !K) { console.error('缺 CLOUDFLARE_ACCOUNT_ID/EMAIL/API_KEY（先 source /run/secrets/.env）'); process.exit(2); }
const EP = `https://api.cloudflare.com/client/v4/accounts/${A}/d1/database/${DB}/query`;

async function d1(sql, params, tries = 3) {
  for (let a = 1; a <= tries; a++) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 60000);
      const r = await fetch(EP, { method: 'POST', signal: ctrl.signal, headers: { 'X-Auth-Email': E, 'X-Auth-Key': K, 'content-type': 'application/json' }, body: JSON.stringify({ sql, params }) });
      clearTimeout(t);
      const j = await r.json();
      if (!j.success) throw new Error(JSON.stringify(j.errors).slice(0, 400));
      return j.result[0].results || [];
    } catch (e) { if (a === tries) throw e; await new Promise((res) => setTimeout(res, 800 * a)); }
  }
}
function chunks(arr, n) { const out = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out; }

/* 1) 选 slug（排除精选页：题目来自 quiz-money 独立语料、且已有自己的 5 语版本） */
const MONEY_DIR = path.resolve(ROOT, arg('money-dir', 'data/quiz-money'));
const moneySlugs = new Set(fs.readdirSync(MONEY_DIR).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')));
let slugs;
const explicit = arg('slugs', '');
if (explicit) slugs = explicit.split(',').map((s) => s.trim()).filter(Boolean);
else {
  const lines = fs.readFileSync(TOPICS, 'utf8').split(/\r?\n/).filter(Boolean).slice(1);
  slugs = lines.map((l) => { const c = l.split(','); return { tier: c[0].trim(), slug: c[4].trim() }; })
    .filter((x) => x.tier === TIER).map((x) => x.slug);
}
const skipped = slugs.filter((s) => moneySlugs.has(s));
slugs = slugs.filter((s) => !moneySlugs.has(s));
console.log(`[fetch] slugs=${slugs.length} tier=${explicit ? 'explicit' : TIER} · 跳过精选页 ${skipped.length}: ${skipped.join(',')}`);

/* 2) 从英文 topic 页收集题干 q（每个 slug 的 qz-data） */
const enQBySlug = {};
const allQ = new Set();
for (const slug of slugs) {
  const p = path.join(PUBLIC, 'quiz', slug, 'index.html');
  if (!fs.existsSync(p)) { console.warn(`[fetch] 跳过无英文页: ${slug}`); continue; }
  const h = fs.readFileSync(p, 'utf8');
  const m = h.match(/<script type="application\/json" id="qz-data">([\s\S]*?)<\/script>/);
  if (!m) { console.warn(`[fetch] 无 qz-data: ${slug}`); continue; }
  let d; try { d = JSON.parse(m[1]); } catch { console.warn(`[fetch] qz-data 解析失败: ${slug}`); continue; }
  const qs = (d.q || []).map((x) => Array.isArray(x) ? x[0] : x).filter(Boolean);
  enQBySlug[slug] = qs;
  for (const q of qs) allQ.add(q);
}
const enQuestions = [...allQ];
console.log(`[fetch] 英文题干 ${enQuestions.length} 条（来自 ${Object.keys(enQBySlug).length} 页）`);

/* 3) 英文题干 → logic_id（分批 IN 查询） */
const enByQ = {};
let logicIds = new Set();
for (const part of chunks(enQuestions, 90)) {
  const marks = part.map(() => '?').join(',');
  const rows = await d1(`SELECT logic_id, q FROM questions WHERE lang='en' AND status='verified' AND q IN (${marks}) ORDER BY logic_id ASC`, part);
  // 同题干可能有多条 logic_id（重复题）：统一取最小 logic_id，保证重跑字节一致
  for (const r of rows) { if (enByQ[r.q] === undefined) { enByQ[r.q] = r.logic_id; logicIds.add(r.logic_id); } }
  process.stderr.write(`\r[fetch] en->logic ${Object.keys(enByQ).length}/${enQuestions.length}`);
}
process.stderr.write('\n');
console.log(`[fetch] 命中 logic_id ${logicIds.size} 个（${Object.keys(enByQ).length}/${enQuestions.length} 题干）`);

/* 4) 按 logic_id 拉六语版本 */
const byLogic = {};
const lidArr = [...logicIds];
const langMarks = LANGS.map(() => '?').join(',');
for (const part of chunks(lidArr, 90)) {
  const marks = part.map(() => '?').join(',');
  const rows = await d1(`SELECT logic_id, lang, q, options_json, correct_index, explain_text FROM questions WHERE logic_id IN (${marks}) AND lang IN (${langMarks}) AND status='verified'`, [...part, ...LANGS]);
  for (const r of rows) {
    let o; try { o = JSON.parse(r.options_json); } catch { continue; }
    if (!Array.isArray(o) || o.length < 2) continue;
    (byLogic[r.logic_id] ||= {})[r.lang] = { q: r.q, o, c: r.correct_index, e: r.explain_text || '' };
  }
  process.stderr.write(`\r[fetch] 六语 ${Object.keys(byLogic).length}/${lidArr.length}`);
}
process.stderr.write('\n');

/* 5) 覆盖率报告 */
const cov = {};
for (const l of Object.values(byLogic)) { const k = Object.keys(l).length; cov[k] = (cov[k] || 0) + 1; }
console.log(`[fetch] logic_id 语种覆盖分布: ${JSON.stringify(cov)}`);
const out = { date: TODAY, slugs: Object.keys(enQBySlug), langs: LANGS, enQBySlug, enByQ, byLogic };
fs.writeFileSync(OUT, JSON.stringify(out));
console.log(`[fetch] 写入 ${OUT}（${(fs.statSync(OUT).size / 1024 / 1024).toFixed(2)} MB）`);
