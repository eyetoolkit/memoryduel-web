/**
 * W11-2 · 社区冷启动物料包单测（只生成链接与草稿，不发帖、不伪造战绩）
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLaunchKit } from '../scripts/community/build-launch-kit.mjs';
import { validateUtm, parseUtm } from '../scripts/utm-link.mjs';

const kit = buildLaunchKit();

test('W11-2: 第一轮覆盖 r/trivia、r/quiz、r/puzzles、Product Hunt 与 6 语本地社区', () => {
  const labels = kit.items.map((i) => i.label);
  for (const need of ['r/trivia', 'r/quiz', 'r/puzzles', 'Product Hunt', '中文本地社区', '日本語ローカルコミュニティ', 'Deutsche Lokalcommunity', 'Comunidad local ES', 'Communauté locale FR']) {
    assert.ok(labels.includes(need), `缺渠道 ${need}`);
  }
  assert.equal(new Set(kit.items.map((i) => i.lang)).size, 6, '覆盖 6 种语言');
});

test('W11-2: 所有链接 UTM 合法、落地可玩页 /play/、禁止自然搜索来源', () => {
  for (const it of kit.items) {
    assert.deepEqual(validateUtm(it.utm), [], `${it.label} UTM 非法`);
    const u = new URL(it.url);
    assert.equal(u.hostname, 'www.memoryduel.com');
    assert.equal(u.pathname, '/play/', `${it.label} 落地应为可玩页 /play/`);
    const p = parseUtm(it.url);
    assert.equal(p.utm_content, it.utm.utm_content);
    assert.ok(it.body.includes(it.url), `${it.label} 正文应含对应 UTM 链接`);
  }
});

test('W11-2: 诚实纪律——分数为占位符、不编造成绩、明确 self-promo 规则', () => {
  for (const it of kit.items) {
    assert.ok(it.title.includes('[your score]'), `${it.label} 应使用 [your score] 占位符`);
    assert.ok(!/\b(8[0-9]|9[0-9]|100)\/100/.test(it.title), `${it.label} 不得编造具体分数`);
    assert.ok(it.rules.length > 20, `${it.label} 缺版规提示`);
  }
  assert.ok(kit.discipline.includes('不伪造战绩'));
});
