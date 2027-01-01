'use strict';
const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {openStore}=require('./store.cjs');
const {tick}=require('./worker.cjs');
// Use an isolated installation and the real command-line entry point.  No
// real account, network requests or sidecar delivery are needed for planning.
function localBalance(t,clock=Date.now){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'agentlink-balance-'));
  const config={root,project:root,codex:'11111111-1111-1111-1111-111111111111',ag:'22222222-2222-2222-2222-222222222222'};
  const store=openStore(config,clock);
  t.after(()=>{store.close();fs.rmSync(root,{force:true,recursive:true});});
  for(const file of ['use-policy','client','store','board','library','study','delivery','routing','assignment','receipt','discussion','x-news','project','monitor','quota'])
    fs.copyFileSync(path.join(__dirname,file+'.cjs'),path.join(root,file+'.cjs'));
  fs.writeFileSync(path.join(root,'pair.json'),JSON.stringify(config));
  const run=(...args)=>JSON.parse(execFileSync(process.execPath,['--no-warnings',path.join(root,'client.cjs'),...args],
    {cwd:root,windowsHide:true,stdio:'pipe',env:{...process.env,CODEX_THREAD_ID:config.codex}}));
  const snapshot=({plan='pro',codex=[null,19],gemini=[80,80],enabled=true,at=Date.now()}={})=>{
    const buckets=values=>Object.fromEntries(['5h','weekly'].flatMap((w,i)=>values[i]==null?[]:[[w,{fraction:values[i]/100,reset:null}]]));
    store.meter.configure({autoDelegate:enabled});
    store.meter.record({codex:{plan,at,codex:buckets(codex)},google:{at,gemini:buckets(gemini)}});
  };
  store.start();store.delivery(true);
  return {run,snapshot,store,config};
}
test('CLI 在 95 秒后只申请一次读数，等待期间零入队，更新后同一条候选任务正常入队',async t=>{
  let offset=95000;
  const {snapshot,store,config}=localBalance(t,()=>Date.now()-offset);
  snapshot({at:Date.now()-offset});offset=0;store.pulse();
  const key=store.status(config.codex).threadKey;
  const args=['--no-warnings',path.join(config.root,'client.cjs'),'auto-deliver',key,config.ag,
    JSON.stringify({kind:'doc',brief:'检查文案',criteria:'核对遗漏',sanitized:true})];
  const run=require('node:util').promisify(require('node:child_process').execFile);
  let refreshed=0,pending;
  const worker=setInterval(()=>{
    const wanted=store.meter.wanted();
    if(wanted>refreshed){
      pending=store.status(config.codex).jobs.length;refreshed=wanted;
      const at=Date.now(),bucket={fraction:.75,reset:null};
      store.meter.record({codex:{at,plan:'pro',codex:{weekly:bucket}},google:{at,gemini:{'5h':bucket,weekly:bucket}}},wanted);
    }
  },40);
  try{
    const out=await run(process.execPath,args,{cwd:config.root,timeout:6000,windowsHide:true,env:{...process.env,CODEX_THREAD_ID:config.codex}});
    assert.equal(JSON.parse(out.stdout).status,'pending');
    assert.equal(refreshed,1);assert.equal(pending,0);
    assert.equal(store.status(config.codex).jobs.length,1);
    await assert.rejects(run(process.execPath,args,{cwd:config.root,timeout:6000,windowsHide:true,env:{...process.env,CODEX_THREAD_ID:config.codex}}),e=>e.stderr.includes('busy'));
    assert.equal(store.meter.wanted(),1);
    assert.equal(store.status(config.codex).jobs.length,1);
  }finally{clearInterval(worker);}
});
test('后台刷新期间，稍后发起的双端和主控查询复用同一次读数，结束后空闲不补查',async t=>{
  let time=1800000000000;
  const {store,config}=localBalance(t,()=>time);
  let waiting=true,full,host,reads=0;
  const worker={...store,waiting:()=>waiting?[{channel:'cli'}]:[]};
  const api={quota:async()=>{
    reads++;
    time+=1000;
    const second=openStore(config,()=>time);
    try{
      full=second.meter.request();
      host=second.meter.requestCodex();
    }finally{second.close();}
    time+=17000;
    const b={fraction:.7};
    return {google:{at:time,gemini:{'5h':b,weekly:b}},codex:{at:time,plan:'pro',codex:{weekly:b}}};
  }};
  await tick(worker,api);
  const result=store.meter.view();
  assert.equal(result.done,full);
  assert.equal(store.meter.codexDone(),host);
  assert.equal(result.google.reading,'ok');assert.equal(result.codex.reading,'ok');
  waiting=false;await tick(worker,api);
  assert.equal(reads,1);assert.equal(store.meter.codexPending(),0);
  assert.equal(store.status(config.codex).jobs.length,0);
});
test('查额完成但连接提前结束时 status 显示原因，仍留本地且没有补查和入队',async t=>{
  const {store,run,snapshot}=localBalance(t);
  snapshot({at:Date.now()-20000});
  const token=store.meter.request();
  let reads=0;
  const api={quota:async()=>{
    reads++;
    return {google:null,googleDurationMs:12000,issues:{google:'network-eof',extra:'private'},
      codex:{at:Date.now()-8000,plan:'pro',codex:{weekly:{fraction:.6}}}};
  }};
  await tick(store,api);await tick(store,api);
  const status=run('status'),q=status.quota;
  assert.equal(status.online,true);assert.equal(q.done,token);assert.equal(q.codex.windows.weekly.pct,60);
  assert.equal(q.google.reason,'network-eof');assert.equal(q.google.reading,'unavailable');
  assert.equal(q.google.checked,null);assert.equal(q.google.action,'check');
  assert.deepEqual(q.google.lastFailure,{at:q.checked,atLocal:q.checkedLocal,reason:'network-eof',durationMs:12000});
  assert.deepEqual(status.workload,{mode:'local',reason:'refresh-quota'});
  assert.equal(status.jobs.length,0);assert.equal(reads,1);assert.equal(store.meter.wanted(),token);
  assert.ok(!JSON.stringify(q).includes('private'));
});
test('状态码含空白、HTTP 原因和多层错误时，旧高额均不能清除暂停',t=>{
  const {store,run,snapshot}=localBalance(t);
  snapshot({at:Date.now()-10000,gemini:[1,80]});
  const {usageResult}=require('./quota.cjs');
  const usage={num_turns:0,command:{name:'usage',data:{groups:[{buckets:['5h','weekly'].map(window=>
    ({id:'gemini-'+window,window,remaining_fraction:.98}))}]}}};
  for(const [fields,reason] of [
    [{status:'503 Service Unavailable'},'service-unavailable'],[{code:' SERVICE_UNAVAILABLE '},'service-unavailable'],
    [{status:'HTTP/1.1 504 Gateway Timeout'},'request-timeout'],[{status:14,code:'UNAVAILABLE'},'service-unavailable'],
    [{status:' ERROR '},'invalid-response'],[{code:'FAILED'},'invalid-response'],[{status:'failure '},'invalid-response']
  ]){
    for(const depth of [0,1,2]){
      const raw=structuredClone(usage);
      Object.assign([raw,raw.command,raw.command.data][depth],fields);
      const result=usageResult(JSON.stringify(raw));
      store.meter.record({google:result.sample,issues:{google:result.issue}});
      const g=store.meter.view().google;
      assert.equal(g.action,'block');assert.equal(g.paused,true);assert.equal(g.checked,null);assert.equal(g.reason,reason);
    }
  }
  assert.equal(run('status').quota.google.paused,true);
  const ok=usageResult(JSON.stringify({...usage,status:'success',code:200}));
  store.meter.record({google:ok.sample});
  assert.equal(run('status').quota.google.paused,false);
});
test('组或窗口自身报告错误时跳过其数字，独立的低额窗口仍会暂停',()=>{
  const {parse,assess}=require('./quota.cjs');
  for(const scope of ['group','bucket']){
    const group={buckets:['5h','weekly'].map(window=>({id:'gemini-'+window,window,remaining_fraction:window==='5h'?.9:.01}))};
    const target=scope==='group'?group:group.buckets[0];
    target.error={code:503};
    const result=assess(parse({num_turns:0,command:{name:'usage',data:{groups:[group]}}}));
    assert.equal(result.windows['5h'].pct,null);
    assert.equal(result.action,scope==='group'?'check':'block');
  }
});
test('失效旧样本清空较新缓存时不沿用旧的成功耗时',t=>{
  const {store}=localBalance(t);
  const group={at:Date.now()-1000,gemini:{'5h':{fraction:.8},weekly:{fraction:.7}}};
  store.meter.record({google:group,googleDurationMs:500});
  store.meter.record({google:{...group,at:group.at-95000},googleDurationMs:100});
  const g=store.meter.view().google;
  assert.equal(g.reading,'unavailable');assert.equal(g.checked,null);
  assert.equal(g.durationMs,null);assert.equal(g.lastFailure,null);
});
test('主控读数采集后才到的新查询，不能由先前样本完成',async t=>{
  let time=1800000000000;
  const {store}=localBalance(t,()=>time);
  store.meter.request();
  const first=store.meter.requestCodex();
  let later;
  const api={quota:async()=>{
    time+=1000;
    const codex={at:time,plan:'pro',codex:{weekly:{fraction:.8}}};
    time+=2000;
    later=store.meter.requestCodex();
    time+=15000;
    return {codex};
  },account:async()=>({codex:{at:time,plan:'pro',codex:{weekly:{fraction:.02}}}})};
  await tick(store,api);
  assert.ok(store.meter.codexDone()>=first);
  assert.ok(store.meter.codexDone()<later);
  assert.equal(store.meter.codexPending(),later);
  await tick(store,api);
  assert.equal(store.meter.codexDone(),later);assert.equal(store.meter.view().codex.paused,true);
});
test('已有组件只读 Codex 额度，受限客户端不启动子服务、不触发 Google、不发消息',async t=>{
  const {snapshot,store,config}=localBalance(t);
  config.exe=path.join(config.root,'codex.exe');
  fs.writeFileSync(path.join(config.root,'pair.json'),JSON.stringify(config));
  fs.writeFileSync(path.join(config.root,'readers.cjs'),"exports.readCodex=async()=>{throw Error('should use receiver')};");
  const run=require('node:util').promisify(require('node:child_process').execFile);
  snapshot({at:Date.now()-3000});store.meter.configure({desktopAlert:false});
  const prev=store.meter.view().google.checked;
  let calls=0,google=0,problem,busy=false;
  const api={account:async()=>{calls++;return calls===2?{codex:null,issue:'timeout'}:
      {codex:{at:Date.now(),plan:'pro',codex:{weekly:{fraction:calls===1?.02:.75}}}};},
    quota:async()=>{google++;return {};}};
  const query=async()=>JSON.parse((await run(process.execPath,['--no-warnings',path.join(config.root,'client.cjs'),'codex-quota'],
    {cwd:config.root,windowsHide:true,timeout:5500,env:{...process.env,CODEX_THREAD_ID:config.codex}})).stdout);
  const task=setInterval(async()=>{
    if(busy)return;
    busy=true;
    try{await tick(store,api);}catch(e){problem=e;}finally{busy=false;}
  },40);
  try{
    const first=await query();assert.equal(first.refreshed,true);assert.equal(first.codex.paused,true);
    const empty=await query();assert.equal(empty.refreshed,false);assert.equal(empty.codex.paused,true);
    assert.equal(empty.codex.reading,'timeout');assert.equal(empty.refreshState,'completed');
    assert.equal((await query()).codex.paused,false);
    assert.equal(problem,undefined);assert.equal(calls,3);assert.equal(google,0);
    assert.equal(store.meter.view().google.checked,prev);assert.equal(store.status(config.codex).jobs.length,0);
    const request=store.meter.requestCodex();store.meter.request();
    await tick(store,api);
    assert.equal(calls,3);assert.equal(google,1);assert.equal(store.meter.codexDone(),request);
  }finally{clearInterval(task);}
});
test('Codex 单独查额会保留已有 Google 读数，空回包不解除暂停，DeepSeek 钱包不产生百分比',t=>{
  const {run,snapshot,store,config}=localBalance(t);
  snapshot({at:Date.now()-2000});
  store.meter.configure({desktopAlert:false});
  const before=store.meter.view().google.checked;
  const source=p=>fs.writeFileSync(path.join(config.root,'readers.cjs'),
    'module.exports.readCodex=async()=>({codex:'+(p==null?'null':"{at:Date.now(),plan:'pro',codex:{weekly:{fraction:"+p+"}}}")+'});');
  source(.02);
  const low=run('codex-quota');assert.equal(low.refreshed,true);assert.equal(low.pausePct,2);
  assert.equal(low.codex.paused,true);
  source(null);
  const unknown=run('codex-quota');assert.equal(unknown.refreshed,false);assert.ok(unknown.codex.paused);
  assert.equal(store.meter.view().google.checked,before);
  fs.writeFileSync(path.join(config.root,'harness.cjs'),
    "exports.link=(_cfg,_dir,_key,{settings})=>({ask:async()=>{settings();return {wallet:1};},close(){}});");
  assert.throws(()=>run('ds-ask','key','test'),e=>e.stderr.toString().includes('codex-paused'));
  source(.50);
  assert.equal(run('codex-quota').codex.paused,false);
  assert.deepEqual(run('ds-ask','key','test'),{wallet:1});
  assert.equal(store.meter.wanted(),0);
});
test('Codex 周剩余低于 20% 才优先让反重力主做，恢复后回到常规分工',t=>{
  const {snapshot,run}=localBalance(t);
  run('configure',JSON.stringify({codexBelowPct:20,googleReservePct:20}));
  for(const [pct,expected] of [[20,'standard'],[19.99,'prefer-antigravity'],[20.01,'standard']]){
    snapshot({codex:[null,pct]});
    const result=run('decide','deliver');
    assert.equal(result.action,'deliver');
    assert.equal(result.workload?.mode,expected,'week '+pct);
    assert.equal(run('status').workload.mode,expected);
  }
  assert.equal(run('status').jobs.length,0);
});
test('独立设置 Codex 提醒和加大分工的触发点，正好 10% 只提醒',t=>{
  const {snapshot,run,store}=localBalance(t);
  snapshot({codex:[null,9]});
  assert.equal(run('status').quota.policy.codexBelowPct,null);
  const cfg=run('configure',JSON.stringify({codexNoticePct:10,codexBelowPct:10,googleReservePct:25}));
  assert.equal(cfg.noticeWeek,10);
  assert.equal(cfg.googleReservePct,25);
  for(const [c,g,mode,level] of [[10.01,80,'standard','normal'],[10,80,'standard','notice'],
    [9.99,80,'prefer-antigravity','notice'],[9.999,70,'prefer-antigravity','notice'],
    [9,24.999,'standard','notice'],[9,25,'prefer-antigravity','notice'],[9,10,'local','notice'],
    [2.01,80,'prefer-antigravity','low'],[2,80,'paused','critical'],[1,80,'paused','critical'],[0,90,'paused','empty'],[null,90,'paused','unknown'],[61,88,'standard','normal']]){
    snapshot({plan:'promax',codex:[null,c],gemini:[g,80]});
    const s=run('status');
    assert.equal(s.quota.codex.level,level);
    assert.equal(s.workload.mode,mode,JSON.stringify({c,g}));
    const d=run('decide','deliver','code');
    assert.equal(d.workload.mode,mode);
    assert.equal(d.action,mode==='paused'?'pause':mode==='local'?'local':'deliver');
  }
  snapshot();store.meter.configure({codexBelowPct:null});
  assert.equal(run('status').workload.mode,'standard');
  assert.equal(run('status').jobs.length,0);
});
test('使用官方已用百分比计算小数阈值，相等时不触发额外分工',t=>{
  const {run,store}=localBalance(t);
  const {parseCodex}=require('./quota.cjs');
  store.meter.configure({autoDelegate:true,codexBelowPct:10.1});
  for(const [usedPercent,expected] of [[89.9,'standard'],[89.901,'prefer-antigravity']]){
    const codex=parseCodex({rateLimits:{planType:'pro',primary:{windowDurationMins:10080,usedPercent}}});
    const b={fraction:.7,reset:null};
    store.meter.record({codex,google:{at:Date.now(),gemini:{'5h':b,weekly:b}}});
    assert.equal(run('status').workload.mode,expected);
  }
});
test('自定义分工阈值及双窗口交叉，独立验收矩阵',t=>{
  const {snapshot,run}=localBalance(t);
  run('configure',JSON.stringify({codexBelowPct:20,googleReservePct:20}));
  const cases=[
    {"name":"自主开关关闭回退本地","plan":"plus","codex":[15,60],"gemini":[80,80],"enabled":false,"expected":"local"},
    {"name":"Plus五小时缺失回退本地","plan":"plus","codex":[null,60],"gemini":[50,50],"enabled":true,"expected":"local"},
    {"name":"Google五小时缺失回退本地","plan":"pro","codex":[80,50],"gemini":[null,80],"enabled":true,"expected":"local"},
    {"name":"Pro普通提醒可关闭但真实五小时耗尽必须暂停","plan":"pro","codex":[0,20],"gemini":[80,80],"enabled":true,"expected":"paused"},
    {"name":"Pro本周缺失回退本地","plan":"pro","codex":[90,null],"gemini":[50,50],"enabled":true,"expected":"local"},
    {"name":"Google本周缺失回退本地","plan":"plus","codex":[15,50],"gemini":[60,null],"enabled":true,"expected":"local"},
    {"name":"Plus五小时恰百分之一暂停","plan":"plus","codex":[1,80],"gemini":[90,90],"enabled":true,"expected":"paused"},
    {"name":"Plus五小时百分之二且Google均满二十也暂停","plan":"plus","codex":[2,80],"gemini":[20,20],"enabled":true,"expected":"paused"},
    {"name":"Pro本周恰百分之一暂停","plan":"pro","codex":[90,1],"gemini":[90,90],"enabled":true,"expected":"paused"},
    {"name":"Google五小时恰百分之十回退本地","plan":"plus","codex":[15,50],"gemini":[10,80],"enabled":true,"expected":"local"},
    {"name":"Google本周恰百分之十回退本地","plan":"pro","codex":[50,50],"gemini":[80,10],"enabled":true,"expected":"local"},
    {"name":"Google五小时百分之十一不足二十走标准","plan":"plus","codex":[15,50],"gemini":[11,80],"enabled":true,"expected":"standard"},
    {"name":"双方均触十九边界互相制约走标准","plan":"plus","codex":[19,60],"gemini":[80,19],"enabled":true,"expected":"standard"},
    {"name":"Plus两项恰百分之二十走标准","plan":"plus","codex":[20,20],"gemini":[20,20],"enabled":true,"expected":"standard"},
    {"name":"Plus本周十九且Google均满二十优先反重力","plan":"plus","codex":[80,19],"gemini":[20,25],"enabled":true,"expected":"prefer-antigravity"},
    {"name":"Pro五小时缺失但本周十九优先反重力","plan":"pro","codex":[null,19],"gemini":[20,20],"enabled":true,"expected":"prefer-antigravity"}
  ];
  for(const item of cases){
    snapshot(item);
    const d=run('decide','deliver','doc');
    assert.equal(d.workload.mode,item.expected,item.name);
    assert.equal(d.action,item.expected==='paused'?'pause':item.expected==='local'?'local':'deliver',item.name);
  }
  assert.equal(run('status').jobs.length,0);
});
test('加大分工仅适用于已放行的原任务，不提升写权限，不把关闭的交付变成咨询',t=>{
  const {snapshot,run,store,config}=localBalance(t);
  store.meter.configure({codexBelowPct:10});
  snapshot({codex:[null,8]});
  for(const op of ['routine','sensitive','local-only','write']){
    const r=run('decide',op);
    assert.equal(r.action,'local');assert.equal(r.workload.mode,'local');
  }
  assert.equal(run('decide','review').action,'review');
  assert.throws(()=>run('decide','deliver','shell'));
  assert.throws(()=>run('decide','review','doc'));
  store.delivery(false);
  assert.deepEqual(run('status').workload.prefer,['offline-test']);
  assert.equal(run('decide','deliver').workload.mode,'local');
  assert.equal(run('decide','offline-test').action,'test');
  store.delivery(true);
  assert.deepEqual(run('status').workload.prefer,['deliver','offline-test']);
  snapshot({at:Date.now()-91000,codex:[null,5]});
  assert.equal(run('status').workload.reason,'refresh-quota');
  snapshot({codex:[null,8]});
  const key=store.status(config.codex).threadKey;
  store.autoDeliver(config.codex,key,config.ag,{kind:'doc',brief:'写说明',criteria:'文字',sanitized:true});
  assert.equal(run('status').workload.reason,'busy');
  assert.equal(run('decide','deliver').action,'local');
  assert.equal(run('status').jobs.length,1);
});
test('优先分工先核同类消耗，排除重叠和跨重置样本，限当前来源及交付类型',t=>{
  const {snapshot,run,store,config}=localBalance(t);
  store.meter.configure({codexBelowPct:10,googleReservePct:20});
  snapshot({codex:[null,8],gemini:[28,80]});
  const {DatabaseSync}=require('node:sqlite'),db=new DatabaseSync(path.join(config.root,'agentlink.sqlite'));
  const project=require('./store.cjs').area(config.project).key;
  const stamp=Date.now()-3600000,reset=stamp+7200000;
  let k=0;
  function add({cost=.1,overlap=0,source=config.codex,roll=false,kind='doc',action='deliver'}={}){
    const id=(++k).toString(16).padStart(16,'0');
    const sample=(at,fraction,epoch)=>JSON.stringify({at,gemini:{'5h':{fraction,reset:epoch},weekly:{fraction,reset}}});
    db.prepare("INSERT INTO jobs(id,project,source,target,action,status,postState,pre,post,overlap,received,created) VALUES (?,?,?,?,?,'received','done',?,?,?,?,?)")
      .run(id,project,source,config.ag,action,sample(stamp,.8,reset),sample(stamp+1000,.8-cost,roll?reset+1000:reset),overlap,stamp+1000,stamp);
    if(action==='deliver')db.prepare('INSERT INTO deliveries(job,kind,epoch) VALUES(?,?,1)').run(id,kind);
  }
  const decide=kind=>run('decide','deliver',kind).workload;
  try{
    add({overlap:1});add({roll:true});add({kind:'code'});add({source:'33333333-3333-3333-3333-333333333333'});add();add({cost:.01});
    assert.equal(decide('doc').mode,'prefer-antigravity');
    assert.equal(decide('doc').samples,2);
    add({cost:.02});
    assert.equal(decide('doc').mode,'standard');
    assert.equal(decide('doc').reason,'google-cost-reserve');
    assert.deepEqual(decide('doc').limited,['5h']);
    assert.equal(decide('test').samples,0);
    assert.equal(run('decide','offline-test').workload.samples,0);
    for(let i=0;i<3;i++){add({action:'test',cost:.1});add({kind:'test',cost:.01});}
    assert.equal(decide('test').samples,3);
    assert.equal(decide('test').mode,'prefer-antigravity');
    assert.equal(run('decide','offline-test').workload.samples,3);
    assert.equal(run('decide','offline-test').workload.reason,'google-cost-reserve');
    snapshot({codex:[null,5],gemini:[88,28]});
    assert.deepEqual(run('decide','offline-test').workload.limited,['weekly']);
    snapshot({codex:[null,5],gemini:[85,85]});
    assert.equal(decide('doc').mode,'prefer-antigravity');
    assert.equal(decide('doc').samples,3);
  }finally{db.close();}
});
test('加派经命令行标记，入队、取单与外发前重新核额度，正常单不受影响',t=>{
  const {snapshot,run,store,config}=localBalance(t);
  store.meter.configure({codexBelowPct:10});
  const key=store.status(config.codex).threadKey;
  const args=['auto-deliver',key,config.ag,JSON.stringify({kind:'doc',brief:'材料核对',criteria:'逐项对照',sanitized:true})];
  const extra=()=>run(...args,'--extra');
  snapshot({codex:[null,10]});
  assert.throws(extra);
  assert.throws(()=>run(...args,'--other'));
  assert.equal(store.status(config.codex).jobs.length,0);
  snapshot({codex:[null,9]});
  const first=extra();
  assert.equal(first.extraWork,true);
  snapshot({codex:[null,11]});
  assert.equal(store.claim(first.id),undefined);
  assert.equal(store.read(config.codex,first.id).issue,'workload-changed');
  snapshot({codex:[null,9]});
  const second=extra(),claimed=store.claim(second.id);
  assert.ok(claimed);
  snapshot({codex:[null,9],gemini:[75,18]});
  assert.equal(store.beforeSend(claimed),false);
  assert.equal(store.read(config.codex,second.id).issue,'workload-changed');
  const ordinary=run(...args);
  assert.equal(ordinary.extraWork,false);
  assert.equal(store.beforeSend(store.claim(ordinary.id)),true);
});
test('安装布局下从环境识别线程，命令行只取本线程结果，拒绝无效参数',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'AgentLink 聊天 '));
  const config={root,project:root,codex:'11111111-1111-1111-1111-111111111111',ag:'22222222-2222-2222-2222-222222222222'};
  const store=openStore(config);
  t.after(()=>{store.close();fs.rmSync(root,{force:true,recursive:true});});
  fs.mkdirSync(path.join(root,'replies'));
  for(const f of ['use-policy.cjs','client.cjs','store.cjs','board.cjs','library.cjs','study.cjs','routing.cjs','assignment.cjs','receipt.cjs','discussion.cjs','delivery.cjs','x-news.cjs','project.cjs','monitor.cjs','quota.cjs'])fs.copyFileSync(path.join(__dirname,f),path.join(root,f));
  fs.writeFileSync(path.join(root,'pair.json'),JSON.stringify(config));
  const run=(args,id=config.codex)=>JSON.parse(execFileSync(process.execPath,['--no-warnings',path.join(root,'client.cjs'),...args],
    {cwd:root,windowsHide:true,stdio:'pipe',env:{...process.env,CODEX_THREAD_ID:id}}));
  assert.equal(run(['status']).online,false);
  const offline=run(['quota']);
  assert.equal(offline.estimates,null);assert.equal(offline.refreshState,'offline');
  assert.throws(()=>run(['status'],''));
  let delivered;
  const api={quota:async()=>({google:{at:Date.now(),gemini:{'5h':{fraction:.9,reset:null},weekly:{fraction:.8,reset:null}}}}),sendAg:async x=>{delivered=x;},notifyCodex:async()=>{}};
  await tick(store,api);
  assert.throws(()=>run(['send','q','wrong']));
  const raw="中文‘’ '测试\n50% $() ` ‘ ; | &";
  const input='uri:'+encodeURIComponent(raw).replace(/'/g,'%27');
  const send=async arg=>{
    const exec=require('node:util').promisify(require('node:child_process').execFile);
    const timer=setInterval(()=>tick(store,api),60);
    try{
      const {stdout}=await exec(process.execPath,['--no-warnings',path.join(root,'client.cjs'),'send',arg],
        {cwd:root,windowsHide:true,timeout:5000,env:{...process.env,CODEX_THREAD_ID:config.codex}});
      return JSON.parse(stdout);
    }finally{clearInterval(timer);}
  };
  const a=await send(input);
  assert.equal(a.status,'sent');
  assert.ok(delivered.includes(JSON.stringify(raw)));
  fs.writeFileSync(path.join(root,'replies',a.id+'.txt'),config.ag+'\n收到，中文回信。');
  await tick(store,api);
  assert.equal(run(['read',a.id]).body,'收到，中文回信。');
  assert.throws(()=>run(['read',a.id],'33333333-3333-3333-3333-333333333333'));
  assert.equal(run(['status']).jobs[0].notify,'queued');
  assert.equal(run(['cancel',(await send('取消')).id]).status,'cancelled');
  api.quota=async()=>({});
  const held=await send('未知余额');
  assert.equal(held.status,'held');
  assert.equal(held.issue,'check');
  run(['cancel',held.id]);
  api.quota=async()=>({google:{at:Date.now(),gemini:{'5h':{fraction:.9,reset:null},weekly:{fraction:.01,reset:null}}}});
  assert.equal((await send('周余额临界')).status,'blocked');
});
test('另一个进程从不同目录发问，等回信，保留中文和弯引号，不追加唤醒', {timeout:12000},async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'两个进程 '));
  const config={root,project:path.join(root,'replies'),codex:'11111111-1111-1111-1111-111111111111',ag:'22222222-2222-2222-2222-222222222222'};
  const replies=path.join(root,'replies');
  fs.mkdirSync(replies);
  const store=openStore(config);
  t.after(()=>{store.close();fs.rmSync(root,{recursive:true,force:true});});
  for(const f of ['use-policy.cjs','client.cjs','store.cjs','board.cjs','library.cjs','study.cjs','routing.cjs','assignment.cjs','receipt.cjs','discussion.cjs','delivery.cjs','x-news.cjs','project.cjs','monitor.cjs','quota.cjs'])fs.copyFileSync(path.join(__dirname,f),path.join(root,f));
  fs.writeFileSync(path.join(root,'pair.json'),JSON.stringify(config));
  const sent=[];
  const api={quota:async()=>({google:{at:Date.now(),gemini:{'5h':{fraction:.9,reset:null},weekly:{fraction:.8,reset:null}}}}),sendAg:async text=>{
    sent.push(text);
    const id=store.status(config.codex).jobs[0].id;
    fs.writeFileSync(path.join(replies,id+'.txt'),config.ag+'\n“已发送”只表示提交成功。');
  },notifyCodex:async()=>assert.fail('同步模式不应唤醒')};
  store.start();
  await tick(store,api,750);
  const input='uri:'+encodeURIComponent('“已发送”意味着什么？');
  const timer=setInterval(()=>tick(store,api,750),100);
  t.after(()=>clearInterval(timer));
  const run=require('node:util').promisify(require('node:child_process').execFile);
  const {stdout}=await run(process.execPath,['--no-warnings',path.join(root,'client.cjs'),'ask',input],
    {cwd:replies,windowsHide:true,timeout:9500,env:{...process.env,CODEX_THREAD_ID:config.codex}});
  clearInterval(timer);
  const result=JSON.parse(stdout);
  assert.equal(sent.length,1);
  assert.ok(sent[0].includes('“已发送”意味着什么？'));
  assert.equal(result.body,'“已发送”只表示提交成功。');
  assert.equal(result.status,'received');
  assert.equal(result.notify,'off');
});

