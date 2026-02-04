/* Saran PWA Service Worker
 * هدف: آفلاین کامل + جلوگیری از مشکل Safari (response redirected) + بهبود performance
 */

const CACHE_NAME = 'saran-cache-v2';

const ASSETS = [
  'index.html',
  'styles.css',
  'app.js',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'lib/util.js',
  'lib/ui.js',
  'lib/db.js',
  'lib/crypto.js',
  'lib/permissions.js',
  'lib/schema.js',
];

function shouldCache(res){
  // Cache only successful, non-redirect, same-origin "basic" responses.
  return !!res && res.ok && !res.redirected && res.type === 'basic';
}

self.addEventListener('install', (event)=>{
  event.waitUntil((async()=>{
    const cache = await caches.open(CACHE_NAME);

    // Manual precache: avoids storing redirected responses (Safari حساس است).
    await Promise.all(ASSETS.map(async (url)=>{
      try{
        const req = new Request(url, {cache:'reload'});
        const res = await fetch(req);
        if (shouldCache(res)) await cache.put(url, res);
      }catch(_){}
    }));

    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event)=>{
  event.waitUntil((async()=>{
    const keys = await caches.keys();
    await Promise.all(keys.filter(k=>k!==CACHE_NAME).map(k=>caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event)=>{
  const req = event.request;

  // iOS Safari can fail with: "Response served by service worker has redirections"
  // if a redirected navigation response gets cached under "/".
  // For navigations, always serve a clean 200 index.html.
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match('/index.html', { ignoreSearch: true });
      if (cached) return cached;

      const fresh = await fetch(new Request('/index.html', { credentials: 'same-origin', cache: 'no-store' }));
      if (fresh && fresh.status === 200 && !fresh.redirected) {
        await cache.put('/index.html', fresh.clone());
      }
      return fresh;
    })());
    return;
  }

  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Navigations: همیشه app shell (index.html)
  if (req.mode === 'navigate'){
    event.respondWith((async()=>{
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match('index.html');
      if (cached) return cached;

      try{
        const res = await fetch(new Request('index.html', {cache:'reload'}));
        if (shouldCache(res)) await cache.put('index.html', res.clone());
        return res;
      }catch(_){
        return cached || Response.error();
      }
    })());
    return;
  }

  // Assets: cache-first + background refresh (stale-while-revalidate)
  event.respondWith((async()=>{
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(req);

    if (cached){
      event.waitUntil((async()=>{
        try{
          const fresh = await fetch(req);
          if (shouldCache(fresh)) await cache.put(req, fresh.clone());
        }catch(_){}
      })());
      return cached;
    }

    try{
      const fresh = await fetch(req);
      if (shouldCache(fresh)) await cache.put(req, fresh.clone());
      return fresh;
    }catch(_){
      return cached || Response.error();
    }
  })());
});
