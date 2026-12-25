#!/usr/bin/env node
/* ============================================================
 * P0-6：Topic 专题页 #qzTopicCta 构建期静态预渲染（消除 CLS）
 * ------------------------------------------------------------
 * 背景：topic-cta.mjs 原先在浏览器端向 .qz-hero 的 h1 后动态插入整张
 * 卡片并异步注入 topic-cta.css，弱网下首屏已渲染后被推走 ~600px，
 * 实测 CLS 0.29–0.44（审计 Lighthouse 0.298）。
 *
 * 本脚本在 vite build 之后对 dist/ 产物做后处理：
 *   1) 在 <head> 同步写入 <link rel="stylesheet" href="/quiz/topic-cta.css?v=1">；
 *   2) 将「试玩第 1 题 + 双入口」按原 I18N/结构静态写进 h1 之后。
 * 浏览器端 topic-cta.mjs 检测到已有 #qzTopicCta 时只 hydrate 事件，
 * 不再插入 DOM；无 JS 时也直接可见完整试玩内容。
 *
 * 只改 dist/，不改 public/ 下 689 个已提交 HTML（不动 w7-1 版本锁测试、
 * 不产生数百个文件的 diff 爆炸）。可重复执行（幂等）。
 * ============================================================ */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const CSS_LINK = '<link rel="stylesheet" href="/quiz/topic-cta.css?v=1">';
const KEY = ['A', 'B', 'C', 'D', 'E', 'F'];

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 从 topic-cta.mjs 源码读取唯一 I18N 真相源，避免两份文案漂移 */
function loadI18nFromSource(sourceText) {
  const m = sourceText.match(/var I18N = (\{[\s\S]*?\n  \});/);
  if (!m) throw new Error('prepare-topic-cta: 未能从 topic-cta.mjs 提取 I18N');
  const obj = vm.runInNewContext('(' + m[1] + ')', Object.create(null), { timeout: 1000 });
  return JSON.parse(JSON.stringify(obj));
}

function pickLang(html, pageRel) {
  const prefixMatch = String(pageRel).replace(/\\/g, '/').match(/^(?:zh|ja|de|es|fr)\//);
  const htmlLangMatch = html.match(/<html\b[^>]*\blang="([^"]+)"/i);
  const raw = ((prefixMatch && prefixMatch[1]) || (htmlLangMatch && htmlLangMatch[1]) || 'en').toLowerCase();
  if (raw.indexOf('zh') === 0) return 'zh';
  return /^(en|ja|es|fr|de)$/.test(raw) ? raw : 'en';
}

export function buildTopicCtaStaticHtml({ Q0, total, lang, T, cat }) {
  const opts = Q0[1].map((opt, k) =>
    `<button class="qz-try-opt" type="button"><span class="k">${KEY[k] || String(k + 1)}</span><span>${escapeHtml(opt)}</span></button>`
  ).join('');
  const aiHref = '/train?mode=ai&amp;cat=' + encodeURIComponent(cat);
  return [
    `<div class="qz-cta" id="qzTopicCta" data-p06-static="1">`,
    `<div class="qz-cta-head"><p class="qz-cta-kicker">${escapeHtml(T.kicker)}</p><p class="qz-cta-sub">${escapeHtml(T.sub)}</p></div>`,
    `<div class="qz-tryout">`,
    `<p class="qz-try-label">${escapeHtml(T.tryout)}</p>`,
    `<p class="qz-try-q">${escapeHtml(Q0[0])}</p>`,
    `<div class="qz-try-opts">${opts}</div>`,
    `<p class="qz-try-fb" hidden></p>`,
    `<a class="qz-try-all" href="#play" hidden>${escapeHtml(T.seeAll + total + T.allRest)}</a>`,
    `</div>`,
    `<div class="qz-cta-actions">`,
    `<a class="qz-cta-btn primary" href="${aiHref}" data-track="start_duel" data-entry="topic_hero_ai" data-mode="ai">${escapeHtml(T.ai)}</a>`,
    `<button class="qz-cta-btn ghost" type="button" data-track="start_duel" data-entry="topic_hero_friend" data-mode="challenge">${escapeHtml(T.friend)}</button>`,
    `</div>`,
    `</div>`,
  ].join('\n');
}

/**
 * 转换单个专题页 HTML。非专题页（hub / 8 个分类聚合页）原样返回 changed:false。
 */
