/**
 * W7-3 GSC 真实曝光分层工具链 契约测试
 * ────────────────────────────────────────────────────────────────
 * 覆盖：
 *  1. RFC4180 CSV 解析（引号内逗号/转义）
 *  2. URL→{lang,slug} 映射，忽略非专题页与非法语种
 *  3. 按真实曝光排序（不按 corpus count），命中 174 个真实 slug（689 个专题页 = 174 slug × en + 5 语种）
 *  4. 硬闸：曝光 >0 的主题不足 30 时只输出实际有信号者，绝不主观回填
 *  5. A/B/C 分层与 0 曝光处置、语言维度聚合、幂等
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { parseCsv, extractRows, parseTopicUrl, aggregate, knownSlugs } from '../scripts/seo/gsc-tier-topics.mjs';

test('W7-3: RFC4180 CSV 解析支持引号内逗号与双引号转义', () => {
  const rows = parseCsv('Top pages,Clicks,Impressions,Position\n"https://www.memoryduel.com/quiz/flags/",12,340,8.2\n"a,b ""quoted""",1,2,3\n');
  assert.equal(rows.length, 3);
  assert.equal(rows[1][0], 'https://www.memoryduel.com/quiz/flags/');
  assert.equal(rows[2][0], 'a,b "quoted"');
});

test('W7-3: 仅识别 /quiz/<slug>/ 与 /<lang>/quiz/<slug>/，忽略其它路径', () => {
  assert.deepEqual(parseTopicUrl('https://www.memoryduel.com/quiz/flags/'), { lang: 'en', slug: 'flags' });
  assert.deepEqual(parseTopicUrl('https://www.memoryduel.com/zh/quiz/planets/'), { lang: 'zh', slug: 'planets' });
  assert.deepEqual(parseTopicUrl('https://www.memoryduel.com/de/quiz/star-wars'), { lang: 'de', slug: 'star-wars' });
  assert.equal(parseTopicUrl('https://www.memoryduel.com/daily/2026-12-22/'), null);
  assert.equal(parseTopicUrl('https://www.memoryduel.com/quiz/'), null);
  assert.equal(parseTopicUrl('https://www.memoryduel.com/it/quiz/flags/'), null);
});

test('W7-3: CSV 与 API JSON 两种输入都能提取行', () => {
  const csv = extractRows(parseCsv('Top pages,Clicks,Impressions,CTR,Position\nhttps://www.memoryduel.com/quiz/flags/,5,100,5%,7.1\n'));
  assert.equal(csv.length, 1);
  assert.equal(csv[0].impressions, 100);
  assert.equal(csv[0].clicks, 5);
  const api = extractRows([
    { keys: ['https://www.memoryduel.com/quiz/flags/', 'flags quiz'], clicks: 9, impressions: 300, position: 6.4 },
  ]);
  assert.equal(api.length, 1);
  assert.equal(api[0].impressions, 300);
});

test('W7-3: 按真实曝光排序；不足 30 个有信号主题绝不主观回填', async () => {
  const valid = await knownSlugs();
  assert.ok(valid.has('flags') && valid.has('planets') && valid.has('christmas'), '应识别真实专题 slug');
  const rows = [
    { page: 'https://www.memoryduel.com/quiz/planets/', clicks: 2, impressions: 40, position: 12 },
    { page: 'https://www.memoryduel.com/quiz/flags/', clicks: 10, impressions: 500, position: 4 },
    { page: 'https://www.memoryduel.com/zh/quiz/flags/', clicks: 3, impressions: 120, position: 6 },
    { page: 'https://www.memoryduel.com/quiz/not-a-real-slug/', clicks: 99, impressions: 9999, position: 1 },
    { page: 'https://www.memoryduel.com/daily/', clicks: 50, impressions: 8000, position: 2 },
  ];
  const agg = aggregate(rows, valid, 30);
  assert.equal(agg.shortlist.length, 2, '仅 flags 与 planets 有真实曝光，不得补凑到 30');
  assert.equal(agg.sufficient_signal, false);
  assert.equal(agg.shortlist[0].slug, 'flags');
  assert.equal(agg.shortlist[0].impressions, 620, 'flags 英文 500 + 中文 120 应合并');
  assert.equal(agg.shortlist[1].slug, 'planets');
  assert.equal(agg.totals.matched_topic_rows, 3, '不存在的 slug 与非专题页不计入');
  assert.equal(agg.tiers.C, valid.size - 2, '其余真实页归类 0 曝光 C 级');
  assert.ok(agg.byLangSlug.some((r) => r.lang === 'zh' && r.slug === 'flags' && r.impressions === 120));
  // 幂等
  assert.deepEqual(aggregate(rows, valid, 30).shortlist, agg.shortlist);
});

test('W7-3: 无输入时 CLI 拒绝生成主观清单（exit 1）', () => {
  const r = spawnSync(process.execPath, ['scripts/seo/gsc-tier-topics.mjs'], {
    cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8',
  });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /缺少 GSC 真实数据输入|拒绝无数据生成主观清单/);
});
