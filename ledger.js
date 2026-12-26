import {makeKey,openKey,fingerprint,seal,unseal} from './vault.js';
export const LIMIT = 100;
export const plans = Object.freeze([{person:'Участник 1',amount:700},{person:'Участник 2',amount:800}]);
export const categories = Object.freeze({
  food:'Продукты', baby:'Питание ребёнка', home:'Бытовая химия', care:'Детская гигиена',
  petfood:'Корм', litter:'Наполнитель', water:'Вода', ride:'Транспорт', meds:'Лекарства',
  rent:'ЖКУ', internet:'Интернет', phone:'Мобильная связь', sub:'Подписки',
  clothes:'Одежда и обувь', gifts:'Подарки', tobacco:'Табак', hygiene:'Гигиена', other:'Другое'
});
const MAX_ARCHIVE = 500000;
const pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const invalid = () => { throw Error('Запись повреждена или формат не поддерживается. Данные не изменены.'); };
const exact = (o,keys) => o && typeof o==='object' && !Array.isArray(o)
  && Object.keys(o).length===keys.length && keys.every(k=>Object.hasOwn(o,k));
const isId = id => typeof id==='string' && pattern.test(id);
const isTime = at => Number.isSafeInteger(at) && at>0 && at<=8640000000000000;
const isWho = who => Number.isInteger(who) && Object.hasOwn(plans,who);

