import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { authenticate, Store, validateMessage, handleUpdate, notifyPending } from '../core.mjs';

const token = 'test-secret';
function signed(id=42, date=Math.floor(Date.now()/1000)) {
  const p = new URLSearchParams({auth_date:String(date),user:JSON.stringify({id,first_name:'Ученик'})});
  const secret=createHmac('sha256','WebAppData').update(token).digest();
  const hash=createHmac('sha256',secret).update([...p].sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>`${k}=${v}`).join('\n')).digest('hex');
  p.set('hash',hash); return p.toString();
}
test('Telegram identity accepts valid signature and rejects tampering, expiry and future dates',()=>{
  assert.equal(authenticate(signed(),token).id,42);
  for(const s of [signed().replace('42','43'),signed(42,1),signed(42,Math.floor(Date.now()/1000)+1000),'']) assert.throws(()=>authenticate(s,token));
});
test('message limits reject blanks and oversized input',()=>{
  assert.equal(validateMessage('  Вопрос  '),'Вопрос');
  for(const x of ['', ' ', 'x'.repeat(2001),null]) assert.throws(()=>validateMessage(x));
});
test('SQLite retains messages and isolates users',()=>{
  const s=new Store(':memory:');
  const t=s.create(42,'Ученик','Регистрация на сайте','Хочу записаться');
  assert.equal(s.list(42).length,1); assert.equal(s.list(43).length,0);
  assert.throws(()=>s.add(43,t.id,'user','Чужое'));
  s.add(42,t.id,'user','Ещё вопрос');
  assert.equal(s.list(42)[0].messages.length,2); s.close();
});
test('only administrator queues replies; retries do not duplicate replies',async()=>{
  const s=new Store(':memory:'); const t=s.create(42,'Ученик','Общий вопрос','Здравствуйте');
  s.map(100,t.id); const sent=[];
  const api=async(method,body)=>{sent.push({method,body});return {message_id:101};};
  const reply=(id)=>({update_id:id,message:{message_id:11,from:{id},chat:{id,type:'private'},text:'Добрый день',reply_to_message:{message_id:100}}});
  await handleUpdate(reply(13),{store:s,admin:99,api,url:'https://example.com'});
  assert.equal(sent.filter(s=>s.body.chat_id===42).length,0); sent.length=0;
  await handleUpdate(reply(99),{store:s,admin:99,api,url:'https://example.com'});
  assert.equal(s.outgoing()[0].user,42); assert.equal(s.list(42)[0].messages.at(-1).role,'admin');
  await handleUpdate(reply(99),{store:s,admin:99,api,url:'https://example.com'});
  assert.equal(sent.length,1); // administrator acknowledgement; delivery is durable and separate
  assert.equal(s.outgoing().length,1);
  s.close();
});
test('blocked recipient does not block delivery to another user or incoming updates',async()=>{
  const s=new Store(':memory:');
  const a=s.create(42,'Первый','Общий вопрос','Вопрос');const b=s.create(43,'Второй','Общий вопрос','Вопрос');
  for(const p of s.pending())s.notified(p.id);
  s.add(42,a.id,'admin','Первый ответ');s.add(43,b.id,'admin','Второй ответ');
  const delivered=[];
  await notifyPending({store:s,admin:99,api:async(method,body)=>{if(body.chat_id===42)throw Object.assign(Error('blocked'),{permanent:true});delivered.push(body.chat_id);return {message_id:123};}});
  assert.ok(delivered.includes(43));assert.equal(s.outgoing().length,0);
  assert.equal(s.list(42)[0].messages.at(-1).delivery,'failed');s.close();
});
test('messages survive a database reopen and message rate limit protects one user',()=>{
  const dir=mkdtempSync(join(tmpdir(),'centr-test-'));let s;
  try{s=new Store(join(dir,'db.sqlite'));const t=s.create(42,'Ученик','Тренажёр','Первый вопрос');s.close();s=new Store(join(dir,'db.sqlite'));assert.equal(s.list(42)[0].messages[0].text,'Первый вопрос');
    for(let i=0;i<9;i++)s.add(42,t.id,'user','Дополнение');assert.throws(()=>s.add(42,t.id,'user','Лишнее'),/Слишком много/);assert.doesNotThrow(()=>s.create(43,'Другой','Печать заданий','Его вопрос'));
  }finally{s?.close();rmSync(dir,{recursive:true,force:true});}
});
test('temporary delivery failures retain queued responses for retry',async()=>{
  const s=new Store(':memory:');const t=s.create(42,'Ученик','Тренажёр','Вопрос');s.notified(s.pending()[0].id);s.add(42,t.id,'admin','Ответ');
  await notifyPending({store:s,admin:99,api:async()=>{throw Error('network');}});assert.equal(s.outgoing().length,1);
  await notifyPending({store:s,admin:99,api:async()=>({message_id:123})});assert.equal(s.outgoing().length,0);s.close();
});

