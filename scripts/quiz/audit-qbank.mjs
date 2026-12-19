#!/usr/bin/env node
/**
 * audit-qbank.mjs — 线上题库准确性巡检（只读，不改数据）
 * ─────────────────────────────────────────────────────────────
 * 为什么要有它：
 *   172 个主题 / 2600+ 道题的真实题库在 D1（MD_MAIN.questions），
 *   这个仓库拿不到 D1 直连，但用户实际拿到的就是 /api/md/quiz/bundle 的返回。
 *   巡检直接打线上 bundle 接口，按「用户看到的样子」验题，比查表更接近真实风险。
 *
 * 检查分三层：
 *   A 结构（硬错，--strict 时退出码 1）
 *     - 题干/选项/解析缺失、选项数异常、选项重复、correct_index 越界或非整数
 *   B 语义启发（软警，只进报告）
 *     - 「以上都对/都不对」类选项不在最后一位
 *     - 解析为空或过短（< 8 字符）
 *     - 同一语言内同题干但正确答案不同（跨分类重复题）
 *   C 跨语言一致性（按 logic_id 对齐）
 *     - 某语言缺题
 *     - 选项数不一致
 *     - correct_index 位置与英文不一致（候选人工复核清单，不等于一定错）
 *
 * 用法：
 *   node scripts/quiz/audit-qbank.mjs                       # 默认打 https://www.memoryduel.com
 *   node scripts/quiz/audit-qbank.mjs --strict --out /tmp/qbank-audit.json
 *   node scripts/quiz/audit-qbank.mjs --langs en,zh --cat geography,science
 *
 * 注意：bundle 每分类最多返回 100 条（worker 上限），所以这是「每分类前 100」的巡检，
 *      不是全库 100%。要全库请让后端加 offset 分页或直接连 D1。
 */

import fs from 'node:fs';
import path from 'node:path';

const CATS = ['science', 'history', 'geography', 'sports', 'movies', 'tech', 'culture', 'general', 'games', 'music', 'nature', 'arts'];
const ALL_LANGS = ['en', 'zh', 'ja', 'es', 'fr', 'de'];
const DIFFS = new Set(['easy', 'medium', 'hard']);

const argv = process.argv.slice(2);
function arg(name, dflt) {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
}
const flag = (name) => argv.includes('--' + name);

const BASE = arg('base', 'https://www.memoryduel.com').replace(/\/$/, '');
const LANGS = arg('langs', ALL_LANGS.join(',')).split(',').map((s) => s.trim()).filter(Boolean);
const CATS_SEL = arg('cat', CATS.join(',')).split(',').map((s) => s.trim()).filter(Boolean);
const COUNT = Number(arg('count', '100'));
const OUT = arg('out', '');
const STRICT = flag('strict');

const norm = (s) => String(s == null ? '' : s).replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
const key = (s) => norm(s).toLowerCase().replace(/[.!?。！？]+$/g, '');

async function fetchBundle(cat, lang) {
  const url = `${BASE}/api/md/quiz/bundle?category=${encodeURIComponent(cat)}&lang=${encodeURIComponent(lang)}&count=${COUNT}`;
  let lastErr = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 20000);
      const r = await fetch(url, { signal: ctrl.signal, headers: { 'accept': 'application/json' } });
      clearTimeout(t);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      if (!j || !j.ok || !j.data) throw new Error('bad payload');
      return j.data.questions || [];
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 400 * attempt));
    }
  }
  throw new Error(`fetch ${cat}/${lang} failed: ${lastErr && lastErr.message}`);
}

/* ── A 结构层 ─────────────────────────────────────────────── */
function structuralIssues(q, label) {
  const out = [];
  const text = norm(q.q);
  if (text.length < 4) out.push({ code: 'Q_EMPTY', msg: `题干过短: "${text}"` });
  if (!Array.isArray(q.options)) {
    out.push({ code: 'OPT_NOT_ARRAY', msg: 'options 不是数组' });
    return out;
  }
  if (q.options.length < 2 || q.options.length > 6) out.push({ code: 'OPT_COUNT', msg: `选项数 ${q.options.length}` });
  const opts = q.options.map(norm);
  opts.forEach((o, i) => { if (!o) out.push({ code: 'OPT_EMPTY', msg: `第 ${i} 个选项为空` }); });
  const seen = new Map();
  opts.forEach((o, i) => {
    const k = key(o);
    if (!k) return;
    if (seen.has(k)) out.push({ code: 'OPT_DUP', msg: `选项重复: #${seen.get(k)} 与 #${i} = "${o}"` });
    else seen.set(k, i);
  });
  const c = q.correct_index;
  if (!Number.isInteger(c) || c < 0 || c >= opts.length) out.push({ code: 'ANS_RANGE', msg: `correct_index=${c} 越界(选项数 ${opts.length})` });
  if (!DIFFS.has(String(q.difficulty))) out.push({ code: 'DIFF_BAD', msg: `difficulty="${q.difficulty}"` });
  if (!norm(q.explain)) out.push({ code: 'EXPLAIN_EMPTY', msg: '解析为空' });
  else if (norm(q.explain).length < 8) out.push({ code: 'EXPLAIN_SHORT', msg: `解析过短: "${norm(q.explain)}"` });
  return out;
}

