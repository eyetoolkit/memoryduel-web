/**
 * W3–4 异步战书前端契约测试
 * ────────────────────────────────────────────────────────────────
 * 覆盖：
 *  1. 10 格成绩卡：share-card.js 的 grid/gridText 在 PNG 与 SVG 两条路径均生效
 *  2. 战书客户端：端点、鉴权头、漏斗埋点、不首屏建会话
 *  3. 三处入口（/play/、/battle、/daily/）均挂载且版本同步
 *  4. 六语 challenge.* 键齐全 + dictVersion == public/i18n/VERSION
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

function loadShareCard() {
  const src = read('public/shared/share-card.js');
  const sandbox = { console };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: 'share-card.js' });
  return sandbox.ShareCard;
}

test('10 格成绩卡 SVG 路径：grid + gridText 生效，10 格对错可辨', () => {
  const SC = loadShareCard();
  const svg = SC.toSVG({
    game: 'knowledge-duel', icon: '⚔️', gameName: 'Knowledge Battle',
    title: '8 / 10', subtitle: '8/10 correct',
    grid: [true, true, true, true, true, true, true, true, false, false],
    gridText: '8/10', cta: 'Accept the challenge', url: 'https://www.memoryduel.com/r/abc234567',
  }, 'memory');
  assert.equal((svg.match(/#10B981/g) || []).length, 8, '应画 8 个绿色对格');
  assert.equal((svg.match(/#EF4444/g) || []).length, 2, '应画 2 个红色错格');
  assert.ok(svg.includes('8/10'), '应显示 gridText');
  assert.ok(svg.includes('Accept the challenge'));
});

test('normalizeGrid 补齐到 10 格且零改动存量卡', () => {
  const src = read('public/shared/share-card.js');
  // 纯函数经 module.exports 暴露；在 vm 沙箱里补 module 捕获
  const cap = { console };
  cap.window = cap;
  cap.module = { exports: {} };
  vm.createContext(cap);
  vm.runInContext(src, cap, { filename: 'share-card.js' });
  const g = cap.module.exports.normalizeGrid({ grid: [true, false] });
  assert.equal(g.cells.length, 10);
  assert.equal(g.cells[0], true);
  assert.equal(g.cells[9], false);
  assert.equal(cap.module.exports.normalizeGrid({ title: 'legacy' }), null);
});

test('战书客户端：端点/鉴权/漏斗齐备且不首屏建会话', () => {
  const src = read('public/js/challenge-report.mjs');
  assert.ok(src.includes("const API = '/api/md/challenge'"));
  assert.ok(src.includes("'/api/md/session'"), '仅在 ensureSession() 内建会话');
  assert.ok(src.includes("h['X-Player-ID'] = cred.pid"));
  assert.ok(src.includes("h['X-Player-Token'] = cred.token"));
  assert.ok(src.includes("window.MD_FUNNEL_TRACK === 'function'"));
  assert.ok(src.includes("track('start_duel'"));
  assert.ok(src.includes("track('finish_duel'"));
  assert.ok(src.includes("track('share'"));
  assert.ok(src.includes('export async function createChallengeAndGo'));
  assert.ok(src.includes('/submit'), '应有交卷端点');
  // 首屏 mount() 只读 GET，不调用 ensureSession
  const mountBody = src.slice(src.indexOf('async function mount('), src.indexOf('function runQuiz('));
  assert.ok(!mountBody.includes('ensureSession'), '首屏只读不得建会话');
});

test('三处入口挂载战书且版本同步', () => {
  const play = read('public/play/index.html');
  assert.ok(play.includes('/js/challenge-report.mjs?v=1'));
  assert.ok(play.includes('data-challenge-create'));
  const battle = read('battle.html');
  assert.ok(battle.includes('/js/challenge-report.mjs?v=1'));
  assert.ok(battle.includes('id="bd-challenge"'));
  const daily = read('public/daily/index.html');
  assert.ok(daily.includes('/js/challenge-report.mjs?v=1'));
  assert.ok(daily.includes('id="kdChallenge"'));
  for (const s of [play, battle, daily]) {
    assert.ok(s.includes('dictVersion:94'), 'dictVersion 应同步到 94');
  }
});

test('六语 challenge.* 键齐全且与 dictVersion 一致', () => {
  const version = read('public/i18n/VERSION').trim();
  assert.equal(version, '94');
  const en = JSON.parse(read('public/i18n/en.json'));
  const keys = Object.keys(en.challenge);
  assert.ok(keys.length >= 20, `challenge.* 应有 ≥20 键，实际 ${keys.length}`);
  for (const lang of ['en', 'zh', 'ja', 'es', 'fr', 'de']) {
    const d = JSON.parse(read(`public/i18n/${lang}.json`));
    assert.deepEqual(Object.keys(d.challenge).sort(), [...keys].sort(), `${lang} 键集应与 en 一致`);
    for (const k of keys) assert.ok(d.challenge[k] && typeof d.challenge[k] === 'string', `${lang}.challenge.${k} 非空`);
  }
});