export function prepareTopicHtml(html, { pageRel = 'quiz/actors/index.html', i18n, catBySlug } = {}) {
  if (!html.includes('id="qz-data"') || !html.includes('topic-cta.mjs')) {
    return { html, changed: false, reason: 'not-topic' };
  }
  let out = html;
  let changed = false;

  if (!out.includes('href="/quiz/topic-cta.css')) {
    const headEnd = out.indexOf('</head>');
    if (headEnd < 0) return { html, changed: false, reason: 'no-head' };
    out = out.slice(0, headEnd) + '  ' + CSS_LINK + '\n' + out.slice(headEnd);
    changed = true;
  }

  if (!out.includes('id="qzTopicCta"')) {
    const heroMatch = out.match(/<header\b[^>]*\bclass="[^"]*\bqz-hero\b[^"]*"[^>]*>/);
    if (!heroMatch) return { html, changed: false, reason: 'no-hero' };
    const afterHero = heroMatch.index + heroMatch[0].length;
    const rest = out.slice(afterHero);
    const h1Match = rest.match(/<h1\b[^>]*>[\s\S]*?<\/h1>/);
    if (!h1Match) return { html, changed: false, reason: 'no-h1' };

    const dataMatch = out.match(/<script type="application\/json" id="qz-data">([\s\S]*?)<\/script>/);
    if (!dataMatch) return { html, changed: false, reason: 'no-data' };
    let DATA;
    try { DATA = JSON.parse(dataMatch[1]); } catch (e) { return { html, changed: false, reason: 'bad-json' }; }
    const QS = DATA && DATA.q;
    if (!Array.isArray(QS) || !QS.length || !Array.isArray(QS[0][1]) || !QS[0][1].length) {
      return { html, changed: false, reason: 'bad-q0' };
    }

    const labels = i18n || loadI18nFromSource(fs.readFileSync(path.join(ROOT, 'public/quiz/topic-cta.mjs'), 'utf8'));
    const lang = pickLang(html, pageRel);
    const T = labels[lang] || labels.en;
    const normPath = String(pageRel).replace(/\\/g, '/').replace(/\/index\.html$/, '');
    const segs = normPath.split('/').filter(Boolean);
    const slug = segs[segs.length - 1] || '';
    const map = catBySlug || extractCatMap();
    const cat = map[slug] || 'general';

    const staticCta = buildTopicCtaStaticHtml({ Q0: QS[0], total: QS.length, lang, T, cat });
    const insertAt = afterHero + h1Match.index + h1Match[0].length;
    out = out.slice(0, insertAt) + '\n' + staticCta + out.slice(insertAt);
    changed = true;
  }

  return { html: out, changed };
}

function extractCatMap() {
  const src = fs.readFileSync(path.join(ROOT, 'public/quiz/topic-cta.mjs'), 'utf8');
  const m = src.match(/var CAT_BY_SLUG = (\{[^;]+\});/);
  if (!m) return {};
  return JSON.parse(m[1]);
}

export function runPrepareTopicCta(distDir = path.join(ROOT, 'dist')) {
  const i18n = loadI18nFromSource(fs.readFileSync(path.join(ROOT, 'public/quiz/topic-cta.mjs'), 'utf8'));
  const catBySlug = extractCatMap();
  let scanned = 0, updated = 0;
  const failures = [];

  function walk(dir) {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full);
      } else if (ent.name === 'index.html') {
        const relToDist = path.relative(distDir, full).replace(/\\/g, '/');
        const isTopicDir = /^quiz\/[^/]+\/index\.html$/.test(relToDist) || /^(zh|ja|de|es|fr)\/quiz\/[^/]+\/index\.html$/.test(relToDist);
        if (!isTopicDir) continue;
        scanned++;
        const src = fs.readFileSync(full, 'utf8');
        const r = prepareTopicHtml(src, { pageRel: relToDist, i18n, catBySlug });
        if (r.html.includes('id="qz-data"') && !r.html.includes('id="qzTopicCta"')) {
          failures.push({ file: relToDist, reason: r.reason || 'unknown' });
        }
        if (r.changed) {
          fs.writeFileSync(full, r.html, { encoding: 'utf8' });
          updated++;
        }
      }
    }
  }
  const quizRoots = [path.join(distDir, 'quiz')];
  for (const lang of ['zh', 'ja', 'de', 'es', 'fr']) quizRoots.push(path.join(distDir, lang, 'quiz'));
  for (const qRoot of quizRoots) walk(qRoot);
  console.log(`[topic-cta] P0-6 静态预渲染完成：扫描 ${scanned} 页，更新 ${updated} 页，未预渲染专题页 ${failures.length} 个`);
  if (failures.length) {
    console.error('[topic-cta] 以下专题页未能预渲染：', failures.slice(0, 10));
    throw new Error('prepare-topic-cta failed on ' + failures.length + ' pages');
  }
  return { scanned, updated, failures };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) runPrepareTopicCta();
