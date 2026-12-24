/**
 * W7-2 每日挑战归档页 契约测试
 * ────────────────────────────────────────────────────────────────
 * 覆盖：
 *  1. 不提前泄题硬闸：buildSnapshot 与 generate 双层拦截当天/未来日期
 *  2. 快照与生成幂等（同输入字节一致）
 *  3. 归档页真实题目/答案/解析来自 D1 快照，非编造
 *  4. JSON-LD FAQPage + datePublished + canonical + hreflang + 无成绩诚实空态
 *  5. 独立 sitemap 每条 <loc> 均有对应产物；robots.txt 已声明
 *  6. UI 共享层约束（tokens v3 + ui-kit v1 各 1 次，无旧色）+ /daily/ 归档入口六语
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSnapshot, utcToday } from '../scripts/daily/fetch-daily-archive.mjs';
import { generate } from '../scripts/daily/gen-daily-archive.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const SNAP = JSON.parse(read('data/daily-archive.json'));

function q(correctIndex, qid = 'q1') {
  return { qid, q: `Sample question ${qid}?`, options: ['A', 'B', 'C', 'D'],
    correct_index: correctIndex, explain: `Explanation for ${qid}.`, cat: 'general' };
}

test('W7-2: 不提前泄题硬闸 — buildSnapshot 排除 cutoff 当天及未来', () => {
  const snap = buildSnapshot([
    { date: '2026-12-20', lang: 'en', payload: JSON.stringify([q(1)]) },
    { date: '2026-12-21', lang: 'en', payload: JSON.stringify([q(2)]) },
    { date: '2026-12-22', lang: 'en', payload: JSON.stringify([q(3)]) },
  ], [
    { date: '2026-12-21', name: 'Alice', score: 60, correct: 8, ms: 9000 },
    { date: '2026-12-22', name: 'Bob', score: 70, correct: 9, ms: 8000 },
  ], '2026-12-21');
  assert.deepEqual(snap.days.map((d) => d.date), ['2026-12-20']);
  assert.equal(snap.days.length, 1, 'cutoff 当天 12-21 与未来 12-22 均不得进入快照');
  assert.equal(snap.days[0].top.length, 0, '被拦截日期的成绩也不得进入');
});

test('W7-2: generate 二次硬闸 — 伪造含当天的快照也不会出当天答案页', () => {
  const today = utcToday();
  const forged = {
    cutoff: today,
    days: [
      { date: today, sets: { en: [q(0)] }, top: [] },
      { date: '2026-12-20', sets: { en: [q(1), q(2)], zh: [q(1), q(2)] }, top: [] },
    ],
  };
  const { files, urls } = generate(forged, today);
  assert.equal(files.has(`public/daily/${today}/index.html`), false, '当天页绝不能生成');
  assert.equal(urls.some(([u]) => u.includes(today + '/')), false, '当天 URL 不得进 sitemap');
  assert.equal(files.has('public/daily/2026-12-20/index.html'), true);
  assert.equal(files.has('public/zh/daily/2026-12-20/index.html'), true);
  assert.equal(files.has('public/daily/archive/index.html'), true);
  assert.equal(files.has('public/sitemap-daily.xml'), true);
  // 幂等
  const again = generate(forged, today);
  for (const [k, v] of files) assert.equal(again.files.get(k), v, `${k} 非幂等`);
});

test('W7-2: 真实快照已排除今天 UTC 的题集，且当天答案页不存在', () => {
  const today = utcToday();
  assert.ok(SNAP.cutoff <= today, '快照上界不得晚于当天 UTC');
  assert.ok(SNAP.days.every((d) => d.date < SNAP.cutoff), '快照所有日期必须严格早于其上界（防提前泄题）');
  assert.ok(SNAP.days.every((d) => d.date < today), '快照无当天或未来日期');
  assert.ok(SNAP.days.length >= 20, `归档天数应 >=20，实为 ${SNAP.days.length}`);
  assert.equal(fs.existsSync(path.join(ROOT, `public/daily/${today}/index.html`)), false,
    '当天答案页绝不能存在（防提前泄题）');
  assert.ok(fs.existsSync(path.join(ROOT, 'public/daily/archive/index.html')));
});

test('W7-2: 归档日页含真实 10 题/答案/解析 + JSON-LD FAQPage + 诚实空榜', () => {
  const day = SNAP.days.find((d) => d.date === '2026-12-22' && d.sets.en);
  assert.ok(day, '应有 2026-12-22 真实题集');
  const html = read('public/daily/2026-12-22/index.html');
  assert.equal((html.match(/class="da-q"/g) || []).length, day.sets.en.length, '题数应与 D1 一致');
  for (const q of day.sets.en) {
    assert.ok(html.includes(q.q), `缺真实题干: ${q.q.slice(0, 30)}`);
    assert.ok(html.includes(q.options[q.correct_index]), `缺正确答案: ${q.options[q.correct_index]}`);
    if (q.explain) assert.ok(html.includes(q.explain), '缺真实解析');
  }
  const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  const faq = ld['@graph'].find((g) => g['@type'] === 'FAQPage');
  assert.ok(faq, '应含 FAQPage Schema');
  assert.equal(faq.datePublished, '2026-12-22');
  assert.equal(faq.mainEntity.length, day.sets.en.length);
  assert.ok(html.includes('<link rel="canonical" href="https://www.memoryduel.com/daily/2026-12-22/">'));
  assert.ok(html.includes('hreflang="zh-CN" href="https://www.memoryduel.com/zh/daily/2026-12-22/"'));
  if (!day.top.length) assert.ok(html.includes('No recorded scores'), '无成绩时应诚实显示空榜');
});

test('W7-2: 独立 sitemap 每条 <loc> 均有产物，robots.txt 已声明', () => {
  const sm = read('public/sitemap-daily.xml');
  const locs = [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.ok(locs.length >= 70, `sitemap 至少 70 条，实为 ${locs.length}`);
  for (const loc of locs) {
    const p = new URL(loc).pathname;
    const rel = p === '/' ? 'public/index.html' : 'public' + p + (p.endsWith('/') ? 'index.html' : '.html');
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `sitemap 死链: ${rel}`);
  }
  assert.ok(!read('public/sitemap.xml').includes('/daily/2026-'), '主 sitemap 78 条锁不动');
  assert.ok(read('public/robots.txt').includes('Sitemap: https://www.memoryduel.com/sitemap-daily.xml'));
  assert.ok(read('scripts/filter-sitemap.mjs').includes('sitemap-daily.xml'), '构建期产物校验应覆盖归档 sitemap');
});

test('W7-2: 归档页 UI 共享层合规 + /daily/ 归档入口六语齐全', () => {
  const files = ['public/daily/archive/index.html', 'public/daily/2026-12-22/index.html',
    'public/zh/daily/2026-12-22/index.html'];
  for (const f of files) {
    const s = read(f);
    assert.equal((s.match(/\/shared\/tokens\.css\?v=v3/g) || []).length, 1, `${f}: tokens×1`);
    assert.equal((s.match(/\/shared\/ui-kit\.css\?v=v1/g) || []).length, 1, `${f}: ui-kit×1`);
    assert.ok(s.indexOf('/shared/tokens.css?v=v3') < s.indexOf('/shared/ui-kit.css?v=v1'));
    assert.ok(s.indexOf('/shared/ui-kit.css?v=v1') < s.indexOf('</head>'));
    assert.doesNotMatch(s, /#(?:ea580c|c2410c|ff8a3d|ffb27a|fff7ed|faf6f1|f5f1ea)\b/i, `${f}: 遗留暖色`);
  }
  assert.ok(read('public/daily/index.html').includes('<a href="/daily/archive/" data-i18n="daily.foot_archive">'),
    '/daily/ 应有归档入口');
  for (const l of ['en', 'zh', 'ja', 'es', 'fr', 'de']) {
    assert.ok(JSON.parse(read(`public/i18n/${l}.json`)).daily.foot_archive, `${l}: 缺 daily.foot_archive`);
  }
});
