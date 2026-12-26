// Семейная синхронизация 0.3. Пилот ограничен одним небольшим файлом на опыт.
// Контракт транспорта — только проверка адресата и зашифрованный архив.
// Сервер не получает сумму, имя, категорию, ключ и открытые события.
import {merge, pack, unpack, identify, purchase, readRows, summary, get} from './ledger.js';
import {seal, unseal} from './vault.js';

const denied = 'Нет доступа. Проверьте организацию, выбор закрытого репозитория, одобрение токена и Contents → Read and write.';
const invalid = 'Файл на GitHub не прошёл проверку. Запись остановлена. Проверьте ключ и сохраните локальную копию.';
const lost = 'На GitHub пропали подтверждённые события или изменился репозиторий. Запись остановлена. Скачайте архив и проверьте историю.';
const stale = 'Другой клиент изменил журнал. Повторим обмен после паузы.';
function problem(text, retry = 0) {return Object.assign(new Error(text),{retry});}
function valid(ok, text=invalid) {if(!ok) throw problem(text);}
function running(signal){if(signal?.aborted)throw problem('Соединение отключено.');}
const sleep = ms=>new Promise(done=>setTimeout(done,ms));
export function checkTarget(repo,token){
  valid(typeof repo==='string' && /^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9][a-z0-9_.-]{0,99}$/i.test(repo)
       && !/github_pat_|gh[pousr]_|\.\.|\.git$/i.test(repo),
    'Введите владельца и имя закрытого репозитория через косую черту.');
  valid(typeof token==='string' && /^github_pat_[A-Za-z0-9_]{20,244}$/.test(token),
    'Нужен отдельный Fine-grained token. Пароли и токены classic не подходят.');
}
function statusError(r){
  const s=r.status, h=r.headers;
  if(s===401)return problem('Разрешение недействительно или истекло. Отключите обмен и подключите новый токен.');
  if(s===429 || (s===403 && (h.get('x-ratelimit-remaining')==='0'||h.has('retry-after')))){
    const wait=Math.max(60,Number(h.get('retry-after'))||0,
       (Number(h.get('x-ratelimit-reset'))||0)-Math.floor(Date.now()/1000));
    return problem('GitHub временно ограничил запросы. Очередь сохранена.',Math.min(86400,wait)*1000);
  }
  if(s===403||s===404)return problem(denied);
  if(s>=500||s===408)return problem('GitHub пока не отвечает. Повторим обмен автоматически.',6000);
  return problem('GitHub отклонил запрос ('+s+'). Проверьте доступ и основную ветку.');
}
export function gitHub(repo,token,tag,signal){
  checkTarget(repo,token);
  valid(/^[0-9a-f]{12}$/.test(tag));
  const base='https://api.github.com/repos/'+repo;
  const path='/contents/family-test-v3/'+tag+'.json';
  let writeAfter=0;
  async function call(suffix,put){
    running(signal);
    const ctrl=new AbortController(), stop=()=>ctrl.abort();
    signal?.addEventListener('abort',stop,{once:true});
    const timer=setTimeout(stop,18000);
    try{
      const headers={Accept:'application/vnd.github+json',Authorization:'Bearer '+token};
      if(put)headers['Content-Type']='application/json';
      const r=await fetch(base+suffix,{
        method:put?'PUT':'GET',headers,body:put?JSON.stringify(put):undefined,
        cache:'no-store',mode:'cors',credentials:'omit',redirect:'error',
        referrerPolicy:'no-referrer',signal:ctrl.signal
      });
      running(signal);
      if(put && [200,201,409,422].includes(r.status))return r.status;
      if(!put&&suffix===path+'?ref=main'&&r.status===404)return null;
      if(put||r.status!==200)throw statusError(r);
      const raw=await r.text();
      valid(raw.length>0 && raw.length<=2100000);
      let data;
      try{data=JSON.parse(raw);}catch{throw problem('GitHub вернул нечитаемый ответ.');}
      valid(data!==null);
      return data;
    }catch(e){
      running(signal);
      if(typeof e.retry==='number')throw e;
      throw problem('Нет ответа от GitHub. Записи на устройстве. Повторим обмен автоматически.',5000);
    }finally{clearTimeout(timer);signal?.removeEventListener('abort',stop);}
  }
  async function verify(){
    const meta=await call('');
    valid(meta.private===true && meta.visibility==='private' && meta.fork===false &&
      meta.full_name?.toLowerCase()===repo.toLowerCase() && Number.isSafeInteger(meta.id) && meta.id>0,
      'Нужен отдельный закрытый репозиторий Private. Обмен остановлен.');
    valid(!meta.archived && !meta.disabled && meta.permissions?.push!==false,denied);
    valid(meta.default_branch==='main','Проверьте, что в закрытом репозитории есть основная ветка main.');
    return meta.id;
  }
  return {
    verify,
    async read(){
      const obj=await call(path+'?ref=main');
      if(!obj){
        // Недоступный репозиторий и отсутствующий файл оба могут дать 404.
        const root=await call('/contents?ref=main');
        valid(Array.isArray(root)&&root.length>0,'Нужна ветка main с файлом README.md в закрытом репозитории.');
        return null;
      }
      valid(obj.type==='file' && !obj.submodule_git_url && !obj.target &&
        /^[a-f0-9]{40}$/.test(obj.sha) && obj.encoding==='base64' &&
        typeof obj.content==='string' && obj.content.length<=720000);
      let source;
      try {source=atob(obj.content);} catch {throw problem(invalid);}
      return {source,sha:obj.sha};
    },
    async write(id,source,sha){
      if(Date.now()<writeAfter)await sleep(Math.min(1100,writeAfter-Date.now()));
      running(signal);
      valid(await verify()===id,lost);
      const put={message:'Update encrypted test journal',branch:'main',content:btoa(source)};
      if(sha)put.sha=sha;
      writeAfter=Date.now()+1100;
      return call(path,put);
    }
  };
}

