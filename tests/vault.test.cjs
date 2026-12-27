'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const db=require('./database.cjs');
const vault=require('../vault.js');
const model=require('../model.js');
const user='ab100001-0000-4000-8000-000000000001', other='ab100001-0000-4000-8000-000000000002';
const plan=model.validate({version:1,tasks:[
  {id:'private',title:'Private note',notes:'Personal details',when:'2042-03-01',time:'18:00',timeZone:'UTC',reminder:10},
  {id:'unlisted',title:'Not timed'}
],projects:[]});
test('sealed snapshots round trip and reject wrong passphrase, account, revision and reminder metadata',async()=>{
 const pass='my synthetic test passphrase';
 const key=await vault.derive(pass);
 assert.equal(key.key.extractable,false);
 const doc=await vault.seal(plan,key,user,7);
 assert.deepEqual(doc.tasks.map(t=>t.id),['private']);
 assert(!JSON.stringify(doc).includes('Private note'));
 assert(!JSON.stringify(doc).includes('Personal details'));
 assert.notEqual((await vault.seal(plan,key,user,7)).iv,doc.iv);
 assert.deepEqual(await vault.open(doc,await vault.derive(pass,doc.salt),user,7),plan);
 const wrong=await vault.derive('the wrong phrase',doc.salt);
 for(const args of [[doc,wrong,user,7],[doc,key,other,7],[doc,key,user,8],[{...doc,tasks:[]},key,user,7],
  [{...doc,body:doc.body.slice(2)},key,user,7]])await assert.rejects(vault.open(...args),{code:'sealed'});
});
test('encrypted history, revision signals, stale writes and per-user access',async t=>{
 const p=await db(); t.after(()=>p.close());
 for(const id of [user,other]) {
   await p.query('insert into auth.users(id) values($1)',[id]);
   await p.query('insert into dayfold_private.premium_accounts(user_id) values($1)',[id]);
 }
 const signIn=id=>p.exec("set role authenticated;set request.jwt.claims='"+JSON.stringify({sub:id,role:'authenticated'})+"'");
 const query=async (expr,params=[])=>(await p.query('select '+expr+' as result',params)).rows[0].result;
 await signIn(user);
 const key=await vault.derive('synthetic testing only');
 const seal=async n=>query('public.dayfold_seal($1,$2::jsonb)',[n,JSON.stringify(await vault.seal(plan,key,user,n+1))]);
 assert.equal((await query('public.dayfold_write(0,$1::jsonb)',[JSON.stringify(plan)])).revision,1);
 for(let i=1;i<=8;i++)assert.equal((await seal(i)).revision,i+1);
 assert.equal((await seal(1)).ok,false);
 assert.equal(await query('(select revision::int from public.dayfold_changes)'),9);
 const history=await query('public.dayfold_versions()');
 assert.deepEqual(history.map(r=>r.revision),[8,7,6,5,4]);
 const backup=await query('public.dayfold_archive()');
 assert.equal(backup.revision,9);
 assert.deepEqual(await vault.open(backup.planner,key,backup.owner,backup.revision),plan);
 assert.deepEqual(await vault.open(await query('public.dayfold_versions(8)'),key,user,8),plan);
 await assert.rejects(query('public.dayfold_write(9,$1::jsonb)',[JSON.stringify(plan)]),/encrypted planner/);
 await assert.rejects(p.query('update public.dayfold_changes set revision=0'),/permission denied/);
 await signIn(other);
 assert.equal(await query('(select count(*)::int from public.dayfold_changes)'),0);
 assert.deepEqual(await query('public.dayfold_versions()'),[]);
 assert.equal(await query('public.dayfold_versions(8)'),null);
 await p.exec('reset role;set role anon');
 await assert.rejects(p.query('select * from public.dayfold_changes'),/permission denied/);
});
