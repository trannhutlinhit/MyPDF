/* MyPDF – service worker: lưu đệm để dùng ngoại tuyến. */
const CACHE = 'mypdf-v7';
const ASSETS = [
  './index.html',
  './manifest.webmanifest',
  './css/style.css',
  './js/core.js',
  './js/viewer.js',
  './js/tools.js',
  './js/annotate.js',
  './js/office.js',
  './js/convert.js', './js/ads.js',
  './js/app.js',
  './icons/icon.svg',
  './icons/icon.png',
  './vendor/pdfjs/pdf.min.js',
  './vendor/pdfjs/pdf.worker.min.js',
  './vendor/pdf-lib/pdf-lib.min.js',
  './vendor/jszip/jszip.min.js',
  './',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Ưu tiên mạng cho mã ứng dụng (để luôn nhận bản mới), dùng bộ đệm khi ngoại tuyến.
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match('./index.html')))
  );
});
