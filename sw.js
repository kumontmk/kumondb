const CACHE_NAME = 'kumon-db-cache-33.2.1';
const IMMUTABLE_CDN_CACHE = 'kumon-db-cdn-v1';

function isPinnedImmutableCdnUrl(url) {
  if (url.origin === 'https://www.gstatic.com') {
    return /^\/firebasejs\/\d+\.\d+\.\d+\//.test(url.pathname);
  }
  if (url.origin === 'https://cdn.jsdelivr.net') {
    return /^\/npm\/[^/]+@\d+\.\d+\.\d+/.test(url.pathname);
  }
  return false;
}
const APP_SHELL = [
  'index.html',
  'style.css',
  'theme.js',
  'icons.css',
  'mobile-dock.css',
  'mobile-dock.js',
  'dark-mode.css',
  'auth.js',
  'i18n-core.js',
  'index-i18n.js',
  'locales/en/index.js',
  'locales/zh-TW/index.js',
  'manifest.webmanifest',
  'manifest-parent.webmanifest',
  'manifest-student.webmanifest',
  'parent-request.html',
  'parent-request.css',
  'parent-request.js',
  'student.html',
  'student.css',
  'student.js',
  'audio-portal-shared.js',
  'student-icon-180.png',
  'student-icon-192.png',
  'student-icon-512.png',
  'student-icon-maskable-512.png',
  'favicon.svg',
  'logo.png',
  'dblogo-192.png',
  'dblogo-512.png',
  'dblogo-maskable-512.png',
  'apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      for (const url of APP_SHELL) {
        try { await cache.add(url); } catch (err) { console.warn('Skipping cache for:', url); }
      }
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  const keep = new Set([CACHE_NAME, IMMUTABLE_CDN_CACHE]);
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => !keep.has(key)).map((key) => caches.delete(key)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  // Cache-first ONLY for pinned, versioned, CORS-verified immutable CDN modules (Firebase SDK, i18next).
  // Never caches auth, database, or non-CORS requests.
  if (url.origin !== self.location.origin) {
    if (request.mode === 'cors' && isPinnedImmutableCdnUrl(url)) {
      event.respondWith(
        caches.open(IMMUTABLE_CDN_CACHE).then((cache) =>
          cache.match(request).then((cached) => {
            if (cached) return cached;
            return fetch(request).then((response) => {
              if (response && response.status === 200 && response.type === 'cors') {
                cache.put(request, response.clone());
              }
              return response;
            });
          })
        )
      );
    }
    return;
  }

  if (url.pathname.startsWith('/__/') || url.pathname.includes('identitytoolkit')) return;

  // Network-first for app HTML, JS, CSS & manifests so updates apply immediately and code never clashes with DB state.
  if (request.mode === 'navigate' || /\.(js|css|webmanifest|html)$/i.test(url.pathname)) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.status === 200 && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() =>
          caches.match(request).then((cached) => {
            if (cached) return cached;
            if (request.mode === 'navigate') {
              return caches.match('index.html').then((fallback) => fallback || new Response('', { status: 503, statusText: 'Offline' }));
            }
            return new Response('', { status: 503, statusText: 'Offline' });
          })
        )
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request)
        .then((response) => {
          if (!response || response.status !== 200 || response.type !== 'basic') return response;
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          return response;
        })
        .catch(() => new Response('', { status: 503, statusText: 'Offline' }));
    })
  );
});