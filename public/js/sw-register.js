/* Service Worker 注册 —— MemoryDuel
   注册失败一律静默：SW 只是「锦上添花的离线能力」，
   任何注册失败都不能影响游戏本身（红线性：静默降级，不冒泡）。
   只在 HTTPS / localhost 下注册（SW 依赖 Secure Context）。 */
(function () {
  try {
    if (!('serviceWorker' in navigator)) return;
    if (!(window.isSecureContext || location.hostname === 'localhost')) return;
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('/sw.js').catch(function () { /* 静默 */ });
    });
  } catch (e) { /* 静默 */ }
})();

/* Subdirectory migration: load bridge-migrate helper (best-effort, silent, external self script). */
(function () {
  try {
    function loadBridge() {
      try {
        if (document.querySelector('script[data-bridge-migrate]')) return;
        var s = document.createElement('script');
        s.src = '/js/bridge-migrate.js';
        s.defer = true;
        s.setAttribute('data-bridge-migrate', '1');
        (document.head || document.documentElement).appendChild(s);
      } catch (e) { /* ignore */ }
    }
    if (document.readyState === 'complete') loadBridge();
    else window.addEventListener('load', loadBridge, { once: true });
  } catch (e) { /* ignore */ }
})();
