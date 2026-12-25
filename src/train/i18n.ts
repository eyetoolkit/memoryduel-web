/**
 * P1-1：i18n、URL 与文本转义基础工具（从 train.html 内联引擎原样抽离）。
 * 行为与原版完全一致：字典未就绪时 T() 返回第 4 参 fallback 文案而非裸 key（P0-3）。
 */

/** 非空 DOM 查询助手：页面模板固定包含这些节点，集中处理 strictNullChecks */
export function $id(id: string): HTMLElement {
  return document.getElementById(id) as HTMLElement;
}

export function T(key: string, fallback?: string): string {
  try {
    const w = window as any;
    if (w.__t) return w.__t(key, {}, undefined, fallback);
    if (w.t) return w.t(key, {}, undefined, fallback);
    if (w.i18n && w.i18n.t) return w.i18n.t(key, {}, undefined, fallback);
  } catch (e) { /* ignore */ }
  return fallback != null ? fallback : key;
}

export function getLang(): string {
  /* Prefer URL ?lang= (home always passes it into train). i18n may still be
     null when the battle module boots before deferred i18n.js finishes. */
  try {
    const u = new URLSearchParams(location.search).get('lang');
    if (u) {
      const ul = String(u).split('-')[0].toLowerCase();
      if (['en', 'zh', 'ja', 'es', 'fr', 'de'].indexOf(ul) >= 0) return ul;
    }
  } catch (e) { /* ignore */ }
  try {
    const pm = (location.pathname || '').match(/^\/(zh|ja|de|es|fr)(\/|$)/);
    if (pm) return pm[1];
  } catch (e) { /* ignore */ }
  try {
    const iw = (window as any).i18n;
    if (iw && iw.getLang) {
      const il = iw.getLang();
      if (il) return String(il).split('-')[0].toLowerCase();
    }
  } catch (e) { /* ignore */ }
  return 'en';
}

export function zhOnly(zh: string, en?: string): string {
  return getLang() === 'zh' ? zh : (en || zh);
}

export function homeUrl(): string {
  try {
    const pm = (location.pathname || '').match(/^\/(zh|ja|de|es|fr)(\/|$)/);
    if (pm) return '/' + pm[1] + '/';
  } catch (e) { /* ignore */ }
  return '/';
}

export function escHtml(s: unknown): string {
  const map: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => map[c]);
}

export function shuffleArr<T>(a: T[]): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}
