// Subscribe only to the owner's revision number. Fetch the document using
// authenticated RPCs and the normal conflict resolver, even after reconnect.
(() => {
  'use strict';
  let pending;
  function load() {
    if(globalThis.DayRealtime) return Promise.resolve();
    return pending ||= new Promise((resolve,reject)=>{
      const s=document.createElement('script');
      s.src='./vendor/realtime.js';
      s.onload=resolve;
      s.onerror=()=>{pending=null;reject(new Error('Live updates unavailable'))};
      document.head.append(s);
    });
  }
  function watch({project,id,token,change,connected}) {
    let client,closed=false,timer,latest=0;
    async function start() {
      if(!globalThis.WebSocket||!globalThis.document) return;
      await load();
      if(closed) return;
      client=new DayRealtime.RealtimeClient(project.url.replace('https:','wss:')+'/realtime/v1',{
        params:{apikey:project.publishableKey}, accessToken:token,
      });
      const jwt=await token();
      if(!jwt||closed)return;
      await client.setAuth(jwt);
      if(closed)return;
      client.channel('planner-'+id).on('postgres_changes',{
        event:'*',schema:'public',table:'dayfold_changes',filter:'owner_id=eq.'+id,
      },({new:row})=>{
        if(closed||row?.owner_id!==id||!Number.isSafeInteger(row?.revision)||row.revision<=latest)return;
        latest=row.revision;
        clearTimeout(timer);
        timer=setTimeout(()=>{if(!closed)change(latest)},120);
      }).subscribe(status=>{if(!closed)connected(status==='SUBSCRIBED')});
    }
    start().catch(()=>{if(!closed)connected(false)});
    return {
      update(jwt){if(!closed&&client)client.setAuth(jwt).catch(()=>{if(!closed)connected(false)})},
      close(){closed=true;clearTimeout(timer);client?.disconnect()},
    };
  }
  globalThis.DayLive={watch};
})();
