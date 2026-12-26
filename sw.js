const prefix='family-pages-v2:'+self.registration.scope+':';
const version=prefix+'e411dfd9868d2822';
const resources=['./','index.html','design.css','main.js','ledger.js','vault.js',
 'manifest.webmanifest','icon-192.png','icon-512.png','regular.woff','bold.woff'];
const files=resources.map(x=>new URL(x,self.registration.scope).href);
self.addEventListener('install',ev=>ev.waitUntil(caches.open(version).then(cache=>cache.addAll(files))));
self.addEventListener('activate',ev=>ev.waitUntil((async()=>{
 for (const k of await caches.keys()) if (k.startsWith(prefix)&&k!==version)await caches.delete(k);
 await self.clients.claim();
})()));
self.addEventListener('fetch',ev=>{
 const url = new URL(ev.request.url);
 if(ev.request.mode==='navigate')url.search='';
 if(ev.request.method!=='GET'||!files.includes(url.href))return;
 ev.respondWith(caches.open(version).then(cache=>cache.match(url.href)).then(hit=>hit||fetch(ev.request)));
});
