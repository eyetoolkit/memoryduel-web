/**
 * P0-1 + P0-3 行为回归：
 * 1) /train 题库懒加载：quiz-data 脚本加载本身 0 fetch；按需 fetchBundle 只拉对应单分类。
 * 2) T(key, fallback) 在字典未就绪空窗期返回 fallback 文案而非裸 key；字典就绪后返回目标语言译文。
 * 3) battle.load_failed 在六种语言字典中均存在且非英文照抄；dictVersion/VERSION 仍为 94。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const train = read('public/train.html');
const LANGS = ['en', 'zh', 'ja', 'de', 'es', 'fr'];

test('P0-1：train.html 在 quiz-data 之前设置 MD_QUIZ_LAZY=true，且脚本加载零预取', async () => {
  const lazyIdx = train.indexOf('window.MD_QUIZ_LAZY = true;');
  const scriptIdx = train.indexOf('/assets/quiz-data.v9.js');
  assert.ok(lazyIdx > 0 && scriptIdx > lazyIdx, 'MD_QUIZ_LAZY=true 必须出现在 quiz-data 脚本之前');

  const calls = [];
  const store = {};
  const win = {
    MD_QUIZ_LAZY: true,
    URLSearchParams,
    location: { search: '?lang=zh', pathname: '/train' },
    addEventListener() {},
    dispatchEvent() { return true; },
    CustomEvent: function (type, init) { return { type, detail: init && init.detail }; },
  };
  const sandbox = {
    window: win,
    CustomEvent: win.CustomEvent,
    console: { log() {}, warn() {}, error() {} },
    setTimeout,
    clearTimeout,
    Promise,
    URLSearchParams,
    fetch: async (url) => {
      calls.push(String(url));
      return { ok: true, json: async () => ({ ok: true, data: { total: 1, questions: [] } }) };
    },
    localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
    },
    location: { search: '?lang=zh', pathname: '/train' },
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(read('public/assets/quiz-data.v9.js'), sandbox, { filename: 'quiz-data.v9.js' });

  assert.ok(sandbox.window.MemoryDuelQuiz, 'MemoryDuelQuiz 导出必须存在');
  assert.equal(typeof sandbox.window.MemoryDuelQuiz.fetchBundle, 'function', '懒加载下 fetchBundle 仍须可用');
  assert.equal(calls.length, 0, 'MD_QUIZ_LAZY=true 下脚本加载不得发出任何 fetch');

  await sandbox.window.MemoryDuelQuiz.fetchBundle('science', 0);
  assert.equal(calls.length, 1, '手动按需拉取只应发 1 个请求');
  assert.match(calls[0], /\/api\/md\/quiz\/bundle\?category=science&lang=zh&count=100$/);
});

test('P0-3：T(key, fallback) 行为验证（字典空窗期不返回裸 key，就绪后返回译文）', () => {
  const m = train.match(/var T = function \(key, fallback\) \{[\s\S]*?\n    \};/);
  assert.ok(m, '未找到 T 函数定义');

  const dicts = { en: {}, zh: {} };
  function tReal(key, vars, lang, fallback) {
    lang = lang || 'zh';
    const val = key.split('.').reduce((o, k) => (o && o[k] !== undefined ? o[k] : undefined), dicts[lang]);
    if (val !== undefined) return val;
    if (fallback !== undefined && fallback !== null) return fallback;
    return key;
  }

  const sandbox = { window: { __t: tReal, t: tReal, i18n: { t: tReal } } };
  vm.runInNewContext(m[0] + '\nthis.__T = T;', sandbox);
  const T = sandbox.__T;

  assert.equal(T('duel.practice_title', 'Practice · not ranked'), 'Practice · not ranked',
    '字典空窗期必须返回 fallback 文案，不能返回裸 key');
  assert.equal(T('battle.load_failed', 'Load failed'), 'Load failed');

  dicts.zh = { duel: { practice_title: '练习模式 · 不计战绩' }, battle: { load_failed: '题库加载失败' } };
  assert.equal(T('duel.practice_title', 'Practice · not ranked'), '练习模式 · 不计战绩');
  assert.equal(T('battle.load_failed', 'Load failed'), '题库加载失败');
});

test('P0-3：battle.load_failed 六语齐全且非英文照抄，dictVersion 与 VERSION 保持 94', () => {
  assert.equal(read('public/i18n/VERSION').trim(), '94');
  assert.ok(train.includes('dictVersion:94,'), 'train.html dictVersion 不应被改动');
  const vals = {};
  for (const l of LANGS) {
    const d = JSON.parse(read(`public/i18n/${l}.json`));
    assert.equal(typeof d.battle.load_failed, 'string', `${l} 缺 battle.load_failed`);
    assert.ok(d.battle.load_failed.trim().length >= 8, `${l} battle.load_failed 过短`);
    assert.equal(d.duel.practice_title && typeof d.duel.practice_title, 'string', `${l} duel.practice_title 应存在`);
    vals[l] = d.battle.load_failed;
  }
  for (const l of LANGS.filter((x) => x !== 'en')) {
    assert.notEqual(vals[l], vals.en, `${l} battle.load_failed 不应照抄英文`);
  }
});
