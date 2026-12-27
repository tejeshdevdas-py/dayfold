'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {once} = require('node:events');
const {chromium} = require('playwright');
const serve = require('../tools/serve.cjs');

test('100,000 tasks survive device storage, search, an edit and reload', {timeout: 120000}, async t=>{
  const server = serve().listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await once(server,'listening');
  const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL||undefined});
  t.after(()=>browser.close());
  const page = await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'});
  const faults=[];
  page.on('pageerror',err=>faults.push(err.message));
  await page.goto('http://127.0.0.1:'+server.address().port+'/');
  const stored = await page.evaluate(()=>{
    const store = DayStore.create(localStorage,DayModel.validate);
    store.load();
    const tasks=Array.from({length:100000},(_,i)=>({
      id:crypto.randomUUID(),title:'Task '+i,when:i%2?'anytime':'inbox'
    }));
    store.save({version:1,projects:[],settings:{},tasks});
    return localStorage.getItem('dayfold.v1').length;
  });
  assert.ok(stored>0);
  await page.reload();
  await page.locator('#side [data-view=anytime]').click();
  await page.locator('#groups .row').first().waitFor();
  assert.ok(await page.locator('#groups .row').count()<200);
  await page.locator('#side [data-action=search]').click();
  await page.locator('#query').fill('Task 99999');
  await page.locator('#results').getByText('Task 99999',{exact:true}).click();
  await page.locator('#task-title').fill('Edited last task');
  await page.locator('#task-form button[type=submit]').click();
  await page.locator('#modal').waitFor({state:'hidden'});
  await page.reload();
  const result=await page.evaluate(()=>{
    const {tasks}=DayStore.create(localStorage,DayModel.validate).load();
    return {count:tasks.length,found:tasks.some(t=>t.title==='Edited last task')};
  });
  assert.deepEqual(result,{count:100000,found:true});
  assert.deepEqual(faults,[]);
  t.diagnostic(stored+' stored characters before editing');
});
