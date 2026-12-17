// Сгенерировано scripts/build-sw.mjs. Не редактируйте вручную.
// Стратегия: cache-first для оболочки приложения, network-only для API.
const VERSION = '1.1.0';
const CACHE = 'valuta-' + VERSION;

const PRECACHE = [
  './',
  './index.html',
  './css/style.css',
  './manifest.webmanifest',
  './js/theme-init.js',
  './js/app.js',
  './js/currencies.js',
  './js/rates.js',
  './js/format.js',
  './js/i18n.js',
  './icons/icon-128.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon.ico',
  './icons/favicon.svg',
  './flags/ae.svg',
  './flags/am.svg',
  './flags/ar.svg',
  './flags/au.svg',
  './flags/az.svg',
  './flags/bd.svg',
  './flags/bg.svg',
  './flags/bh.svg',
  './flags/br.svg',
  './flags/by.svg',
  './flags/ca.svg',
  './flags/ch.svg',
  './flags/cl.svg',
  './flags/cn.svg',
  './flags/co.svg',
  './flags/cz.svg',
  './flags/dk.svg',
  './flags/eg.svg',
  './flags/eu.svg',
  './flags/gb.svg',
  './flags/ge.svg',
  './flags/hk.svg',
  './flags/hu.svg',
  './flags/id.svg',
  './flags/il.svg',
  './flags/in.svg',
  './flags/is.svg',
  './flags/jo.svg',
  './flags/jp.svg',
  './flags/ke.svg',
  './flags/kg.svg',
  './flags/kr.svg',
  './flags/kw.svg',
  './flags/kz.svg',
  './flags/lk.svg',
  './flags/ma.svg',
  './flags/md.svg',
  './flags/mx.svg',
  './flags/my.svg',
  './flags/ng.svg',
  './flags/no.svg',
  './flags/np.svg',
  './flags/nz.svg',
  './flags/om.svg',
  './flags/pe.svg',
  './flags/ph.svg',
  './flags/pk.svg',
  './flags/pl.svg',
  './flags/qa.svg',
  './flags/ro.svg',
  './flags/rs.svg',
  './flags/ru.svg',
  './flags/sa.svg',
  './flags/se.svg',
  './flags/sg.svg',
  './flags/th.svg',
  './flags/tj.svg',
  './flags/tn.svg',
  './flags/tr.svg',
  './flags/tw.svg',
  './flags/ua.svg',
  './flags/us.svg',
  './flags/uz.svg',
  './flags/vn.svg',
  './flags/za.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(PRECACHE))
  );
  // Не вызываем skipWaiting(): новая версия ждёт подтверждения пользователя.
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k.startsWith('valuta-') && k !== CACHE).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Запросы к API и другие источники не перехватываем: курсы кэширует приложение.
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      caches.match('./index.html').then((cached) => cached || fetch(req))
    );
    return;
  }

  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy));
        }
        return res;
      });
    })
  );
});
