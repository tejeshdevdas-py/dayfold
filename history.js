// Content stays in this browser. Queued writes also serialize sign-out cleanup.
(() => {
  'use strict';
  let tail=Promise.resolve(), failure=false;
  function operation(scope, type, value) {
    if(typeof scope!=='string' || !scope) return Promise.reject(new Error('No planner selected.'));
    const job=tail.then(()=>new Promise((resolve,reject)=>{
      const req=indexedDB.open('dayfold.versions.4',1);
      req.onupgradeneeded=()=>{
        const table=req.result.createObjectStore('history',{autoIncrement:true});
        table.createIndex('scope','scope');
      };
      req.onerror=()=>reject(req.error);
      req.onsuccess=()=>{
        const db=req.result;
        try {
          const tx=db.transaction('history',['list','get'].includes(type)?'readonly':'readwrite');
          const store=tx.objectStore('history');
          let result;
          tx.oncomplete=()=>resolve(result);
          tx.onabort=()=>reject(tx.error);
          if(type==='get'){
            const q=store.get(value);
            q.onsuccess=()=>{if(q.result?.scope===scope)result=q.result.data};
            return;
          }
          if(type==='add') store.add({scope,data:value,at:Date.now()});
          const q=store.index('scope').openCursor(IDBKeyRange.only(scope),'prev');
          let count=0,total=0;
          result=[];
          q.onsuccess=()=>{
            const cur=q.result;
            if(!cur)return;
            count++;
            const size=cur.value.data.length;
            total+=size;
            if(type==='clear'||(type==='add'&&count>1&&(count>25||total>12000000))) cur.delete();
            if(type==='list')result.push({id:cur.primaryKey,at:cur.value.at,size});
            cur.continue();
          };
        }catch(e){reject(e)}finally{db.close()}
      };
    }));
    tail=job.catch(()=>{failure=true});
    return job;
  }
  globalThis.DayHistory={
    record(scope,raw){operation(scope,'add',raw).then(()=>{failure=false},()=>{failure=true})},
    flush:()=>tail,
    list:scope=>operation(scope,'list'),
    get:async(scope,id)=>DayModel.validate(DayStore.parse(await operation(scope,'get',id))),
    clear:scope=>operation(scope,'clear'),
    failed:()=>failure
  };
})();
