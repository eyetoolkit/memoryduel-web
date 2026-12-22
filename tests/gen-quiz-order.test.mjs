/* P0-4：精选题库页生成顺序固化守卫
   遗留坑：gen-money-pages 重跑会把英文精选页 hreflang 重置成 en+x-default，
   必须紧接着跑 gen-quiz-locales 回填。本测试锁定组合脚本的顺序契约，防止回归。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const ALL = read('scripts/quiz/gen-quiz-all.mjs');
const MONEY = read('scripts/quiz/gen-money-pages.mjs');
const LOCALES = read('scripts/quiz/gen-quiz-locales.mjs');
const PKG = JSON.parse(read('package.json'));

test('P0-4 组合脚本存在：money 调用必须在 locales 之前', () => {
  const iMoney = ALL.indexOf('gen-money-pages.mjs\'');
  const iLocales = ALL.indexOf('gen-quiz-locales.mjs\'');
  assert.ok(iMoney > 0, '应调用 gen-money-pages.mjs');
  assert.ok(iLocales > 0, '应调用 gen-quiz-locales.mjs');
  assert.ok(iMoney < iLocales, 'money 必须在 locales 之前（否则 hreflang 不被回填）');
});

test('P0-4 组合脚本失败即中止（&& 语义）', () => {
  assert.match(ALL, /if \(r\.status !== 0\)/, '子脚本非零退出必须中止');
  assert.match(ALL, /process\.exit\(r\.status/, '应以子脚本退出码退出');
});

test('P0-4 两个子脚本保留 hreflang 顺序陷阱注释', () => {
  assert.match(MONEY, /hreflang/, 'money 脚本应提及 hreflang 影响');
  assert.match(LOCALES, /先跑 gen-money-pages/, 'locales 脚本应说明须在 money 之后');
  assert.match(LOCALES, /重置为 en.*x-default/, 'locales 脚本应保留重置陷阱说明');
});

test('P0-4 npm 脚本 gen:quiz:all 存在且指向组合脚本', () => {
  assert.equal(PKG.scripts['gen:quiz:all'], 'node scripts/quiz/gen-quiz-all.mjs');
});

test('P0-4 build 链不直接调用这两个手动生成器（避免误加导致产物漂移）', () => {
  const build = PKG.scripts.build;
  assert.ok(!build.includes('gen-money-pages'), 'build 不应含 gen-money-pages');
  assert.ok(!build.includes('gen-quiz-locales'), 'build 不应含 gen-quiz-locales');
});

test('P0-4 dry-run 实际输出顺序为 money → locales 且参数透传', () => {
  const r = spawnSync(process.execPath,
    [path.join(ROOT, 'scripts/quiz/gen-quiz-all.mjs'), '--dry-run', '--corpus', '/tmp/c.json', '--date', '2026-12-22'],
    { cwd: ROOT, encoding: 'utf8' });
  assert.equal(r.status, 0, 'dry-run 应成功退出');
  const out = r.stdout;
  const iMoney = out.indexOf('gen-money-pages.mjs');
  const iLocales = out.indexOf('gen-quiz-locales.mjs');
  assert.ok(iMoney > 0 && iLocales > iMoney, '输出顺序应为 money → locales');
  assert.match(out, /--corpus \/tmp\/c\.json/, 'corpus 参数应透传给 money');
  assert.match(out, /--date 2026-12-22/, 'date 参数应透传给 locales');
  assert.match(out, /hreflang 已回填/, '应输出完成提示');
});
