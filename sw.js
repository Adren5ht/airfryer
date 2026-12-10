/* Mode hors ligne : garde une copie des fichiers de l'appli dans la tablette.
   Changer VERSION à chaque mise à jour pour que la tablette récupère les nouveaux fichiers. */
var VERSION = 'airfryer-v5';
var FICHIERS = ['./', 'index.html', 'style.css', 'app.js', 'ingredients.js', 'recettes.js', 'base.js',
  'manifest.json', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(VERSION).then(function (c) { return c.addAll(FICHIERS); }));
  self.skipWaiting();
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (cles) {
    return Promise.all(cles.filter(function (k) { return k !== VERSION; }).map(function (k) { return caches.delete(k); }));
  }));
  self.clients.claim();
});
/* Réseau d'abord (pour avoir les mises à jour), copie locale si pas d'internet. */
self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request, { cache: 'no-store' }).then(function (rep) {
      var copie = rep.clone();
      caches.open(VERSION).then(function (c) { c.put(e.request, copie); });
      return rep;
    }).catch(function () {
      return caches.match(e.request, { ignoreSearch: true });
    })
  );
});
