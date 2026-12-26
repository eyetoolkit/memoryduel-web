import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  VT_NAMES, isViewTransitionPath, isReducedMotion,
  assignViewTransitionNames, clearViewTransitionNames,
  handlePageSwap, handlePageReveal, handlePageHide, initViewTransitions,
} from '../src/shared/view-transition.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const LANGS = ['en', 'zh', 'ja', 'es', 'fr', 'de'];
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}]/u;

function fakeEl(opts = {}) {
  const props = {}, attrs = {};
  if (opts.hidden) attrs['hidden'] = '';
  return {
    style: {
      setProperty(k, v) { props[k] = v; },
      removeProperty(k) { delete props[k]; },
      getPropertyValue(k) { return props[k] || ''; },
    },
    setAttribute(k, v) { attrs[k] = String(v); },
    getAttribute(k) { return k in attrs ? attrs[k] : null; },
    hasAttribute(k) { return k in attrs; },
    removeAttribute(k) { delete attrs[k]; },
    getBoundingClientRect() {
      const x = opts.x ?? 10, y = opts.y ?? 10, w = opts.w ?? 200, h = opts.h ?? 60;
      return { x, y, width: w, height: h, left: x, top: y, right: x + w, bottom: y + h };
    },
    _props: props, _display: opts.display || 'block',
  };
}

function fakeDoc({ sidebarVisible = true } = {}) {
  const logo = fakeEl(sidebarVisible ? { x: 20, y: 20, w: 140, h: 36 } : { x: 0, y: 0, w: 0, h: 0 });
  const main = fakeEl({ x: 0, y: 80, w: 1200, h: 700 });
  const all = [logo, main];
  return {
    documentElement: { getAttribute: () => null },
    defaultView: { getComputedStyle: (el) => ({ display: el._display, visibility: 'visible' }) },
    querySelectorAll(sel) {
      if (sel === '[data-vt-name]') return all.filter((e) => e.hasAttribute('data-vt-name'));
      if (sel.includes('.logo')) return [logo];
      if (sel === 'main') return [main];
      return [];
    },
    _els: { logo, main },
  };
}

function fakeWin(pathname = '/', search = '') {
  const handlers = {};
  return {
    location: { pathname, search, href: `https://www.memoryduel.com${pathname}${search}` },
    innerWidth: 1440, innerHeight: 900,
    addEventListener(t, fn) { (handlers[t] ||= []).push(fn); },
    matchMedia(q) { return { matches: false, media: q }; },
    _handlers: handlers,
  };
}

test('M T8 VT 白名单仅首页与知识大厅稳定路径', () => {
  assert.equal(isViewTransitionPath('/'), true);
  assert.equal(isViewTransitionPath('/zh/'), true);
  assert.equal(isViewTransitionPath('/games/knowledge-duel/lobby/'), true);
  for (const bad of ['/play/', '/train', '/train.html', '/battle/', '/games/sequence-memory/lobby/']) {
    assert.equal(isViewTransitionPath(bad), false, bad);
  }
  for (const q of ['?mode=battle', '?room=ABC123', '?join=1', '?lang=zh&mode=online']) {
    assert.equal(isViewTransitionPath('/', q), false, q);
  }
});

test('M T8 VT 命名唯一、bfcache/无 VT 清理、低动效 skip 与拒绝 Promise 兜底', async () => {
  const doc = fakeDoc({ sidebarVisible: true });
  const names = assignViewTransitionNames(doc, fakeWin());
  assert.deepEqual(names, [VT_NAMES.brand, VT_NAMES.main]);
  assert.equal(doc._els.logo._props['view-transition-name'], 'vt-brand');
  assert.equal(doc._els.main._props['view-transition-name'], 'vt-main');
  handlePageHide(doc);
  assert.equal(doc._els.main._props['view-transition-name'] || '', '');

  const win = fakeWin('/', '');
  let skipped = 0;
  handlePageSwap({ viewTransition: { ready: Promise.resolve(), finished: Promise.resolve(), skipTransition() { skipped++; } }, destination: { url: 'https://www.memoryduel.com/train?mode=ai' } }, win, doc);
  assert.equal(doc._els.main._props['view-transition-name'] || '', '', '非白名单目的页不得分配 name');
  assert.equal(skipped, 1, '非白名单目的页主动 skipTransition：线上实测不 skip 会触发浏览器内部 opt-in disabled 异常');

  win.matchMedia = () => ({ matches: false });
  const src = read('src/shared/view-transition.ts');
  assert.ok(src.includes('vt.ready.then(noop, noop)') && src.includes('vt.finished.then(done, done)'));
  handlePageReveal({ viewTransition: { ready: Promise.reject(new Error('aborted')), finished: Promise.reject(new Error('aborted')) } }, win, doc);
  await new Promise((r) => setTimeout(r, 20));

  const nonWl = fakeWin('/train', '?mode=ai');
  assert.equal(initViewTransitions(nonWl, doc), false);
  assert.ok((nonWl._handlers.unhandledrejection || []).length === 1, '被 mode query 排除但内联了 opt-in 的首页仍挂守卫');
  const wl = fakeWin('/', '');
  assert.equal(initViewTransitions(wl, doc), true);
  assert.equal(initViewTransitions(wl, doc), true);
  assert.deepEqual(Object.keys(wl._handlers).sort(), ['pagehide', 'pageswap', 'pagereveal', 'unhandledrejection'].sort());
  assert.ok(!src.includes("addEventListener('click'") && !src.includes('addEventListener("click"'));
  assert.ok(!/\.pushState\s*\(/.test(src));
});

test('M T8 内联 @view-transition opt-in 恰在 index.html 与 knowledge 大厅两处', () => {
  const allowed = new Set(['index.html', 'games/knowledge-duel/lobby/index.html']);
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (['node_modules', 'dist', '.git', 'legacy'].includes(e.name)) return [];
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return walk(p);
    return e.name.endsWith('.html') ? [p] : [];
  });
  let count = 0;
  for (const f of walk(ROOT)) {
    const rel = path.relative(ROOT, f).replace(/\\/g, '/');
    const html = read(rel);
    if (html.includes('data-vt-opt-in')) {
      assert.ok(allowed.has(rel), `${rel} 不应挂内联 opt-in`);
      assert.ok(html.includes('@view-transition') && html.includes('navigation: auto'));
      count++;
    } else {
      assert.ok(!html.includes('@view-transition'), `${rel} 非白名单不得 opt-in`);
    }
  }
  assert.equal(count, 2);
});

