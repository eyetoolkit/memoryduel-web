/**
 * T8 跨页连续转场（Cross-document View Transitions）— MemoryDuel
 *  1. 仅首页（含语言前缀首页）与 /games/knowledge-duel/lobby 且不含 mode/room/join 参数时启用；
 *     对局、结算、play 等非白名单页不 opt-in、不挂监听。
 *  2. 不拦截链接、不 preventDefault、不 pushState：Firefox / 旧版 Safari 自然普通跳转。
 *  3. 同名 view-transition-name 全局唯一（vt-brand / vt-main）；pagehide（含 bfcache persisted）、
 *     pagereveal 无 VT、finished（含 reject）统一清理。
 *  4. opt-in 通过白名单 HTML 的 <style data-vt-opt-in> 内联声明（不依赖外链样式表加载时序）；
 *     vt.ready 与 vt.finished 在所有分支前挂拒绝兜底，避免中止/跳过产生未处理 rejection。
 */

export const VT_NAMES = {
  brand: 'vt-brand',
  main: 'vt-main',
} as const;

const VT_MARK = 'data-vt-name';
const LOCALE_PREFIX_RE = /^\/(?:en|zh|ja|es|fr|de)(?=\/)/;
const LOCALE_HOME_RE = /^\/(?:en|zh|ja|es|fr|de)$/;
const LOBBY_RE = /^\/games\/knowledge-duel\/lobby$/;
const BLOCKED_PARAMS = ['mode', 'room', 'join'];

interface VTEventLike {
  viewTransition?: {
    ready?: Promise<unknown>;
    finished?: Promise<unknown>;
    skipTransition?: () => void;
  } | null;
  destination?: { url?: string } | null;
  activation?: { entry?: { url?: string } | null } | null;
  url?: string;
}

interface WindowWithFlag extends Window {
  __mdT8ViewTransitionWired?: boolean;
}

export function isViewTransitionPath(pathname: string, search = ''): boolean {
  try {
    const q = new URLSearchParams(search || '');
    for (const key of BLOCKED_PARAMS) {
      if (q.get(key) !== null) return false;
    }
  } catch {
    return false;
  }
  let p = (pathname || '/').toLowerCase();
  if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
  if (p === '') p = '/';
  if (p === '/' || LOCALE_HOME_RE.test(p)) return true;
  const stripped = p.replace(LOCALE_PREFIX_RE, '') || '/';
  return LOBBY_RE.test(stripped);
}

export function isReducedMotion(doc: Document, win: Window): boolean {
  try {
    if (typeof win.matchMedia === 'function' && win.matchMedia('(prefers-reduced-motion: reduce)').matches) return true;
  } catch { /* ignore */ }
  try {
    if (doc.documentElement && doc.documentElement.getAttribute('data-motion') === 'reduced') return true;
  } catch { /* ignore */ }
  return false;
}

function isNameable(el: Element | null | undefined, vw: number, vh: number, doc: Document): el is HTMLElement {
  if (!el || !(el as HTMLElement).style) return false;
  if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') return false;
  const win = doc.defaultView;
  if (win && typeof win.getComputedStyle === 'function') {
    const cs = win.getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return false;
  }
  if (typeof el.getBoundingClientRect !== 'function') return false;
  const r = el.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return false;
  return r.right > 0 && r.bottom > 0 && r.left < vw && r.top < vh;
}

export function clearViewTransitionNames(doc: Document): void {
  const marked = Array.from(doc.querySelectorAll('[' + VT_MARK + ']'));
  for (const node of marked) {
    const el = node as HTMLElement;
    if (el.style && typeof el.style.removeProperty === 'function') el.style.removeProperty('view-transition-name');
    el.removeAttribute(VT_MARK);
  }
}

export function assignViewTransitionNames(doc: Document, win?: Window | null): string[] {
  clearViewTransitionNames(doc);
  const w = win || doc.defaultView;
  const vw = (w && w.innerWidth) || 1024;
  const vh = (w && w.innerHeight) || 768;
  const used = new Set<Element>();

  const brandCandidates = Array.from(
    doc.querySelectorAll('.logo, header .logo, aside .logo, .topbar .logo'),
  );
  for (const el of brandCandidates) {
    if (isNameable(el, vw, vh, doc) && !used.has(el)) {
      (el as HTMLElement).style.setProperty('view-transition-name', VT_NAMES.brand);
      el.setAttribute(VT_MARK, VT_NAMES.brand);
      used.add(el);
      break;
    }
  }

  for (const m of Array.from(doc.querySelectorAll('main'))) {
    if (!used.has(m) && isNameable(m, vw, vh, doc)) {
      (m as HTMLElement).style.setProperty('view-transition-name', VT_NAMES.main);
      m.setAttribute(VT_MARK, VT_NAMES.main);
      break;
    }
  }
  return Array.from(doc.querySelectorAll('[' + VT_MARK + ']')).map((n) => (n as HTMLElement).style.getPropertyValue('view-transition-name'));
}

