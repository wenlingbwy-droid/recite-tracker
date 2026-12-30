const CACHE_NAME = 'recite-tracker-v2.8.2';
const ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icons/icon.svg',
  './css/style.css?v=2.8.2',
  './js/data.js?v=2.8.2',
  './js/data_rxl.js?v=2.8.2',
  './js/data_xxbj.js?v=2.8.2',
  './js/data_chants.js?v=2.8.2',
  './js/mask.js?v=2.8.2',
  './js/store.js?v=2.8.2',
  './js/audio.js?v=2.8.2',
  './js/app.js?v=2.8.2'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== CACHE_NAME && k !== 'recite-audio-cache-v1')
          .map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

// Network-First：有網路時優先抓最新版，離線時自動回退快取
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || !request.url.startsWith(self.location.origin)) {
    return;
  }
  event.respondWith(
    fetch(request)
      .then((res) => {
        if (res && res.status === 200) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
        }
        return res;
      })
      .catch(() => caches.match(request))
  );
});
