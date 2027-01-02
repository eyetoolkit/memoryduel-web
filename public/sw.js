/* Self-retiring Service Worker for subdomain → main-domain subdirectory migration.
 * Immediately skips waiting, deletes all Cache Storage entries on activation,
 * and unregisters itself. Registers no fetch handler so all requests go straight
 * to the network without interception. Never force-reloads pages.
 */
self.addEventListener('install', function (event) {
  self.skipWaiting();
});

self.addEventListener('activate', function (event) {
  event.waitUntil((async function () {
    try {
      var keys = await caches.keys();
      await Promise.all(keys.map(function (k) { return caches.delete(k); }));
    } catch (e) { /* ignore */ }
    try {
      await self.registration.unregister();
    } catch (e) { /* ignore */ }
  })());
});