function safeSkip(vt: NonNullable<VTEventLike['viewTransition']>): void {
  try { if (typeof vt.skipTransition === 'function') vt.skipTransition(); } catch { /* ignore */ }
}

function settleCleanup(vt: NonNullable<VTEventLike['viewTransition']>, doc: Document): void {
  const done = (): void => clearViewTransitionNames(doc);
  const noop = (): void => {};
  try {
    if (vt.ready && typeof vt.ready.then === 'function') vt.ready.then(noop, noop);
    if (vt.finished && typeof vt.finished.then === 'function') vt.finished.then(done, done);
  } catch { /* ignore */ }
}

function resolveDestUrl(ev: VTEventLike): string {
  // 标准跨文档 PageSwapEvent 目的 URL 在 activation.entry.url（实测 Chromium 无 ev.destination / ev.url）
  if (ev.activation && ev.activation.entry && typeof ev.activation.entry.url === 'string' && ev.activation.entry.url) return ev.activation.entry.url;
  if (ev.destination && typeof ev.destination.url === 'string') return ev.destination.url;
  if (typeof ev.url === 'string') return ev.url;
  return '';
}

export function handlePageSwap(ev: VTEventLike, win: Window, doc: Document): void {
  const vt = ev ? ev.viewTransition : null;
  if (!vt) { clearViewTransitionNames(doc); return; }
  settleCleanup(vt, doc);
  if (!isViewTransitionPath(win.location.pathname, win.location.search)) {
    clearViewTransitionNames(doc);
    safeSkip(vt);
    return;
  }
  const rawDest = resolveDestUrl(ev);
  if (rawDest) {
    try {
      const u = new URL(rawDest, win.location.href);
      if (!isViewTransitionPath(u.pathname, u.search)) {
        clearViewTransitionNames(doc);
        safeSkip(vt);
        return;
      }
    } catch { /* keep conservative naming */ }
  }
  if (isReducedMotion(doc, win)) {
    clearViewTransitionNames(doc);
    safeSkip(vt);
    return;
  }
  assignViewTransitionNames(doc, win);
}

export function handlePageReveal(ev: VTEventLike, win: Window, doc: Document): void {
  clearViewTransitionNames(doc);
  const vt = ev ? ev.viewTransition : null;
  if (!vt) return;
  settleCleanup(vt, doc);
  if (!isViewTransitionPath(win.location.pathname, win.location.search)) { safeSkip(vt); return; }
  if (isReducedMotion(doc, win)) {
    safeSkip(vt);
    return;
  }
  assignViewTransitionNames(doc, win);
}

export function handlePageHide(doc: Document): void {
  clearViewTransitionNames(doc);
}

function onUnhandledRejection(ev: PromiseRejectionEvent): void {
  try {
    const reason = ev.reason as { name?: string; message?: string } | null | undefined;
    const name = reason && reason.name ? String(reason.name) : '';
    const msg = reason && typeof reason.message === 'string' ? reason.message : String(reason || '');
    // Cross-document VT aborts (destination opted out after pageswap, or page already revealed)
    // reject a browser-internal promise not exposed as ready/finished. Suppress only that abort.
    if (name === 'InvalidStateError' && msg.indexOf('Transition was aborted') !== -1) {
      ev.preventDefault();
    }
  } catch { /* ignore */ }
}

export function initViewTransitions(win?: Window, doc?: Document): boolean {
  const w = (win || (typeof window !== 'undefined' ? window : null)) as WindowWithFlag | null;
  const d = doc || (typeof document !== 'undefined' ? document : null);
  if (!w || !d) return false;
  if (w.__mdT8ViewTransitionWired) return isViewTransitionPath(w.location.pathname, w.location.search);

  w.addEventListener('pageswap', (ev) => handlePageSwap(ev as unknown as VTEventLike, w, d));
  w.addEventListener('pagereveal', (ev) => handlePageReveal(ev as unknown as VTEventLike, w, d));
  w.addEventListener('pagehide', () => handlePageHide(d));
  w.addEventListener('unhandledrejection', onUnhandledRejection);
  w.__mdT8ViewTransitionWired = true;
  return isViewTransitionPath(w.location.pathname, w.location.search);
}
