import {test} from 'node:test';
import assert from 'node:assert/strict';
import {categories,faq,filterFaq} from '../public/content.mjs';
import {Store,handleUpdate} from '../core.mjs';
test('site support covers registration and subscription with searchable categories',()=>{
  assert.ok(categories.includes('Регистрация на сайте'));assert.ok(categories.includes('Подписка'));
  assert.ok(filterFaq('зарегистрироваться','Все').length);
  assert.ok(filterFaq('','Подписка').length>=2);
  assert.equal(filterFaq('несуществующееслово','Все').length,0);
  for(const entry of faq)assert.ok(categories.includes(entry[2]));
});
test('start opens help immediately without an account signup, including for administrator',async()=>{
  const store=new Store(':memory:');const sent=[];
  const api=async(method,body)=>{sent.push({method,body});return {message_id:1};};
  await handleUpdate({update_id:99,message:{chat:{id:99,type:'private'},from:{id:99},text:'/start'}},{store,admin:99,api,url:'https://example.com'});
  assert.ok(sent[0].body.reply_markup.inline_keyboard.flat().some(b=>b.web_app));
  assert.ok(sent[0].body.reply_markup.inline_keyboard.flat().some(b=>b.callback_data==='faq:0'));store.close();
});
test('FAQ buttons answer in Telegram without creating a support account or ticket',async()=>{
  const store=new Store(':memory:');const sent=[];const api=async(method,body)=>{sent.push({method,body});return {message_id:1};};
  await handleUpdate({update_id:101,callback_query:{id:'query1',from:{id:42},data:'faq:0',message:{chat:{id:42,type:'private'}}}},{store,admin:99,api,url:'https://example.com'});
  assert.ok(sent.some(s=>s.method==='answerCallbackQuery'));assert.ok(sent.some(s=>s.body.text?.includes(faq[0][0])));assert.equal(store.list(42).length,0);store.close();
});