/* ── B 语义启发层 ─────────────────────────────────────────── */
const ALL_NONE = /^(all of the above|none of the above|all of these|none of these|以上(都|全)对|以上(都|全)不对|以上均可|以上皆非|以上都不是|すべて(が|に)当てはまる|いずれでもない|todos los anteriores|ninguno de los anteriores|toutes les réponses|aucune de ces réponses|alle oben genannten|keine der oben genannten)[.。!]?$/i;

function heuristicWarnings(q, label) {
  const out = [];
  if (!Array.isArray(q.options)) return out;
  const opts = q.options.map(norm);
  if (Number.isInteger(q.correct_index) && q.correct_index >= 0 && q.correct_index < opts.length) {
    const correct = opts[q.correct_index];
    const isAllNone = ALL_NONE.test(correct);
    if (isAllNone) {
      // 「以上都对/都不对」只有在最后一位才是可作答的；否则是坏题（常见于被洗牌过的旧数据）
      if (q.correct_index !== opts.length - 1) {
        out.push({ code: 'ALLNONE_NOT_LAST', msg: `正确答案是"${correct}"但不在最后一位(#${q.correct_index}/${opts.length})` });
      }
    }
  }
  return out;
}

/* ── C 跨语言一致性层 ─────────────────────────────────────── */
function crossLangReport(byLang) {
  const ids = new Map(); // logic_id -> {lang: q}
  for (const lang of Object.keys(byLang)) {
    for (const q of byLang[lang]) {
      if (!q.logic_id) continue;
      if (!ids.has(q.logic_id)) ids.set(q.logic_id, {});
      ids.get(q.logic_id)[lang] = q;
    }
  }
  const missing = [];
  const optCountDiff = [];
  const posDiff = [];
  let shared = 0;
  const sharedLangs = LANGS.length;
  for (const [id, m] of ids) {
    const present = Object.keys(m);
    if (present.length >= sharedLangs) shared++;
    else if (present.length >= 2) missing.push({ logic_id: id, have: present, miss: LANGS.filter((l) => !present.includes(l)) });
    if (present.length < 2) continue;
    const counts = new Set(present.map((l) => m[l].options.length));
    if (counts.size > 1) optCountDiff.push({ logic_id: id, counts: Object.fromEntries(present.map((l) => [l, m[l].options.length])) });
    const en = m.en;
    if (en) {
      const diffs = present.filter((l) => l !== 'en' && m[l].correct_index !== en.correct_index);
      if (diffs.length) posDiff.push({
        logic_id: id,
        cat: en.cat,
        q_en: norm(en.q),
        en_answer: norm(en.options[en.correct_index]),
        by_lang: Object.fromEntries(present.map((l) => [l, {
          idx: m[l].correct_index,
          answer: norm(m[l].options[m[l].correct_index]),
          q: norm(m[l].q),
        }])),
      });
    }
  }
  return { totalIds: ids.size, sharedAllLangs: shared, missing, optCountDiff, posDiff };
}

/* ── 主流程 ───────────────────────────────────────────────── */
const byLang = {};
const allIssues = [];
let fetched = 0;
for (const lang of LANGS) {
  byLang[lang] = [];
  const tasks = CATS_SEL.map(async (cat) => {
    const qs = await fetchBundle(cat, lang);
    return { cat, qs };
  });
  // 控制并发：4 个一组，避免把 worker 打急
  for (let i = 0; i < tasks.length; i += 4) {
    const chunk = await Promise.all(tasks.slice(i, i + 4));
    for (const { cat, qs } of chunk) {
      for (const q of qs) {
        const label = `${lang}/${cat}/${q.qid || q.id}`;
        byLang[lang].push(q);
        fetched++;
        for (const it of structuralIssues(q, label)) allIssues.push({ level: 'error', layer: 'A-structure', lang, cat, id: q.qid || q.id, logic_id: q.logic_id, ...it, q: norm(q.q), options: q.options, correct_index: q.correct_index });
        for (const it of heuristicWarnings(q, label)) allIssues.push({ level: 'warn', layer: 'B-semantic', lang, cat, id: q.qid || q.id, logic_id: q.logic_id, ...it, q: norm(q.q), options: q.options, correct_index: q.correct_index });
      }
    }
  }
  process.stderr.write(`[fetch] ${lang}: ${byLang[lang].length} questions\n`);
}

