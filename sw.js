const CACHE_NAME = 'kumon-db-cache-32.9.6';
const APP_SHELL = [
  'index.html',
  'style.css',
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
  'dblogo.png',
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
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/__/') || url.pathname.includes('identitytoolkit')) return;

  if (request.mode === 'navigate') {
    // Network-first for code & manifests so updates apply immediately without stale copies
  if (/\.(js|css|webmanifest|html)$/i.test(url.pathname)) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.status === 200 && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => caches.match(request).then((cached) => cached || new Response('', { status: 503, statusText: 'Offline' })))
    );
    return;
  }

  event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          return response;
        })
        .catch(() => caches.match(request).then((cached) => cached || caches.match('index.html')))
    );
    return;
  }

  // Network-first for code & manifests so updates apply immediately without stale copies
  if (/\.(js|css|webmanifest|html)$/i.test(url.pathname)) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.status === 200 && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => caches.match(request).then((cached) => cached || new Response('', { status: 503, statusText: 'Offline' })))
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