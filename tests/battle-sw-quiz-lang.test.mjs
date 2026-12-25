/**
 * Battle/train path: 线上注册的 SW 必须对页面导航 network-first（quiz-data ?v= bumps 才生效）;
 * train getLang must honor ?lang= before i18n is ready.
 *
 * 2026-12-25 P0-7 修订：首页不再做题，移除 quiz-data.vN.js 引用；本测试把原「四页 HTML 强制引用
 * quiz-data.vN.js」的字符串锁改为「真正用题库的对战页保留版本化引用 + 首页行为验证零 /quiz/bundle 预取」。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('SW（线上注册版）：导航 network-first、/api 不拦截、quiz-data 非 cache-first', () => {
  const sw = fs.readFileSync(path.join(root, 'public/sw.js'), 'utf8');
  assert.match(sw, /const V = 'mdusw-v\d+'/);
  assert.match(sw, /req\.mode === 'navigate'/);
  assert.match(sw, /caches\.match\('\/'\)/);
  assert.match(sw, /url\.pathname\.startsWith\('\/api\/'\)/);
  assert.doesNotMatch(sw, /quiz-data/);
});

test('依赖题库的对战页（battle / train / lobby）继续以文件名版本化引用 quiz-data', () => {
  for (const f of ['battle.html', 'public/train.html', 'games/knowledge-duel/lobby/index.html']) {
    const html = fs.readFileSync(path.join(root, f), 'utf8');
    assert.match(html, /quiz-data\.v\d+\.js/, `${f} 必须引用带版本号的文件名 quiz-data.vN.js（?v= query 对 CF 边缘无效）`);
  }
});

test('首页不再引用 quiz-data 且运行 home.mjs 零 /quiz/bundle 预取、无全局题库', async () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /quiz-data\.v\d+\.js/, 'P0-7：首页不得再引用 quiz-data.vN.js');
  assert.ok(!html.includes('window.MD_QUIZ_LAZY = true'), 'P0-7：MD_QUIZ_LAZY 内联开关随 quiz-data 一并移除');

  const vc = new VirtualConsole();
  vc.on('jsdomError', () => {});
  const dom = new JSDOM(html, { url: 'https://www.memoryduel.com/', pretendToBeVisual: true, virtualConsole: vc });
  const fetched = [];
  const prev = {
    window: globalThis.window, document: globalThis.document, location: globalThis.location,
    localStorage: globalThis.localStorage, fetch: globalThis.fetch, navigator: globalThis.navigator,
  };
  Object.defineProperty(globalThis, 'window', { value: dom.window, configurable: true });
  Object.defineProperty(globalThis, 'document', { value: dom.window.document, configurable: true });
  Object.defineProperty(globalThis, 'location', { value: dom.window.location, configurable: true });
  Object.defineProperty(globalThis, 'localStorage', { value: dom.window.localStorage, configurable: true });
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
  globalThis.fetch = async (u) => { fetched.push(String(u)); return { ok: true, json: async () => ({ ok: true, data: {} }) }; };
  try {
    await import(pathToFileURL(path.join(root, 'public/assets/js/home.mjs')).href + '?p07=home');
    dom.window.document.querySelector('#startAiBtn').click();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(fetched.filter((u) => u.includes('/quiz/bundle')).length, 0, '首页运行不得请求 /quiz/bundle');
    assert.equal(dom.window.MemoryDuelQuiz, undefined, '首页不得初始化 MemoryDuelQuiz 全局题库');
  } finally {
    for (const k of Object.keys(prev)) {
      if (prev[k] !== undefined) Object.defineProperty(globalThis, k, { value: prev[k], configurable: true, writable: true });
    }
  }
});

test('train.html getLang prefers ?lang=; boots after DOMContentLoaded; raw-lang display', () => {
  // P1-1：引擎抽到 src/train/*.ts，拼接模块源码检查
  const trainDir = path.join(root, 'src/train');
  const train = fs.readdirSync(trainDir).filter((f) => f.endsWith('.ts')).map((f) => fs.readFileSync(path.join(trainDir, f), 'utf8')).join('\n');
  assert.match(train, /Prefer URL \?lang=/);
  assert.match(train, /bootBattle/);
  assert.match(train, /_rawLang && q\._rawLang === lang/);
});

test('_headers short-cache train + battle', () => {
  const headers = fs.readFileSync(path.join(root, 'public/_headers'), 'utf8');
  assert.match(headers, /\/train\.html/);
  assert.match(headers, /\/battle/);
});