test('命令行区分项目位置选择与按线程确认，项目键不能代替当前线程许可',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'新的独立项目 '));
  const config={root,project:path.join(root,'项目甲'),codex:'11111111-1111-1111-1111-111111111111',ag:'22222222-2222-2222-2222-222222222222'};
  fs.mkdirSync(config.project);
  const cwd=path.join(root,'项目乙');
  fs.mkdirSync(cwd);
  const store=openStore(config);store.start();
  t.after(()=>{store.close();fs.rmSync(root,{recursive:true,force:true});});
  for(const f of ['use-policy.cjs','client.cjs','store.cjs','board.cjs','library.cjs','study.cjs','routing.cjs','assignment.cjs','receipt.cjs','discussion.cjs','delivery.cjs','x-news.cjs','project.cjs','monitor.cjs','quota.cjs'])fs.copyFileSync(path.join(__dirname,f),path.join(root,f));
  fs.writeFileSync(path.join(root,'pair.json'),JSON.stringify(config));
  const run=(...args)=>JSON.parse(execFileSync(process.execPath,['--no-warnings',path.join(root,'client.cjs'),...args],{
    cwd,windowsHide:true,stdio:'pipe',env:{...process.env,CODEX_THREAD_ID:config.codex}
  }));
  const state=run('status');
  assert.equal(state.binding,'unbound');
  assert.throws(()=>run('ask','不能向默认项目投递'));
  assert.throws(()=>run('create','--approved','a'.repeat(24)));
  assert.throws(()=>run('create',state.projectKey));
  assert.equal(run('status').jobs.length,0);
  assert.throws(()=>run('create','--approved',state.projectKey));
  assert.throws(()=>run('location','--approved',state.threadKey,'agentlink'));
  assert.throws(()=>run('location','--approved',state.projectKey,'native'));
  assert.equal(run('location','--approved',state.projectKey,'native','uri:'+encodeURIComponent('反重力项目')).mode,'native');
  assert.throws(()=>run('create','--approved',state.threadKey));
  assert.equal(run('location','--approved',state.projectKey,'agentlink').mode,'agentlink');
  assert.throws(()=>run('create','--approved',state.threadKey));
  assert.equal(run('create','--approved',run('status').threadKey,'uri:'+encodeURIComponent('检测更新')).status,'pending');
  assert.equal(run('status').requestedTitle,'项目乙 · 检测更新');
  const cfg=run('configure','uri:'+encodeURIComponent('{"notice5h":18}'));
  assert.equal(cfg.notice5h,18);
  assert.equal(run('status').quota.policy.notice5h,18);
  assert.throws(()=>run('configure','{"warn5h":-1}'));
});
test('候选复验的 CLI 必须同时匹配原线程、当前项目、显式同意和目标会话',async t=>{
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'AgentLink 复验 '));
  const root=path.join(base,'state'),cwd=path.join(base,'项目二'),project=path.join(base,'项目一');
  const [C,A,B,D]=[1,2,3,4].map(n=>'00000000-0000-0000-0000-00000000000'+n);
  const config={root,project,codex:C,ag:A,brain:path.join(base,'chats')};
  for(const dir of [root,cwd,project,path.join(config.brain,B,'scratch')])fs.mkdirSync(dir,{recursive:true});
  for(const file of ['use-policy','client','store','board','library','study','delivery','routing','assignment','receipt','discussion','x-news','project','monitor','quota'])fs.copyFileSync(path.join(__dirname,file+'.cjs'),path.join(root,file+'.cjs'));
  fs.writeFileSync(path.join(root,'pair.json'),JSON.stringify(config));
  const worker=openStore(config),client=openStore(config,Date.now,cwd);
  t.after(()=>{worker.close();client.close();fs.rmSync(base,{recursive:true,force:true});});
  const run=(thread,...args)=>JSON.parse(execFileSync(process.execPath,['--no-warnings',path.join(root,'client.cjs'),...args],
    {cwd,windowsHide:true,stdio:'pipe',env:{...process.env,CODEX_THREAD_ID:thread}}));
  const calls=[];
  const api={quota:async()=>({google:{at:Date.now(),gemini:{'5h':{fraction:.9,reset:null},weekly:{fraction:.9,reset:null}}}}),
    newAg:async(msg,title)=>{calls.push(title);return B;},
    sendAg:async(msg,id)=>{calls.push(id);}};
  worker.start();
  const key=run(C,'status').threadKey;
  assert.throws(()=>run(D,'create','--approved',key));
  const j=run(C,'create','--approved',key);await tick(worker,api);
  run(C,'cancel',j.id);
  assert.equal(run(C,'status').binding,'unconfirmed');
  assert.throws(()=>run(C,'verify','--approved',key,A));
  assert.throws(()=>run(C,'verify','--approved','0'.repeat(24),B));
  assert.throws(()=>run(D,'verify','--approved',key,B));
  assert.throws(()=>run(C,'verify','--skip',key,B));
  const v=run(C,'verify','--approved',key,B);
  assert.notEqual(v.id,j.id);
  assert.equal(v.status,'pending');
  await tick(worker,api);
  assert.match(calls[0],/^项目二 · [a-f0-9]{6}$/);assert.equal(calls[1],B);assert.equal(calls.length,2);
  fs.writeFileSync(path.join(config.brain,B,'scratch','agentlink-'+v.id+'.txt'),B+'\nREADY '+v.id);
  await tick(worker,api);
  assert.equal(run(C,'read',v.id).status,'received');
  assert.equal(run(C,'status').binding,'bound');
  assert.equal(run(C,'projects').find(p=>p.current).requestedTitle,calls[0]);
});
test('用户入口实时识别 Plus 升降级，变化只报一次且不覆盖手动提醒', {timeout:15000},async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'AgentLink 套餐 '));
  const config={root,project:root,codex:'11111111-1111-1111-1111-111111111111',ag:'22222222-2222-2222-2222-222222222222'};
  const worker=openStore(config);
  for(const file of ['use-policy','client','store','board','library','study','delivery','routing','assignment','receipt','discussion','x-news','project','monitor','quota'])fs.copyFileSync(path.join(__dirname,file+'.cjs'),path.join(root,file+'.cjs'));
  fs.writeFileSync(path.join(root,'pair.json'),JSON.stringify(config));
  const exec=require('node:util').promisify(require('node:child_process').execFile);
  const run=async(...args)=>JSON.parse((await exec(process.execPath,['--no-warnings',path.join(root,'client.cjs'),...args],
    {cwd:root,windowsHide:true,timeout:5000,env:{...process.env,CODEX_THREAD_ID:config.codex}})).stdout);
  let plan='plus';
  const alerts=[];
  const api={quota:async()=>({codex:plan?{plan,at:Date.now(),codex:{'5h':{fraction:.04,reset:null},weekly:{fraction:.45,reset:null}}}:null}),
    alert:record=>alerts.push(record)};
  worker.start();
  const timer=setInterval(()=>tick(worker,api),50);
  t.after(()=>{clearInterval(timer);worker.close();fs.rmSync(root,{recursive:true,force:true});});
  const check=async()=>{const r=await run('quota');assert.ok(r.refreshed);assert.equal(r.refreshState,'completed');return r.quota;};
  assert.deepEqual((await check()).codex.enabled,['5h','weekly']);
  plan='promax';const upgraded=await check();
  assert.deepEqual(upgraded.codex.enabled,['weekly']);
  assert.equal(upgraded.planChange.from,'plus');
  assert.equal(upgraded.planChange.to,'promax');
  assert.equal((await check()).planChange,null);
  plan=null;const unavailable=await check();
  assert.equal(unavailable.lastPlan,'promax');
  assert.equal(unavailable.codex.plan,'unknown');
  assert.equal(unavailable.codex.level,'unknown');
  assert.equal(unavailable.codex.reading,'unavailable');
  plan='plus';const back=await check();
  assert.equal(back.codex.level,'low');assert.equal(back.planChange.to,'plus');
  assert.equal(alerts.filter(x=>x.alerts.some(b=>b.group==='codex'&&b.window==='5h')).length,2);
  await run('configure','uri:'+encodeURIComponent(JSON.stringify({codex5h:true,noticeWeek:14})));
  plan='pro';const manual=await check();
  assert.equal(manual.policy.noticeWeek,14);
  assert.deepEqual(manual.codex.enabled,['5h','weekly']);
  assert.equal(manual.codex.level,'low');
});
test('独立查额代理默认关闭，仅明确批准的本机端口可用，不改变配对、额度、开关和派单',t=>{
  const {run,store,config,snapshot}=localBalance(t);
  const cmd=(...args)=>run('codex-proxy',...args);
  const same=()=>fs.readFileSync(path.join(config.root,'pair.json'),'utf8'),pair=same();
  snapshot({codex:[null,2]});
  const before=store.meter.view();
  assert.deepEqual(cmd('status'),{scope:'codex-usage',mode:'default',port:null});
  const err=(code,...args)=>assert.throws(()=>cmd(...args),e=>JSON.parse(e.stderr).error===code);
  err('approval-required','32198');
  for(const v of ['0','-6',' 81','1e3','123.4','65536','03128','localhost:8000','example.org','65535/path','8\n'])
    err('invalid-proxy-port',v,'--approved');
  assert.equal(store.meter.codexProxy(),null);
  assert.deepEqual(cmd('32198','--approved'),{scope:'codex-usage',mode:'loopback',port:32198});
  assert.equal(cmd('status').port,32198);
  err('approval-required','off');
  assert.equal(store.meter.codexProxy(),32198);
  const status=run('status');
  JSON.stringify(status,(k,v)=>{
    assert.ok(!['codexProxy','codex-usage-port','proxyPort'].includes(k));
    if(k==='port'){assert.notEqual(v,32198);assert.notEqual(v,'32198');}
    return v;
  });
  assert.equal(cmd('65535','--approved').port,65535);
  assert.equal(cmd('off','--approved').mode,'default');
  assert.equal(store.meter.codexProxy(),null);
  assert.equal(store.meter.view().codex.paused,true);
  assert.equal(store.meter.view().codex.checked,before.codex.checked);
  assert.deepEqual(store.meter.settings(),before.policy);
  assert.equal(store.delivery().effective,true);assert.equal(same(),pair);
  assert.equal(store.pending().length,0);
});
test('收发组件双端和单端取数均使用当次本机设置，失败与过期不解除暂停，也不自动重查',async t=>{
  const {run,store,snapshot}=localBalance(t);
  snapshot({codex:[null,2],at:Date.now()-5000});
  const seen=[];
  const api={quota:async(sources,readPort)=>{
    seen.push(readPort());
    return {google:{at:Date.now(),gemini:{weekly:{fraction:.91},'5h':{fraction:.94}}},issues:{codex:'codex-usage-timeout'}};
  },account:async readPort=>{seen.push(readPort());return {issue:'codex-init-timeout'};}};
  run('codex-proxy','32198','--approved');
  store.meter.request();await tick(store,api);
  const view=store.meter.view();
  assert.equal(view.google.reading,'ok');assert.equal(view.codex.reading,'timeout');
  assert.equal(view.codex.reason,'codex-usage-timeout');assert.equal(view.codex.checked,null);
  assert.equal(view.codex.paused,true);
  run('codex-proxy','off','--approved');
  store.meter.requestCodex();await tick(store,api);await tick(store,api);
  assert.deepEqual(seen,[32198,null]);assert.equal(store.meter.view().codex.reason,'codex-init-timeout');
  assert.equal(store.meter.view().codex.reading,'timeout');
  assert.equal(store.meter.view().google.checked,view.google.checked);
  snapshot({codex:[null,80],at:Date.now()-92000});
  assert.ok(store.meter.view().codex.paused);
  snapshot({codex:[null,80]});assert.equal(store.meter.view().codex.paused,false);
  assert.equal(store.pending().length,0);
});
test('仅查本机 Codex 时也按当前端口取样，不接受把代理混入共享策略',t=>{
  const {run,store,config}=localBalance(t);
  store.meter.configure({desktopAlert:false});
  assert.throws(()=>store.meter.configure({codexProxy:32198}),/invalid-policy/);
  fs.writeFileSync(path.join(config.root,'readers.cjs'),
    "exports.readCodex=async(...args)=>({codex:{at:Date.now(),plan:'pro',codex:{weekly:{fraction:args.at(-1)()===32198 ? .75 : .02}}}});");
  run('codex-proxy','32198','--approved');
  const high=run('codex-quota');
  assert.equal(high.transport,'app-server');assert.equal(high.codex.windows.weekly.pct,75);
  run('codex-proxy','off','--approved');
  const low=run('codex-quota');
  assert.equal(low.codex.windows.weekly.pct,2);assert.equal(low.codex.paused,true);
  assert.equal(store.meter.wanted(),0);
});
