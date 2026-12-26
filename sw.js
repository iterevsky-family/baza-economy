// Кэшируем только файлы этой версии приложения. Для API GitHub кэш не используется.
const prefix='family-pages-v2:'+self.registration.scope+':';
const version=prefix+'03-9f592acf7ac7d39f';
const integrity={
  "bold.woff": "sha256-7p6XqY8tkCNyuHN8J3ayOP+MrbgAt1yhqrG9bMGiLI8=",
  "design.css": "sha256-bqWikXUyT5lF/DRJvhvHdg6iTPFO3hL6mvSSuSNFo3Q=",
  "github.js": "sha256-/knv9a73uH/4mkU4AFHtp1BKe7+gnYzq41APGGluqXU=",
  "icon-192.png": "sha256-2oOV5vewjMFZn5IjVc2Od9z3pwFzYykfXAr9mYo8ktI=",
  "icon-512.png": "sha256-VHcKy0XrNBMJ2Rqob901ru8ZNSvOqWaNPN1n99+H2X0=",
  "index.html": "sha256-mX2WTUX9o5Ayh/O7Jymkx/2MYS13jPrCFJgvxFZNIBk=",
  "ledger.js": "sha256-m5qIPQhyVjV58g2HJRFADhdX0O3Q8rKoSCprj/DZuDQ=",
  "main.js": "sha256-xK/XyN5NGFgQAB7K3z67eXDe/ZMRvjIMh0dIzGdcDSk=",
  "manifest.webmanifest": "sha256-gl6RtKqQgkQRCSIidFXLio4olHRQTpUiHVtJMbRt2II=",
  "regular.woff": "sha256-QNnkXxCBBqkHPQ7+GatD00+WTTA0Btd6l+hxhC059fs=",
  "vault.js": "sha256-aNUUnXEvuA8GlBxdIkWB1j72FULX4nuvqUIkjTVqLq8=",
  "./": "sha256-mX2WTUX9o5Ayh/O7Jymkx/2MYS13jPrCFJgvxFZNIBk="
};
const items=new Map(Object.entries(integrity).map(([n,d])=>[new URL(n,self.registration.scope).href,d]));
self.addEventListener('install',ev=>ev.waitUntil((async()=>{
 const cache=await caches.open(version);
 const requests=Array.from(items,([url,digest])=>new Request(url,{integrity:digest,cache:'reload',credentials:'omit',redirect:'error'}));
 await cache.addAll(requests);
})()));
// Смена версии только после закрытия окон предыдущего выпуска.
self.addEventListener('activate',ev=>ev.waitUntil((async()=>{
 for (const k of await caches.keys()) if(k.startsWith(prefix)&&k!==version)await caches.delete(k);
 await self.clients.claim();
})()));
self.addEventListener('fetch',ev=>{
 const r=ev.request;
 if(r.method!=='GET'||r.headers.has('Authorization'))return;
 const url=new URL(r.url);
 if(url.origin!==self.location.origin)return;
 if(r.mode==='navigate')url.search='';
 if(!items.has(url.href))return;
 ev.respondWith(caches.open(version).then(cache=>cache.match(url.href)).then(hit=>hit||
    fetch(url.href,{integrity:items.get(url.href),cache:'no-store',credentials:'omit',redirect:'error'})));
});
