#!/usr/bin/env node
/**
 * audit-accuracy.mjs — 题库离线准确性巡检（读快照，不连库、不改数据）
 * ─────────────────────────────────────────────────────────────────────
 * 输入：snapshot-qbank.mjs 产出的 JSONL（每行一题）
 * 检查：
 *   A 结构硬错（SURE）：选项 JSON 坏 / 选项数异常 / 空选项 / 选项重复 /
 *                      correct_index 越界 / 题干过短 / 解析缺失 / 难度非法
 *   B 语义软警（SUSPECT）：「以上都对/都不对」不在末位 / 解析过短
 *   C 同语言冲突：同题干不同答案 / 同 logic_id 不同答案位
 *   D 跨语言一致性：某语缺题（仅统计）/ 选项数不一致 / 答案位与英文不一致
 *
 * 用法：
 *   node scripts/quiz/audit-accuracy.mjs --in /tmp/qbank-snapshot.jsonl \
 *        --out /tmp/qbank-accuracy.json [--strict]
 *   --strict: 有 A 类硬错时退出码 1（接 CI/定时巡检用）
 */

import fs from 'node:fs';
import readline from 'node:readline';

const argv = process.argv.slice(2);
function arg(n, d) { const i = argv.indexOf('--' + n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; }
const IN = arg('in', '/tmp/qbank-snapshot.jsonl');
const OUT = arg('out', '/tmp/qbank-accuracy.json');
const STRICT = argv.includes('--strict');

const norm = (s) => String(s == null ? '' : s).replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
const qkey = (s) => norm(s).toLowerCase().replace(/\s+/g, ' ').replace(/[.!?。！？]+$/g, '');
const okey = (s) => norm(s).toLowerCase().replace(/\s+/g, ' ').replace(/[.!?。！？]+$/g, '');
const NUMWORD = { one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', eleven: '11', twelve: '12', zero: '0', none: '0' };
/** 答案文本归一：去选项字母前缀 / 冠词 / 常见类别后缀 / 数词，用于判定「同题干是否真的给了不同答案」 */
const ansKey = (s) => {
  let t = okey(s);
  t = t.replace(/^[a-d][\s).:：、]+/i, '');
  t = t.replace(/^(the|a|an)\s+/, '');
  t = t.replace(/\b(river|ocean|sea|desert|mountains?|city|island|islands|republic|kingdom|state|province|country)\b$/g, '').trim();
  t = t.replace(/\b(\d+)\b/g, '$1');
  const num = t.match(/^(\d+)/);
  if (num) return 'n:' + num[1];
  for (const [w, d] of Object.entries(NUMWORD)) {
    if (new RegExp('^' + w + '\\b').test(t)) return 'n:' + d;
  }
  return t.replace(/\s+/g, ' ').trim();
};

const ALL_NONE = /^(all|none|all of the above|none of the above|all of these|none of these|以上(都|全)对|以上(都|全)不对|以上(均|皆)可|以上(皆|都)非|以上(都|全)不是|すべて(が|に)当てはまる|いずれも(正しくない|該当しない|誤り)|todos los anteriores|ninguna de las anteriores|ninguno de los anteriores|toutes les réponses( ci-dessus)?|aucune de ces réponses|aucune des réponses|alle oben genannten|keine der oben genannten|keine dieser antworten)[.。!]?$/i;

const issues = [];
const stats = { rows: 0, byLang: {}, byCat: {}, parseErrors: 0, malformedOptions: 0 };
const perLang = new Map();  // lang -> Map(qkey -> [{ans, row}])
const byLogic = new Map();  // logic_id -> {lang: row}
const idSeen = new Map();   // logic_id -> {langs:Set, qs:Set}

const rl = readline.createInterface({ input: fs.createReadStream(IN, 'utf8'), crlfDelay: Infinity });
for await (const line of rl) {
  if (!line.trim()) continue;
  const r = JSON.parse(line);
  stats.rows++;
  stats.byLang[r.lang] = (stats.byLang[r.lang] || 0) + 1;
  stats.byCat[r.cat] = (stats.byCat[r.cat] || 0) + 1;

  let opts = null;
  try { opts = JSON.parse(r.options_json); } catch { stats.parseErrors++; }
  if (!Array.isArray(opts)) { stats.malformedOptions++; opts = []; }
  const o = opts.map(norm);

  const push = (code, level, msg, extra = {}) => issues.push({ code, level, ...extra, lang: r.lang, cat: r.cat, qid: r.qid, logic_id: r.logic_id, q: norm(r.q), options: o, correct_index: r.correct_index, answer: o[r.correct_index] || null, msg });

  /* ── A 结构硬错 ── */
  if (o.length < 2 || o.length > 6) push('OPT_COUNT', 'SURE', `选项数 ${o.length}`);
  if (o.some((x) => !x)) push('OPT_EMPTY', 'SURE', '存在空选项');
  const seen = new Map();
  o.forEach((x, i) => {
    const k = okey(x);
    if (!k) return;
    if (seen.has(k)) push('OPT_DUP', 'SURE', `选项重复 #${seen.get(k)} 与 #${i}：${x}`, { dup_index: i, dup_of: seen.get(k) });
    else seen.set(k, i);
  });
  if (!Number.isInteger(r.correct_index) || r.correct_index < 0 || r.correct_index >= o.length) push('ANS_RANGE', 'SURE', `correct_index=${r.correct_index} 越界（${o.length} 选项）`);
  const qLen = norm(r.q).length;
  const minQ = /[\u3040-\u30ff\u4e00-\u9fff]/.test(r.q) ? 4 : 10;
  if (qLen < minQ) push('Q_SHORT', 'SURE', `题干过短：${norm(r.q)}`);
  if (!r.explain_len) push('EXPLAIN_EMPTY', 'SURE', '解析为空');
  else if (r.explain_len < 8) push('EXPLAIN_SHORT', 'SUSPECT', `解析过短（${r.explain_len} 字符）`);
  if (!['easy', 'medium', 'hard'].includes(r.difficulty)) push('DIFF_BAD', 'SURE', `difficulty=${r.difficulty}`);

  /* ── B 语义软警 ── */
  if (r.correct_index >= 0 && r.correct_index < o.length && ALL_NONE.test(o[r.correct_index]) && r.correct_index !== o.length - 1) {
    push('ALLNONE_NOT_LAST', 'SUSPECT', `正确答案「${o[r.correct_index]}」不在末位（#${r.correct_index}/${o.length}）`, { misplaced: true });
  }
  // 渲染层会把四个选项整体洗牌：只要存在「以上都对/都不对」类选项，题就可能在随机顺序下变得不成立
  if (o.some((x) => ALL_NONE.test(x))) {
    push('ALLNONE_OPTION', 'SURE', `含「以上都对/都不对」类选项，洗牌后会失效`, { idx: o.findIndex((x) => ALL_NONE.test(x)) });
  }

  /* ── C 同语言冲突准备 ── */
  if (!perLang.has(r.lang)) perLang.set(r.lang, new Map());
  const m = perLang.get(r.lang);
  const k = qkey(r.q);
  if (k.length >= 8 && o[r.correct_index]) {
    if (!m.has(k)) m.set(k, new Map());
    const am = m.get(k);
    const ak = ansKey(o[r.correct_index]);
    if (!am.has(ak)) am.set(ak, r);
  }

  /* ── D 跨语言准备 ── */
  if (r.logic_id) {
    if (!byLogic.has(r.logic_id)) byLogic.set(r.logic_id, {});
    const slot = byLogic.get(r.logic_id);
    if (!slot[r.lang]) slot[r.lang] = r;
    if (!idSeen.has(r.logic_id)) idSeen.set(r.logic_id, { langs: new Set(), qs: new Set() });
    idSeen.get(r.logic_id).langs.add(r.lang);
    idSeen.get(r.logic_id).qs.add(qkey(r.q));
  }
}

/* C1 同语言同题干不同答案 */
for (const [lang, m] of perLang) {
  for (const [k, am] of m) {
    if (am.size > 1) {
      const arr = [...am.values()];
      issues.push({
        code: 'DUP_Q_DIFF_ANS', level: 'SUSPECT', lang, cat: [...new Set(arr.map((x) => x.cat))].join('+'),
        qid: arr.map((x) => x.qid).join(' | '), logic_id: arr.map((x) => x.logic_id).join(' | '),
        q: arr[0].q, msg: `同题干 ${am.size} 个不同答案`,
        variants: arr.map((x) => ({ qid: x.qid, cat: x.cat, correct_index: x.correct_index, answer: JSON.parse(x.options_json)[x.correct_index], options: JSON.parse(x.options_json) })),
      });
    }
  }
}

/* D 跨语言一致性 */
let logicTotal = 0, logicShared = 0;
const posDiff = [], optCountDiff = [], multiQ = [], numDiff = [];
for (const [lid, slot] of byLogic) {
  logicTotal++;
  const langs = Object.keys(slot);
  if (langs.length < 2) continue;
  logicShared++;
  const counts = new Set(langs.map((l) => JSON.parse(slot[l].options_json).length));
  if (counts.size > 1) optCountDiff.push({ logic_id: lid, counts: Object.fromEntries(langs.map((l) => [l, JSON.parse(slot[l].options_json).length])) });
  if (slot.en) {
    // 跨语言数字答案一致性：正确选项里的数字应该一致（数字是跨语言不变的硬事实）
    const enAns = norm(JSON.parse(slot.en.options_json)[slot.en.correct_index] || '');
    const enNums = (enAns.match(/\d+/g) || []).sort().join(',');
    if (enNums) {
      const bad = [];
      for (const l of langs) {
        if (l === 'en') continue;
        const ans = norm(JSON.parse(slot[l].options_json)[slot[l].correct_index] || '');
        const nums = (ans.match(/\d+/g) || []).sort().join(',');
        if (nums !== enNums) bad.push({ lang: l, answer: ans, nums });
      }
      if (bad.length) numDiff.push({ logic_id: lid, cat: slot.en.cat, q_en: slot.en.q, en_answer: enAns, bad });
    }
    const diff = langs.filter((l) => l !== 'en' && slot[l].correct_index !== slot.en.correct_index);
    if (diff.length) {
      posDiff.push({
        logic_id: lid, cat: slot.en.cat, q_en: slot.en.q, ans_en: JSON.parse(slot.en.options_json)[slot.en.correct_index],
        langs: Object.fromEntries(langs.map((l) => [l, {
          index: slot[l].correct_index,
          answer: JSON.parse(slot[l].options_json)[slot[l].correct_index],
          q: slot[l].q,
          is_en: l === 'en',
        }])),
      });
    }
  }
}

/* 汇总 */
const byCode = {};
const byCodeLang = {};
for (const it of issues) {
  byCode[it.code] = (byCode[it.code] || 0) + 1;
  const k = `${it.code}|${it.lang}`;
  byCodeLang[k] = (byCodeLang[k] || 0) + 1;
}
const sure = issues.filter((x) => x.level === 'SURE');
const suspect = issues.filter((x) => x.level === 'SUSPECT');

console.log('== 全库准确性巡检 ==');
console.log(`快照 ${stats.rows} 行；语言 ${Object.entries(stats.byLang).map(([k, v]) => `${k}=${v}`).join(' ')}`);
console.log(`A 结构硬错(SURE) ${sure.length}   B 语义软警(SUSPECT) ${suspect.length}`);
console.log('按类型:', JSON.stringify(byCode));
console.log('按类型×语言:', JSON.stringify(byCodeLang));
console.log(`C 跨语言: logic_id ${logicTotal} 个，≥2 语共享 ${logicShared} 个；options 数不一致 ${optCountDiff.length}；答案位差异 ${posDiff.length}；数字答案不一致 ${numDiff.length}`);

const top = (arr, n = 12) => arr.slice(0, n);
for (const [title, arr] of [['A 结构硬错', top(sure)], ['B 语义软警', top(suspect)]]) {
  if (!arr.length) continue;
  console.log(`\n-- ${title}（前 ${arr.length} 条）--`);
  for (const it of arr) console.log(`[${it.lang}/${it.cat}] ${it.code}: ${it.msg}\n    ${it.qid}  Q: ${it.q}  opts=${JSON.stringify(it.options)}  ans#${it.correct_index}`);
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  input: IN,
  stats,
  counts: { sure: sure.length, suspect: suspect.length, byCode, byCodeLang },
  cross: { logicTotal, logicShared, optCountDiffCount: optCountDiff.length, posDiffCount: posDiff.length, numDiffCount: numDiff.length },
  issues,
  crossDetail: { posDiff: posDiff.slice(0, 300), optCountDiff: optCountDiff.slice(0, 300), numDiff: numDiff.slice(0, 300) },
}, null, 1));
console.log(`\n报告写入 ${OUT}`);

if (STRICT && sure.length) process.exit(1);
