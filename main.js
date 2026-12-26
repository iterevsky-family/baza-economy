import {identify,purchase,merge,readRows,balance,pack,unpack,openStore,get,checkBook,persist,selfTest,LIMIT,categories,expense,cancelExpense,summary} from './ledger.js';
import {checkTarget,gitHub,exchange,checkExchange,loadPin,savePin} from './github.js';


const $=id=>document.getElementById(id);
const dialog=$('dialog');
const show=(id,yes=true)=>$(id).hidden=!yes;

const clock=t=>new Date(t).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit',second:'2-digit'});
const mount=new URL('.',location.href).pathname;
const pointer='family-pages-v2-active:'+mount;
let db,session=null,records=[],lastSaved='',busy=false,timer;
const message=err=>err instanceof Error ? err.message : 'Проверка не завершилась. Повторите ещё раз.';
function toast(msg,bad=false){
  clearTimeout(timer);$('notice').className=bad?'error':'';$('notice').textContent=msg;show('notice');
  timer=setTimeout(()=>show('notice',false),bad?10000:4300);
}
function fault(e){
  if(dialog.open){$('error').textContent=message(e);show('error');$('error').scrollIntoView({block:'nearest'});}
  else toast(message(e),true);
}
function closeBox(){
  for(const box of $('body').querySelectorAll('input[type=password],textarea'))box.value='';
  if(dialog.open)dialog.close();
  $('body').onkeydown=null;$('body').replaceChildren();show('error',false);
}
dialog.addEventListener('cancel',ev=>{ev.preventDefault(); if(!busy) closeBox();});
$('exit').onclick=closeBox;
function panel(title,html){
  $('dt').textContent=title;$('body').innerHTML=html;show('error',false);show('notice',false);
  if(!dialog.open)dialog.showModal();dialog.scrollTop=0;
}
const submitButton=label=>'<button type="button" id="submit" class="primary wide">'+label+'</button>';
function submit(fn){
  $('submit').onclick=()=>work(fn);
  $('body').onkeydown=e=>{if(e.key==='Enter'&&e.target.tagName==='INPUT'&&e.target.type!=='checkbox'){e.preventDefault();$('submit')?.click();}};
}
async function work(fn){
  if(busy)return;
  busy=true;show('error',false);
  $('exit').disabled=true;if($('submit'))$('submit').disabled=true;
  try{await fn();}catch(e){fault(e);}finally{busy=false;$('exit').disabled=false;if($('submit'))$('submit').disabled=false;}
}
let cloud=null;
let writing=false;
async function writeLocal(action){
  if(writing)return;
  writing=true;paintNetwork();
  try {return await action();}
  finally {writing=false;paintNetwork();}
}
let lastPin=null;
function queue(c=cloud){
  return records.filter(r=>!c?.confirmed.has(r.id)).length;
}
function paintNetwork(){
  const c=cloud,offline=navigator.onLine===false;
  show('connect',!c);show('connected',!!c);
  const pending=queue(c);
  const settled=c&&c.when&&!writing&&!pending&&!offline&&!c.error&&!c.missing;
  const mode=!c?'Локально':offline?'Без сети':writing?'Сохранение…':c.busy?'Обмен…':c.error?'Проверить':
    c.missing?'Первый вход':settled?'Сверено':'Ожидание';
  $('mode').textContent=mode;
  $('mode').className='pill'+(c&&!settled?' warn':'');
  show('prelim',!settled);
  $('prelim').textContent=!c?(lastPin?'Обмен отключён · остаток предварительный':'Без обмена · данные этого браузера'):
    offline?'Нет сети · остаток предварительный':c.error?'Обмен приостановлен · остаток предварительный':
    c.missing?'Нет общей копии · остаток предварительный':'Остаток предварительный · идёт сверка';
  const parts=[];
  if(c){
    if(c.error)parts.push(c.error);
    else if(c.missing)parts.push('Общая копия с этим кодом не найдена. Создайте её только на первом устройстве. На втором проверьте ключ и код.');
    else if(offline)parts.push('Записи на устройстве. При возврате сети повторим обмен.');
    else if(settled)parts.push('Сверено с GitHub в '+clock(c.when)+'.');
    else parts.push('Проверяем зашифрованный журнал.');
    if(c.when&&!settled)parts.push('Последний обмен в '+clock(c.when)+'.');
    parts.push('В очереди: '+pending+'.');
  }else if(lastPin){
    parts.push('Подключите GitHub заново. Последняя сверка '+new Date(lastPin.when).toLocaleString('ru-RU')+'.');
    parts.push('После неё на устройстве добавлено событий — '+records.filter(r=>!lastPin.ids.includes(r.id)).length+'.');
  }else parts.push('Сначала сохраните общий ключ. На втором устройстве откройте журнал по этому ключу и сверьте код.');
  $('syncText').textContent=parts.join(' ');
  $('syncText').classList.toggle('alert',!!c?.error);
  show('createRemote',!!c?.missing&&!c.error&&!offline&&!c.busy);
  $('createRemote').disabled=!!c?.busy;
  $('syncNow').disabled=!!c?.busy||offline;
  $('peer').textContent=c?c.repo+' · '+(c.sent?'запись подтверждена':c.when?'подтверждено чтение':'нет подтверждения'):'';
  if(session)$('deviceStatus').textContent=location.protocol==='file:'?'Локальная копия':
      navigator.serviceWorker?.controller?'Доступно без сети':'Локальное шифрование';
}
function disconnect(){
  const c=cloud;cloud=null;
  if(c){clearTimeout(c.timer);c.controller.abort();c.api=null;}
  paintNetwork();
}
function schedule(c,ms){
  clearTimeout(c.timer);
  if(c===cloud&&navigator.onLine!==false)c.timer=setTimeout(()=>kick(),ms);
}
function kick(manual=false,create=false){
  const c=cloud;
  if(!c||!session||navigator.onLine===false){paintNetwork();return;}
  if(c.busy){c.again=true;return;}
  if(c.paused&&!manual)return;
  if(c.missing&&!manual)return;
  if(!manual&&document.hidden)return;
  const remaining=c.notBefore-Date.now();
  if(remaining>0){schedule(c,remaining+20);return;}
  void sync(c,session,create);
}
const stream = (()=>{try{return new BroadcastChannel('family-refresh:'+mount);}catch{return null;}})();
if(stream)stream.onmessage=()=>{if(session&&!document.hidden)draw().catch(fault);};
function changed(){
  stream?.postMessage('refresh');
  const c=cloud;
  paintNetwork();
  if(c&&!c.paused&&!c.missing){
    if(c.busy)c.again=true;
    else schedule(c,240);
  }
}
async function sync(c,owner,create){
  if(!c||c!==cloud||c.busy||owner!==session)return;
  if(create)c.missing=false;
  c.busy=true;c.paused=false;c.again=false;c.error='';clearTimeout(c.timer);
  const signal=c.controller.signal;
  const current=()=>c===cloud&&session===owner&&!signal.aborted;
  let later=30000;
  paintNetwork();
  try{
    const [book,pin]=await Promise.all([checkBook(db,owner),loadPin(db,owner)]);
    if(!current())return;
    if(!book)throw Error('Журнал отсутствует в браузере. Восстановите архив.');
    if(pin&&pin.repo!==c.repo)throw Error('Этот журнал связан с другим репозиторием. Проверьте адрес.');
    const result=await exchange({session:owner,local:book.items,pin,transport:c.api,signal,create});
    if(!current())return;
    c.missing=!!result.missing;
    if(c.missing)return;
    // Операции, созданные во время запроса, сохраняются в той же транзакции.
    const value=await persist(db,owner,result.remote,false);
    if(!current())return;
    const point={repo:c.repo,id:result.id,when:Date.now(),ids:result.remote.map(x=>x.id)};
    await savePin(db,owner,point,signal);
    if(!current())return;
    lastPin=point;c.confirmed=new Set(point.ids);c.when=point.when;
    c.sent=c.sent||result.sent;c.failures=0;c.notBefore=0;
    if(value.length>point.ids.length)c.again=true;
    if(result.remote.some(r=>!book.items.some(item=>item.id===r.id)))stream?.postMessage('refresh');
    await draw();
    if(current()&&queue(c))c.again=true;
  }catch(e){
    if(!current())return;
    c.error=message(e);c.again=false;
    if(e.retry>0){
      later=Math.max(e.retry,Math.min(120000,5000*2**Math.min(c.failures++,5)));
      c.notBefore=Date.now()+(later>=60000?later:0);
    }else c.paused=true;
  }finally{
    c.busy=false;
    if(current()){
      paintNetwork();
      if(!c.paused&&!c.missing)schedule(c,c.again?1150:later);
    }
  }
}
function connectUI(){
  const hosted=location.protocol==='https:'&&!['localhost','127.0.0.1'].includes(location.hostname);
  const onPages=location.hostname.endsWith('.github.io');
  const org=onPages?location.hostname.split('.')[0]:'';
  const suggested=org&&mount==='/baza-economy/'?org+'/baza-economy-data':'';
  panel('Подключить GitHub',
    '<p>Общий журнал требует одного семейного ключа и двух личных разрешений. Ключ остаётся на устройстве.</p>'+
    '<p class="alert">'+(hosted?'Код сайта может прочитать введённый токен. Для проверки предпочтительна локальная копия из архива. ':'')+
    'Только вымышленный журнал и временный токен на один закрытый тестовый репозиторий. Отзовите доступ после проверки.</p>'+
    '<label>Закрытый репозиторий<input id="repo" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="организация/репозиторий" maxlength="140"></label>'+
    '<label>Личный токен GitHub<input id="token" type="password" autocomplete="off" spellcheck="false" autocapitalize="off" maxlength="260" placeholder="Fine-grained token"></label>'+
    '<p class="small">Приложение отправляет токен только в API GitHub. После блокировки или перезагрузки введите его снова.</p>'+
    '<label class="option"><input type="checkbox" id="agree"> Ключ сохранён отдельно. Разрешаю обмен зашифрованными учебными записями этого журнала.</label>'+
    submitButton('Проверить и подключить'));
  $('repo').value=lastPin?.repo||suggested;
  if(suggested)$('repo').readOnly=true;
  submit(async()=>{
    if(!$('agree').checked)throw Error('Сохраните ключ и подтвердите обмен.');
    const repo=$('repo').value.trim().toLowerCase(),token=$('token').value.trim();
    checkTarget(repo,token);
    if(suggested&&repo!==suggested)throw Error('Проверьте адрес хранилища.');
    if(lastPin&&lastPin.repo!==repo)throw Error('Этот журнал уже связан с другим репозиторием.');
    const controller=new AbortController();
    const api=gitHub(repo,token,session.tag,controller.signal);
    $('token').value='';closeBox();
    cloud={repo,controller,api,when:0,error:'',confirmed:new Set(lastPin?.ids||[]),failures:0,notBefore:0};
    paintNetwork();kick(true);$('family').scrollIntoView({block:'nearest'});
  });
}
window.addEventListener('online',()=>kick());
window.addEventListener('offline',paintNetwork);
document.addEventListener('visibilitychange',()=>{
  if(document.hidden||!session)return;
  draw().then(()=>kick()).catch(fault);
});
window.addEventListener('pagehide',()=>{
  if(!session)return;
  closeBox();hideBook();
});
let view,undoId=null,actor=0;
const pref='family-pages-v2-prefs:'+mount;
const quick=[false,false];
try{
  const cfg=JSON.parse(localStorage.getItem(pref)||'{}');
  actor=cfg.actor===1?1:0;
  quick[0]=cfg.quick?.[0]===true;quick[1]=cfg.quick?.[1]===true;
}catch{}
function profile(who){
  actor=who;
  $('member1').setAttribute('aria-pressed',String(actor===0));
  $('member2').setAttribute('aria-pressed',String(actor===1));
  try{localStorage.setItem(pref,JSON.stringify({actor,quick}));}catch{}
}
$('member1').onclick=()=>profile(0);$('member2').onclick=()=>profile(1);
profile(actor);
function cash(n){
  const remainder=Math.abs(n)%100;
  return (n<0?'−':'')+String(Math.floor(Math.abs(n)/100)).replace(/\B(?=(\d{3})+(?!\d))/g,' ')+(remainder?','+String(remainder).padStart(2,'0'):'')+' ₽';
}
function element(type,txt,cls){
  const el=document.createElement(type);el.textContent=txt;if(cls)el.className=cls;return el;
}
function describe(r){
  const names=[...new Set(r.parts.map(p=>categories[p.cat]))];
  return names.length>2?names.slice(0,2).join(' + ')+' и ещё '+(names.length-2):names.join(' + ');
}
function breakdown(){
  const {byCat,spent,child,daily}=view;
  $('total').textContent=cash(spent);
  $('breakdown').replaceChildren();
  if(!spent)$('breakdown').append(element('p','Здесь появятся суммы по каждой категории.','empty'));
  for(const [cat,cents] of Object.entries(byCat).sort((a,b)=>b[1]-a[1])){
    const row=element('div','','barline'),bar=element('div','','line');
    const meter=document.createElement('progress');meter.max=spent;meter.value=cents;meter.setAttribute('aria-label',categories[cat]);
    bar.append(element('span',categories[cat]),element('strong',cash(cents)));
    row.append(bar,meter);$('breakdown').append(row);
  }
  show('sources',spent!==0);
  $('sources').textContent='На день −'+cash(daily)+' · Детский резерв −'+cash(child);
}
function details(r){
  panel('Чек на '+cash(r.cents),'<p id="detailPerson"></p><div id="detailParts"></div><p class="entryText" id="detailMemo"></p><p class="foot">При отмене сумма вернётся в те же части бюджета. Запись об отмене сохранится в журнале.</p>'+submitButton('Отменить покупку'));
  $('detailPerson').textContent=r.person+' · '+new Date(r.at).toLocaleString('ru-RU');
  for(const p of r.parts){
    const ln=element('div','','line fund');
    ln.append(element('span',categories[p.cat]+' · '+(p.source==='child'?'детский резерв':'на день')),element('b',cash(p.cents)));
    $('detailParts').append(ln);
  }
  $('detailMemo').textContent=r.note;
  submit(async()=>{await writeLocal(()=>reverse(r.id));closeBox();});
}
let drawToken=0;
async function draw(){
  if(!session)return;
  const owner=session,ticket=++drawToken;
  const current=await checkBook(db,owner);
  if(!current)throw Error('Журнал недоступен в браузере. Сохраните архив и проверьте настройки.');
  const rows=await readRows(owner,current.items);
  if(session!==owner||ticket!==drawToken)return;
  records=current.items;
  view=summary(rows);
  const left=view.dailyLeft;
  $('tag').textContent=owner.tag;
  $('caption').textContent=left<0?'Превышение':'Осталось на сегодня';
  $('remaining').textContent=cash(Math.abs(left));
  document.querySelector('.hero').classList.toggle('over',left<0);
  $('detail').textContent='Из дневных денег потрачено '+cash(view.daily);
  $('amount').max=120000;$('amount').value=Math.max(0,left);
  $('childLeft').textContent=cash(view.childLeft);$('childLeft').classList.toggle('negative',view.childLeft<0);
  show('childAlert',view.childLeft<0);
  $('childAlert').textContent=view.childLeft<0?'После объединения покупок детского резерва не хватает на '+cash(-view.childLeft)+'. Проверьте обе записи. Из дневных денег ничего дополнительно не списано.':'';
  const entries=view.entries.filter(x=>!x.cancelled);
  // Две покупки могут быть одинаковыми намеренно. Никогда не объединяем по сумме.
  const similar=new Set();
  const signature=e=>e.parts.map(p=>p.cat+'/'+p.cents).sort().join('|');
  for(let i=0;i<entries.length;i++){
    for(let j=i+1;j<entries.length&&entries[i].at-entries[j].at<=300000;j++){
      if(entries[i].cents===entries[j].cents && signature(entries[i])===signature(entries[j])){
        similar.add(entries[i].id);similar.add(entries[j].id);
      }
    }
  }
  show('similar',similar.size>0);
  $('count').textContent=entries.length+' / '+LIMIT;
  $('eventCount').textContent='Событий с учётом отмен — '+records.length+' из '+LIMIT+'.';
  show('eventCount',entries.length!==records.length||records.length>=90);
  if(records.length>=90)$('eventCount').textContent+=' Сохраните архив. При достижении 100 событий потребуется новый опыт.';
  $('rows').replaceChildren();
  if(!entries.length)$('rows').append(element('div','Покупок пока нет. Попробуйте внести трату или откройте пример чека.','empty'));
  for(const r of entries){
    const item=element('button','','log');
    const badge=element('span',String(r.who+1),'badge'+(r.who?' member2':''));
    const info=element('span','','info');
    info.append(element('b',describe(r)),element('small',r.person+' · '+new Date(r.at).toLocaleDateString('ru-RU')+' · '+clock(r.at)));
    if(similar.has(r.id))info.append(element('small','Похожий чек','matchNote'));
    if(r.note)info.append(element('span',r.note,'memo'));
    item.append(badge,info,element('strong','−'+cash(r.cents)));
    item.onclick=()=>work(()=>details(r));$('rows').append(item);
  }
  const undoEntry=entries.find(r=>r.id===undoId);
  show('undoBox',!!undoEntry&&records.length<LIMIT);
  $('undoText').textContent=undoEntry?'Учтено '+cash(undoEntry.cents):'';
  breakdown();
  if(dialog.open&&$('sum'))$('sum').refreshImpact?.();
  show('locked',false);show('loading',false);show('shell');show('barActions');paintNetwork();
}
async function reverse(id){
  if(!id||!view.entries.some(e=>!e.cancelled&&e.id===id))throw Error('Эта покупка уже отменена.');
  const cancellation=await cancelExpense(session,actor,id);
  await persist(db,session,[cancellation],false);
  lastSaved='';if(undoId===id)undoId=null;await draw();
  changed();toast('Покупка отменена. Остатки пересчитаны.');
}
$('undo').onclick=()=>work(()=>writeLocal(()=>reverse(undoId)));
async function activate(next,added=[]){
  const previous=await loadPin(db,next);
  await persist(db,next,added);
  disconnect();lastPin=previous;
  session=next;lastSaved='';undoId=null;
  try{localStorage.setItem(pointer,next.tag);}catch{}
  await draw();
}
function hideBook(){
  lastPin=null;disconnect();
  
  let label=session?.tag;
  try{label=label||localStorage.getItem(pointer);}catch{}
  session=null;records=[];lastSaved='';view=null;undoId=null;
  $('syncText').textContent='';$('peer').textContent='';
  for(const id of ['childLeft','childAlert','breakdown','total','sources','eventCount','undoText'])$(id).replaceChildren();show('undoBox',false);
  show('notice',false);$('rows').replaceChildren();$('remaining').textContent='';$('detail').textContent='';$('tag').textContent='';
  $('amount').value=0;$('count').textContent='';$('caption').textContent='';
  $('lockedText').textContent='Для журнала '+(label||'')+' нужен сохранённый семейный ключ. Новый опыт не удалит прошлые записи.';
  show('shell',false);show('barActions',false);show('loading',false);show('locked');$('deviceStatus').textContent='Журнал закрыт';
}
async function buy(who){
  if(records.length>=LIMIT)throw Error('В журнале уже 100 записей. Скачайте архив и начните новый опыт.');
  const current=session;
  const record=await purchase(current,who);
  lastSaved='';
  await persist(db,current,[record],false);
  undoId=record.id;await draw();lastSaved='';
  changed();toast(cloud?'Учтено на устройстве. Проверьте статус обмена.':'Учебная покупка сохранена в этом браузере.');
  
}
const secretField='<label>Семейный ключ<input id="secret" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="43 символа" maxlength="80"></label>';
function openKeyView(){
  panel('Семейный ключ','<p>Этот ключ открывает тестовый журнал и его архив. Сохраните его отдельно. Не отправляйте ключ в чат и не помещайте его в GitHub.</p><label>Ключ журнала <span id="keyTag"></span><textarea readonly id="keyText" rows="3" spellcheck="false"></textarea></label>'+submitButton('Скопировать ключ')+'<p>На втором устройстве нажмите «Открыть по ключу», сверьте код и подключите GitHub со своим токеном. Сам ключ не скачивает записи.</p>');
  $('keyTag').textContent=session.tag;$('keyText').value=session.text;
  submit(async()=>{
    try{await navigator.clipboard.writeText(session.text);$('submit').textContent='Скопировано';}
    catch{$('keyText').select();$('submit').textContent='Скопируйте выделенное вручную';}
  });
}
function warnSwitch(){return session?'<p class="alert">Вы меняете журнал. Сохраните ключ текущего журнала. Подключение к GitHub прервётся.</p>':'';}
function openJoin(){
  panel('Открыть по ключу',warnSwitch()+'<p>Введите сохранённый ключ. Для переноса записей подключите GitHub после открытия или используйте архив.</p>'+secretField+submitButton('Открыть журнал'));
  submit(async()=>{
    const next=await identify($('secret').value);
    const saved=await checkBook(db,next);
    if(!saved){
      panel('Проверить код журнала','<p>Сравните этот код с кодом первого экрана. После открытия подключите GitHub, чтобы получить записи.</p><p id="newTag" class="ok"></p><p>Если коды отличаются, проверьте ключ. Создавать вторую общую копию не нужно.</p>'+submitButton('Код совпадает · открыть'));
      $('newTag').textContent=next.tag;
      submit(async()=>{await activate(next);closeBox();});
    }else{await activate(next);closeBox();toast('Журнал открыт по ключу.');}
  });
}
function openRestore(){
  panel('Открыть из архива',warnSwitch()+'<label>Зашифрованный файл<input type="file" id="file" accept=".json,application/json"></label>'+secretField+'<p>Восстановление объединит записи одного журнала по уникальным номерам. Локальные покупки сохранятся.</p>'+submitButton('Проверить и восстановить'));
  submit(async()=>{
    const file=$('file').files[0];
    if(!file||file.size>500000)throw Error('Выберите архив полигона до 500 КБ.');
    const next=await identify($('secret').value),data=await unpack(next,await file.text());
    await activate(next,data.records);closeBox();toast('Архив проверен. Событий в архиве — '+data.count+'. В журнале — '+records.length+'.');
  });
}
async function save(){
  const owner=session;
  const current=await checkBook(db,owner);
  const data=await pack(owner,current?.items||records);
  const url=URL.createObjectURL(new Blob([data],{type:'application/json'})),a=document.createElement('a');
  a.href=url;a.download='uchebny-zhurnal-'+owner.tag+'-'+Date.now()+'.json';document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),20000);
  lastSaved=owner.tag;toast('Проверьте загрузку файла. Отдельно сохраните ключ журнала.');
}
function parseCents(value){
  const s=value.trim();
  if(!/^\d{1,6}(?:[.,]\d{1,2})?$/.test(s))return 0;
  const [a,b='']=s.split(/[.,]/);
  return Number(a)*100+Number(b.padEnd(2,'0'));
}
const isChild=cat=>cat==='baby'||cat==='care';
function openExpense(sample=false){
  if(records.length>=LIMIT)throw Error('В опыте 100 событий. Скачайте архив и начните новый опыт.');
  const who=actor,selected=sample?[{cat:'food',source:'daily'},{cat:'baby',source:'child',raw:'300'}]:[{cat:'',source:'daily'}];
  let active=sample?1:0;
  const fav=['food','baby','home','care','petfood','ride'];
  const chips=list=>list.map(c=>'<button type="button" aria-pressed="false" data-cat="'+c+'">'+categories[c]+'</button>').join('');
  panel(sample?'Пример чека':'Трата',
    '<p class="headnote">'+(who?'Участник 2':'Участник 1')+' · '+(sample?'Пример можно изменить. Сохраните, чтобы увидеть итог.':'Только учебные суммы')+'</p>'+
    '<label class="sumLabel">Сумма всего чека<input autocomplete="off" inputmode="decimal" id="sum" placeholder="0" maxlength="13"><span>₽</span></label>'+
    '<div id="tabs"></div>'+(sample?'<details id="custom"><summary>Изменить части и источник</summary>':'')+
    '<div id="partSize" hidden><label>Сумма выбранной части, ₽<input inputmode="decimal" id="splitSum" autocomplete="off" placeholder="Например, 300" maxlength="13"></label></div>'+
    '<div id="pick" class="chipsTitle">Категория</div><div class="chips">'+chips(fav)+'</div>'+
    '<details id="more"><summary>Ещё 12 категорий</summary><div class="chips moreCats">'+chips(Object.keys(categories).filter(c=>!fav.includes(c)))+'</div></details>'+
    '<div id="target" class="fund" hidden><b>Откуда списать</b><label class="pickSource"><input type="radio" name="fund" value="child" id="res">Детский резерв</label><label class="pickSource"><input type="radio" name="fund" value="daily" id="day">Деньги на день</label></div>'+
    '<div class="line"><button type="button" class="link edit" id="split">+ Разделить чек</button><button type="button" class="link edit danger" id="removePart" hidden>Убрать часть</button></div>'+
    '<p class="small" id="splitHelp" hidden>Из общей суммы вычтем выделенные части. Остаток отнесём к первой категории.</p>'+(sample?'</details>':'')+
    '<label>Комментарий<input autocomplete="off" spellcheck="false" id="note" placeholder="По желанию" maxlength="180"></label>'+
    '<p class="outcome" id="impact" aria-live="polite"></p>'+submitButton('Сохранить')+
    '<label class="option"><input type="checkbox" id="quick"> '+(who?'Участник 2':'Участник 1')+' · Сохранять по нажатию категории</label><p class="small" id="fastHint" hidden>Сначала введите сумму и, если нужно, комментарий. При разделении, выборе источника или превышении нажмите «Сохранить».</p>');
  $('quick').checked=quick[who];show('fastHint',quick[who]);
  $('quick').onchange=()=>{quick[who]=$('quick').checked;profile(who);show('fastHint',quick[who]);};
  if(sample)$('sum').value='1000';
  function calc(){
    const total=parseCents($('sum').value);
    const parts=selected.map((s,i)=>({cat:s.cat,source:s.source,cents:i?parseCents(s.raw):0}));
    parts[0].cents=total-parts.reduce((a,b)=>a+b.cents,0);
    const child=parts.reduce((a,p)=>a+(p.source==='child'?p.cents:0),0),daily=total-child;
    let problem='';
    if(!total)problem='Введите сумму от 0,01 до 999 999,99 ₽.';
    else if(parts[0].cents<=0)problem='Выделенные части должны быть меньше общей суммы. Оставьте сумму для первой категории.';
    else if(parts.some(p=>!p.cents))problem='Введите положительную сумму каждой выделенной части.';
    else if(parts.some(p=>!p.cat))problem='Выберите категорию каждой части.';
    else if(child>0&&child>view.childLeft)problem='В детском резерве доступно '+cash(Math.max(0,view.childLeft))+'. Выделите недостающую часть из денег на день или уточните сумму.';
    const risk=daily>0&&daily>view.dailyLeft;
    return {parts,total,child,daily,risk,problem};
  }
  function preview(){
    show('error',false);
    const {total,parts,daily,child,problem,risk}=calc();
    if(selected.length>1){
      [...$('tabs').children].forEach((btn,i)=>{
        const amount=parts[i].cents;
        btn.firstChild.textContent=(i+1)+'. '+(categories[parts[i].cat]||'Выберите категорию');
        btn.lastChild.textContent=amount>0?cash(amount):'—';
      });
    }
    const covered=Math.max(0,view.dailyLeft-daily);
    const effect=daily?'На день −'+cash(daily)+(risk?' · Превышение '+cash(daily-view.dailyLeft):' · Останется '+cash(covered)):'Деньги на день без изменений';
    const fund=child?'\nИз резерва −'+cash(child)+' · Останется '+cash(view.childLeft-child):'';
    $('impact').textContent=problem||effect+fund;
    $('impact').className='outcome'+((risk&&!problem)||(problem&&total&&selected[active].cat)?' risk':'');
    $('submit').classList.toggle('warn',!problem&&risk);
    $('submit').textContent=problem?'Сохранить':risk?'Всё равно сохранить '+cash(total):'Сохранить '+cash(total);
  }
  function paint(){
    const item=selected[active],multi=selected.length>1;
    $('tabs').replaceChildren();
    if(multi){
      for(let i=0;i<selected.length;i++){
        const tab=element('button','','activePart wide');tab.type='button';
        tab.append(element('span',''),element('b',''));tab.setAttribute('aria-pressed',String(i===active));
        tab.onclick=()=>{active=i;if(sample)$('custom').open=true;paint();};$('tabs').append(tab);
      }
    }
    show('partSize',active>0);show('removePart',active>0);show('splitHelp',multi);
    $('splitSum').value=item.raw||'';
    $('pick').textContent=multi?'Категория части '+(active+1):'Категория';
    $('more').open=!!item.cat&&!fav.includes(item.cat);
    $('split').textContent=multi?'+ Ещё часть':'+ Разделить чек';show('split',selected.length<12);
    show('target',isChild(item.cat));
    $('res').checked=item.source==='child';$('day').checked=item.source==='daily';
    document.querySelectorAll('[data-cat]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.cat===item.cat)));
    preview();
  }
  $('split').onclick=()=>{
    if(!selected[active].cat){fault(Error('Сначала выберите категорию текущей части.'));return;}
    if(selected.length>=12)return;
    selected.push({cat:'',source:'daily',raw:''});active=selected.length-1;paint();$('splitSum').focus();
  };
  $('removePart').onclick=()=>{if(active===0)return;selected.splice(active,1);active=0;paint();};
  $('sum').oninput=preview;$('sum').refreshImpact=preview;
  $('splitSum').oninput=()=>{if(active>0)selected[active].raw=$('splitSum').value;preview();};
  for(const b of [$('res'),$('day')])b.onchange=()=>{selected[active].source=b.value;preview();};
  async function commit(){
    const {parts,problem,risk}=calc();
    if(problem)throw Error(problem);
    const record=await expense(session,who,parts,$('note').value.trim());
    await persist(db,session,[record],false);undoId=record.id;lastSaved='';
    await draw();closeBox();changed();
    if(risk)toast('Учтено. На сегодня есть превышение.',true);
  }
  submit(()=>writeLocal(commit));
  $('body').onkeydown=e=>{
    if(e.key==='Enter'&&e.target.tagName==='INPUT'){
      e.preventDefault();$('submit').focus();
    }
  };
  document.querySelectorAll('[data-cat]').forEach(b=>b.onclick=()=>{
    const cat=b.dataset.cat,part=selected[active];
    if(part.cat!==cat){part.cat=cat;part.source=isChild(cat)?'child':'daily';}
    paint();
    const info=calc();
    if(!sample&&quick[who]&&selected.length===1&&!isChild(cat)&&!info.problem&&!info.risk)void work(()=>writeLocal(commit));
  });
  if(sample)$('sum').oninput=()=>{$('custom').open=true;preview();};
  paint();if(!sample)$('sum').focus();
}
async function extraTests(report){
  const a=await identify();
  const rec=await expense(a,0,[{cat:'food',cents:70000,source:'daily'},{cat:'baby',cents:30000,source:'child'}],'Учебный чек');
  const one=summary(await readRows(a,[rec]));
  if(one.spent!==100000||one.dailyLeft!==50000||one.childLeft!==30000||one.entries.length!==1)throw Error('Проверьте распределение.');
  report('Один чек на 1 000 ₽. На день осталось 500 ₽, в резерве 300 ₽.');
  const copy=await unpack(a,await pack(a,[rec])),both=summary(await readRows(a,merge([rec],copy.records)));
  if(both.byCat.food!==70000||both.byCat.baby!==30000||both.entries[0].note!=='Учебный чек'||both.entries.length!==1)throw Error('Проверьте категории.');
  report('Категории и комментарий восстановлены без повторного списания.');
  const stop=await cancelExpense(a,1,rec.id),last=summary(await readRows(a,[stop,rec]));
  if(last.spent!==0||last.dailyLeft!==120000||last.childLeft!==60000)throw Error('Проверьте отмену.');
  report('Отмена восстановила и дневной остаток, и резерв.');
}
async function tests(){
  panel('Локальная проверка','<p>Два тестовых клиента внутри этого браузера. Сеть и настоящие токены не используются. Доступ к GitHub проверьте отдельно.</p><div id="results"></div><p class="ok" id="outcome">Идёт проверка…</p>');
  let n=0;
  try{
    const report=msg=>{
      const li=document.createElement('div');li.className='test';
      li.innerHTML='<svg class="ic"><use href="#i-check"/></svg>';li.append(document.createTextNode(msg));$('results').append(li);n++;
    };
    await selfTest(report);await extraTests(report);await checkExchange(report);
    $('outcome').textContent='Пройдено '+n+' из 12 проверок';
  }catch(e){$('outcome').textContent='Пройдено '+n+' из 12. Проверка остановлена.';throw e;}
}
const actions={
  connect:connectUI,
  sync:()=>kick(true),
  create:()=>{if(cloud?.missing)kick(true,true);},
  disconnect:()=>{disconnect();toast('Обмен отключён. Журнал сохранён. Отозвать сам токен можно в GitHub.');},
  expense:()=>openExpense(),sample:()=>openExpense(true),test:tests,buy0:()=>writeLocal(()=>buy(0)),buy1:()=>writeLocal(()=>buy(1)),join:openJoin,restore:openRestore,save,key:openKeyView,
  lock:()=>{
    panel('Заблокировать журнал?','<p>Для повторного входа нужен семейный ключ. Сохраните его отдельно. Обмен остановится, токен придётся ввести снова.</p>'+submitButton('Заблокировать'));
    submit(async()=>{closeBox();hideBook();});
  },
  new:()=>{
    panel('Начать заново?',(session&&!lastSaved?'<p class="alert">Ключ текущего журнала стоит сохранить до перехода.</p>':'')+'<p>Создадим новый пустой опыт с другим ключом, с 1 200 ₽ на день и 600 ₽ в детском резерве. Предыдущий журнал можно открыть по старому ключу.</p>'+submitButton('Создать новый журнал'));
    submit(async()=>{await activate(await identify());closeBox();toast('Новый журнал создан.');});
  }
};
document.querySelectorAll('[data-act]').forEach(btn=>btn.onclick=()=>work(actions[btn.dataset.act]));
async function start(){
  if(window!==window.top)throw Error('Откройте приложение в отдельной вкладке.');
  if(!globalThis.crypto?.subtle||!globalThis.crypto?.randomUUID||!globalThis.indexedDB)
    throw Error('В этом режиме недоступно шифрование или хранение. Откройте полигон в современном браузере через локальный сервер или HTTPS.');
  db=await openStore('family-pages-v2:'+mount);
  let last='';
  try{last=localStorage.getItem(pointer);}catch{}
  if(last&&await get(db,last))hideBook();
  else await activate(await identify());
  if('serviceWorker' in navigator&&/^https?:$/.test(location.protocol)){
    navigator.serviceWorker.addEventListener('controllerchange',paintNetwork);
    navigator.serviceWorker.register('./sw.js',{scope:'./',updateViaCache:'none'}).catch(()=>{$('deviceStatus').textContent='Офлайн-запуск недоступен';});
  }
}
start().catch(e=>{$('loading').textContent=message(e)+' Откройте сайт в обычном окне браузера по HTTPS.';});
