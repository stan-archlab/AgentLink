'use strict';
const policy=require('./routing.cjs').policy;
const {openStore}=require('./store.cjs');
const sleep=require('node:timers/promises').setTimeout;
const {refreshWaitMs}=require('./quota.cjs');
const active=new Set(['pending','sending','sent']);
const fs=require('node:fs'), path=require('node:path');
const arity={status:0,projects:0,'pair-plan':[1,2],alias:4,inspect:0,quota:0,'codex-quota':0,'codex-proxy':[1,2],configure:1,location:[3,4],create:[2,3],bind:3,verify:3,
  delivery:1,'auto-deliver':[3,4],candidate:1,resolve:5,worklog:[0,1],
  work:[0,1,2],scope:0,'scope-plan':1,'scope-allow':[3,4],'scope-revoke':2,'scope-verify':0,
  'study-start':[3,4],'study-wait':1,'study-report':1,'study-stop':1,'study-check':4,
  wake:[1,2],'ds-status':0,'ds-projects':0,'ds-pair':[3,4],'ds-ask':[2,3],'ds-follow':[3,4],'ds-inspect':[1,2],'ds-present':[1],
  auto:[0,1],decide:[1,2],'auto-consult':2,'auto-test':[5,6],agenda:[1,2],consult:[2,3],review:2,probe:[2,3],finish:1,discussion:[0,1],report:[0,1],
  ask:1,send:1,follow:2,replace:2,approve:1,wait:1,read:1,collect:1,late:1,cancel:1,'test-plan':1,test:4,'cli-plan':[4,5],'cli-test':[7,8],'selfcheck-plan':0,selfcheck:3};
