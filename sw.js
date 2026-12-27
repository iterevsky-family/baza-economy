// Кэшируем только файлы этой версии приложения. Для API GitHub кэш не используется.
const prefix='family-pages-v2:'+self.registration.scope+':';
const version=prefix+'10-893b8a4fedb9fe444eb9';
const integrity={
  "icon-192.png": "sha256-2oOV5vewjMFZn5IjVc2Od9z3pwFzYykfXAr9mYo8ktI=",
  "icon-512.png": "sha256-VHcKy0XrNBMJ2Rqob901ru8ZNSvOqWaNPN1n99+H2X0=",
  "index.html": "sha256-/6rc0jrNWYFBsllesv4tHz7EynntqQ018ZN93KA5/nY=",
  "manifest.webmanifest": "sha256-5wHX9GHxUq+UwYH6ppshBtLjaZt7/oLWBhoElpTJ3kE=",
  "./": "sha256-/6rc0jrNWYFBsllesv4tHz7EynntqQ018ZN93KA5/nY="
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
