/**
 * P1-1：train 构建产物 smoke 门禁（CI 内运行，对应验收指标 ①③④）。
 * 直接加载 pnpm build 产出的真实压缩 bundle（与线上字节一致）在 JSDOM 中执行：
 *   1) 静态契约：薄壳非配置内联引擎归零、带内容 hash 的独立 chunk、immutable 缓存规则、本地化页同源引用、无 reload；
 *   2) AI 全流程：10 题作答/揭晓 → 复盘 → resPlayAgain 客户端重开（无 reload、新 duelId 不串局）；
 *   3) 在线房间全流程：?mode=online&room=... 等待室 → 开局 → 作答队列确认 → finish 服务端结算复盘。
 * 全程 mock fetch，零真实网络请求。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';
import * as M from '../public/js/duel-result.mjs';
import { loadTrainBundle, trainHtmlWithoutScripts } from './helpers/train-bundle.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUNDLE = loadTrainBundle();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(fn, ms = 10000, step = 10) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return true; await sleep(step); }
  return false;
}

test('P1-1 静态产物：引擎 hash chunk + immutable 缓存 + 薄壳内联引擎归零 + 本地化同源', () => {
  assert.match(BUNDLE.src, /^\/assets\/train\/train-[A-Za-z0-9_-]{8,}\.js$/, '引擎文件名必须带内容 hash');
  assert.ok(BUNDLE.code.length > 20000, 'bundle 体积合理（应含完整引擎）：' + BUNDLE.code.length);
  assert.ok(!/\bfrom\s*["']\.\.?\//.test(BUNDLE.code) && !/\bimport\s*["']\.\.?\//.test(BUNDLE.code),
    'bundle 不得残留未打包的相对路径 import');
  assert.ok(!/^export\s/m.test(BUNDLE.code), 'bundle 顶层不得含 export 语句（须可作为脚本执行）');
  assert.ok(!BUNDLE.code.includes('location.reload('), 'bundle 全引擎不得含 location.reload()');

  // assets/train 目录恰好 1 个 chunk（单 chunk 自包含，无跨入口共享碎片）
  const trainDir = path.join(ROOT, 'dist/assets/train');
  const files = fs.readdirSync(trainDir).filter((f) => f.endsWith('.js'));
  assert.deepEqual(files.length, 1, 'dist/assets/train 应只有 1 个自包含引擎 chunk，实得 ' + files.join(','));

  // 薄壳非配置内联脚本：主引擎归零，剩余仅防 FOUC/配置等极小引导脚本
  const inlineScripts = [...BUNDLE.html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
  const totalInlineBytes = inlineScripts.reduce((a, s) => a + Buffer.byteLength(s), 0);
  for (const body of inlineScripts) {
    assert.ok(!body.includes('function bootBattle') && !body.includes('function renderResult'), '薄壳不得残留内联引擎代码');
  }
  assert.ok(inlineScripts.length <= 4 && totalInlineBytes < 6000,
    `内联脚本仅剩首屏配置/防闪烁引导，实得 ${inlineScripts.length} 段共 ${totalInlineBytes} B`);
  assert.ok(BUNDLE.html.includes('dictVersion:94,'), 'dictVersion 保持 94');
  assert.ok(BUNDLE.html.includes('/js/category-tiers.mjs?v=1') && BUNDLE.html.includes('/js/duel-result.mjs?v=1'), '共享外链脚本保留');

  // 中文本地化 train 页引用同一个带 hash 引擎
  const zhPath = path.join(ROOT, 'dist/zh/train.html');
  assert.ok(fs.existsSync(zhPath), 'dist/zh/train.html 应生成');
  const zhHtml = fs.readFileSync(zhPath, 'utf8');
  assert.ok(zhHtml.includes(`src="${BUNDLE.src}"`), '中文本地化 train 页引用同一 hash 引擎');
  assert.ok(!zhHtml.includes('function bootBattle'), '中文本地化 train 页同样无内联引擎');

  // _headers：仅 /assets/train/* immutable，/train 仍 60s 短缓存，CSP script-src-attr none 不变
  const headers = fs.readFileSync(path.join(ROOT, 'public/_headers'), 'utf8');
  const blocks = headers.split(/\n(?=\S)/);
  const assetTrain = blocks.find((b) => b.startsWith('/assets/train/*\n'));
  assert.ok(assetTrain && assetTrain.includes('max-age=31536000') && assetTrain.includes('immutable'), '/assets/train/* 必须 immutable');
  const trainHtmlBlock = blocks.find((b) => b.startsWith('/train\n'));
  assert.ok(trainHtmlBlock && trainHtmlBlock.includes('max-age=60, stale-while-revalidate=300'), '/train HTML 60s 缓存不回退');
  assert.ok(headers.includes("script-src-attr 'none'"), 'CSP script-src-attr none 不回退');

  // package.json 注册检查
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.ok(pkg.scripts.test.includes('tests/p1-1-train-state-machine.test.mjs'));
  assert.ok(pkg.scripts.test.includes('tests/p1-1-train-bundle-smoke.test.mjs'));
  assert.ok(pkg.scripts.build.indexOf('prepare-train-engine.mjs') > pkg.scripts.build.indexOf('vite build') &&
    pkg.scripts.build.indexOf('prepare-train-engine.mjs') < pkg.scripts.build.indexOf('gen-core-locales.mjs'),
  'prepare-train-engine 必须在 vite build 之后、gen-core-locales 之前');
});

test('P1-1 产物 smoke：AI 10 题 + 复盘 + resPlayAgain 客户端重开第二局（零 reload）', { timeout: 40000 }, async () => {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => errors.push(e.message));
  const calls = [];
  const funnel = [];
  let startCount = 0;

  const dom = new JSDOM(trainHtmlWithoutScripts(BUNDLE.html), {
    runScripts: 'outside-only', pretendToBeVisual: true,
    url: 'https://www.memoryduel.com/train?mode=ai&cat=science&lang=en',
    virtualConsole: vc,
    beforeParse(window) {
      window.MDDuelResult = M;
      window.alert = () => {};
      window.prompt = () => null;
      window.MD_FUNNEL_TRACK = (ev, props) => { funnel.push({ ev, props }); };
      localStorageSeed(window);
      const realST = window.setTimeout.bind(window);
      window.setTimeout = (fn, ms, ...a) => realST(fn, ms >= 200 ? 5 : ms, ...a);
      window.fetch = async (url, opt = {}) => {
        const u = String(url);
        const method = opt.method || 'GET';
        const body = opt.body ? JSON.parse(opt.body) : null;
        calls.push({ url: u, method, body });
        let data = null, status = 200;
        if (u.includes('/api/md/session')) {
          data = { ok: true, data: { pid: 'smoke-pid', token: 'tok' } };
        } else if (u.includes('/api/md/duel/start')) {
          startCount++;
          const tag = 'SMOKE-G' + startCount;
          const qs = Array.from({ length: 10 }, (_, i) => ({
            qid: `${tag}-q${i}`, q: `${tag}题干${i + 1}`, options: [`${tag}-A${i}`, `${tag}-B${i}`, `${tag}-C${i}`, `${tag}-D${i}`], difficulty: 'easy',
          }));
          data = { ok: true, data: { duelId: tag + '-duel', questions: qs, bot: qs.map(() => ({ thinkMs: 5, option: 1, gained: 10 })) } };
        } else if (u.includes('/api/md/duel/reveal')) {
          const ok = body.option === 0;
          data = { ok: true, data: { round: body.round, yourOption: body.option, correctOption: 0, correct: ok, yourGained: ok ? 15 : 0, mult: body.round === 9 ? 2 : 1, streakMult: 1, streak: 1, explain: body.duelId + '解析' + (body.round + 1) } };
        } else if (u.includes('/api/md/duel/result')) {
          data = {
            ok: true, data: {
              youScore: 105, botScore: 98, outcome: 'win', practice: false, rating: 1000, ratingDelta: 0, coinsEarned: 0,
              perQuestion: body.answers.map((a, i) => ({ round: i, yourOption: a.option, correctOption: 0, correct: a.option === 0, yourGained: a.option === 0 ? 15 : 0, botGained: 10 })),
            },
          };
        } else {
          throw new Error('unexpected fetch ' + u);
        }
        return { ok: status < 400, status, json: async () => data };
      };
    },
  });

  const { window } = dom;
  const doc = window.document;
  const $ = (id) => doc.getElementById(id);

  async function playGame(tag) {
    for (let i = 0; i < 10; i++) {
      assert.ok(await until(() => {
        const opts = $('battleOptions') && $('battleOptions').querySelectorAll('.battle-opt');
        return opts && opts.length === 4 && !opts[0].disabled &&
          $('battleCur') && $('battleCur').textContent === String(i + 1) &&
          $('battleQuestion') && $('battleQuestion').textContent.startsWith(tag);
      }), `第 ${i + 1} 题就绪（期望 ${tag}）`);
      $('battleOptions').querySelectorAll('.battle-opt')[i % 2 === 0 ? 0 : 2].click();
      assert.ok(await until(() => $('battleExplain').classList.contains('show') && $('battleNext')), `第 ${i + 1} 题揭晓与 Next`);
      $('battleNext').click();
      if (i < 9) await sleep(5);
    }
    assert.ok(await until(() => doc.querySelectorAll('#resReviewSlot .rv-item').length === 10), `${tag} 复盘渲染 10 条`);
  }

  try {
    window.eval(BUNDLE.code);
    await playGame('SMOKE-G1题干');
    assert.ok(funnel.some((f) => f.ev === 'start_duel') && funnel.some((f) => f.ev === 'finish_duel'), 'start_duel/finish_duel 埋点触发');

    // 客户端重开：不整页刷新，直接拉取新 duelId 第二局
    assert.ok($('resPlayAgain'), '结果页有再来一局按钮');
    $('resPlayAgain').click();
    assert.ok(await until(() => !$('resReviewSlot') && $('battleQuestion') && $('battleQuestion').textContent.startsWith('SMOKE-G2题干')), '重开后进入 G2 题目');
    await playGame('SMOKE-G2题干');

    const results = calls.filter((c) => c.url.includes('/api/md/duel/result')).map((c) => c.body.duelId);
    assert.deepEqual(results, ['SMOKE-G1-duel', 'SMOKE-G2-duel'], '两局分别提交各自 duelId');
    assert.ok(calls.filter((c) => c.url.includes('/api/md/duel/reveal')).every((c) => c.body.duelId === 'SMOKE-G1-duel' || c.body.duelId === 'SMOKE-G2-duel'), 'reveal 不串 duelId');
    assert.deepEqual(errors, [], '零 jsdomError（若发生 location.reload，jsdom 会报 Not implemented navigation/reload 错）');
  } finally {
    window.close();
  }
});

function localStorageSeed(window) {
  try { window.localStorage.setItem('md_session', JSON.stringify({ pid: 'me-pid', token: 'tok-me' })); } catch (e) {}
}

test('P1-1 产物 smoke：在线房间 join → hostStart → 作答队列确认 → finish 结算复盘', { timeout: 30000 }, async () => {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => errors.push(e.message));
  const answerBodies = [];
  let finished = false;
  let lastScore = 0;

  const onlineQs = Array.from({ length: 10 }, (_, i) => ({
    qid: `oq${i}`, q: `在线题干${i + 1}`, options: [`OA${i}`, `OB${i}`, `OC${i}`, `OD${i}`],
  }));

  const dom = new JSDOM(trainHtmlWithoutScripts(BUNDLE.html), {
    runScripts: 'outside-only', pretendToBeVisual: true,
    url: 'https://www.memoryduel.com/train?mode=online&room=ABC234&lang=zh',
    virtualConsole: vc,
    beforeParse(window) {
      window.MDDuelResult = M;
      window.Identity = { current: () => 'MePlayer' };
      window.alert = () => {};
      localStorageSeed(window);
      window.fetch = async (url, opt = {}) => {
        const u = String(url);
        const method = opt.method || 'GET';
        const body = opt.body ? JSON.parse(opt.body) : null;
        const okData = (d) => ({ ok: true, status: 200, json: async () => ({ ok: true, data: d }) });
        if (u.includes('/api/md/session')) return okData({ pid: 'me-pid', token: 'tok-me' });
        if (u.includes('/api/md/room/join')) {
          return okData({
            code: 'ABC234', status: 'waiting', category: 'general', rounds: 10,
            players: [{ pid: 'me-pid', name: 'MePlayer', host: true }, { pid: 'opp-pid', name: 'Rival' }],
          });
        }
        if (u.includes('/api/md/room/start')) return okData({ questions: onlineQs });
        if (u.includes('/api/md/room/questions')) return okData({ questions: onlineQs });
        if (u.includes('/api/md/answer')) {
          answerBodies.push(body);
          lastScore = (body.round + 1) * 15;
          return okData({ score: lastScore, answerKey: 0, correct: body.option === 0, explain: `在线解析${body.round + 1}` });
        }
        if (u.includes('/api/md/room/finish')) {
          finished = true;
          return okData({ status: 'finished', practice: true, ranked: false });
        }
        if (u.includes('/api/md/room/status')) {
          return okData({
            status: finished ? 'finished' : 'playing',
            players: [
              { pid: 'me-pid', name: 'MePlayer', score: finished ? 150 : lastScore },
              { pid: 'opp-pid', name: 'Rival', score: finished ? 30 : 20 },
            ],
          });
        }
        if (u.includes('/api/md/me')) return okData({ rating: 1000 });
        throw new Error('unexpected online fetch ' + method + ' ' + u);
      };
    },
  });

  const { window } = dom;
  const doc = window.document;
  const $ = (id) => doc.getElementById(id);
  try {
    window.eval(BUNDLE.code);
    assert.ok(await until(() => $('olStart')), 'host 等待室渲染 #olStart');
    $('olStart').click();

    for (let r = 0; r < 10; r++) {
      assert.ok(await until(() => {
        const opts = $('battleOptions') && $('battleOptions').querySelectorAll('.battle-opt');
        return opts && opts.length === 4 && !opts[0].disabled && $('battleCur') && $('battleCur').textContent === String(r + 1);
      }), `在线第 ${r + 1} 题就绪`);
      $('battleOptions').querySelectorAll('.battle-opt')[0].click();
      assert.ok(await until(() => {
        const opts = $('battleOptions').querySelectorAll('.battle-opt');
        return $('olNext') && opts[0] && opts[0].classList.contains('correct');
      }), `在线第 ${r + 1} 题服务端确认标绿`);
      $('olNext').click();
    }

    assert.ok(await until(() => $('battleCard').querySelector('.battle-result') && doc.querySelectorAll('#resReviewSlot .rv-item').length === 10),
      '在线结算页与 10 条复盘渲染');
    assert.equal($('battleCard').querySelector('.score-big').textContent, '150 : 30', '服务端权威比分渲染');
    assert.equal(answerBodies.length, 10, '10 道题各上报 1 次 /answer');
    assert.equal(finished, true, '已请求服务端 finish 结算');
    assert.equal($('resPlayAgain'), null, '在线结算页不渲染 AI 再来一局按钮');
    const leftQueue = JSON.parse(window.localStorage.getItem('md_room_ans_queue_v1') || '[]').filter((x) => x.code === 'ABC234');
    assert.equal(leftQueue.length, 0, '作答队列确认后清空');
    assert.deepEqual(errors, [], '在线流程零 jsdomError');
  } finally {
    window.close();
  }
});
