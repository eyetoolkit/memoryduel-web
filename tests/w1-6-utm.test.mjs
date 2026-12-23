/**
 * W1-6 · 站外链接 UTM 规范与埋点打通 · 单测
 * 对齐 v2 方案 §6.4 / §8；生成器 scripts/utm-link.mjs + 归因 public/js/home-funnel.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const UTIL = await import(pathToFileURL(path.join(ROOT, 'scripts/utm-link.mjs')).href);

const HOME = read('index.html');
const PLAY = read('public/play/index.html');
const DAILY = read('public/daily/index.html');
const FUNNEL = read('public/js/home-funnel.mjs');

test('W1-6: 三入口共用归因模块，/play/ 三卡带开局埋点', () => {
  for (const [name, html] of [['首页', HOME], ['/play/', PLAY], ['/daily/', DAILY]]) {
    assert.ok(html.includes('/js/home-funnel.mjs?v=2'), `${name} 未加载 v=2 归因模块`);
  }
  for (const entry of ['play_daily', 'play_friend', 'play_ai']) {
    assert.ok(PLAY.includes(`data-entry="${entry}"`), `/play/ 缺 ${entry} 标记`);
  }
});

test('W1-6: 生成器按 §6.4 渠道产出合法链接', () => {
  const u = UTIL.buildUtmUrl('/play/', {
    utm_source: 'reddit', utm_medium: 'social', utm_campaign: 'community_launch', utm_content: 'r_trivia',
  });
  assert.equal(u, 'https://www.memoryduel.com/play/?utm_source=reddit&utm_medium=social&utm_campaign=community_launch&utm_content=r_trivia');
  assert.deepEqual(UTIL.parseUtm(u), {
    utm_source: 'reddit', utm_medium: 'social', utm_campaign: 'community_launch', utm_content: 'r_trivia',
  });
  // 保留原 query
  const t = UTIL.buildUtmUrl('/train.html?cat=general&mode=ai', {
    utm_source: 'producthunt', utm_medium: 'referral', utm_campaign: 'launch',
  });
  assert.ok(t.includes('cat=general') && t.includes('mode=ai') && t.includes('utm_source=producthunt'));
  assert.equal(UTIL.CHANNELS.producthunt.utm_medium, 'referral');
});

test('W1-6: 拒绝自然搜索/自有域名与非法格式', () => {
  assert.throws(() => UTIL.buildUtmUrl('/play/', { utm_source: 'google', utm_medium: 'organic', utm_campaign: 'x' }), /自然搜索/);
  assert.throws(() => UTIL.buildUtmUrl('/play/', { utm_source: 'memoryduel', utm_medium: 'referral', utm_campaign: 'x' }), /自有域名/);
  assert.throws(() => UTIL.buildUtmUrl('/play/', { utm_source: 'Bad Space', utm_medium: 'social', utm_campaign: 'x' }), /\[a-z0-9_-]/);
  assert.throws(() => UTIL.buildUtmUrl('https://evil.example/', { utm_source: 'reddit', utm_medium: 'social', utm_campaign: 'x' }), /只允许/);
});

function makeDom(url, store = null) {
  const dom = new JSDOM('<!DOCTYPE html><html lang="en"><body><a id="playAi" data-track="start_duel" data-entry="play_ai" data-mode="ai"></a></body></html>',
    { url, runScripts: 'outside-only' });
  const beacons = [];
  dom.window.Blob = class { constructor(parts) { this.text = parts.join(''); } };
  dom.window.navigator.sendBeacon = (u, blob) => { beacons.push({ url: u, body: blob.text }); return true; };
  if (store) dom.window.sessionStorage.setItem('md_utm', JSON.stringify(store));
  return { dom, beacons };
}

test('W1-6: 首触 UTM 落 sessionStorage，站内后续页沿用并随事件上报', () => {
  const land = makeDom('https://www.memoryduel.com/play/?utm_source=reddit&utm_medium=social&utm_campaign=community_launch');
  land.dom.window.eval(FUNNEL);
  const visit = JSON.parse(land.beacons[0].body).events[0];
  assert.equal(visit.event, 'visit');
  assert.equal(visit.props.utm_source, 'reddit');
  assert.equal(visit.props.path, '/play/');
  assert.deepEqual({ ...land.dom.window.MD_UTM.get() }, {
    utm_source: 'reddit', utm_medium: 'social', utm_campaign: 'community_launch',
  });
  assert.ok(land.dom.window.MD_UTM.build('/daily/').includes('utm_source=reddit'));

  // 站内跳到 /daily/（无 URL 参数）仍沿用首触归因
  const next = makeDom('https://www.memoryduel.com/daily/', { ...land.dom.window.MD_UTM.get() });
  next.dom.window.eval(FUNNEL);
  next.dom.window.document.getElementById('playAi').click();
  const start = JSON.parse(next.beacons[1].body).events[0];
  assert.equal(start.event, 'start_duel');
  assert.equal(start.props.entry, 'play_ai');
  assert.equal(start.props.utm_source, 'reddit');
  assert.equal(start.props.utm_campaign, 'community_launch');
});

test('W1-6: 非法 UTM 不落库、不污染事件', () => {
  const d = makeDom('https://www.memoryduel.com/?utm_source=BAD%20SPACE&utm_medium=social&utm_campaign=x');
  d.dom.window.eval(FUNNEL);
  assert.equal(d.dom.window.sessionStorage.getItem('md_utm'), null);
  const visit = JSON.parse(d.beacons[0].body).events[0];
  assert.equal(visit.props.utm_source, undefined);
});