/* B 层：同语言同题干、不同正确答案 */
for (const lang of LANGS) {
  const m = new Map();
  for (const q of byLang[lang]) {
    if (!Array.isArray(q.options) || !Number.isInteger(q.correct_index) || !q.options[q.correct_index]) continue;
    const k = key(q.q);
    if (!k || k.length < 6) continue;
    const ans = key(q.options[q.correct_index]);
    if (!m.has(k)) m.set(k, new Map());
    const ansMap = m.get(k);
    if (!ansMap.has(ans)) ansMap.set(ans, q);
  }
  for (const [k, ansMap] of m) {
    if (ansMap.size > 1) {
      const arr = [...ansMap.values()];
      allIssues.push({
        level: 'warn', layer: 'B-semantic', lang, cat: arr.map((x) => x.cat).join('+'),
        logic_id: arr.map((x) => x.logic_id).join(' | '),
        code: 'DUP_Q_DIFF_ANS',
        msg: `同题干出现 ${ansMap.size} 个不同答案`,
        q: norm(arr[0].q),
        variants: arr.map((x) => ({ id: x.qid || x.id, cat: x.cat, answer: norm(x.options[x.correct_index]), options: x.options.map(norm), correct_index: x.correct_index })),
      });
    }
  }
}

const cross = LANGS.length >= 2 ? crossLangReport(byLang) : null;

/* ── 汇总输出 ─────────────────────────────────────────────── */
const errors = allIssues.filter((x) => x.level === 'error');
const warns = allIssues.filter((x) => x.level === 'warn');
const byCode = {};
for (const it of allIssues) byCode[it.code] = (byCode[it.code] || 0) + 1;

console.log('== 题库巡检 ==');
console.log(`base=${BASE} langs=${LANGS.join(',')} cats=${CATS_SEL.length} fetched=${fetched}`);
console.log(`A 结构硬错: ${errors.length}   B 语义软警: ${warns.length}`);
console.table(Object.entries(byCode).map(([code, n]) => ({ code, n })));
if (cross) {
  console.log(`C 跨语言: logic_id ${cross.totalIds} 个, 六语齐全 ${cross.sharedAllLangs} 个, 缺语 ${cross.missing.length}, 选项数不一致 ${cross.optCountDiff.length}, 答案位与英文不一致 ${cross.posDiff.length}`);
}

const byLayer = (layer) => allIssues.filter((x) => x.layer === layer);
for (const [title, arr] of [
  ['A 结构硬错（前 40）', byLayer('A-structure').slice(0, 40)],
  ['B 语义软警（前 40）', byLayer('B-semantic').slice(0, 40)],
]) {
  if (!arr.length) continue;
  console.log(`\n-- ${title} --`);
  for (const it of arr) console.log(`[${it.lang}/${it.cat}] ${it.code}: ${it.msg}\n    Q: ${it.q}\n    id: ${it.id} logic: ${it.logic_id}`);
}
if (cross && cross.posDiff.length) {
  console.log(`\n-- C 答案位跨语言不一致（前 25 条，候选复核，不等于错） --`);
  for (const p of cross.posDiff.slice(0, 25)) {
    console.log(`[${p.cat}] ${p.logic_id}\n    EN: ${p.q_en} → ${p.en_answer}`);
    for (const [l, v] of Object.entries(p.by_lang)) console.log(`    ${l}: ${v.q} → ${v.answer}`);
  }
}

if (OUT) {
  const report = {
    generatedAt: new Date().toISOString(),
    base: BASE, langs: LANGS, cats: CATS_SEL, fetched,
    counts: { errors: errors.length, warns: warns.length, byCode },
    cross: cross && {
      totalIds: cross.totalIds,
      sharedAllLangs: cross.sharedAllLangs,
      missing: cross.missing.slice(0, 500),
      missingCount: cross.missing.length,
      optCountDiff: cross.optCountDiff.slice(0, 500),
      optCountDiffCount: cross.optCountDiff.length,
      posDiffCount: cross.posDiff.length,
      posDiff: cross.posDiff.slice(0, 200),
    },
    issues: allIssues,
  };
  fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(report, null, 1));
  console.log(`\n报告写入 ${OUT}`);
}

if (STRICT && errors.length > 0) process.exit(1);