// Проверяем состав чека и при создании, и при чтении его с другого устройства.
// Лимит детского резерва проверяет экран ввода. Уже сделанная покупка должна
// попасть в расчёт, даже если два устройства вместе израсходовали больше резерва.
function checkParts(parts,note) {
  if (!Array.isArray(parts) || parts.length<1 || parts.length>12)
    throw Error('В чеке должно быть от 1 до 12 частей.');
  if (typeof note!=='string' || note.length>360 || [...note].length>180)
    throw Error('В комментарии допускается до 180 символов.');
  let total=0;
  for (const p of parts) {
    if (!exact(p,['cat','cents','source']) || typeof p.cat!=='string' || !Object.hasOwn(categories,p.cat))
      throw Error('Выберите категорию каждой части чека.');
    if (!Number.isSafeInteger(p.cents) || p.cents<1 || (total+=p.cents)>99999999)
      throw Error('Сумма каждой части должна быть положительной, а всего чека — до 999 999,99 ₽.');
    if (p.source!=='daily' && p.source!=='child') throw Error('Укажите источник оплаты.');
    if (p.source==='child' && p.cat!=='baby' && p.cat!=='care')
      throw Error('Из детского резерва можно оплатить только питание ребёнка и детскую гигиену.');
  }
  return total;
}
function checkRow(r,id) {
  if (!isId(id) || r?.id!==id || !isTime(r.at) || !isWho(r.who) || r.person!==plans[r.who].person) invalid();
  if (!Object.hasOwn(r,'version')) {
    if (!exact(r,['id','who','person','at','amount']) || r.amount!==plans[r.who].amount) invalid();
    return;
  }
  if (r.version!==2) invalid();
  const common=['id','who','person','at','version','type'];
  if (r.type==='expense' && exact(r,[...common,'parts','note'])) {
    checkParts(r.parts,r.note);
  } else if (r.type==='cancel' && exact(r,[...common,'target'])) {
    if (!isId(r.target) || r.target===id) invalid();
  } else invalid();
}
export async function identify(text = makeKey()) {
  const key = await openKey(text);
  return {key,tag:await fingerprint(text),text:text.trim()};
}
export async function purchase(session,who) {
  if (!isWho(who)) invalid();
  const id=crypto.randomUUID(), data={id,who,at:Date.now(),...plans[who]};
  return {id,box:await seal(session.key,data,'purchase/'+id)};
}
async function newEvent(session,who,fields) {
  const id=crypto.randomUUID();
  const data={id,who,person:plans[who]?.person,at:Date.now(),version:2,...fields};
  checkRow(data,id);
  return {id,box:await seal(session.key,data,'purchase/'+id)};
}
export async function expense(session,who,parts,note='') {
  return newEvent(session,who,{type:'expense',parts,note});
}
export async function cancelExpense(session,who,target) {
  return newEvent(session,who,{type:'cancel',target});
}
export function merge(...sets) {
  const byId = new Map();
  for (const set of sets) {
    if (!Array.isArray(set) || set.length > LIMIT) invalid();
    for(const rec of set) {
      if (!exact(rec,['id','box']) || !isId(rec.id) || !exact(rec.box,['v','iv','ct'])) invalid();
      const prev=byId.get(rec.id);
      if(prev && (prev.box.ct!==rec.box.ct||prev.box.iv!==rec.box.iv||prev.box.v!==rec.box.v))
        throw Error('Конфликт одной записи. Обмен остановлен без перезаписи.');
      byId.set(rec.id,rec);
    }
  }
  if(byId.size>LIMIT) throw Error('Достигнут предел в 100 записей. Сохраните архив и начните новый опыт.');
  return [...byId.values()].sort((a,b)=>a.id.localeCompare(b.id));
}
export async function readRows(session,records) {
  return (await Promise.all(merge(records).map(async ({id,box})=>{
    if(typeof box?.ct!=='string'||box.ct.length>3500)invalid();
    const r=await unseal(session.key,box,'purchase/'+id);
    // Архивы прежнего полигона могут содержать подпись профиля вместо номера.
    if(r && isWho(r.who) && typeof r.person==='string' && /^[А-ЯЁ][а-яё]{3,24}$/u.test(r.person)){
      r.person=plans[r.who].person;
    }
    checkRow(r,id);
    return r;
  }))).sort((a,b)=>b.at-a.at || a.id.localeCompare(b.id));
}
export function summary(rows) {
  if (!Array.isArray(rows)) invalid();
  const seen=new Map(), cancelled=new Set(), entries=[];
  for (const r of rows) {
    checkRow(r,r?.id);
    const {id,who,person,at}=r;
    const event={id,who,person,at};
    if (r.type==='cancel') {
      event.target=r.target;
    } else {
      event.parts=r.parts ? r.parts.map(({cat,cents,source})=>({cat,cents,source}))
        : [{cat:'other',cents:r.amount*100,source:'daily'}];
      event.note=r.note??'';
      event.cents=event.parts.reduce((sum,p)=>sum+p.cents,0);
    }
    // Одинаковый номер допустим только при повторной доставке одного события.
    const contents=JSON.stringify([r.version??1,event]);
    if (seen.has(id)) {
      if (seen.get(id)!==contents) invalid();
      continue;
    }
    seen.set(id,contents);
    if (seen.size>LIMIT) invalid();
    if (r.type==='cancel') cancelled.add(r.target);
    else entries.push(event);
  }
  // Отмена может прийти раньше покупки и повториться с другого телефона.
  let daily=0,child=0;
  const byCat={};
  for (const e of entries) {
    e.cancelled=cancelled.has(e.id);
    if (e.cancelled) continue;
    for (const {cat,cents,source} of e.parts) {
      if (source==='child') child+=cents;
      else daily+=cents;
      byCat[cat]=(byCat[cat]??0)+cents;
    }
  }
  entries.sort((a,b)=>b.at-a.at || a.id.localeCompare(b.id));
  return {dailyLeft:120000-daily,childLeft:60000-child,spent:daily+child,daily,child,byCat,entries};
}
// Для проверок прежней версии сохраняем дневной остаток в рублях.
export function balance(rows){return summary(rows).dailyLeft/100;}
export async function pack(session,records){
  const unique=merge(records);
  const rows=await readRows(session,unique);
  const version=rows.some(r=>r.version===2)?2:1;
  const source=JSON.stringify(await seal(session.key,{version,tag:session.tag,saved:Date.now(),count:unique.length,records:unique},'archive'));
  if (source.length>MAX_ARCHIVE) invalid(); // Выход seal содержит только ASCII.
  return source;
}
export async function unpack(session,source){
  if(typeof source!=='string'||source.length>MAX_ARCHIVE||new TextEncoder().encode(source).length>MAX_ARCHIVE)invalid();
  let box;
  try{box=JSON.parse(source);}catch{invalid();}
  const obj=await unseal(session.key,box,'archive');
  if(!exact(obj,['version','saved','tag','count','records']) || ![1,2].includes(obj.version) ||
    !isTime(obj.saved)||obj.tag!==session.tag||!Array.isArray(obj.records)||obj.count!==obj.records.length||
    merge(obj.records).length!==obj.count)invalid();
  const rows=await readRows(session,obj.records);
  if (obj.version===1 && rows.some(r=>r.version===2)) invalid();
  return obj;
}
// В браузере остаются зашифрованные записи. Ключ сюда не попадает.
export async function openStore(name='family-test-2'){
  return new Promise((resolve,reject)=>{
    const op=indexedDB.open(name,1);
    op.onupgradeneeded=()=>op.result.createObjectStore('books');
    op.onerror=()=>reject(Error('Не удалось открыть хранилище браузера. Проверьте разрешения и свободное место.'));
    op.onblocked=()=>reject(Error('Закройте другие вкладки полигона и попробуйте ещё раз.'));
    op.onsuccess=()=>{op.result.onversionchange=()=>op.result.close();resolve(op.result);};
  });
}
export function get(db,tag){
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('books','readonly'),op=tx.objectStore('books').get(tag);
    tx.oncomplete=()=>resolve(op.result);
    tx.onabort=()=>reject(Error('Не удалось прочитать локальный журнал.'));
  });
}
export async function checkBook(db,session){
  const saved=await get(db,session.tag);
  if(saved){
    const proof=await unseal(session.key,saved.proof,'book');
    if(proof?.tag!==session.tag)invalid();
    await readRows(session,saved.items);
  }
  return saved;
}
export async function persist(db,session,added=[],create=true){
  const oldBook=await checkBook(db,session);
  if(!oldBook&&!create) throw Error('Журнал не найден. Используйте архив или откройте новый журнал.');
  await readRows(session,added);
  const proof=oldBook?.proof||await seal(session.key,{tag:session.tag},'book');
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('books','readwrite'), store=tx.objectStore('books'), req=store.get(session.tag);
    let value,err;
    req.onsuccess=()=>{
      try{
        // Слияние внутри одной транзакции не теряет параллельные изменения из других вкладок.
        const current=req.result;
        if(oldBook&&!current)throw Error('Журнал изменён в другой вкладке. Откройте его заново.');
        value={proof:current?.proof||proof,items:merge(current?.items||[],added)};
        store.put(value,session.tag);
      }catch(e){err=e;tx.abort();}
    };
    tx.oncomplete=()=>resolve(value.items);
    tx.onabort=()=>reject(err||Error('Нет места или доступ к хранилищу запрещён. Запись не сохранена.'));
  });
}
export async function selfTest(report) {
  const name='family-check-'+crypto.randomUUID();
  const db=await openStore(name);
  try{
    const a=await identify(),b=await identify(a.text),outside=await identify();
    const x=await purchase(a,0),y=await purchase(b,1);
    const assert=(ok)=>{if(!ok)throw Error('Результат не совпал с контрольным значением.');};
    const denied=async f=>{try{await f();return false;}catch{return true;}};
    assert((await readRows(b,[x]))[0].amount===700);
    report('Семейный ключ открыл запись на втором устройстве в модели.');
    assert(await denied(()=>readRows(outside,[x])));
    report('Другой ключ не открыл запись.');
    const modified=JSON.parse(JSON.stringify(y));
    modified.box.ct=(modified.box.ct[0]==='A'?'B':'A')+modified.box.ct.slice(1);
    assert(await denied(()=>readRows(a,[modified])));
    report('Изменённая запись отклонена.');
    await Promise.all([persist(db,a,[x]),persist(db,b,[y])]);
    const combined=await persist(db,a,[x,y,x]);
    assert(combined.length===2&&balance(await readRows(a,combined))===-300);
    report('Две покупки и повторы дали 1 500 ₽ расходов без дублей.');
    const archive=await pack(a,combined);
    const restored=await unpack(b,archive);
    assert(restored.count===2&&balance(await readRows(b,restored.records))===-300);
    report('Архив восстановлен с тем же итогом.');
    assert(await denied(()=>unpack(outside,archive)));
    report('Чужой ключ не открыл архив.');
  } finally {db.close();indexedDB.deleteDatabase(name);}
}
