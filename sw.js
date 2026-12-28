/* Mode hors connexion : réseau d'abord (pour recevoir les mises à jour), copie locale sinon. */
const CACHE = "structures";
const FICHIERS = ["./", "index.html", "style.css", "compat.js", "calcul.js", "exemples.js", "dessin.js", "app.js",
                  "icone.png", "manifest.webmanifest"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FICHIERS)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

self.addEventListener("fetch", e => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    // Au-delà de 3 s de réseau lent, on sert la copie locale
    const reseau = fetch(e.request).then(r => { if (r.ok) cache.put(e.request, r.clone()); return r; });
    const local = await cache.match(e.request, { ignoreSearch: true });
    if (!local) return reseau;
    const attente = new Promise(ok => setTimeout(() => ok(local), 3000));
    return Promise.race([reseau.catch(() => local), attente]);
  })());
});
