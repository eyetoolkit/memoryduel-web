/**
 * W9-3 · Duel Plus 意愿阶段验收报告单测（纯计算，不连 D1、不伪造数据）
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { computePlusIntent } from '../scripts/plus/plus-intent-report.mjs';

const rows = (n, props = {}) => Array.from({ length: n }, (_, i) => ({
  event: 'plus_intent', timestamp: '2026-12-24T00:00:00Z',
  props_json: JSON.stringify({ ...props, email: `${props.email_prefix || 'u'}${i}@example.com` }),
}));

test('W9-3: 无真实数据时报告 0 且不达标，绝不回填', () => {
  const r = computePlusIntent([], 30, 100);
  assert.equal(r.counts.plus_intent, 0);
  assert.equal(r.counts.plus_view, 0);
  assert.equal(r.passed, false);
  assert.equal(r.sufficient_signal, false);
  assert.equal(r.view_to_intent_pct, null);
  assert.ok(r.note.includes('拒绝主观回填'));
});

test('W9-3: 达标线 = 100 条真实 plus_intent，按 perk/lang/source 拆分', () => {
  const data = [
    ...rows(60, { perk: 'ads', lang: 'en', utm_source: 'reddit', email_prefix: 'a' }),
    ...rows(40, { perk: 'history', lang: 'zh', utm_source: 'direct', email_prefix: 'b' }),
    { event: 'plus_view', timestamp: '2026-12-24T00:00:00Z', props_json: '{}' },
    { event: 'plus_view', timestamp: '2026-12-24T00:01:00Z', props_json: '{}' },
  ];
  const r = computePlusIntent(data, 30, 100);
  assert.equal(r.counts.plus_view, 2);
  assert.equal(r.counts.plus_intent, 100);
  assert.equal(r.passed, true);
  assert.equal(r.sufficient_signal, true);
  assert.equal(r.view_to_intent_pct, 5000);
  assert.equal(r.by_perk.ads, 60);
  assert.equal(r.by_lang.zh, 40);
  assert.equal(r.by_source.reddit, 60);
  assert.equal(r.distinct_emails, 100);
});

test('W9-3: 隐私——只输出去重邮箱数量，结果对象不含任何邮箱原文', () => {
  const r = computePlusIntent(rows(3, { note: 'secret note' }), 30, 100);
  assert.equal(r.distinct_emails, 3);
  assert.equal(r.with_note, 3);
  const s = JSON.stringify(r);
  assert.ok(!s.includes('@example.com'), '结果不得包含邮箱原文');
  assert.ok(!s.includes('secret note'), '结果不得包含备注原文');
});
