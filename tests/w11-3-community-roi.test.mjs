/**
 * W11-3 · 社区 ROI / GSC 环比验收单测（纯计算，拒绝回填）
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { computeCommunityRoi, parseGscCsv } from '../scripts/community/community-roi-report.mjs';

const ev = (event, utm_source, utm_content) => ({
  event, timestamp: '2026-12-24T00:00:00Z',
  props_json: JSON.stringify({ utm_source, utm_content }),
});

test('W11-3: 无真实数据时未达标、sufficient_signal=false，绝不回填', () => {
  const r = computeCommunityRoi([], null, 28, 30);
  assert.equal(r.passed, false);
  assert.equal(r.sufficient_signal, false);
  assert.equal(r.gsc, null);
  assert.ok(r.note.includes('拒绝主观回填'));
});

test('W11-3: 单帖 ≥30 次开局才复投；29 次不复投', () => {
  const rows = [];
  for (let i = 0; i < 29; i++) rows.push(ev('start_duel', 'reddit', 'r_trivia'));
  const r29 = computeCommunityRoi(rows, null, 28, 30);
  assert.equal(r29.posts[0].start_duel, 29);
  assert.equal(r29.posts[0].repay, false);
  assert.equal(r29.post_replay_ok, false);
  rows.push(ev('start_duel', 'reddit', 'r_trivia'));
  const r30 = computeCommunityRoi(rows, null, 28, 30);
  assert.equal(r30.posts[0].start_duel, 30);
  assert.equal(r30.posts[0].repay, true);
  assert.equal(r30.post_replay_ok, true);
});

test('W11-3: 真实 GSC CSV 环比翻倍判定（近 28 天 vs 前 28 天）', () => {
  const csv = 'date,impressions\n' +
    '2026-11-01,100\n2026-11-15,100\n' +   // 前期 200
    '2026-12-01,250\n2026-12-15,250\n';     // 近期 500 → 2.5×
  const gsc = parseGscCsv(csv);
  assert.equal(gsc.length, 4);
  const rows = Array.from({ length: 30 }, () => ev('start_duel', 'reddit', 'r_trivia'));
  const r = computeCommunityRoi(rows, gsc, 28, 30);
  assert.equal(r.gsc.previous_impressions, 200);
  assert.equal(r.gsc.current_impressions, 500);
  assert.equal(r.gsc.mom_ratio, 2.5);
  assert.equal(r.gsc.doubled, true);
  assert.equal(r.passed, true);
  assert.equal(r.sufficient_signal, true);
});

test('W11-3: GSC 环比未翻倍时即便单帖达标仍不复投', () => {
  const csv = 'date,impressions\n2026-11-01,100\n2026-12-01,120\n';
  const rows = Array.from({ length: 30 }, () => ev('start_duel', 'reddit', 'r_trivia'));
  const r = computeCommunityRoi(rows, parseGscCsv(csv), 28, 30);
  assert.equal(r.gsc.doubled, false);
  assert.equal(r.post_replay_ok, true);
  assert.equal(r.passed, false);
});
