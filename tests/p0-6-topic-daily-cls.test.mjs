/**
 * P0-6 Topic 预渲染 CTA + Daily CLS 契约测试
 * ────────────────────────────────────────────────────────────────
 * 覆盖：
 *  1. build / build:beta 在 vite build 后执行 prepare-topic-cta.mjs，注册进 pnpm test
 *  2. public/ 源专题页零污染（无静态 qzTopicCta、TAG 版本锁不变）
 *  3. prepareTopicHtml 预渲染结构与动态 topic-cta.mjs 注入结果六语逐字一致
 *  4. prepareTopicHtml 幂等、非专题页跳过、首题与选项 HTML 转义无 XSS
 *  5. 静态 CTA 经 topic-cta.mjs hydrate 后交互完整、重复执行不重复绑定/插链接
 *  6. Daily 内联 optional 字体、预渲染主题按钮、常驻 chips 高度与排行榜骨架
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { prepareTopicHtml } from '../scripts/quiz/prepare-topic-cta.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const TAG = '<script type="module" src="/quiz/topic-cta.mjs?v=1"></script>';
const pkg = JSON.parse(read('package.json'));

function runTopicScript(html, url) {
  const dom = new JSDOM(html, { url, runScripts: 'outside-only', pretendToBeVisual: true });
  const src = read('public/quiz/topic-cta.mjs');
  const shim = src.replace(/import\('\/js\/[^']+'\)/g, 'Promise.reject(new Error("no-net"))');
  dom.window.eval(shim);
  return { dom, shim };
}

function cardSnapshot(doc) {
  const t = (sel) => { const n = doc.querySelector(sel); return n ? n.textContent : null; };
  const ai = doc.querySelector('[data-entry="topic_hero_ai"]');
  const fr = doc.querySelector('[data-entry="topic_hero_friend"]');
  return {
    kicker: t('.qz-cta-kicker'),
    sub: t('.qz-cta-sub'),
    label: t('.qz-try-label'),
    q: t('.qz-try-q'),
    opts: [...doc.querySelectorAll('.qz-try-opt')].map((b) => b.textContent),
    seeAll: t('.qz-try-all'),
    seeAllHidden: doc.querySelector('.qz-try-all').hidden,
    fbHidden: doc.querySelector('.qz-try-fb').hidden,
    aiHref: ai && ai.getAttribute('href'),
    aiText: ai && ai.textContent,
    frText: fr && fr.textContent,
    frMode: fr && fr.dataset.mode,
  };
}

test('P0-6: package.json 构建链与测试列表已接入，dictVersion 未动', () => {
  for (const key of ['build', 'build:beta']) {
    const s = pkg.scripts[key];
    const vi = s.indexOf('vite build');
    const pi = s.indexOf('node scripts/quiz/prepare-topic-cta.mjs');
    assert.ok(vi >= 0 && pi > vi, `${key}: prepare-topic-cta 必须在 vite build 之后执行`);
  }
  assert.ok(pkg.scripts.test.includes('tests/p0-6-topic-daily-cls.test.mjs'));
  assert.ok(read('public/daily/index.html').includes('dictVersion:94,'), 'dictVersion 保持 94');
});

test('P0-6: public/ 源专题页未被预渲染污染，topic-cta.mjs?v=1 引用保持 1 次', () => {
  for (const f of ['public/quiz/planets/index.html', 'public/quiz/actors/index.html', 'public/zh/quiz/planets/index.html']) {
    const s = read(f);
    assert.ok(!s.includes('id="qzTopicCta"'), `${f}: 源文件不应静态写入 qzTopicCta`);
    assert.equal(s.split(TAG).length - 1, 1, `${f}: TAG 引用次数须为 1`);
  }
});

test('P0-6: 预渲染静态卡片与动态注入在六语下文本与属性完全一致', () => {
  const baseEn = read('public/quiz/planets/index.html');
  const cases = [
    { lang: 'en', file: 'public/quiz/planets/index.html', rel: 'quiz/planets/index.html', url: 'https://www.memoryduel.com/quiz/planets/' },
    { lang: 'zh', file: 'public/zh/quiz/planets/index.html', rel: 'zh/quiz/planets/index.html', url: 'https://www.memoryduel.com/zh/quiz/planets/' },
  ];
  for (const lang of ['ja', 'de', 'es', 'fr']) {
    cases.push({
      lang,
      raw: baseEn.replace('<html lang="en"', `<html lang="${lang}"`),
      rel: `${lang}/quiz/planets/index.html`,
      url: `https://www.memoryduel.com/${lang}/quiz/planets/`,
    });
  }
  for (const c of cases) {
    const raw = c.raw || read(c.file);
    const r = prepareTopicHtml(raw, { pageRel: c.rel });
    assert.equal(r.changed, true, `${c.lang}: 应发生预渲染转换`);
    const sDoc = new JSDOM(r.html, { url: c.url }).window.document;
    const dDom = runTopicScript(raw, c.url).dom;
    assert.deepEqual(cardSnapshot(sDoc), cardSnapshot(dDom.window.document), `${c.lang}: 静态预渲染须与动态注入一致`);
  }
});

test('P0-6: 幂等、非专题页跳过、首题与选项 XSS 转义', () => {
  const raw = read('public/quiz/planets/index.html');
  const once = prepareTopicHtml(raw, { pageRel: 'quiz/planets/index.html' });
  const twice = prepareTopicHtml(once.html, { pageRel: 'quiz/planets/index.html' });
  assert.equal(twice.changed, false);
  assert.equal(twice.html, once.html, '二次转换字符串须完全一致');

  const hub = read('public/quiz/index.html');
  assert.equal(prepareTopicHtml(hub, { pageRel: 'quiz/index.html' }).changed, false, 'hub 不应转换');
  const catLike = raw.replace(/<script type="application\/json" id="qz-data">[\s\S]*?<\/script>/, '');
  assert.equal(prepareTopicHtml(catLike, { pageRel: 'quiz/geography/index.html' }).changed, false, '无 qz-data 分类页不转换');

  const badStr = '<img src=x onerror=alert(1)>';
  const dataM = raw.match(/(<script type="application\/json" id="qz-data">)([\s\S]*?)(<\/script>)/);
  const j = JSON.parse(dataM[2]);
  j.q[0][0] = badStr;
  j.q[0][1][0] = badStr;
  const xssHtml = raw.slice(0, dataM.index) + dataM[1] + JSON.stringify(j) + dataM[3] + raw.slice(dataM.index + dataM[0].length);
  const xssOut = prepareTopicHtml(xssHtml, { pageRel: 'quiz/planets/index.html' }).html;
  const xd = new JSDOM(xssOut).window.document;
  const ctaEl = xd.querySelector('#qzTopicCta');
  assert.ok(ctaEl && !ctaEl.innerHTML.includes('<img'), 'CTA 内部不得包含未转义 img 标签');
  assert.equal(xd.querySelector('.qz-try-q').textContent, badStr);
  assert.equal(xd.querySelectorAll('.qz-try-q img, .qz-try-opt img').length, 0);
});

test('P0-6: 静态 CTA hydrate 后试玩/双入口/同分类链接正常且幂等', () => {
  const raw = read('public/quiz/planets/index.html');
  const { html } = prepareTopicHtml(raw, { pageRel: 'quiz/planets/index.html' });
  const { dom, shim } = runTopicScript(html, 'https://www.memoryduel.com/quiz/planets/');
  const d = dom.window.document;
  assert.equal(d.querySelectorAll('#qzTopicCta').length, 1, '只能有 1 个 CTA');
  assert.equal(d.querySelector('#qzTopicCta').getAttribute('data-md-bound'), '1');
  assert.equal(d.querySelectorAll('link[href="/quiz/topic-cta.css?v=1"]').length, 1, '样式 link 不重复');
  assert.equal(d.querySelector('.qz-hero h1').nextElementSibling.id, 'qzTopicCta', '静态 CTA 紧跟 h1');

  const opts = [...d.querySelectorAll('.qz-try-opt')];
  const q0 = JSON.parse(d.getElementById('qz-data').textContent).q[0];
  opts[q0[2]].click();
  assert.equal(d.querySelector('.qz-try-fb').hidden, false);
  assert.ok(d.querySelector('.qz-try-fb').className.includes('ok'));
  assert.equal(d.querySelector('.qz-try-all').hidden, false);
  assert.equal(opts[0].disabled, true);
  assert.equal(d.querySelector('[data-entry="topic_hero_ai"]').getAttribute('href'), '/train?mode=ai&cat=general');
  assert.ok(d.querySelector('main .qz-actions a[href="/quiz/general/"]'), '补同分类入口');
  assert.deepEqual(JSON.parse(JSON.stringify(dom.window.MD_TOPIC_CTA)), { slug: 'planets', category: 'general', lang: 'en' });

  // 重复执行脚本：data-md-bound 拦截，不重复绑定、不重复插分类链接
  dom.window.eval(shim);
  assert.equal(d.querySelectorAll('main .qz-actions a[href="/quiz/general/"]').length, 1);
  assert.equal(d.querySelectorAll('#qzTopicCta').length, 1);
});

test('P0-6: Daily 预渲染主题按钮、optional 字体、chips 常驻与骨架预留', () => {
  const html = read('public/daily/index.html');
  assert.ok(html.includes('<div class="kd-chips" id="kdChips">'), 'kdChips 初始不得带 hidden');
  assert.match(html, /<nav class="kd-nav">[\s\S]*?class="md-theme"[\s\S]*?Switch to dark[\s\S]*?<\/nav>/, 'nav 内须预渲染 md-theme 按钮');
  assert.ok(html.includes('M20 13A8 8 0 1 1 11 4a6.5 6.5 0 0 0 9 9z'), '预渲染图标须与 theme.js ICON_MOON 一致');
  assert.ok((html.match(/font-display:optional/g) || []).length >= 3, '三处 @font-face 均用 optional');
  assert.ok(html.includes("--kd-disp:'Space Grotesk Daily'") && html.includes("--kd-ui:'Sora Daily'"));
  assert.ok(html.includes("--font-sans:'Sora Daily'") && html.includes("--font-display:'Space Grotesk Daily'"), '须覆盖 tokens.css 的 swap 字体变量');
  assert.ok(html.includes('html body{\n    font-family:var(--kd-ui);'), '内联 body 字体优先级须高于后置 ui-kit.css 的 body 规则');
  assert.ok(html.includes('min-height:76px'), '移动端 chips 须预留两行高度');
  assert.ok(!html.includes("$('kdSub').textContent ="), 'kdSub 已静态预渲染，boot 不得覆写（防词典未就绪英文兜底替换中文）');
  const boardM = html.match(/<div id="kdBoard">([\s\S]*?)<\/div>\s*<\/section>/);
  assert.ok(boardM, '找到 kdBoard');
  assert.equal((boardM[1].match(/class="kd-skel-row"/g) || []).length, 10, '初始放 10 行骨架对齐真实 10 行榜高');
});
