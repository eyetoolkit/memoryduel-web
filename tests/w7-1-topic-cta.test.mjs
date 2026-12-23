/**
 * W7-1 专题页「用这个主题开一局」+ 试玩第 1 题 契约测试
 * ────────────────────────────────────────────────────────────────
 * 覆盖：
 *  1. 689 个含 #qz-data 的专题页均引用 topic-cta.mjs?v=1，8 个分类页不引用
 *  2. 4 个生成器模板输出该引用（gen-quiz-pages 只在主题页模板）
 *  3. jsdom 实跑：首屏 CTA + 试玩第 1 题插入 .qz-hero，正文/FAQ/Schema 保留
 *  4. 试玩第 1 题选项与 #qz-data 首题一致，答后显示解析 + 看全部入口
 *  5. 双入口 href/data-entry 正确，六语文案齐全
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const TAG = '<script type="module" src="/quiz/topic-cta.mjs?v=1"></script>';

function topicFiles() {
  const out = [];
  const walk = (d) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, ent.name);
      if (ent.isDirectory()) walk(f);
      else if (ent.name === 'index.html' && f.includes('/quiz/') && !f.endsWith('/public/quiz/index.html')) out.push(f);
    }
  };
  walk(path.join(ROOT, 'public'));
  return out.sort();
}

test('W7-1: 689 个专题页各引用 topic-cta.mjs?v=1 恰好一次，8 个分类页 0 次', () => {
  const files = topicFiles();
  let withData = 0, without = 0;
  for (const f of files) {
    const s = fs.readFileSync(f, 'utf8');
    const n = s.split(TAG).length - 1;
    if (s.includes('id="qz-data"')) { assert.equal(n, 1, `${f}: 应有 1 处引用`); withData++; }
    else { assert.equal(n, 0, `${f}: 分类页不应引用`); without++; }
  }
  assert.equal(withData, 689, '专题页数量应为 689');
  assert.equal(without, 8, '分类聚合页数量应为 8');
});

test('W7-1: 4 个生成器模板输出引用，quiz.css?qz4 / quiz.js?qz2|qz1 版本锁未变', () => {
  for (const g of [
    'scripts/quiz/gen-quiz-pages.mjs',
    'scripts/quiz/gen-money-pages.mjs',
    'scripts/quiz/gen-quiz-locales.mjs',
    'scripts/quiz/gen-topic-locales.mjs',
  ]) {
    assert.ok(read(g).includes(TAG), `${g}: 缺 topic-cta.mjs 引用`);
  }
  assert.equal(read('scripts/quiz/gen-quiz-pages.mjs').split(TAG).length - 1, 1,
    'gen-quiz-pages 仅主题页模板插入，hub 不插');
  assert.equal(read('public/quiz/quiz.css').includes('qz-cta'), false, 'W7-1 样式独立文件，不动 quiz.css');
  assert.ok(read('public/quiz/topic-cta.css').includes('html[data-theme="dark"]'), 'W7-1 样式含暗色适配');
});

function runModule(html, url) {
  const dom = new JSDOM(html, { url, runScripts: 'outside-only', pretendToBeVisual: true });
  const src = read('public/quiz/topic-cta.mjs');
  // 模块用动态 import()：jsdom outside-only 下替换为空，仅测 DOM 注入与交互
  const shim = src.replace(/import\('\/js\/[^']+'\)/g, 'Promise.reject(new Error("no-net"))');
  dom.window.eval(shim);
  return dom;
}

test('W7-1: 首屏插入 #qzTopicCta，正文答案键/FAQ/Schema 完整保留', () => {
  const html = read('public/quiz/planets/index.html');
  const dom = runModule(html, 'https://www.memoryduel.com/quiz/planets/');
  const d = dom.window.document;
  const hero = d.querySelector('.qz-hero');
  const cta = d.querySelector('#qzTopicCta');
  assert.ok(cta, '应插入 #qzTopicCta');
  assert.equal(cta.parentElement, hero, '应插在 .qz-hero 内');
  assert.ok(cta.compareDocumentPosition(d.querySelector('.qz-hero h1')) & d.DOCUMENT_POSITION_PRECEDING,
    'CTA 应紧跟 h1，位于首屏');
  assert.ok(d.querySelector('link[href="/quiz/topic-cta.css?v=1"]'), '应按需注入样式');
  assert.ok(d.querySelector('#answers .qz-key'), '答案键保留');
  assert.ok(d.querySelector('#faq'), 'FAQ 保留');
  assert.ok(d.querySelector('script[type="application/ld+json"]'), 'JSON-LD Schema 保留');
  assert.equal(JSON.stringify(dom.window.MD_TOPIC_CTA),
    JSON.stringify({ slug: 'planets', category: 'general', lang: 'en' }));
});

test('W7-1: 试玩第 1 题选项与 #qz-data 一致，答后显示解析 + 看全部入口', () => {
  const html = read('public/quiz/planets/index.html');
  const q0 = JSON.parse(html.match(/<script type="application\/json" id="qz-data">([\s\S]*?)<\/script>/)[1]).q[0];
  const dom = runModule(html, 'https://www.memoryduel.com/quiz/planets/');
  const d = dom.window.document;
  assert.equal(d.querySelector('.qz-try-q').textContent, q0[0], '题干应与首题一致');
  const opts = [...d.querySelectorAll('.qz-try-opt')];
  assert.equal(opts.length, q0[1].length, '选项数一致');
  opts.forEach((b, k) => assert.ok(b.textContent.includes(q0[1][k]), `选项 ${k} 一致`));
  const fb = d.querySelector('.qz-try-fb');
  const seeAll = d.querySelector('.qz-try-all');
  assert.equal(fb.hidden, true, '答题前反馈隐藏');
  assert.equal(seeAll.hidden, true, '答题前看全部隐藏');
  opts[q0[2]].click();
  assert.equal(fb.hidden, false, '答后反馈显示');
  assert.equal(fb.className.includes('ok'), true, '选对显示 ok');
  assert.equal(seeAll.hidden, false, '答后显示看全部');
  assert.ok(seeAll.textContent.includes('15'), '看全部含总题数');
  assert.equal(opts[0].disabled, true, '答后锁定');
});

test('W7-1: 双入口 href/data-entry 正确 + 六语文案齐全', () => {
  const html = read('public/quiz/planets/index.html');
  const dom = runModule(html, 'https://www.memoryduel.com/quiz/planets/');
  const d = dom.window.document;
  const ai = d.querySelector('[data-entry="topic_hero_ai"]');
  const fr = d.querySelector('[data-entry="topic_hero_friend"]');
  assert.ok(ai && fr, '双入口齐备');
  assert.equal(ai.getAttribute('href'), '/train.html?mode=ai&cat=general');
  assert.equal(ai.dataset.track, 'start_duel');
  assert.equal(fr.dataset.mode, 'challenge');
  const src = read('public/quiz/topic-cta.mjs');
  for (const k of ['用这个主题开一局', 'このテーマで対戦', 'Juega este tema', 'Jouer ce thème', 'Dieses Thema spielen']) {
    assert.ok(src.includes(k), `缺文案: ${k}`);
  }
  assert.ok(d.querySelector('main .qz-actions a[href="/quiz/general/"]'), '英文页应补同分类擂台入口');
});

test('W7-1: 中文专题页使用中文文案且不补不存在的分类页', () => {
  const html = read('public/zh/quiz/planets/index.html');
  const dom = runModule(html, 'https://www.memoryduel.com/zh/quiz/planets/');
  const d = dom.window.document;
  assert.ok(d.querySelector('.qz-cta-kicker').textContent.includes('用这个主题开一局'));
  assert.equal(JSON.stringify(dom.window.MD_TOPIC_CTA),
    JSON.stringify({ slug: 'planets', category: 'general', lang: 'zh' }));
  // general 分类在 /zh/quiz/ 下不存在，不应补死链
  assert.equal(d.querySelector('main .qz-actions a[href="/zh/quiz/general/"]'), null);
});
