/**
 * W2-1 · 首页真实计数（0 时隐藏）+ 主 CTA 漏斗埋点 · 单测
 * ────────────────────────────────────────────────────────────────
 * 守住两条红线：
 *   1. 冷启动计数为 0 时彻底隐藏 #arGamesToday，不留空态、不编造「全球 X 局」；
 *   2. 首页埋点只走既有 /api/md/track（visit + start_duel），绝不在首页建会话。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const HOME = read('index.html');
const TEASER = read('public/js/daily-teaser.mjs');
const FUNNEL = read('public/js/home-funnel.mjs');

test('W2-1: 首页含隐藏的真实计数容器与漏斗模块', () => {
  assert.ok(/<p class="ar-games-today" id="arGamesToday" hidden/.test(HOME),
    '#arGamesToday 必须默认 hidden（冷启动 0 时不留空态）');
  assert.ok(/\/js\/home-funnel\.mjs\?v=\d+/.test(HOME), '首页未加载漏斗埋点模块');
  assert.ok(/id="startAiBtn"[^>]*data-track="start_duel"[^>]*data-entry="home_hero_ai"/.test(HOME),
    '主 CTA 缺少 start_duel 入口标记');
});

test('W2-1: 漏斗模块不建会话，只写 visit / start_duel', () => {
  const code = FUNNEL.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!code.includes('/api/md/session'), '首页禁止建会话（会打爆 RL_LIMIT_SESSION_NEW）');
  assert.ok(FUNNEL.includes('/api/md/track'), '必须复用现有 /api/md/track');
  assert.ok(FUNNEL.includes("beacon('visit'") && FUNNEL.includes("beacon('start_duel'"),
    '缺少 visit 或 start_duel 事件');
});

function makeDom(players, lang = 'en') {
  const dom = new JSDOM('<!DOCTYPE html><html lang="' + lang + '"><body>' +
    '<a id="arDaily" href="/daily/"><small id="arDailySub" data-i18n="x"></small><span id="arDailyCta" data-i18n="x"></span></a>' +
    '<p class="ar-games-today" id="arGamesToday" hidden></p>' +
    '<button id="startAiBtn" data-track="start_duel" data-entry="home_hero_ai" data-mode="ai"></button>' +
    '</body></html>', { url: 'https://www.memoryduel.com/?utm_source=unit&utm_medium=social', runScripts: 'outside-only' });
  const beacons = [];
  dom.window.Blob = class { constructor(parts) { this.text = parts.join(''); } };
  dom.window.navigator.sendBeacon = (url, blob) => { beacons.push({ url, body: blob.text }); return true; };
  dom.window.i18n = { getLang: () => lang };
  dom.window.fetch = async () => ({ json: async () => ({ ok: true, data: { players, total: 10, played: null, streak: 0 } }) });
  return { dom, beacons };
}

test('W2-1: 计数为 0 时隐藏、>0 时展示真实人数', async () => {
  const zero = makeDom(0);
  zero.dom.window.eval(TEASER);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(zero.dom.window.document.getElementById('arGamesToday').hidden, true,
    'players=0 时计数块必须隐藏');

  const some = makeDom(7, 'zh');
  some.dom.window.eval(TEASER);
  await new Promise((r) => setTimeout(r, 20));
  const counter = some.dom.window.document.getElementById('arGamesToday');
  assert.equal(counter.hidden, false, 'players=7 时计数块应显示');
  assert.match(counter.textContent, /7/, '应展示真实参与人数');
  assert.match(counter.textContent, /每日题/, '中文文案应据实标注为每日挑战参与');
});

test('W2-1: visit + 主 CTA start_duel 埋点含来源维度', () => {
  const { dom, beacons } = makeDom(0);
  dom.window.eval(FUNNEL);
  assert.equal(beacons.length, 1, '加载应恰好发 1 条 visit');
  assert.ok(beacons[0].url.endsWith('/api/md/track'));
  const visit = JSON.parse(beacons[0].body).events[0];
  assert.equal(visit.event, 'visit');
  assert.equal(visit.props.utm_source, 'unit');
  assert.equal(visit.props.utm_medium, 'social');

  dom.window.document.getElementById('startAiBtn').click();
  assert.equal(beacons.length, 2, '点击主 CTA 应发 1 条 start_duel');
  const start = JSON.parse(beacons[1].body).events[0];
  assert.equal(start.event, 'start_duel');
  assert.equal(start.props.entry, 'home_hero_ai');
  assert.equal(start.props.mode, 'ai');
});
