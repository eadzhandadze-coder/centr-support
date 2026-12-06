import {test} from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

test('a late refresh cannot overwrite a newer successful submission',async()=>{
  const source=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
  const refreshSource=source.slice(source.indexOf('async function refresh()'),source.indexOf('async function boot()'));
  let resolve;
  const state={mode:'live',busy:false,revision:0,tab:'help',tickets:[]};
  const ctx={state,document:{hidden:false},request:()=>new Promise(r=>resolve=r),toast:()=>{},renderTickets:()=>{},renderChat:()=>{}};
  runInNewContext(refreshSource+'; globalThis.runRefresh=refresh',ctx);
  const running=ctx.runRefresh();state.revision++;state.tickets=[{id:2}];resolve({tickets:[]});await running;
  assert.equal(state.tickets[0].id,2);
});
