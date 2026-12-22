/**
 * 题目准确性守门（16 个精选测验 × 6 语言）
 * ─────────────────────────────────────────────────────────────
 * 检什么：
 *   1. 结构：每题 4 个非空选项、正确答案下标合法、解析非空、选项不重复
 *   2. 跨语言一致：同一题在 en/de/es/fr/zh/ja 的题量、选项数、correct_index 必须一致
 *      （翻译只翻文字，不许悄悄改答案位——这是历史真实出过的错法）
 *   3. 数据源与产物同源：data/quiz-l10n/<lang>/<slug>.json 的 items 与线上 HTML 的
 *      #qz-data 数量和答案位一致；data/quiz-money/<slug>.json 的 picks 数量与题量一致
 *
 * 这些是「数据层静态校验」，不需要浏览器、不联网；全库 D1 巡检另见
 * scripts/quiz/snapshot-qbank.mjs + scripts/quiz/audit-accuracy.mjs。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const p = (...s) => path.join(root, ...s);
const read = (f) => fs.readFileSync(p(f), 'utf8');

const SLUGS = ['capitals', 'christmas', 'countries', 'disney', 'flags', 'food', 'harry-potter', 'human-body', 'marvel', 'movies', 'music', 'periodic-table', 'pokemon', 'sports', 'star-wars', 'us-presidents', 'us-states', 'world-war'];
const LANGS = ['de', 'es', 'fr', 'zh', 'ja'];
const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const okey = (s) => norm(s).toLowerCase().replace(/[.!?。！？]+$/g, '');

function qzData(file) {
  const m = read(file).match(/<script type="application\/json" id="qz-data">([\s\S]*?)<\/script>/);
  assert.ok(m, `${file}: 缺少 #qz-data`);
  return JSON.parse(m[1]);
}

for (const slug of SLUGS) {
  const en = qzData(`public/quiz/${slug}/index.html`);
  const enN = en.q.length;
  assert.ok(enN >= 10, `en/${slug}: 题量过少 ${enN}`);

  // 数据源：手写题（manual）+ 生成的挑选题（picks）之和 = 线上题量
  const money = JSON.parse(read(`data/quiz-money/${slug}.json`));
  const manual = Array.isArray(money.manual) ? money.manual : [];
  const picks = Array.isArray(money.picks) ? money.picks : [];
  assert.equal(manual.length + picks.length, enN, `data/quiz-money/${slug}.json: manual(${manual.length})+picks(${picks.length}) 与题量(${enN}) 不一致`);
  assert.equal(new Set(picks).size, picks.length, `data/quiz-money/${slug}.json: picks 有重复 id`);

  const checkItems = (items, label, expectLen = null) => {
    if (expectLen != null) assert.equal(items.length, expectLen, `${label}: 题量与英文(${expectLen})不一致`);
    items.forEach((it, i) => {
      const opts = it.o || it[1];
      const c = it.c ?? it[2];
      assert.ok(Array.isArray(opts) && opts.length === 4, `${label} #${i}: 选项数应为 4，实际 ${opts && opts.length}`);
      assert.ok(opts.every((o) => norm(o).length > 0), `${label} #${i}: 存在空选项`);
      const ks = opts.map(okey);
      assert.equal(new Set(ks).size, 4, `${label} #${i}: 选项重复 ${JSON.stringify(opts)}`);
      assert.ok(Number.isInteger(c) && c >= 0 && c < 4, `${label} #${i}: correct_index=${c} 非法`);
      const ex = it.e ?? it[3];
      assert.ok(norm(ex).length >= 8, `${label} #${i}: 解析过短`);
    });
  };
  if (manual.length) checkItems(manual.map(([q, o, c, e]) => ({ q, o, c, e })), `data/quiz-money/${slug}.json manual`);
  checkItems(en.q.map(([q, o, c, e]) => ({ q, o, c, e })), `en/${slug}`, enN);

  for (const lang of LANGS) {
    const file = `public/${lang}/quiz/${slug}/index.html`;
    const loc = qzData(file);
    checkItems(loc.q.map(([q, o, c, e]) => ({ q, o, c, e })), `${lang}/${slug}`, enN);
    // 跨语言答案位一致
    for (let i = 0; i < enN; i++) {
      assert.equal(loc.q[i][2], en.q[i][2], `${lang}/${slug} #${i}: correct_index 与英文不一致（${loc.q[i][2]} vs ${en.q[i][2]}）\n  EN: ${en.q[i][0]} → ${en.q[i][1][en.q[i][2]]}\n  ${lang}: ${loc.q[i][0]} → ${loc.q[i][1][loc.q[i][2]]}`);
      assert.equal(loc.q[i][1].length, en.q[i][1].length, `${lang}/${slug} #${i}: 选项数不一致`);
    }
    // 数据源 items 与产物一致
    const srcFile = `data/quiz-l10n/${lang}/${slug}.json`;
    const src = JSON.parse(read(srcFile));
    assert.ok(Array.isArray(src.items), `${srcFile}: 缺 items`);
    checkItems(src.items, srcFile, enN);
    for (let i = 0; i < enN; i++) {
      assert.equal(src.items[i].c, en.q[i][2], `${srcFile} #${i}: items.c 与英文答案位不一致`);
      assert.equal(norm(src.items[i].q), norm(loc.q[i][0]), `${srcFile} #${i}: items.q 与页面题干不一致`);
    }
  }
}

/* 中文题干不能与英文题干完全相同（未翻译的漏网） */
for (const slug of SLUGS) {
  const en = qzData(`public/quiz/${slug}/index.html`);
  const zh = qzData(`public/zh/quiz/${slug}/index.html`);
  const same = en.q.filter((it, i) => norm(it[0]) === norm(zh.q[i][0])).length;
  assert.equal(same, 0, `zh/${slug}: 有 ${same} 道题干未翻译（与英文完全相同）`);
}