// Восстановление очереди не зависит от сохранности таймера или вкладки.
// События монотонны: отмена — самостоятельное событие, её также нельзя терять.
export async function exchange({session,local,transport,signal,pin=null,create=false,delay=sleep}){
  const id=await transport.verify();
  running(signal);
  valid(!pin||pin.id===id,lost);
  const mine=merge(local);
  await readRows(session,mine);
  let expected=new Set(pin?.ids??[]), required=new Set(), sent=false, previous422='';
  for(let round=0;round<5;round++){
    running(signal);
    const snapshot=await transport.read();
    running(signal);
    let remote=[];
    if(!snapshot){
      valid(!pin&&!sent&&!expected.size,lost);
      if(!create)return {missing:true,id};
    }else{
      try{remote=merge((await unpack(session,snapshot.source)).records);}catch{throw problem(invalid);}
    }
    const present=new Set(remote.map(r=>r.id));
    valid([...expected].every(x=>present.has(x)),lost);
    if([...required].some(x=>!present.has(x))){
      // Запись уже подтверждена PUT. Запрещено затирать её устаревшим чтением.
      if(round>=3)throw problem('GitHub ещё не подтвердил все записи. Повторим чтение.',7000);
      await delay(1100); continue;
    }
    const all=merge(remote,mine);
    if(snapshot&&all.length===remote.length)return {remote,id,sent};
    if(previous422===(snapshot?.sha??'new'))throw problem('GitHub отклонил запись. Проверьте права Contents, правила ветки main и доступ к файлу.');
    expected=present;
    const source=await pack(session,all);
    running(signal);
    const code=await transport.write(id,source,snapshot?.sha);
    running(signal);
    if(code===200||code===201){
      sent=true;
      required=new Set(all.map(r=>r.id));
    }else if(code===409||code===422){
      previous422=code===422?(snapshot?.sha??'new'):'';
      await delay(1100+Math.floor(Math.random()*300));
    }else throw problem('GitHub не подтвердил запись.');
    // После любой попытки снова читаем фактическую версию с сервера.
  }
  throw problem(stale,6500);
}

const pinKey=tag=>'confirmed-v3/'+tag;
export async function loadPin(db,session){
  const k=pinKey(session.tag), box=await get(db,k);
  if(!box)return null;
  const pin=await unseal(session.key,box,k);
  valid(Number.isSafeInteger(pin.id)&&pin.id>0&&Array.isArray(pin.ids)&&
    pin.ids.every(id=>typeof id==='string'&&id.length===36)&&typeof pin.repo==='string'&&Number.isSafeInteger(pin.when));
  return pin;
}
// Не даём отстающей вкладке затереть более полный перечень подтверждений.
export async function savePin(db,session,candidate,signal){
  const key=pinKey(session.tag);
  for(let n=0;n<5;n++){
    const prior=await get(db,key);
    if(prior){
      const p=await unseal(session.key,prior,key);
      valid(p.id===candidate.id,lost);
      if(p.ids.some(x=>!candidate.ids.includes(x)))throw problem(stale,5000);
    }
    const box=await seal(session.key,candidate,key);
    running(signal);
    const done=await new Promise((resolve,reject)=>{
      const tx=db.transaction('books','readwrite'),store=tx.objectStore('books'),op=store.get(key);
      let changed=false;
      op.onsuccess=()=>{
        if(op.result?.ct!==prior?.ct||signal?.aborted)return;
        store.put(box,key);changed=true;
      };
      tx.oncomplete=()=>resolve(changed);
      tx.onabort=()=>reject(problem('Не удалось сохранить отметку обмена. Скачайте архив.'));
    });
    if(done)return;
  }
  throw problem(stale,5000);
}

// Автономный прогон того же алгоритма, без токенов и внешних запросов.
export async function checkExchange(report){
  const a=await identify(),b=await identify(a.text);
  const x=await purchase(a,0),y=await purchase(b,1);
  let snapshot=null,writes=0,seq=0;
  const t={verify:async()=>1,read:async()=>snapshot,write:async(id,source,sha)=>{
    writes++;
    if(writes===1){snapshot={source:await pack(b,[y]),sha:String(++seq)};return 409;}
    valid(sha===snapshot.sha);
    snapshot={source,sha:String(++seq)};return 200;
  }};
  const run=(session,local,pin)=>exchange({session,local,transport:t,delay:async()=>{},pin,create:!pin});
  const one=await run(a,[x]);
  valid(one.remote.length===2&&summary(await readRows(a,one.remote)).dailyLeft===-30000);
  report('Две одновременные покупки объединены после конфликта. Превышение 300 ₽.');
  const pin={id:1,ids:one.remote.map(r=>r.id)};
  const two=await run(b,[y],pin);
  valid(two.remote.length===2&&writes===2);
  report('Повторная сверка сохранила обе покупки без лишней отправки.');
  snapshot={source:await pack(b,[y]),sha:'3'};
  let refused=false;
  try{await run(b,[x,y],pin);}catch(e){refused=e.message===lost;}
  valid(refused&&writes===2);
  report('При исчезновении подтверждённой покупки запись остановлена.');
}
