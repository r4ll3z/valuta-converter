// Генерирует app/sw.js со списком всех ресурсов для офлайн-кэша.
// Запуск: node scripts/build-sw.mjs [версия]
import { CURRENCIES } from '../app/js/currencies.js';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const VERSION = process.argv[2] || '1.0.0';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

const CORE = [
  './', './index.html', './css/style.css', './manifest.webmanifest',
  './js/theme-init.js', './js/app.js', './js/currencies.js', './js/rates.js', './js/format.js', './js/i18n.js',
  './icons/icon-128.png', './icons/icon-192.png', './icons/icon-512.png',
  './icons/icon-maskable-512.png', './icons/apple-touch-icon.png',
  './icons/favicon.ico', './icons/favicon.svg',
];
const FLAGS = [...new Set(CURRENCIES.map((c) => c.flag))].sort().map((f) => `./flags/${f}.svg`);
const PRECACHE = [...CORE, ...FLAGS];

const list = (arr) => arr.map((x) => `  '${x}',`).join('\n');

const sw = `// Сгенерировано scripts/build-sw.mjs. Не редактируйте вручную.
// Стратегия: cache-first для оболочки приложения, network-only для API.
const VERSION = '${VERSION}';
const CACHE = 'valuta-' + VERSION;

const PRECACHE = [
${list(PRECACHE)}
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
`;

await writeFile(path.join(root, 'app', 'sw.js'), sw, 'utf8');
console.log(`app/sw.js written: version ${VERSION}, ${PRECACHE.length} precached resources`);
