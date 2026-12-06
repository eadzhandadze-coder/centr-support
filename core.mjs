import { createHmac, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {categories,faq} from './public/content.mjs';
export {categories};

export function authenticate(raw, token, now = Date.now()) {
  if (!token || typeof raw !== 'string' || raw.length > 12000) throw Error('Откройте приложение через Telegram');
  const p = new URLSearchParams(raw);
  if (new Set(p.keys()).size !== [...p.keys()].length) throw Error('Некорректная авторизация');
  const hash = p.get('hash'); p.delete('hash');
  const secret = createHmac('sha256','WebAppData').update(token).digest();
  const expected = createHmac('sha256',secret).update([...p].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>`${k}=${v}`).join('\n')).digest();
  if (!/^[a-f0-9]{64}$/i.test(hash || '') || !timingSafeEqual(expected,Buffer.from(hash,'hex'))) throw Error('Некорректная авторизация');
  const age = now/1000 - Number(p.get('auth_date'));
  if (!Number.isFinite(age) || age < -30 || age > 86400) throw Error('Сессия истекла. Откройте приложение заново');
  const user=JSON.parse(p.get('user') || 'null');
  if (!Number.isSafeInteger(user?.id) || user.id<=0) throw Error('Некорректный пользователь');
  return user;
}
export function validateMessage(text) {
  if (typeof text!=='string' || !text.trim() || text.trim().length>2000) throw Error('Введите сообщение от 1 до 2000 символов');
  return text.trim();
}
export class Store {
  constructor(file) {
    this.db=new DatabaseSync(file);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS tickets(id INTEGER PRIMARY KEY, user INTEGER NOT NULL, name TEXT NOT NULL, category TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', created TEXT DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY, ticket INTEGER REFERENCES tickets(id), role TEXT NOT NULL, text TEXT NOT NULL, created TEXT DEFAULT CURRENT_TIMESTAMP, notified INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS routing(message INTEGER PRIMARY KEY, ticket INTEGER REFERENCES tickets(id));
      CREATE TABLE IF NOT EXISTS processed(id INTEGER PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);
      CREATE INDEX IF NOT EXISTS ticket_user ON tickets(user);
      CREATE INDEX IF NOT EXISTS message_ticket ON messages(ticket);`);
  }
  limit(user) {
    const n=this.db.prepare("SELECT count(*) n FROM messages m JOIN tickets t ON m.ticket=t.id WHERE t.user=? AND m.role='user' AND m.created>datetime('now','-1 minute')").get(user).n;
    if(n>=10) throw Error('Слишком много сообщений. Попробуйте через минуту');
  }
  create(user,name,category,text) {
    text=validateMessage(text); this.limit(user);
    if(!categories.includes(category)) throw Error('Выберите тему обращения');
    this.db.exec('BEGIN');
    try {const id=Number(this.db.prepare('INSERT INTO tickets(user,name,category) VALUES(?,?,?)').run(user,String(name).slice(0,100),category).lastInsertRowid);
      this.db.prepare("INSERT INTO messages(ticket,role,text) VALUES(?,'user',?)").run(id,text);this.db.exec('COMMIT');return this.get(user,id);
    }catch(e){this.db.exec('ROLLBACK');throw e;}
  }
  get(user,id) {
    const t=this.db.prepare('SELECT * FROM tickets WHERE id=? AND user=?').get(id,user);
    if(!t) throw Error('Обращение не найдено');
    t.messages=this.db.prepare("SELECT id,role,text,created,CASE WHEN notified=-1 THEN 'failed' WHEN notified=0 THEN 'pending' ELSE 'sent' END delivery FROM messages WHERE ticket=? ORDER BY id").all(id); return t;
  }
  list(user) {return this.db.prepare('SELECT id FROM tickets WHERE user=? ORDER BY id DESC LIMIT 100').all(user).map(t=>this.get(user,t.id));}
  add(user,id,role,text) {
    const t=this.get(user,id); text=validateMessage(text);
    if(t.status==='closed') throw Error('Обращение закрыто. Создайте новое');
    if(role==='user') this.limit(user);
    this.db.prepare('INSERT INTO messages(ticket,role,text) VALUES(?,?,?)').run(id,role,text);return this.get(user,id);
  }
  map(message,ticket) {this.db.prepare('INSERT OR REPLACE INTO routing VALUES(?,?)').run(message,ticket);}
  pending() {return this.db.prepare("SELECT m.id,m.text,t.id ticket,t.user,t.name,t.category FROM messages m JOIN tickets t ON m.ticket=t.id WHERE role='user' AND notified=0 ORDER BY m.id LIMIT 20").all();}
  outgoing() {return this.db.prepare("SELECT m.id,m.text,t.id ticket,t.user FROM messages m JOIN tickets t ON m.ticket=t.id WHERE role='admin' AND notified=0 ORDER BY m.id LIMIT 20").all();}
  notified(id) {this.db.prepare('UPDATE messages SET notified=1 WHERE id=?').run(id);}
  seen(id) {return !!this.db.prepare('SELECT id FROM processed WHERE id=?').get(id);}
  mark(id) {this.db.prepare('INSERT OR IGNORE INTO processed VALUES(?)').run(id);}
  offset(value) {if(value!==undefined) this.db.prepare("INSERT OR REPLACE INTO settings VALUES('offset',?)").run(String(value));return Number(this.db.prepare("SELECT value FROM settings WHERE key='offset'").get()?.value || 0);}
  close(){this.db.close();}
}
export async function notifyPending({store,admin,api}) {
  for(const m of store.outgoing()) {
    try {await api('sendMessage',{chat_id:m.user,text:`Ответ центра · №${m.ticket}\n\n${m.text}`});store.notified(m.id);}
    catch(e){if(e.permanent){store.db.prepare('UPDATE messages SET notified=-1 WHERE id=?').run(m.id);try{await api('sendMessage',{chat_id:admin,text:`Ответ по обращению №${m.ticket} сохранён в приложении, но не доставлен в Telegram: пользователь недоступен.`});}catch{}}}
  }
  for(const m of store.pending()) {
    const r=await api('sendMessage',{chat_id:admin,text:`Обращение №${m.ticket} · ${m.category}\n${m.name} (ID ${m.user})\n\n${m.text}\n\nОтветьте на это сообщение. /close в ответ — закрыть обращение.`,reply_markup:{force_reply:true}});
    store.map(r.message_id,m.ticket); store.notified(m.id);
  }
}
export async function handleUpdate(u,{store,admin,api,url}) {
  if(store.seen(u.update_id)) return;
  const keyboard={inline_keyboard:[[{text:'Открыть помощь',web_app:{url}}],[{text:'Как зарегистрироваться на сайте?',callback_data:'faq:0'}],[{text:'Как получить подписку?',callback_data:'faq:1'},{text:'Продлить подписку',callback_data:'faq:2'}],[{text:'Как начать тренировку?',callback_data:'faq:7'}],[{text:'Задать свой вопрос',callback_data:'support'}]]};
  if(u.callback_query){
    const q=u.callback_query;
    if(q.message?.chat?.type!=='private'||q.message.chat.id!==q.from?.id){store.mark(u.update_id);return;}
    await api('answerCallbackQuery',{callback_query_id:q.id});
    const match=/^faq:(\d+)$/.exec(q.data||'');const item=match?faq[Number(match[1])]:null;
    if(item)await api('sendMessage',{chat_id:q.from.id,text:`${item[0]}\n\n${item[1]}`,reply_markup:keyboard});
    else if(q.data==='support')await api('sendMessage',{chat_id:q.from.id,text:'Напишите свой вопрос следующим сообщением. Отдельная регистрация в боте не нужна. Не отправляйте пароль и код доступа.'});
    store.mark(u.update_id);return;
  }
  const m=u.message;
  if(!m || m.chat?.type!=='private' || !m.from?.id || typeof m.text!=='string') {store.mark(u.update_id);return;}
  if(/^\/(start|help)(?:\s|$)/.test(m.text)){
    await api('sendMessage',{chat_id:m.chat.id,text:'Здравствуйте! Это поддержка учебной платформы. Здесь можно узнать, как зарегистрироваться на сайте, получить подписку и пользоваться программой.\n\nВ самом боте регистрироваться не нужно. Выберите вопрос или напишите свой.',reply_markup:keyboard});store.mark(u.update_id);return;
  }
  if(m.from.id===admin && m.chat.id===admin) {
    const routed=store.db.prepare('SELECT ticket FROM routing WHERE message=?').get(m.reply_to_message?.message_id || -1);
    if(routed) {
      const t=store.db.prepare('SELECT * FROM tickets WHERE id=?').get(routed.ticket);
      if(t.status==='closed') {store.mark(u.update_id);return;}
      store.db.exec('BEGIN');
      try {
      if(m.text.trim()==='/close') {
        store.add(t.user,t.id,'admin',`Обращение №${t.id} закрыто. Если появится другой вопрос, напишите нам снова.`);
        store.db.prepare("UPDATE tickets SET status='closed' WHERE id=?").run(t.id);
      } else {
        const text=validateMessage(m.text);
        store.add(t.user,t.id,'admin',text);
      }
      store.mark(u.update_id);
      store.db.exec('COMMIT');
      }catch(e){store.db.exec('ROLLBACK');throw e;}
      await api('sendMessage',{chat_id:admin,text:`Ответ сохранён · обращение №${t.id}. Отправка пользователю поставлена в очередь.`});
      return;
    }
    await api('sendMessage',{chat_id:admin,text:`Вы администратор поддержки. Отвечайте через «Ответить» на сообщения об обращениях. Ваш ID: ${admin}`});
  } else if(!m.text.startsWith('/')) {
    const text=validateMessage(m.text);
    const existing=store.list(m.from.id).find(t=>t.status==='open');
    const t=existing ? store.add(m.from.id,existing.id,'user',text) : store.create(m.from.id,m.from.first_name || 'Ученик','Общий вопрос',text);
    store.mark(u.update_id);
    await api('sendMessage',{chat_id:m.chat.id,text:`Сообщение принято · обращение №${t.id}. Ответ придёт в этот чат и появится в приложении.`});
    return;
  }
  store.mark(u.update_id);
}
