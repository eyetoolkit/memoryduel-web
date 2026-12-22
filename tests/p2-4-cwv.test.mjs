import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync('scripts/audit-cwv.mjs', 'utf8');

test('P2-4: Core Web Vitals 审计脚本覆盖 5 项核心指标', () => {
  for (const id of [
    'first-contentful-paint',
    'largest-contentful-paint',
    'total-blocking-time',
    'cumulative-layout-shift',
    'speed-index',
  ]) assert.ok(src.includes(id), 'missing audit ' + id);
});

test('P2-4: CWV 良好阈值与 Lighthouse 口径一致', () => {
  assert.ok(src.includes('lcp: 2500'));
  assert.ok(src.includes('cls: 0.1'));
  assert.ok(src.includes('tbt: 200'));
  assert.ok(src.includes('fcp: 1800'));
});

test('P2-4: 覆盖首页 /daily /quiz hub /精选主题 /本地化主题', () => {
  for (const route of ['/daily/', '/quiz/', '/quiz/movies/', '/quiz/star-wars/', '/ja/quiz/pokemon/']) {
    assert.ok(src.includes(route), 'missing page ' + route);
  }
});

test('P2-4: 支持 mobile/desktop 策略、多次取样与报告输出', () => {
  assert.ok(src.includes('--strategy='));
  assert.ok(src.includes('--runs='));
  assert.ok(src.includes('--out='));
  assert.ok(src.includes('CHROME_PATH'));
});
