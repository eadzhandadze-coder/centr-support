import http from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { dirname, join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { authenticate, Store, handleUpdate, notifyPending } from './core.mjs';

const root=dirname(fileURLToPath(import.meta.url));
const token=process.env.BOT_TOKEN || '';
const admin=Number(process.env.ADMIN_CHAT_ID);
const url=process.env.APP_URL || '';
const live=!!token;
if(live && (!Number.isSafeInteger(admin) || admin<=0 || !/^https:\/\//.test(url))) throw Error('Настройте ADMIN_CHAT_ID и HTTPS APP_URL в .env');
const dbPath=process.env.DB_PATH || '/tmp/support.sqlite';
await mkdir(dirname(dbPath),{recursive:true});
const store=new Store(dbPath);
const api=async(method,body)=>{
  const r=await fetch(`https://api.telegram.org/bot${token}/${method}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(40000)});
  const data=await r.json(); if(!data.ok) throw Object.assign(Error('Telegram API недоступен'),{permanent:[400,403].includes(data.error_code)});return data.result;
};
function json(res,status,body){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(body));}
const server=http.createServer(async(req,res)=>{
  try {
    const path=new URL(req.url,'http://localhost').pathname;
    if(path==='/api/config') return json(res,200,{mode:live?'live':'demo'});
    if(path==='/health') return json(res,200,{ok:true});
    if(path==='/api/tickets') {
      if(!live) return json(res,503,{error:'Демонстрация: Telegram ещё не подключён'});
      let user;try{user=authenticate(req.headers['x-telegram-init-data'],token);}catch(e){return json(res,401,{error:e.message});}
      if(req.method==='GET') return json(res,200,{tickets:store.list(user.id)});
      if(req.method!=='POST') return json(res,405,{error:'Метод не поддерживается'});
      if(req.headers['content-type']?.split(';')[0]!=='application/json') return json(res,415,{error:'Ожидается JSON'});
      let raw='';for await(const chunk of req){raw+=chunk;if(Buffer.byteLength(raw)>16000)return json(res,413,{error:'Слишком большой запрос'});}
      let b;try{b=JSON.parse(raw);}catch{return json(res,400,{error:'Некорректный запрос'});}
      try {
        const t=b.id ? store.add(user.id,Number(b.id),'user',b.text) : store.create(user.id,user.first_name || 'Ученик',b.category,b.text);
        return json(res,201,{ticket:t});
      }catch(e){return json(res,400,{error:e.message});}
    }
    if(req.method!=='GET' && req.method!=='HEAD') return json(res,405,{error:'Метод не поддерживается'});
    const files={'/':'index.html','/index.html':'index.html','/style.css':'style.css','/app.js':'app.js','/content.mjs':'content.mjs','/assets/emblem.webp':'assets/emblem.webp'};
    if(!files[path]) return json(res,404,{error:'Не найдено'});
    const data=await readFile(join(root,'public',files[path]));
    const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.webp':'image/webp'};
    res.writeHead(200,{'Content-Type':types[extname(files[path])],'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'self'; script-src 'self' https://telegram.org; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors https://web.telegram.org https://*.telegram.org"});res.end(req.method==='HEAD'?undefined:data);
  }catch{if(!res.headersSent)json(res,500,{error:'Не удалось выполнить запрос. Попробуйте ещё раз'});else res.end();}
});
server.requestTimeout=15000;
server.listen(Number(process.env.PORT)||3000,process.env.HOST || '127.0.0.1',()=>console.log(`Поддержка: http://localhost:${server.address().port} · ${live?'Telegram подключается':'демонстрация'}`));
let stopped=false;
async function polling(){
  while(!stopped){try{
    const updates=await api('getUpdates',{offset:store.offset(),timeout:25,allowed_updates:['message','callback_query']});
    for(const u of updates){
      try{await handleUpdate(u,{store,admin,api,url});}catch(e){
        if(e.permanent || e.message.startsWith('Введите') || e.message.startsWith('Слишком много')) {store.mark(u.update_id);if(!e.permanent)try{await api('sendMessage',{chat_id:u.message.chat.id,text:e.message});}catch{}}else throw e;
      }
      store.offset(u.update_id+1);
    }
  }catch{console.error('Не удалось получить обновления Telegram. Повтор через 5 секунд.');await new Promise(r=>setTimeout(r,5000));}}
}
let delivering=false;
async function deliver(){if(delivering || stopped)return;delivering=true;try{await notifyPending({store,admin,api});}catch{console.error('Уведомления сохранены и будут отправлены при восстановлении связи.');}finally{delivering=false;}}
let timer;
if(live){
  polling();timer=setInterval(deliver,3000);deliver();
  (async()=>{while(!stopped){try{
      await api('getMe',{});
      await api('setChatMenuButton',{menu_button:{type:'web_app',text:'Поддержка',web_app:{url}}});
      await api('setChatMenuButton',{chat_id:admin,menu_button:{type:'web_app',text:'Поддержка',web_app:{url}}});
      console.log('Кнопка «Поддержка» настроена.');return;
    }catch{console.error('Telegram пока недоступен: проверьте настройки. Подключение повторится через 5 секунд.');await new Promise(r=>setTimeout(r,5000));}
  }})();
}
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{stopped=true;clearInterval(timer);server.close(()=>process.exit(0));setTimeout(()=>process.exit(0),1000).unref();});
