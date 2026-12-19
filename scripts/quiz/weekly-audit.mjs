#!/usr/bin/env node
/**
 * weekly-audit.mjs — 题库每周自动巡检（只读，不改库）
 * ─────────────────────────────────────────────────────────────
 * 一次跑完三步并出 Markdown 周报：
 *   1. snapshot  D1 全库快照（396k 行，只读）
 *   2. accuracy  离线结构/语义/跨语言巡检
 *   3. live      线上 /api/md/quiz/bundle 抽检（用户真实看到的样子）
 * 与上周结果对比（存于 state/latest.json），并保留最近 N 期周报。
 *
 * 运行（容器内，凭据从 /run/secrets/.env 来）：
 *   set -a; . /run/secrets/.env; set +a
 *   node scripts/quiz/weekly-audit.mjs                 # 默认 state=/workspace/_HANDOFF/audit/qbank
 *   node scripts/quiz/weekly-audit.mjs --keep 12 --skip-live
 *
 * 退出码：0 正常（有硬错也算正常，周报里列出）；2 快照/巡检步骤失败。
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const argv = process.argv.slice(2);
function arg(n, d) { const i = argv.indexOf('--' + n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; }
const flag = (n) => argv.includes('--' + n);

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const STATE = arg('state', '/workspace/_HANDOFF/audit/qbank');
const WORK = arg('work', '/tmp/md-weekly-audit');
const KEEP = Number(arg('keep', '8'));
const SKIP_LIVE = flag('skip-live');

const now = new Date();
// 用上海日期做周报文件名（容器时区可能是 UTC）
const dateKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
const stamp = `${dateKey}`;

fs.mkdirSync(STATE, { recursive: true });
fs.mkdirSync(WORK, { recursive: true });

function run(label, args, timeoutMs) {
  const t0 = Date.now();
  process.stderr.write(`\n[${label}] node ${args.join(' ')}\n`);
  const r = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 });
  const sec = ((Date.now() - t0) / 1000).toFixed(1);
  if (r.status !== 0) {
    process.stderr.write(`[${label}] FAILED (${sec}s)\n${(r.stderr || '').slice(-800)}\n${(r.stdout || '').slice(-800)}\n`);
    return { ok: false, sec, err: (r.stderr || r.stdout || '').slice(-600) };
  }
  process.stderr.write(`[${label}] ok (${sec}s)\n`);
  return { ok: true, sec, out: r.stdout || '' };
}

/* 1) 快照 */
const snap = path.join(WORK, 'snapshot.jsonl');
const step1 = run('snapshot', ['scripts/quiz/snapshot-qbank.mjs', '--out', snap], 20 * 60 * 1000);
if (!step1.ok) {
  console.error('快照失败，周巡检中止：' + step1.err);
  process.exit(2);
}

/* 2) 离线巡检 */
const accPath = path.join(STATE, `accuracy-${stamp}.json`);
const step2 = run('accuracy', ['--max-old-space-size=2560', 'scripts/quiz/audit-accuracy.mjs', '--in', snap, '--out', accPath], 10 * 60 * 1000);
try { fs.rmSync(snap, { force: true }); } catch {}
if (!step2.ok) {
  console.error('离线巡检失败：' + step2.err);
  process.exit(2);
}
const acc = JSON.parse(fs.readFileSync(accPath, 'utf8'));

/* 3) 线上抽检（可选，失败不影响周报主体） */
let live = null;
if (!SKIP_LIVE) {
  const livePath = path.join(STATE, `live-${stamp}.json`);
  const r = run('live', ['scripts/quiz/audit-qbank.mjs', '--out', livePath], 8 * 60 * 1000);
  if (r.ok && fs.existsSync(livePath)) {
    try {
      const j = JSON.parse(fs.readFileSync(livePath, 'utf8'));
      live = { fetched: j.fetched, counts: j.counts, cross: j.cross && { posDiffCount: j.cross.posDiffCount, totalIds: j.cross.totalIds, sharedAllLangs: j.cross.sharedAllLangs } };
    } catch { live = { error: '报告解析失败' }; }
  } else {
    live = { error: r.err || '运行失败' };
  }
}

/* 汇总 */
const summary = {
  date: dateKey,
  generatedAt: new Date().toISOString(),
  rows: acc.stats.rows,
  byLang: acc.stats.byLang,
  sure: acc.counts.sure,
  suspect: acc.counts.suspect,
  byCode: acc.counts.byCode,
  cross: acc.cross,
  live,
};

