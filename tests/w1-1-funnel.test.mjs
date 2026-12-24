/**
 * W1-1 · 埋点 schema 兼容 + 五段漏斗周报 · 单测
 * 不改 Worker / 不改表；复用 POST /api/md/track（D1 events）
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const WEEKLY = await import(pathToFileURL(path.join(ROOT, 'scripts/funnel-weekly.mjs')).href);

test('W1-1: 统一发射器复用 /api/md/track，不建会话、不阻塞', () => {
  const code = read('public/js/funnel-track.mjs').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(code.includes('/api/md/track'), '必须走既有 /api/md/track');
  assert.ok(!code.includes('/api/md/session'), '禁止建会话');
  assert.ok(code.includes('sendBeacon') && code.includes('keepalive'), '必须非阻塞上报');
  for (const p of ['battle.html', 'public/train.html', 'public/daily/index.html', 'public/me/index.html']) {
    assert.ok(read(p).includes('/js/funnel-track.mjs?v=1'), `${p} 未加载统一发射器`);
  }
});

test('W1-1: 四个完局/分享/注册表面均已挂载事件', () => {
  assert.ok(read('src/pages/battle.ts').includes("'finish_duel'"), 'battle 缺 finish_duel');
  assert.ok(read('public/train.html').includes("'finish_duel'"), 'train 缺 finish_duel');
  assert.ok(read('public/daily/index.html').includes("'daily_done'"), 'daily 缺 daily_done');
  assert.ok(read('public/daily/index.html').includes("'finish_duel'"), 'daily 缺 finish_duel');
  assert.ok(read('src/pages/battle.ts').includes("'share'") && read('public/daily/index.html').includes("'share'"),
    '缺 share 事件');
  assert.ok(read('public/me/index.html').includes("'signup'"), 'me 缺 signup');
});

test('W1-1: 发射器事件含统一基线与 UTM', () => {
  const dom = new JSDOM('<!DOCTYPE html><html lang="zh"><body></body></html>', { url: 'https://www.memoryduel.com/daily/', runScripts: 'outside-only' });
  const beacons = [];
  dom.window.Blob = class { constructor(parts) { this.text = parts.join(''); } };
  dom.window.navigator.sendBeacon = (u, b) => { beacons.push({ url: u, body: b.text }); return true; };
  dom.window.sessionStorage.setItem('md_utm', JSON.stringify({ utm_source: 'reddit', utm_medium: 'social', utm_campaign: 'community_launch' }));
  dom.window.eval(read('public/js/funnel-track.mjs').replace(/export function track/, 'function track'));
  dom.window.MD_FUNNEL_TRACK('finish_duel', { surface: 'daily', mode: 'daily', score: 120 });
  assert.equal(beacons.length, 1);
  assert.ok(beacons[0].url.endsWith('/api/md/track'));
  const ev = JSON.parse(beacons[0].body).events[0];
  assert.equal(ev.event, 'finish_duel');
  assert.equal(typeof ev.sessionId, 'string');
  assert.match(ev.sessionId, /^[A-Za-z0-9_-]{10,64}$/);
  assert.equal(dom.window.sessionStorage.getItem('md_funnel_sid_v1'), ev.sessionId);
  assert.equal(ev.props.lang, 'zh');
  assert.equal(ev.props.path, '/daily/');
  assert.equal(ev.props.utm_source, 'reddit');
  assert.equal(ev.props.surface, 'daily');
  assert.equal(ev.props.score, 120);
});

test('W1-1: 周报 computeFunnel 输出 5 个转化率与拆分', () => {
  const rows = [
    { event: 'visit', timestamp: '2026-12-23T00:00:00Z', props_json: '{"lang":"en","utm_source":"reddit"}' },
    { event: 'visit', timestamp: '2026-12-23T00:01:00Z', props_json: '{"lang":"zh"}' },
    { event: 'start_duel', timestamp: '2026-12-23T00:02:00Z', props_json: '{"lang":"en","entry":"home_hero_ai","utm_source":"reddit"}' },
    { event: 'finish_duel', timestamp: '2026-12-23T00:03:00Z', props_json: '{"lang":"en","surface":"train","score":85,"utm_source":"reddit"}' },
    { event: 'share', timestamp: '2026-12-23T00:04:00Z', props_json: '{"lang":"en","surface":"train","type":"text"}' },
    { event: 'signup', timestamp: '2026-12-23T00:05:00Z', props_json: '{"lang":"en","surface":"membership"}' },
    { event: 'daily_done', timestamp: '2026-12-23T00:06:00Z', props_json: '{"lang":"zh","score":100}' },
    { event: 'search', timestamp: '2026-12-23T00:07:00Z', props_json: '{"q":"mars"}' },
  ];
  const f = WEEKLY.computeFunnel(rows, 7);
  assert.equal(f.rates.visit_to_start.num, 1);
  assert.equal(f.rates.visit_to_start.den, 2);
  assert.equal(f.rates.start_to_finish.num, 1);
  assert.equal(f.rates.finish_to_share.num, 1);
  assert.equal(f.rates.share_to_signup.num, 1);
  assert.equal(f.rates.signup_to_paid.num, 0);
  assert.equal(Object.keys(f.rates).length, 5, '必须输出 5 个转化率');
  assert.equal(f.byLang.en.visit, 1);
  assert.equal(f.byLang.zh.visit, 1);
  assert.equal(f.byEntry.home_hero_ai, 1);
  assert.equal(f.bySource.reddit.start_duel, 1);
  assert.equal(f.surfaces.train, 1);
  assert.equal(f.counts.daily_done, 1);
});