const requireOk=(ok,code)=>{if(!ok)throw Object.assign(Error(code),{code});};
const decode=x=>x.startsWith('uri:')?decodeURIComponent(x.slice(4)):x;
function localStamp(n){
  return n?new Date(n).toLocaleString('zh-CN',{hour12:false}):null;
}
function detail(q){
  for(const v of [q.google,q.codex,q.googleOther]){
    if(!v)continue;
    if(v.lastFailure)v.lastFailure.atLocal=localStamp(v.lastFailure.at);
    for(const w of Object.values(v.pausedWindows||{}))w.resetLocal=localStamp(w.reset);
    for(const w of Object.values(v.windows)){
      w.resetLocal=localStamp(w.reset);
      if(Number.isFinite(w.seconds)){
        const minutes=Math.ceil(w.seconds/60);
        w.remainingTime=Math.floor(minutes/1440)+'天'+Math.floor(minutes%1440/60)+'小时'+minutes%60+'分';
      }
    }
  }
  q.checkedLocal=localStamp(q.checked);
  return q;
}
async function main(){
  const [op,...args]=process.argv.slice(2), [arg,second,third,fourth]=args;
  const source=process.env.CODEX_THREAD_ID;
  requireOk(Object.hasOwn(arity,op)&&[arity[op]].flat().includes(args.length),'invalid-arguments');
  const stopping=['cancel','scope-revoke','study-stop'].includes(op)||(['auto','delivery'].includes(op)&&arg==='off')||(op==='wake'&&second==='off');
  if(!stopping)policy.host();
  const config=require('./pair.json');
  requireOk(path.isAbsolute(config.project),'invalid-install');
  const checkSource=async()=>{if(config.exe)await require('./readers.cjs').assertSource(config,source);};
  if(!stopping&&(['candidate','collect','late','discussion','report','review','finish','read','work','scope'].includes(op)||
    op.startsWith('study-')||op.startsWith('scope-')))await checkSource();
  const helper=(base=process.cwd(),options)=>require('./harness.cjs').link(config,base,source,options);
  if(op==='wake'){
    requireOk(second===undefined||['on','off','status'].includes(second),'invalid-arguments');
    const peer=helper(config.project);
    try{return peer.wake(arg,['on','off'].includes(second)?second==='on':undefined);}
    finally{peer.close();}
  }
  const store=openStore(config,Date.now,['auto','delivery'].includes(op)?config.project:process.cwd());
  try{
    if(op==='codex-proxy'){
      requireOk(arg!=='status'||second===undefined,'invalid-arguments');
      const port=arg==='status'?store.meter.codexProxy():store.meter.setCodexProxy(arg,second);
      return {scope:'codex-usage',mode:port===null?'default':'loopback',port};
    }
    if(op==='delivery'){
      requireOk(['on','off','status'].includes(arg),'invalid-arguments');
      return store.delivery(arg==='status'?undefined:arg==='on');
    }
    if(op==='auto'){
      requireOk(arg===undefined||['on','off','status'].includes(arg),'invalid-arguments');
      const p=arg==='on'||arg==='off'?store.meter.configure({autoDelegate:arg==='on'}):store.meter.settings();
      return {autoDelegate:p.autoDelegate,scope:'local-user',requiresPairing:true};
    }
    function recordHost(sample,issue){
      const changes=store.meter.recordCodex(sample,0,issue);
      if(changes.desktop&&(changes.alerts.length||changes.planChange)){
        try{require('./alert.cjs').desktop(changes);}catch{}
      }
    }
    async function refreshHost(){
      const started=Date.now();
      let completed;
      const receiver=!!config.exe&&store.online();
      if(receiver){
        const token=store.meter.requestCodex();
        while(store.meter.codexDone()<token&&Date.now()-started<refreshWaitMs&&store.online())await sleep(250);
        completed=store.meter.codexDone()>=token;
      }else{
        const data=await require('./readers.cjs').readCodex(config,[],true,store.meter.codexProxy);
        recordHost(data?.codex??null,data?.issue);
        completed=true;
      }
      const {codex,pausePct}=store.meter.view();
      const refreshState=completed?'completed':store.online()?'timeout':'offline';
      return {refreshState,refreshed:completed&&codex.checked>=started&&Object.values(codex.windows).some(w=>w.pct!=null),
        transport:receiver?'receiver':'app-server',pausePct,codex:detail({codex}).codex};
    }
    if(op==='codex-quota')return await refreshHost();
    if(op.startsWith('ds-')){
      // Harness has no subscription denominator. Enforce only the source
      // account's pause on new calls, not on pairing, status or inspection.
      const turn=op==='ds-ask'||op==='ds-follow';
      let epoch;
      const settings=()=>{
        if(turn){
          const c=store.meter.view().codex;
          requireOk(!c.paused&&(epoch==null||epoch===c.pauseEpoch),'codex-paused');
          epoch=c.pauseEpoch;
        }
        return store.meter.settings();
      };
      if(turn&&store.meter.view().codex.paused)await refreshHost();
      const peer=helper(process.cwd(),{settings,
        origin:()=>require('./readers.cjs').persistent(config,source,process.cwd(),turn?recordHost:undefined,store.meter.codexProxy)});
      try{
        if(op==='ds-status')return peer.status();
        if(op==='ds-projects')return peer.projects();
        const optional=args[arity[op][0]];
        requireOk(optional===undefined||optional==='--once','invalid-arguments');
        if(op==='ds-present')return await peer.present(arg);
        if(op==='ds-inspect')return await peer.inspect(arg,!!optional);
        if(op==='ds-pair')return await peer.pair(arg==='--approved',second,decode(third),!!optional);
        const follow=op==='ds-follow';
        return await peer.ask(arg,decode(follow?third:second),follow?second:undefined,!!optional);
      }finally{peer.close();}
    }
    const current=store.status(source);
    async function beforeAuto(key,deliveryTarget,prior){
      const ticket=store.prepareRefresh(source,key,deliveryTarget,prior);
      if(!ticket)return null;
      while(Date.now()<ticket.until&&store.meter.view().done<ticket.token){
        requireOk(store.online(),'offline');
        await sleep(250);
      }
      // The insert transaction will recheck receipt, freshness, epochs,
      // binding and all normal gates. No retry after a failed insertion.
      return ticket;
    }
    function report(result){
      if(result.online&&result.quota)result.quota.planChange=store.meter.takePlanChange();
      return result;
    }
    if(op==='status')return current;
    if(op==='projects')return store.projects(source);
    const json=value=>{
      try{return JSON.parse(decode(value));}catch{requireOk(false,'invalid-arguments');}
    };
    if(op==='work')return store.work(source,arg??'list',second===undefined?{}:json(second));
    if(op==='scope')return store.scope(source);
    if(op==='scope-plan')return store.scopePlan(source,json(arg));
    if(op==='scope-allow'){
      requireOk(fourth===undefined||fourth==='--confirmed-records','invalid-arguments');
      return store.scopeAllow(source,second,third,arg==='--approved',fourth==='--confirmed-records');
    }
    if(op==='scope-revoke')return store.scopeRevoke(source,second,arg==='--approved');
    if(op==='scope-verify')return store.scopeVerify(source);
    if(op==='study-start'){
      requireOk(fourth===undefined||fourth==='--extra','invalid-arguments');
      return store.studyStart(source,arg,second,json(third),fourth==='--extra',await beforeAuto(arg,second));
    }
    if(op==='study-report')return store.studyReport(source,arg);
    if(op==='study-stop')return store.studyStop(source,arg);
    if(op==='study-check'){
      requireOk(arg==='--reviewed','review-required');
      return store.studyCheck(source,second,third,json(fourth));
    }
    if(op==='study-wait'){
      // Continue only a verified, completed request. Concurrent waiters may
      // observe the same receipt, but only one can consume that head.
      const until=Date.now()+30000;
      let info=store.studyReport(source,arg);
      let row=store.read(source,info.head);
      for(;;){
        if(!row.online||Date.now()>=until)return report(row);
        if(active.has(row.status)||row.postState==='waiting'){
          await sleep(400);
          row=store.read(source,row.id);
          continue;
        }
        if(row.status!=='received'||row.postState!=='done'||row.study?.state!=='ready')return report(row);
        if(row.study.head!==row.id){row=store.read(source,row.study.head);continue;}
        const ticket=await beforeAuto(current.threadKey,row.target,row.id);
        try{row=store.studyNext(source,row.id,ticket);}
        catch(e){
          if(e.code!=='study-stale')throw e;
          info=store.studyReport(source,arg);row=store.read(source,info.head);
        }
      }
    }
    if(op==='decide')return store.decide(source,arg,second);
    if(op==='worklog'){
      requireOk(arg===undefined||/^[1-9][0-9]{0,2}$/.test(arg),'invalid-hours');
      const hours=arg===undefined?24:Number(arg);
      const rows=store.workItems(source,hours);
      return {scope:'current-chat-auto',hours,summary:require('./work-summary.cjs').summarizeWork(rows)};
    }
    if(op==='auto-deliver'){
      let spec;
      try{spec=JSON.parse(decode(third));}catch{requireOk(false,'invalid-delivery');}
      requireOk(fourth===undefined||fourth==='--extra','invalid-arguments');
      return store.autoDeliver(source,arg,second,spec,fourth==='--extra',await beforeAuto(arg,second));
    }
    if(op==='candidate')return store.candidate(source,arg);
    if(op==='resolve'){
      requireOk(arg==='--reviewed','review-required');
      return store.resolveDelivery(source,second,third,fourth,args[4]);
    }
    if(op==='auto-test'){
      requireOk(arg==='--reviewed'&&second===current.threadKey,'review-required');
      let files;
      try{files=JSON.parse(decode(args[4]));}catch{requireOk(false,'invalid-test');}
      requireOk(args[5]===undefined||args[5]==='--extra','invalid-arguments');
      return store.autoTest(source,files,second,third,fourth,args[5]==='--extra',await beforeAuto(second));
    }
    const payload=()=>{
      try{return JSON.parse(decode(second));}catch{requireOk(false,'invalid-summary');}
    };
    if(op==='agenda'){
      requireOk(second===undefined||/^[1-9][0-9]*$/.test(second),'invalid-round-limit');
      return store.agenda(source,arg,second===undefined?undefined:Number(second));
    }
    if(op==='review')return store.review(source,arg,payload());
    if(op==='finish')return store.finish(source,arg);
    if(op==='discussion'||op==='report'){
      const d=store.discussion(source,arg);
      return op==='report'?{chain:d.chain,markdown:require('./discussion.cjs').markdown(d)}:d;
    }
    if(op==='pair-plan')return store.pairPlan(source,arg,second==null?null:decode(second));
    if(op==='alias')return store.setAlias(source,third,decode(fourth),arg==='--approved',second);
    if(op==='selfcheck-plan'||op==='selfcheck'){
      const files=require('./assignment.cjs').builtinFiles;
      if(op==='selfcheck-plan')return store.planTest(source,files,'selfcheck');
      requireOk(arg==='--approved'&&second===current.threadKey,'thread-approval-required');
      return store.assignTest(source,files,second,third,true,'selfcheck');
    }
    if(op==='cli-plan'||op==='cli-test'){
      const sending=op==='cli-test';
      if(sending)requireOk(arg==='--approved'&&second===current.threadKey,'thread-approval-required');
      const [id,target,count,raw,title]=args.slice(sending?3:0);
      requireOk(/^[1-9][0-9]{0,7}$/.test(count),'invalid-test-count');
      let files;
      try{files=JSON.parse(decode(raw));}catch{requireOk(false,'invalid-test');}
      const candidate={id,target,expected:Number(count),alias:title===undefined?undefined:decode(title)};
      if(!sending)return store.planTest(source,files,'project',candidate);
      return store.assignTest(source,files,second,third,true,'project',candidate);
    }
    if(op==='test-plan'||op==='test'){
      let files;
      try{files=JSON.parse(decode(op==='test'?fourth:arg));}catch{requireOk(false,'invalid-test');}
      if(op==='test-plan')return store.planTest(source,files);
      requireOk(arg==='--approved'&&second===current.threadKey,'thread-approval-required');
      return store.assignTest(source,files,second,third,true);
    }
    if(op==='inspect'||op==='late'){
      if(op==='late'){
        const item=store.read(source,arg);
        requireOk(item.status==='expired'&&item.late,'no-late-reply');
        requireOk(item.target===current.target,'wrong-thread');
      }
      const key=store.inspect(source);
      for(;;){
        const info=store.inspection(source,key);
        if(!['pending','checking'].includes(info.state)){
          if(op==='inspect')return info;
          await checkSource();
          return store.late(source,arg,key);
        }
        await sleep(400);
      }
    }
    if(op==='configure'){
      let p;
      try{p=JSON.parse(decode(arg));}catch{requireOk(false,'invalid-policy');}
      return store.meter.configure(p);
    }
    if(op==='quota'){
      const token=store.online()?store.meter.request():null;
      const deadline=Date.now()+refreshWaitMs;
      let result=store.meter.view();
      while(token&&result.done<token&&Date.now()<deadline){
        await sleep(500);result=store.meter.view();
      }
      const online=store.online(),refreshed=online&&!!token&&result.done>=token;
      const estimates=refreshed&&!result.codex.paused&&!result.google.paused&&!result.google.missing.length?store.estimates():null;
      const workload=refreshed||result.codex.paused||result.google.paused?store.planWork(source,result):{mode:'local',reason:online?'refresh-quota':'offline'};
      // A completed receiver operation is not proof of a usable reading.
      const refreshState=refreshed?'completed':!online||!token?'offline':'timeout';
      const response={online,refreshed,refreshState,quota:result,estimates,workload};
      return refreshed?report(response):response;
    }
    if(op==='location'){
      requireOk(arg==='--approved'&&second===current.projectKey,'project-approval-required');
      return store.location(source,third,fourth===undefined?null:decode(fourth),true);
    }
    if(op==='create'||op==='bind'||op==='verify'){
      requireOk(arg==='--approved'&&second===current.threadKey,'thread-approval-required');
      if(op==='create')return store.createProject(source,true,third===undefined?null:decode(third),second);
      requireOk(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(third),'invalid-target');
      if(op==='verify')return store.verify(source,third,true,second);
      const dir=path.join(store.brain,third);
      requireOk(fs.lstatSync(dir,{throwIfNoEntry:false})?.isDirectory(),'target-not-found');
      return store.bind(source,third,true,second);
    }
    if(op==='collect')return report(store.collect(source,arg));
    if(['cancel','approve'].includes(op))return store[op](source,arg);
    if(op==='send'){
      // A background answer may arrive later, but never hide a low/unknown
      // balance or refused dispatch behind an optimistic "queued" response.
      let state=store.submit(source,decode(arg),true);
      const until=Date.now()+77000;
      while(['pending','sending'].includes(state.status)&&state.online&&Date.now()<until){
        await sleep(350);
        state=store.read(source,state.id);
      }
      if(state.body)await checkSource();
      return report(state);
    }
    if(op==='consult'||op==='probe'){
      requireOk(third===undefined||third==='--once','invalid-arguments');
      if(!current.online){
        const peer=helper();
        try{
          const {fallback,resources}=require('./standby.cjs');
          const t=resources(config,peer.wakeGrant('antigravity',third==='--once'));
          const answer=await fallback(store,source,op==='consult'?arg:current.threadKey,payload(),op==='probe'?arg:undefined,t);
          if(answer.body)await checkSource();
          return answer;
        }finally{peer.close();}
      }
    }
    let result;
    if(op==='auto-consult')result=store.autoConsult(source,arg,payload(),await beforeAuto(arg));
    else if(op==='consult')result=store.consult(source,arg,payload());
    else if(op==='probe')result=store.probe(source,arg,payload(),await beforeAuto(current.threadKey,null,arg));
    else if(op==='ask')result=store.submit(source,decode(arg));
    else if(op==='follow'||op==='replace')result=store.submit(source,decode(second),false,{[op]:arg});
    else result=store.read(source,arg);
    if(op!=='read'){
      const deadline=Date.now()+30000;
      while((active.has(result.status)||result.postState==='waiting')&&Date.now()<deadline){
        await sleep(750);
        result=store.read(source,result.id);
      }
    }
    if(op!=='read'&&result.body)await checkSource();
    return op==='read'?result:report(result);
  }finally{store.close();}
}
main().then(r=>{
  if(r.quota)detail(r.quota);
  if(r.issue===policy.code||r.state===policy.code)r.message=policy.message;
  console.log(JSON.stringify(r));
}).catch(e=>{
  const code=/^[A-Za-z0-9_-]{1,50}$/.test(e.code||'')?e.code:'local-error';
  const record=['scope-plan','scope-allow','scope-verify'].includes(process.argv[2])?e.recordKey:undefined;
  console.error(JSON.stringify({error:code,record,message:code===policy.code?policy.message:undefined}));
  process.exitCode=1;
});