test('M T8 consent-md.css 胶囊化契约（无 !important、顺序正确、≥44px、单行）', () => {
  const css = read('public/css/consent-md.css');
  assert.ok(!css.replace(/\/\*[\s\S]*?\*\//g, '').includes('!important'), 'consent-md.css 声明区禁用 !important');
  assert.ok(css.includes('min-height: 44px') && css.includes('-webkit-line-clamp: 1'));
  assert.ok(css.includes('#duel-consent.duel-consent') && css.includes('border-radius: 999px'));
  assert.ok(css.includes('opacity: 1'));
  assert.ok(read('games/knowledge-duel/lobby/index.html').indexOf('/css/consent-md.css') > read('games/knowledge-duel/lobby/index.html').indexOf('/shared/consent.css'));
});

test('M T8 manifest 删除 data-SVG emoji 图标，保留 3 个 PNG 与 start_url/theme/background', () => {
  for (const suffix of ['', '.en', '.zh', '.ja', '.es', '.fr', '.de']) {
    const j = JSON.parse(read(`public/manifest${suffix}.webmanifest`));
    assert.deepEqual(j.icons.map((i) => i.src), ['/icon-192.png', '/icon-512.png', '/icon-maskable-512.png']);
    assert.equal(j.theme_color, '#F4F5F9');
    assert.equal(j.background_color, '#F4F5F9');
    assert.equal(j.start_url, suffix ? `/?lang=${suffix.slice(1)}` : '/');
  }
});

test('M T8 铬层 emoji 换 SVG、AI 标题走既有 home.feat_ai、词典与 dictVersion=94 未动', () => {
  const kb = read('games/knowledge-duel/lobby/index.html');
  const play = read('public/play/index.html');
  for (const h of [kb, play]) {
    assert.ok(!h.includes('data-i18n="home_v2.tab_ai"'));
    assert.ok(h.includes('data-i18n="home.feat_ai"'));
  }
  assert.ok(!kb.includes('aria-hidden="true">⚡<') && !kb.includes('aria-hidden="true">🏠<'));
  assert.ok(!play.includes('card-ico" aria-hidden="true">📅<'));
  const ai = read('src/train/ai.ts');
  assert.ok(!ai.includes("'💡 ' +") && ai.includes('stroke-width="1.75"'));
  const kl = read('src/pages/knowledge-lobby.ts');
  assert.ok(!kl.includes("'🎯'") && kl.includes('categoryIconSvg'));
  for (const lang of LANGS) {
    const d = JSON.parse(read(`public/i18n/${lang}.json`));
    assert.ok(d.home && typeof d.home.feat_ai === 'string' && !EMOJI.test(d.home.feat_ai));
  }
  for (const f of ['index.html', 'games/knowledge-duel/lobby/index.html', 'public/play/index.html']) {
    assert.ok(read(f).includes('dictVersion:94'), `${f} dictVersion 必须保持 94`);
  }
});


test('M T8 unhandledrejection 精准兜底仅拦截跨页 VT 中止异常', () => {
  const doc = fakeDoc();
  const win = fakeWin('/', '');
  assert.equal(initViewTransitions(win, doc), true);
  const fns = win._handlers.unhandledrejection || [];
  assert.equal(fns.length, 1);
  let prevented = 0;
  fns[0]({ reason: { name: 'InvalidStateError', message: 'Transition was aborted because of invalid state. ViewTransition opt-in disabled' }, preventDefault() { prevented++; } });
  assert.equal(prevented, 1);
  fns[0]({ reason: new Error('app error'), preventDefault() { prevented++; } });
  fns[0]({ reason: { name: 'TypeError', message: 'Transition was aborted elsewhere' }, preventDefault() { prevented++; } });
  assert.equal(prevented, 1);
});

test('T8 resolveDestUrl 优先读取真实 Chromium PageSwapEvent.activation.entry.url 并对非白名单目的 skip', () => {
  let skipped = 0;
  const fakeWin = { location: { pathname: '/games/knowledge-duel/lobby/', search: '', href: 'https://www.memoryduel.com/games/knowledge-duel/lobby/' }, matchMedia: () => ({ matches: false }) };
  const fakeDoc = { defaultView: fakeWin, documentElement: { getAttribute: () => null }, body: { classList: { contains: () => false } }, querySelectorAll: () => [] };
  const evObj = {
    viewTransition: { ready: Promise.resolve(), finished: Promise.resolve(), skipTransition() { skipped++; } },
    activation: { entry: { url: 'https://www.memoryduel.com/train' } },
  };
  handlePageSwap(evObj, fakeWin, fakeDoc);
  assert.equal(skipped, 1, 'activation.entry.url 为非白名单时源 pageswap 必须主动 skipTransition');
});
