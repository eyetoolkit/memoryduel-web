/* ═══════════════════════════════════════════════════════════════
   MemoryDuel · 首页异步战书懒加载器（P0-7）
   ────────────────────────────────────────────────────────────────
   首页绝大多数访客不会发起战书，首屏不再静态加载 challenge-report.mjs（24KB 源码）
   及其 3 个静态子模块（share-benchmark / share-platform-copy / recall-mode）。
   仅在以下情况动态 import('/js/challenge-report.mjs?v=1')（模块 URL 缓存 Promise，只拉一次）：
     ① 用户点击 [data-challenge-create] 战书按钮；
     ② URL 带 challenge / challenge_id / challengeId 参数；
     ③ body 带 data-challenge-id（战报容器）。
   点击首单由本加载器直接调 window.MD_CHALLENGE.createChallengeAndGo 发起，
   随后移除自身 document 捕获委托，后续点击完全交给模块原生绑定，杜绝双 POST。
   ═══════════════════════════════════════════════════════════════ */

const REPORT_URL = '/js/challenge-report.mjs?v=1';

export function hasChallengeParam(win) {
  try {
    const q = new URLSearchParams((win.location && win.location.search) || '');
    return ['challenge', 'challenge_id', 'challengeId'].some((k) => q.has(k));
  } catch (_) {
    return false;
  }
}

const mountedDocs = new WeakSet();

export function mountChallengeLazy(options = {}) {
  const win = options.win || window;
  const doc = options.doc || document;
  const importFn = options.importFn || (() => import(REPORT_URL));
  if (mountedDocs.has(doc)) return { load: () => Promise.resolve(win.MD_CHALLENGE || null) };
  mountedDocs.add(doc);

  const cid = doc.body ? doc.body.getAttribute('data-challenge-id') : null;
  let modPromise = null;

  function load() {
    if (!modPromise) {
      modPromise = Promise.resolve(importFn()).then(
        () => win.MD_CHALLENGE || null,
        (err) => { modPromise = null; throw err; }, // 失败重置缓存，允许下次点击重试
      );
    }
    return modPromise;
  }

  // 带 challenge 参数或战报容器：直接按需加载（模块顶层自会完成自动挂载与按钮绑定）
  if (hasChallengeParam(win) || cid) {
    load().catch(() => {});
    return { load };
  }

  if (!doc.querySelector('[data-challenge-create]')) return { load };

  let loaded = false;
  let creating = false;

  function cleanup() {
    doc.removeEventListener('click', onClick, true);
  }

  function onClick(e) {
    const target = e.target;
    const btn = target && typeof target.closest === 'function' ? target.closest('[data-challenge-create]') : null;
    if (!btn) return;
    if (loaded) {
      cleanup();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (creating) return; // 模块加载/建单途中防连点双发
    creating = true;
    load().then((m) => {
      loaded = true;
      cleanup();
      if (m && typeof m.createChallengeAndGo === 'function') {
        return m.createChallengeAndGo({ category: btn.dataset.category || 'general' });
      }
      return undefined;
    }).catch(() => {}).finally(() => {
      creating = false;
    });
  }

  doc.addEventListener('click', onClick, true);
  return { load };
}

// 仅在真实浏览器环境自动挂载（node --test 下由测试显式传入 doc/win/importFn，避免自动挂载抢占测试桩）
if (typeof window !== 'undefined' && typeof document !== 'undefined'
  && !(typeof process !== 'undefined' && process.env && process.env.NODE_TEST_CONTEXT)) {
  mountChallengeLazy();
}
