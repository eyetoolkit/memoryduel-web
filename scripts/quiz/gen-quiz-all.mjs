#!/usr/bin/env node
/**
 * gen-quiz-all.mjs — 精选题库页生成顺序固化（P0-4，2026-12-22）
 * ────────────────────────────────────────────────────────────────
 * 遗留坑（交接单 2026-12-16）：重跑 gen-money-pages.mjs 会把英文精选页
 * 的 hreflang 重置成 en + x-default，必须**紧接着**再跑 gen-quiz-locales.mjs
 * 才能补回 de/es/fr/zh-CN/ja 互链。顺序靠人记 → 迟早漏。本脚本把顺序固化：
 *
 *     step 1  gen-money-pages.mjs    （英文商业意图页 + 结构化数据）
 *     step 2  gen-quiz-locales.mjs   （六语本地化页 + 回填英文页 hreflang）
 *
 * 任一步非零退出即中止，不执行下一步（&& 语义），避免半成品产物。
 *
 * 用法：
 *   node scripts/quiz/gen-quiz-all.mjs \
 *     --corpus /tmp/quiz-corpus.json --spec data/quiz-money \
 *     --src data/quiz-l10n --out public/quiz \
 *     --langs de,es,fr,zh,ja --date 2026-12-22
 *
 * 参数透传：money 收 --corpus/--spec/--out；locales 收 --src/--langs/--out/--date。
 * 未提供的参数由各子脚本用自己的默认值兜底。
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const argv = process.argv.slice(2);
const DRY_RUN = argv.includes('--dry-run');
function arg(name) {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : null;
}
function pass(names) {
  const out = [];
  for (const n of names) { const v = arg(n); if (v !== null) out.push('--' + n, v); }
  return out;
}
function run(script, params) {
  const rel = `scripts/quiz/${script}`;
  console.log(`\n${DRY_RUN ? '[dry-run] ' : ''}▶ ${rel} ${params.join(' ')}`.trimEnd());
  if (DRY_RUN) { console.log(`✓ ${rel} 完成（dry-run 未实际执行）`); return; }
  const r = spawnSync(process.execPath, [path.join(ROOT, rel), ...params], {
    cwd: ROOT, stdio: 'inherit',
  });
  if (r.status !== 0) {
    console.error(`✗ ${rel} 失败（exit ${r.status}），中止后续步骤`);
    process.exit(r.status ?? 1);
  }
  console.log(`✓ ${rel} 完成`);
}

// ── step 1: 英文精选页（会重置 hreflang）──
run('gen-money-pages.mjs', pass(['corpus', 'spec', 'out']));
// ── step 2: 本地化页 + 回填英文页 hreflang（必须在 step 1 之后）──
run('gen-quiz-locales.mjs', pass(['src', 'langs', 'out', 'date']));

console.log('\n✓ 精选题库页生成链完成：money → locales（hreflang 已回填）');
