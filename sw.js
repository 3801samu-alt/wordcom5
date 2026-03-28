const CACHE_NAME = 'vocab-app-v2';

// キャッシュするファイル一覧
const urlsToCache = [
    './',
    './index.html',
    './style.css',
    './app.js',
    './srs.js',
    './data.js',
    './audio_data.js',
    './db.js',
    './manifest.json',
    './icon-512.png',
    'https://cdn.jsdelivr.net/npm/idb@8/build/umd.js',
    'https://cdn.jsdelivr.net/npm/chart.js'
];

// ① インストール時にファイルをキャッシュ
self.addEventListener('install', (e) => {
    e.waitUntil(
        caches.open(CACHE_NAME).then((cache) => {
            console.log('[Service Worker] ファイルをキャッシュ中...');
            return cache.addAll(urlsToCache);
        })
    );
    self.skipWaiting();
});

// ② 古いキャッシュを削除
self.addEventListener('activate', (e) => {
    e.waitUntil(
        caches.keys().then((cacheNames) => {
            return Promise.all(
                cacheNames
                    .filter((name) => name !== CACHE_NAME)
                    .map((name) => caches.delete(name))
            );
        })
    );
    self.clients.claim();
});

// ③ キャッシュ優先 → ネットワークフォールバック
self.addEventListener('fetch', (e) => {
    e.respondWith(
        caches.match(e.request).then((response) => {
            return response || fetch(e.request);
        })
    );
});