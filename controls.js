// History, privacy, diagnostics and the compact Today window.
(() => {
  'use strict';
  function create(c) {
    const {modal,h,button,openDialog,closeDialog,cloud}=c;
    const counts={};
    const tally=name=>{counts[name]=(counts[name]||0)+1};
    addEventListener('error',()=>tally('Runtime errors'));
    addEventListener('unhandledrejection',()=>tally('Unhandled promises'));
    addEventListener('offline',()=>tally('Offline events'));
    let previous,archive,preview;
    function observe(info){
      if(previous!==info.status.state){
        previous=info.status.state;
        if(['error','synced','offline','conflict'].includes(previous))tally({error:'Sync errors',synced:'Successful checks',offline:'Offline checks',conflict:'Conflicts'}[previous]);
      }
    }
    const b=(name,title,primary=false,attrs='')=>button('v4-'+name,title,'',primary?'primary':'secondary',attrs);
    const back=()=>'<div class="footer">'+button('settings','Settings','back','link')+'</div>';
    const card=(title,desc,actions='')=>'<section><h3>'+h(title)+'</h3><p>'+h(desc)+'</p><div class="actions">'+actions+'</div></section>';
    function show(){
      const a=cloud.current();
      const mode=a.status.state==='synced'?'Synced':a.status.message||'Local planner';
      const text=a.live?'Live updates connected':a.active?'Automatic checks on focus and every minute':'Sync is off';
      let security='';
      if(a.encrypted)security=card('End-to-end encryption',a.unlocked
          ? 'Your cloud planner is encrypted. This tab stays unlocked until you close it or sign out.'
          : 'Enter your passphrase to resume sync. Your local copy remains available.',
          a.unlocked?b('archives','Cloud versions'):b('unlock','Unlock sync',true));
      else if(a.legacy)security=card('End-to-end encryption','This project is using standard sync. After the database upgrade, refresh access to enable encryption.',button('membership','Membership','','secondary'));
      else security=card('End-to-end encryption',a.active&&a.premium
        ? 'Protect the contents of your personal cloud planner with a passphrase.'
        : 'Connect a Premium planner to encrypt your synced data.',a.active&&a.premium?b('encrypt','Set up encryption'):button('account','Account','','secondary'));
      openDialog('settings v4','Privacy & history',
        card('Sync status',mode+' · '+text,a.userId?button('account','Manage sync','cloud','secondary'):'')+
        security+card('Automatic backups','Previous versions are saved on this device after edits, up to 25 snapshots within the storage limit. Clearing browser data removes them.'+(DayHistory.failed()?' The last local backup failed. Export a copy now.':''),
          b('history','Version history')+button('export','Export JSON','download','secondary'))+
        card('Diagnostics','Check activity and errors in this tab. The report excludes task contents and credentials.',b('diagnostics','View report'))+back());
    }
    function pass(mode){
      const setup=mode==='encrypt';
      const title=setup?'Encrypt cloud planner':mode==='archive'?'Open encrypted backup':'Unlock sync';
      openDialog('settings v4',title,
        (setup?'<p>Cloud tasks, attachments, notes and settings will be encrypted on this device. The service still sees reminder times, time zones and task IDs. Push alerts use a generic title.</p><p>Local copies, JSON exports, shared projects and external calendars stay readable. Earlier provider backups may contain older data. Other tabs and devices need the passphrase to sync.</p><p><strong>Save your passphrase first.</strong> Encryption stays on. There is no password reset or server recovery.</p>':'<p>Enter the original passphrase. It stays in this tab.</p>')+
        '<form data-module="v4" data-mode="'+mode+'"><label>Passphrase<input type="password" maxlength="512" required minlength="12" name="pass" autocomplete="'+(setup?'new':'current')+'-password"></label>'+
        (setup?'<label>Confirm passphrase<input type="password" maxlength="512" name="repeat" required autocomplete="new-password"></label><label class="inline-choice"><input type="checkbox" required> I have saved my passphrase.</label>':'')+
        '<div class="footer">'+button('close','Cancel','','link')+'<button type="submit" class="primary">'+title+'</button></div></form>','[name=pass]');
    }
    async function history(remote=false){
      const scope=c.scope(),heading=remote?'Encrypted cloud versions':'Version history';
      const items=remote?await cloud.versions():await DayHistory.list(scope);
      if(scope!==c.scope()||!modal.open)return;
      openDialog('settings v4',heading,'<p>'+(remote?'Up to five previous encrypted revisions.':'Stored in this browser for the current planner. You can review or download a copy before restoring.')+'</p>'+
        (items.length?items.map(item=>{
          const when=new Date(item.at||item.savedAt);
          return '<div class="v4-row"><div><strong>'+h(when.toLocaleString())+'</strong><p>'+(remote?'Revision '+Number(item.revision):'Device version '+Number(item.id))+'</p></div>'+
            b(remote?'cloud-version':'version','Review',false,'data-key="'+Number(item.id||item.revision)+'"')+'</div>';
        }).join(''):'<p>No earlier versions yet.</p>')+
        '<div class="footer">'+b('privacy','Back')+(!remote&&items.length?b('clear','Clear local history'):'')+'</div>');
    }
    function review(plan,scope){
      if(!modal.open||scope!==c.scope())return;
      preview={plan,scope,baseline:c.state()};
      const tasks=plan.tasks.filter(t=>!t.deleted&&!t.completed);
      openDialog('settings v4','Review backup',card(tasks.length+' open tasks',plan.tasks.length+' total tasks · '+plan.projects.length+' projects')+
        '<ul class="v4-list">'+tasks.slice(0,8).map(t=>'<li>'+h(t.title)+'</li>').join('')+'</ul>'+
        '<p>Restoring replaces this planner. Changes will sync if this account is connected.</p><div class="actions">'+b('restore','Restore version',true)+b('download','Download JSON')+b('privacy','Back')+'</div>');
    }
    async function submit(form){
      const scope=c.scope(),mode=form.dataset.mode,passphrase=form.elements.pass.value;
      if(mode==='encrypt'&&form.elements.repeat.value!==passphrase)throw new Error('The passphrases do not match.');
      if(form.dataset.working)return;
      form.dataset.working='yes';
      form.querySelector('[type=submit]').disabled=true;
      try{
        if(mode==='archive'){
          const a=archive;
          const ring=await DayVault.derive(passphrase,a.planner.salt);
          const data=await DayVault.open(a.planner,ring,a.owner,a.revision);
          if(form.isConnected)review(DayModel.validate(data),scope);
          archive=null;
        }else{
          await cloud.unlock(passphrase,mode==='encrypt');
          if(form.isConnected){closeDialog(true); c.notify(mode==='encrypt'?'Cloud encryption enabled':'Sync unlocked')}
        }
      }finally{
        form.reset();
        form.dataset.working='';
        form.querySelector('[type=submit]').disabled=false;
      }
    }
    function diagnostics(){
      const a=cloud.current();
      const report={Version:'4.0.1',Browser:navigator.onLine?'Online':'Offline','Offline cache':navigator.serviceWorker?.controller?'Active':'Unavailable',
        Sync:a.status.state,'Live updates':a.live?'Connected':'Inactive','Web Push':a.pushEnabled?'Enabled':'Off',
        'Backup health':DayHistory.failed()?'Check storage':'No errors recorded',...counts};
      openDialog('settings v4','Diagnostics','<p>Activity in this tab. Nothing is sent to a monitoring service.</p>'+
        Object.entries(report).map(([k,v])=>'<div class="v4-row"><span>'+h(k)+'</span><strong>'+h(v)+'</strong></div>').join('')+
        '<div class="footer">'+b('privacy','Back')+'</div>');
    }
    function compact(){
      const tasks=DayModel.list(c.state(),'today',c.date());
      openDialog('settings v4 v4-widget','Today','<p>'+tasks.length+' open tasks</p><div class="v4-today">'+
        (tasks.slice(0,25).map(t=>b('open-task',h(t.title),false,'data-key="'+h(t.id)+'"')).join('')||'<p>Your day is clear.</p>')+
        '</div><div class="footer">'+button('close','Full planner','','link')+b('quick','Add a task',true)+'</div>');
    }
    async function action(el){
      const key=el.dataset.key,scope=c.scope();
      switch(el.dataset.action.slice(3)){
        case 'privacy': return show();
        case 'diagnostics': return diagnostics();
        case 'encrypt': return pass('encrypt');
        case 'unlock': return pass('unlock');
        case 'archives': return history(true);
        case 'history': return history();
        case 'version': return review(await DayHistory.get(scope,Number(key)),scope);
        case 'cloud-version': return review(await cloud.versions(Number(key)),scope);
        case 'clear':
          if(confirm('Permanently remove local version history for this planner? Current tasks and cloud versions will stay.')){
            await DayHistory.clear(scope);
            if(c.scope()===scope)await history();
          }
          break;
        case 'download':
          if(preview?.scope===scope)c.download(JSON.stringify(preview.plan),'version');
          break;
        case 'restore':{
          const version=preview;
          if(!version||scope!==version.scope||c.state()!==version.baseline)throw new Error('Your planner changed. Review this backup again.');
          if(localStorage.getItem(scope+'.focus.v1'))throw new Error('Finish your active Focus session before restoring.');
          if(!confirm('Replace this planner with the reviewed version?'))return;
          if(await c.update(current=>{
            if(current!==version.baseline||scope!==c.scope())throw new Error('Review the backup again.');
            return version.plan;
          },'Version restored')){
            // A reload as soon as the dialog closes must preserve the replaced version.
            await DayHistory.flush();
            if (preview===version && scope===c.scope() && el.isConnected) {
              preview=null;closeDialog(true);c.go('today');
              if (DayHistory.failed()) c.notify('Version restored. Local backup failed. Export a copy now.');
            }
          }
          break;
        }
        case 'compact':{
          const url=new URL(location.href);
          url.search='';
          url.hash='widget';
          if(!window.open(url.href,'dayfold-today','popup,width=410,height=580'))compact();
          break;
        }
        case 'quick':closeDialog(true);return c.add({when:c.date()});
        case 'open-task':closeDialog(true);return c.edit(key);
      }
    }
    return {action,submit,observe,compact,importArchive:data=>{archive=data;pass('archive')},reset:()=>{preview=archive=null}};
  }
  globalThis.DayControls={create};
})();
