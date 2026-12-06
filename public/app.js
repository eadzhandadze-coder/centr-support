import {faq,categories,filterFaq} from './content.mjs';
const $=s=>document.querySelector(s);
const tg=window.Telegram?.WebApp;
tg?.ready();tg?.expand();
try{tg?.setHeaderColor('#f6f8fc');tg?.setBackgroundColor('#f6f8fc');}catch{}
const state={mode:'loading',tickets:[],selected:null,busy:false,tab:'help',revision:0,faqCategory:'Все'};
function node(tag,cls,text){const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;}
function toast(text){$('#toast').textContent=text;$('#toast').hidden=false;clearTimeout(toast.timer);toast.timer=setTimeout(()=>$('#toast').hidden=true,4500);}
function renderFaq(){
  const term=$('#faq-search').value.trim().toLocaleLowerCase('ru');const list=$('#faq-list');list.replaceChildren();
  for(const [q,a,c] of filterFaq(term,state.faqCategory)){const d=node('details');d.append(node('summary','',q),node('div','faq-category',c),node('p','',a));list.append(d);}
  $('#faq-empty').hidden=!!list.children.length;list.hidden=!list.children.length;
  $('#faq-result-count').textContent=`${list.children.length} из ${faq.length}`;
  document.querySelectorAll('[data-filter]').forEach(b=>{b.classList.toggle('selected',b.dataset.filter===state.faqCategory);b.setAttribute('aria-pressed',String(b.dataset.filter===state.faqCategory));});
}
function showTab(tab,updateHash=true){
  if(!['help','chat','tickets'].includes(tab))tab='help';
  state.tab=tab;document.querySelectorAll('.page').forEach(p=>p.hidden=p.id!==tab);
  document.querySelectorAll('[data-tab]').forEach(b=>{b.classList.toggle('active',b.dataset.tab===tab);if(b.dataset.tab===tab)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});
  if(updateHash)history.replaceState(null,'','#'+tab);if(tab==='chat')renderChat();if(tab==='tickets')renderTickets();
}
function newQuestion(category='Общий вопрос'){
  state.selected=null;$('#category').value=categories.includes(category)?category:'Общий вопрос';$('#form-error').hidden=true;showTab('chat');window.scrollTo({top:0,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
}
function date(raw){return new Date(raw.endsWith('Z')?raw:raw.replace(' ','T')+'Z').toLocaleString('ru-RU',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});}
function renderChat(){
  const t=state.tickets.find(t=>t.id===state.selected);const area=$('#chat-messages');area.replaceChildren();
  $('#category-row').hidden=!!t;$('#message-form').hidden=t?.status==='closed';
  $('#chat-subtitle').textContent=t?`Обращение №${t.id} · ${t.category} · ${t.status==='closed'?'Закрыто':'Ожидает ответа'}`:'Задайте вопрос — мы ответим здесь и в Telegram';
  if(!t){
    const welcome=node('div','welcome');welcome.innerHTML='<span class="support-icon"><svg><use href="#i-chat"/></svg></span><h2>Давайте разберёмся вместе</h2><p>Выберите тему и расскажите, что не получается.<br>Для обращения не нужны аккаунт и пароль.</p>';
    const suggestions=node('div','suggestions');for(const text of ['Как получить аккаунт на сайте?','Как получить подписку?','Не запускается тренажёр']){const b=node('button','',text);b.type='button';b.onclick=()=>{$('#message').value=text;updateCount();$('#message').focus();};suggestions.append(b);}welcome.append(suggestions);area.append(welcome);
  }else{
    for(const m of t.messages){const bubble=node('div','message '+m.role);bubble.append(node('div','message-role',m.role==='admin'?'Поддержка платформы':'Вы'),document.createTextNode(m.text),node('small','',date(m.created)));area.append(bubble);}
    if(state.mode==='demo')area.append(node('p','privacy-note','Это демонстрация. Обращение сохранено на устройстве, администратор его не получит.'));
    else if(t.status==='open')area.append(node('p','privacy-note','Сообщение принято. Ответ появится здесь и в Telegram.'));
    else area.append(node('p','privacy-note','Обращение закрыто. Вы можете задать новый вопрос.'));
  }
  area.scrollTop=area.scrollHeight;
}
function renderTickets(){
  const list=$('#tickets-list');list.replaceChildren();$('#ticket-count').textContent=state.tickets.length;
  if(!state.tickets.length){const empty=node('div','empty-state');empty.innerHTML='<svg><use href="#i-file"/></svg><h2>Здесь будут ваши обращения</h2><p>Задайте первый вопрос — история переписки будет под рукой.</p>';const b=node('button','button primary','Задать вопрос');b.onclick=()=>newQuestion();empty.append(b);list.append(empty);return;}
  for(const t of state.tickets){const b=node('button','ticket');const top=node('div','ticket-top');top.append(node('span','',`№${t.id} · ${date(t.created)}`),node('span','status '+(t.status==='closed'?'closed':''),t.status==='closed'?'Закрыто':state.mode==='demo'?'Демонстрация':'Ожидает ответа'));b.append(top,node('h2','',t.category),node('p','',t.messages.at(-1)?.text || ''));b.onclick=()=>{state.selected=t.id;$('#message').value='';updateCount();showTab('chat');};list.append(b);}
}
async function request(method,body){
  const response=await fetch('/api/tickets',{method,headers:{'Content-Type':'application/json','X-Telegram-Init-Data':tg?.initData || ''},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(15000)});
  const result=await response.json();if(!response.ok)throw Error(result.error || 'Не удалось отправить сообщение');return result;
}
function readDemo(){try{const data=JSON.parse(localStorage.getItem('platform-support-demo-v2') || '[]');if(!Array.isArray(data))return [];return data.filter(t=>Number.isSafeInteger(t.id)&&categories.includes(t.category)&&Array.isArray(t.messages)&&typeof t.created==='string'&&t.messages.every(m=>typeof m.text==='string'&&typeof m.created==='string')).slice(0,100);}catch{return [];}}
function updateCount(){$('#char-count').textContent=$('#message').value.length;}
$('#message-form').addEventListener('submit',async e=>{
  e.preventDefault();if(state.busy)return;const text=$('#message').value.trim();if(!text || text.length>2000)return;
  state.busy=true;state.revision++;$('#send-button').disabled=true;$('#form-error').hidden=true;
  try{
    let ticket;
    if(state.mode==='demo'){
      const next=structuredClone(state.tickets);const existing=next.find(t=>t.id===state.selected);const created=new Date().toISOString();
      if(existing){existing.messages.push({role:'user',text,created});ticket=existing;}
      else{ticket={id:Date.now(),category:$('#category').value,status:'open',created,messages:[{role:'user',text,created}]};next.unshift(ticket);}
      localStorage.setItem('platform-support-demo-v2',JSON.stringify(next.slice(0,100)));state.tickets=next;
    }else if(state.mode==='live'){
      const result=await request('POST',{id:state.selected,text,category:$('#category').value});ticket=result.ticket;state.tickets=[ticket,...state.tickets.filter(t=>t.id!==ticket.id)];
    }else throw Error('Подключение не готово. Перезагрузите страницу');
    state.selected=ticket.id;$('#message').value='';updateCount();renderChat();renderTickets();toast(state.mode==='demo'?'Сохранено в демонстрации · без отправки':'Обращение принято');
  }catch(error){$('#form-error').textContent=error.name==='TimeoutError'?'Сервер не ответил. Текст сохранён в поле — попробуйте ещё раз.':error.message;$('#form-error').hidden=false;}
  finally{state.busy=false;$('#send-button').disabled=false;}
});
document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>showTab(b.dataset.tab));
document.querySelectorAll('[data-action="new"]').forEach(b=>b.onclick=()=>newQuestion());
document.querySelectorAll('[data-category]').forEach(b=>b.onclick=()=>newQuestion(b.dataset.category));
for(const category of categories)$('#category').append(node('option','',category));
for(const category of ['Все',...categories.filter(c=>c!=='Общий вопрос')]){const b=node('button','filter-chip',category);b.dataset.filter=category;b.onclick=()=>{state.faqCategory=category;renderFaq();};$('#faq-filters').append(b);}
document.querySelectorAll('[data-guide]').forEach(b=>b.onclick=()=>{state.faqCategory=b.dataset.guide;$('#faq-search').value='';showTab('help');renderFaq();$('#knowledge').scrollIntoView({behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'start'});});
$('#faq-search').addEventListener('input',renderFaq);$('#message').addEventListener('input',updateCount);
window.addEventListener('hashchange',()=>showTab(location.hash.slice(1),false));
async function refresh(){if(state.mode!=='live' || state.busy || document.hidden)return;const revision=state.revision;try{const data=await request('GET');if(revision!==state.revision || state.busy)return;const changed=JSON.stringify(data.tickets)!==JSON.stringify(state.tickets);state.tickets=data.tickets;if(changed){renderTickets();if(state.tab==='chat')renderChat();}}catch(e){toast(e.message);}}
async function boot(){
  // A failed live connection never silently becomes a demo.
  try{let config;if(document.querySelector('meta[name="support-preview"]'))config={mode:'demo'};else{const response=await fetch('/api/config',{signal:AbortSignal.timeout(6000)});if(!response.ok)throw Error('Не удалось подключиться к серверу');config=await response.json();}if(!['live','demo'].includes(config.mode))throw Error('Некорректная конфигурация');state.mode=config.mode;
    if(state.mode==='demo')state.tickets=readDemo();
    else if(!tg?.initData){state.mode='readonly';$('#mode-banner').replaceChildren(document.createTextNode('Ответы доступны сразу. Чтобы отправить вопрос, '));const link=node('a','','откройте бота в Telegram');link.href='https://t.me/centr_oge_ege_support_2026_bot';$('#mode-banner').append(link,document.createTextNode(' — регистрация не нужна.'));}
    else{const data=await request('GET');state.tickets=data.tickets;$('#mode-banner').hidden=true;}
  }catch(e){state.mode='error';$('#mode-banner').textContent=tg?.initData?'Не удалось подключиться. Перезагрузите приложение.':'Для рабочего чата откройте приложение через Telegram или запустите сервер по инструкции.';toast(e.message);}
  $('#send-button').disabled=['error','readonly'].includes(state.mode);renderTickets();renderFaq();showTab(location.hash.slice(1) || 'help');
  if(state.mode==='readonly'){$('#form-error').textContent='Отправляйте обращения через бота в Telegram — без регистрации и пароля.';$('#form-error').hidden=false;}
  if(tg?.initDataUnsafe?.user?.first_name){const name=tg.initDataUnsafe.user.first_name;$('#profile-name').textContent=name;$('#avatar').textContent=name.slice(0,1).toUpperCase();}
  if(state.mode==='live')setInterval(refresh,12000);
}
boot();
