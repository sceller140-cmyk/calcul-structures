/* Mode hors connexion : réseau d'abord (pour recevoir les mises à jour), copie locale sinon.
   index.html contient toute l'application. */
const CACHE = "structures-2";
const FICHIERS = ["./", "icone.png", "manifest.webmanifest"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FICHIERS)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(noms => Promise.all(noms.filter(n => n !== CACHE).map(n => caches.delete(n))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", e => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const local = await cache.match(e.request.mode === "navigate" ? "./" : e.request, { ignoreSearch: true });
    const reseau = fetch(e.request).then(r => {
      if (r.ok && !r.redirected) cache.put(e.request, r.clone());
      return r;
    });
    if (!local) return reseau;
    // Au-delà de 3 s de réseau lent, on sert la copie locale
    const attente = new Promise(ok => setTimeout(() => ok(local), 3000));
    return Promise.race([reseau.catch(() => local), attente]);
  })());
});
