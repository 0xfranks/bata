// The build writes VERSION and FILES above this code.
const scope = new URL(self.registration.scope);
const cachePrefix = `bata-pwa:${scope.href}:`;
const cacheName = cachePrefix + VERSION;
const index = new URL('index.html',scope).href;
const files = new Set(FILES.map(file => new URL(file,scope).href));
const local = ['localhost','127.0.0.1','[::1]'].includes(scope.hostname);

self.addEventListener('install',event=>{
  const requests = [...files].map(url => new Request(url,{cache:'reload'}));
  event.waitUntil(caches.open(cacheName).then(cache=>cache.addAll(requests)));
});

self.addEventListener('activate',event=>{
  // Let existing tabs finish using their build before activating the next one.
  event.waitUntil((async()=>{
    const outdated = (await caches.keys()).filter(key=>key.startsWith(cachePrefix) && key!==cacheName);
    await Promise.all(outdated.map(key=>caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch',event=>{
  const {request} = event;
  if (request.method!=='GET') return;
  const url = new URL(request.url);
  url.search = '';
  const asset = request.mode==='navigate' && url.href===scope.href ? index : url.href;
  if (!files.has(asset)) return;
  event.respondWith((async()=>{
    const cache = await caches.open(cacheName);
    // Local previews should pick up a rebuild while preserving offline access.
    // The new page's versioned modules can safely coexist with an older cache.
    if (local && request.mode==='navigate') {
      try {
        const fresh = await fetch(request,{cache:'no-store'});
        if (fresh.ok) return fresh;
      } catch { /* Fall back to the installed build when the server is offline. */ }
    }
    return await cache.match(asset) ?? fetch(request);
  })());
});