const prevPath = path.join(STATE, 'latest.json');
let prev = null;
if (fs.existsSync(prevPath)) {
  try {
    const p = JSON.parse(fs.readFileSync(prevPath, 'utf8'));
    if (p.date !== dateKey) prev = p;
  } catch {}
}

const fmtDelta = (cur, old) => {
  if (old == null || typeof old !== 'number' || typeof cur !== 'number') return '';
  const d = cur - old;
  return d === 0 ? '（持平）' : `（${d > 0 ? '+' : ''}${d}）`;
};
const codes = [...new Set([...Object.keys(summary.byCode || {}), ...Object.keys(prev?.byCode || {})])].sort();

const samples = (code, n = 3) => (acc.issues || []).filter((i) => i.code === code).slice(0, n);
const esc = (s) => String(s == null ? '' : s).replace(/\|/g, '\\|').replace(/\n/g, ' ');

const lines = [];
lines.push(`# 题库周巡检 · ${dateKey}`);
lines.push('');
lines.push(`生成时间：${summary.generatedAt}（Asia/Shanghai 日期） · 数据源：D1 \`MD_MAIN.questions\`（status=verified 全量快照）`);
if (prev) lines.push(`对比基线：${prev.date}（上周巡检）`);
lines.push('');
lines.push('## 1. 硬错与软警');
lines.push('');
lines.push('| 检查层 | 本周 | 上周 | 变化 |');
lines.push('|---|---:|---:|---|');
lines.push(`| 在库题行数（六语 verified） | ${summary.rows} | ${prev ? prev.rows : '—'} | ${fmtDelta(summary.rows, prev?.rows)} |`);
lines.push(`| A 结构硬错（SURE） | ${summary.sure} | ${prev ? prev.sure : '—'} | ${fmtDelta(summary.sure, prev?.sure)} |`);
lines.push(`| B/C 语义软警（SUSPECT） | ${summary.suspect} | ${prev ? prev.suspect : '—'} | ${fmtDelta(summary.suspect, prev?.suspect)} |`);
lines.push('');
lines.push('| 类型代码 | 含义 | 本周 | 上周 | 变化 |');
lines.push('|---|---|---:|---:|---|');
const CODE_DESC = {
  OPT_DUP: '选项重复（同题两个相同选项）',
  ALLNONE_OPTION: '含「以上都对/都不对」类选项（前端整体洗牌会失效）',
  EXPLAIN_EMPTY: '解析为空',
  Q_SHORT: '题干过短',
  ANS_RANGE: '正确下标越界',
  DIFF_BAD: '难度非法',
  ALLNONE_NOT_LAST: '以上都对不在末位',
  DUP_Q_DIFF_ANS: '同题干不同答案（含格式差异，需人工看）',
};
for (const c of codes) {
  lines.push(`| \`${c}\` | ${CODE_DESC[c] || ''} | ${summary.byCode?.[c] ?? 0} | ${prev?.byCode?.[c] ?? '—'} | ${fmtDelta(summary.byCode?.[c] ?? 0, prev?.byCode?.[c])} |`);
}
lines.push('');
lines.push('## 2. 跨语言一致性（按 logic_id 对齐）');
lines.push('');
lines.push('| 指标 | 本周 | 上周 | 变化 |');
lines.push('|---|---:|---:|---|');
lines.push(`| logic_id 总数 | ${summary.cross.logicTotal} | ${prev ? prev.cross.logicTotal : '—'} | ${fmtDelta(summary.cross.logicTotal, prev?.cross.logicTotal)} |`);
lines.push(`| ≥2 语共享 | ${summary.cross.logicShared} | ${prev ? prev.cross.logicShared : '—'} | ${fmtDelta(summary.cross.logicShared, prev?.cross.logicShared)} |`);
lines.push(`| 选项数不一致 | ${summary.cross.optCountDiffCount} | ${prev ? prev.cross.optCountDiffCount : '—'} | ${fmtDelta(summary.cross.optCountDiffCount, prev?.cross.optCountDiffCount)} |`);
lines.push(`| 答案位与英文不同 | ${summary.cross.posDiffCount} | ${prev ? prev.cross.posDiffCount : '—'} | ${fmtDelta(summary.cross.posDiffCount, prev?.cross.posDiffCount)} |`);
lines.push(`| 正确选项中的数字不一致 | ${summary.cross.numDiffCount} | ${prev ? prev.cross.numDiffCount : '—'} | ${fmtDelta(summary.cross.numDiffCount, prev?.cross.numDiffCount)} |`);
lines.push('');
lines.push('## 3. 线上抽检（/api/md/quiz/bundle，每分类前 100）');
lines.push('');
if (live && !live.error) {
  lines.push(`抓取 ${live.fetched} 题；结构硬错 ${live.counts.errors}、语义软警 ${live.counts.warns}；跨语言答案位差异 ${live.cross?.posDiffCount ?? '—'}/${live.cross?.totalIds ?? '—'}`);
  const pairs = Object.entries(live.counts.byCode || {});
  if (pairs.length) lines.push('类型分布：' + pairs.map(([k, v]) => `\`${k}\` ${v}`).join('，'));
} else {
  lines.push(`⚠️ 线上抽检失败：${live ? live.error : '未运行'}`);
}
lines.push('');
lines.push('> 线上抽检走 `/api/md/quiz/bundle` 的 KV 缓存（`bx_kv_*`）：库内下线/修复要等缓存刷新后才会在抽检里消失，抽检数字滞后于第 1 节的全库快照。');
lines.push('');
lines.push('## 4. 本周样本（每类最多 3 条）');
lines.push('');
const sampleCodes = (acc.issues || []).length ? [...new Set(acc.issues.map((i) => i.code))] : [];
if (!sampleCodes.length) {
  lines.push('本周未发现任何结构/语义问题。');
} else {
  for (const code of sampleCodes) {
    lines.push(`### ${code}（${CODE_DESC[code] || ''}）`);
    for (const it of samples(code)) {
      lines.push(`- [${it.lang}/${it.cat}] \`${it.qid}\`：${esc(it.msg)}`);
      if (it.q) lines.push(`  - Q: ${esc(it.q).slice(0, 140)}`);
      if (Array.isArray(it.options) && it.options.length) lines.push(`  - 选项: ${esc(JSON.stringify(it.options)).slice(0, 200)}${it.correct_index != null ? ` 答案#${it.correct_index}` : ''}`);
    }
    lines.push('');
  }
}
lines.push('## 5. 处置建议');
lines.push('');
const NON_BLOCKING = ['EXPLAIN_EMPTY', 'DUP_Q_DIFF_ANS', 'ALLNONE_NOT_LAST'];
const byCodeNow = acc.counts?.byCode || {};
// 需下线处置的：选项重复 / 下标越界 / 难度非法 / 题干过短等不可用题
const mustReject = Object.entries(byCodeNow).filter(([c, n]) => n > 0 && !NON_BLOCKING.includes(c));
const contentGaps = Object.entries(byCodeNow).filter(([c, n]) => n > 0 && NON_BLOCKING.includes(c));
if (mustReject.length) {
  lines.push(`- 本周发现需下线的不可用题：${mustReject.map(([c, n]) => `\`${c}\` ${n}`).join('，')}。按既有流程先备份受影响行，再 \`status='rejected'\` 或修正答案位/解析。`);
} else {
  lines.push('- 本周无新增不可用题（选项重复 / 下标越界 / 题干异常等），无需下线操作。');
}
if (contentGaps.length) {
  lines.push(`- 非阻塞项（不影响到库可用性）：${contentGaps.map(([c, n]) => `\`${c}\` ${n}`).join('，')}；其中空解析属内容缺口可排期补写，\`DUP_Q_DIFF_ANS\` 需人工判对错。`);
}
lines.push('- 巡检为只读；库内任何变更须先备份受影响行到 WorkBuddy `outputs/`，再执行。');
lines.push('- 跨语言 `posDiff` / `DUP_Q_DIFF_ANS` 属候选清单，需人工判断哪一版是正确答案。');
lines.push(`- 原始明细：\`accuracy-${stamp}.json\`（同目录）`);
lines.push('');

const md = lines.join('\n');
const mdPath = path.join(STATE, `weekly-${stamp}.md`);
fs.writeFileSync(mdPath, md);
fs.writeFileSync(prevPath, JSON.stringify(summary, null, 1));

/* 清理：只保留最近 KEEP 期 */
try {
  for (const prefix of ['weekly-', 'accuracy-', 'live-']) {
    const files = fs.readdirSync(STATE).filter((f) => f.startsWith(prefix)).sort();
    while (files.length > KEEP) {
      const f = files.shift();
      fs.rmSync(path.join(STATE, f), { force: true });
    }
  }
} catch {}

process.stdout.write(md + '\n');
process.stderr.write(`\n周报已写入 ${mdPath}（state=${STATE}）\n`);
