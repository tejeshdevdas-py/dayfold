// Device keys are non-extractable and never persisted. The service can see
// scheduling metadata for active alerts but no task titles or notes.
(() => {
  'use strict';
  const enc = new TextEncoder();
  const dec = new TextDecoder('utf-8', { fatal: true });
  const random = (size) => crypto.getRandomValues(new Uint8Array(size));
  function encode(buf) {
    const bytes = new Uint8Array(buf);
    let s = '';
    for (let i=0; i<bytes.length; i+=8192) s+=String.fromCharCode(...bytes.subarray(i,i+8192));
    return btoa(s).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
  }
  function decode(s) {
    if (typeof s !== 'string' || !/^[\w-]+$/.test(s) || s.length>8388608) throw locked();
    const bytes=Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')), c=>c.charCodeAt(0));
    if (encode(bytes)!==s) throw locked();
    return bytes;
  }
  const locked = () => Object.assign(new Error('Unlock with the original passphrase and try again.'), {code:'sealed'});
  async function derive(passphrase, salt=encode(random(16))) {
    if (!globalThis.crypto?.subtle) throw new Error('Encryption requires a secure browser.');
    if (typeof passphrase!=='string' || passphrase.trim().length<12 || passphrase.length>512)
      throw new Error('Use 12 to 512 characters. Store the passphrase in a password manager.');
    const bytes=decode(salt);
    if(bytes.length!==16) throw locked();
    const base=await crypto.subtle.importKey('raw',enc.encode(passphrase),'PBKDF2',false,['deriveKey']);
    const key=await crypto.subtle.deriveKey({name:'PBKDF2',salt:bytes,iterations:600000,hash:'SHA-256'},base,
      {name:'AES-GCM',length:256},false,['encrypt','decrypt']);
    return {salt,key};
  }
  function alerts(plan) {
    return plan.tasks.filter(t=>!t.completed&&!t.deleted&&!t.sample&&t.reminder!=null)
      .map(({id,when,time,timeZone,reminder})=>({id,title:'Dayfold reminder',when,time,timeZone,reminder}));
  }
  function parameters(subject,revision,envelope) {
    const {salt,iv,tasks}=envelope;
    if(!subject || !Number.isSafeInteger(revision) || revision<1 || !Array.isArray(tasks) || decode(iv).length!==12)
      throw locked();
    const visible=tasks.map(t=>[t.id,t.title,t.when,t.time,t.timeZone,t.reminder]);
    return {name:'AES-GCM',iv:decode(iv),tagLength:128,additionalData:enc.encode(JSON.stringify(['Dayfold/4',subject,revision,salt,visible]))};
  }
  async function seal(plan,ring,subject,revision) {
    const doc={version:4,salt:ring.salt,iv:encode(random(12)),tasks:alerts(plan)};
    const data=enc.encode(JSON.stringify(plan));
    if(data.length>6200000) throw new Error('Reduce attachments or split this planner before encrypting.');
    doc.body=encode(await crypto.subtle.encrypt(parameters(subject,revision,doc),ring.key,data));
    if(enc.encode(JSON.stringify(doc)).length>8300000) throw new Error('The encrypted snapshot exceeds the cloud limit.');
    return doc;
  }
  async function open(doc,ring,subject,revision) {
    try {
      if(!ring || doc.version!==4 || ring.salt!==doc.salt) throw locked();
      const raw=await crypto.subtle.decrypt(parameters(subject,revision,doc),ring.key,decode(doc.body));
      return JSON.parse(dec.decode(raw));
    } catch { throw locked() }
  }
  // An exported encrypted archive includes the original revision for
  // authentication. Restore requires the corresponding account and passphrase.
  globalThis.DayVault={derive,seal,open,locked};
  if(typeof module!=='undefined') module.exports=globalThis.DayVault;
})();
