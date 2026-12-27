// Subscribe only to the owner's revision number. Fetch the document using
// authenticated RPCs and the normal conflict resolver, even after reconnect.
(() => {
  'use strict';
  let pending;
  function load() {
    if(globalThis.DayRealtime?.RealtimeClient) return Promise.resolve();
    return pending ||= new Promise((resolve,reject)=>{
      const s=document.createElement('script');
      s.src='./vendor/realtime.js';
      s.onerror=()=>{
        s.remove();
        pending=null;
        reject(new Error('Live updates unavailable'));
      };
      s.onload=()=>globalThis.DayRealtime?.RealtimeClient ? resolve() : s.onerror();
      document.head.append(s);
    });
  }
  function watch({project,id,token,change,connected}) {
    let client,closed=false,timer,latest=0,retry,delay=1000;
    async function start() {
      if(!globalThis.WebSocket||!globalThis.document) return;
      await load();
      if(closed) return;
      const jwt=await token();
      if(closed)return;
      if(!jwt)throw new Error('Realtime session unavailable');
      client=new DayRealtime.RealtimeClient(project.url.replace('https:','wss:')+'/realtime/v1',{
        params:{apikey:project.publishableKey}, accessToken:token,
      });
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
    function disconnect() {
      client?.disconnect()?.catch(()=>{});
      client=null;
    }
    // The SDK handles reconnects once subscribed. Retry only failures before
    // that handoff, loading the current session on each attempt.
    function connect() {
      start().catch(()=>{
        if(closed)return;
        disconnect();
        retry=setTimeout(connect,delay);
        delay=Math.min(delay*2,30000);
        connected(false);
      });
    }
    connect();
    return {
      update(jwt){if(!closed&&client)client.setAuth(jwt).catch(()=>{if(!closed)connected(false)})},
      close(){closed=true;clearTimeout(timer);clearTimeout(retry);disconnect()},
    };
  }
  globalThis.DayLive={watch};
})();
