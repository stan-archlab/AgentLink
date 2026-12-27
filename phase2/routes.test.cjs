'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {openStore}=require('./store.cjs');
const {tick}=require('./worker.cjs');
const C='11111111-1111-1111-1111-111111111111', A='22222222-2222-2222-2222-222222222222';
const D='33333333-3333-3333-3333-333333333333', B='44444444-4444-4444-4444-444444444444';
test('受限盘符禁止 native realpath 时，仍由标准 realpath 核对同一项目',t=>{
  const {area}=require('./store.cjs');
  const controlled=fs.mkdtempSync(path.join(os.tmpdir(),'盘符受限 '));
  t.after(()=>fs.rmSync(controlled,{recursive:true,force:true}));
  const expected=area(controlled);
  t.mock.method(fs.realpathSync,'native',()=>{throw Object.assign(Error('denied'),{code:'EPERM'});});
  assert.deepEqual(area(controlled),expected);
});
function setup(t){
  let time=1800000000000;
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'agentlink-21-'));
  const mk=(...parts)=>{const p=path.join(base,...parts);fs.mkdirSync(p,{recursive:true});return p;};
  const project=mk('一','同名项目'),other=mk('二','同名项目'),root=mk('local');
  mk('local','replies');
  const brain=mk('chats');
  mk('chats',B,'scratch');
  const config={ag:A,codex:C,root,project,brain};
  const now=()=>time;
  const a=openStore(config,now,project), b=openStore(config,now,other), worker=openStore(config,now,project);
  t.after(()=>{for(const db of [a,b,worker])db.close();fs.rmSync(base,{recursive:true,force:true});});
  const events=[],alerts=[];
  let five=.65,weekly=.5;
  const sample=()=>({google:{at:time,gemini:{'5h':{fraction:five,reset:1800007200000},weekly:{fraction:weekly,reset:1800086400000}}},codex:null});
  const tport={
    sendAg:async(msg,id)=>events.push({op:'ag',msg,id}),
    newAg:async(msg,label)=>{events.push({op:'new',msg,label});return B;},
    notifyCodex:async(source,id)=>events.push({op:'codex',source,id}),
    quota:async()=>sample(),alert:info=>alerts.push(info)
  };
  const tickOne=()=>tick(worker,tport);
  const reply=(id,body,from=A)=>{
    const entry=events.find(e=>e.msg?.includes(id+'.txt'));
    const file=entry.msg.split('\n').find(x=>x.endsWith(id+'.txt')).replace('<当前会话ID>',B);
    fs.writeFileSync(file,from+'\n'+body,{flag:'wx'});
    const stable=new Date(Date.now()-2000);fs.utimesSync(file,stable,stable);
  };
  return {a,b,worker,events,alerts,root,brain,config,now,sample,tport,tickOne,reply,advance:n=>time+=n,set:(f,w)=>{time++;five=f;weekly=w;}};
}
test('Windows 路径大小写、分隔符和父目录联接不能产生第二份项目或借用其他项目',t=>{
  const {area}=require('./store.cjs');
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'AgentLink 路径 '));
  const real=path.join(tmp,'Folder'),alias=path.join(tmp,'Alias');
  const project=path.join(real,'项目');
  fs.mkdirSync(project,{recursive:true});
  let linked=false;
  t.after(()=>{
    if(linked)fs.unlinkSync(alias);
    fs.rmSync(tmp,{recursive:true,force:true});
  });
  const canonical=area(project);
  assert.equal(area(real+'/./项目/').box,canonical.box);
  if(process.platform==='win32')assert.equal(area(project.toLowerCase().replaceAll('\\','/')).key,canonical.key);
  try{fs.symlinkSync(real,alias,process.platform==='win32'?'junction':'dir');}
  catch(e){if(e.code==='EPERM')return t.skip('目录联接需在普通 Windows 用户上下文单独运行');throw e;}
  linked=true;
  assert.throws(()=>area(alias),/invalid-project/);
  assert.equal(area(path.join(alias,'项目')).key,canonical.key);
  assert.notEqual(area(tmp).box,canonical.box);
});
test('两个同名项目首次明确确认后独立路由，新线程不继承，不能串读',async t=>{
  const {a,b,events,tickOne,reply}=setup(t);
  await tickOne();
  assert.equal(a.status(C).target,A);
  assert.equal(b.status(D).target,null);
  assert.throws(()=>b.submit(D,'隐私问题'),/project-unbound/);
  assert.throws(()=>b.bind(D,B,false),/approval/);
  assert.throws(()=>b.bind(D,A,true),/target-in-use/);
  await tickOne();assert.deepEqual(events,[]);
  const c=b.createProject(D,false);
  assert.equal(c.confirmationRequired,true);await tickOne();assert.deepEqual(events,[]);
  const job=b.createProject(D,true);
  await tickOne();
  assert.equal(events[0].op,'new');
  assert.match(events[0].label,/^同名项目 · [0-9a-f]{6}$/);
  assert.equal(b.status(D).requestedTitle,events[0].label);
  assert.equal(b.projects(D).find(r=>r.current).requestedTitle,events[0].label);
  assert.ok(!events[0].msg.includes('隐私问题'));
  assert.equal(b.status(D).target,B);
  assert.equal(b.status(D).binding,'verifying');
  assert.throws(()=>b.submit(C,'不可提前投递'),/project-unbound/);
  assert.throws(()=>b.createProject(D,true),/already-bound/);
  reply(job.id,'READY '+job.id,B);
  await tickOne();
  assert.equal(b.status(D).binding,'bound');
  assert.throws(()=>b.submit(C,'新线程'),/project-unbound/);
  const first=a.submit(C,'问题甲',false),second=b.submit(D,'问题乙',false);
  for(let i=0;i<3;i++)await tickOne();
  assert.equal(events.find(x=>x.msg?.includes('问题甲')).id,A);
  assert.equal(events.find(x=>x.msg?.includes('问题乙')).id,B);
  assert.throws(()=>b.read(C,first.id),/unknown-job/);
  assert.throws(()=>a.read(C,second.id),/unknown-job/);
  reply(second.id,'答复乙',B);reply(first.id,'答复甲');
  for(let i=0;i<3;i++)await tickOne();
  assert.equal(a.read(C,first.id).body,'答复甲');
  assert.equal(b.read(D,second.id).body,'答复乙');
});
test('授权未确认、创建失败与未知交付不回退公共聊天，不自动重复创建',async t=>{
  const {a,b,tport,events,tickOne}=setup(t);
  await tickOne();
  tport.newAg=async()=>{events.push('new');throw Error('unknown');};
  const j=b.createProject(C,true);
  await tickOne();await tickOne();
  assert.equal(b.read(C,j.id).status,'failed');
  assert.equal(b.status(C).target,null);
  assert.throws(()=>b.submit(C,'secret'),/project-unbound/);
  assert.throws(()=>b.createProject(C,true),/unconfirmed/);
  assert.deepEqual(events,['new']);assert.equal(a.status(C).target,A);
});
test('超时回信按需查看，手动重发时旧任务被替代，取消不能被迟到回信恢复',async t=>{
  const {a,reply,tickOne,advance,events,tport}=setup(t);
  await tickOne();
  const j=a.submit(C,'旧问题',true);
  await tickOne();advance(650000);await tickOne();
  reply(j.id,'晚到结果');await tickOne();
  assert.equal(a.read(C,j.id).status,'expired');
  assert.ok(a.status(C).jobs[0].late);
  assert.throws(()=>a.late(C,j.id),/late-check-required/);
  tport.metadata=async id=>({conversationId:id});
  const token=a.inspect(C);await tickOne();
  assert.equal(a.late(C,j.id,token).body,'晚到结果');
  assert.throws(()=>a.late(D,j.id),/unknown-job/);
  const k=a.submit(C,'新问题',false,{replace:j.id});
  assert.equal(a.read(C,j.id).status,'superseded');
  assert.throws(()=>a.late(C,j.id),/not-expired/);
  await tickOne();a.cancel(C,k.id);reply(k.id,'取消后');await tickOne();
  assert.throws(()=>a.late(C,k.id),/not-expired/);
  assert.ok(!events.find(x=>x.op==='codex'));
});
test('回信已入队仍可叫停，过期/重复/错线程投递绝不自动取件',async t=>{
  const {a,tickOne,reply,advance}=setup(t);
  await tickOne();
  for(const mode of ['cancel','exp','normal']){
    const j=a.submit(C,'问题',true);await tickOne();reply(j.id,'申请未授权操作');
    await tickOne();
    assert.throws(()=>a.collect(D,j.id),/unknown-job/);
    if(mode==='cancel')a.cancel(C,j.id);
    if(mode==='exp')advance(700000);
    if(mode==='normal')assert.equal(a.collect(C,j.id).body,'申请未授权操作');
    assert.throws(()=>a.collect(C,j.id));
    await tickOne();
  }
});
test('回执校验期间触及 2% 后恢复，保留手动可读的回信且旧任务不可再次唤醒',async t=>{
  const {a,worker,advance,sample,tickOne,tport}=setup(t);worker.start();
  const data=fraction=>({...sample(),codex:{at:sample().google.at,plan:'pro',codex:{weekly:{fraction}}}});
  tport.quota=async()=>data(.73);
  const j=a.submit(C,'等待异步回信',true);await tickOne();
  const previous=worker.waiting().find(v=>v.id===j.id);
  assert.equal(previous.notify,'requested');
  advance(10);worker.meter.record(data(.02));
  assert.equal(a.read(C,j.id).notify,'suppressed');
  advance(10);worker.meter.record(data(.74));
  worker.receive(previous,'此回信只可手工读取');
  const receipt=a.read(C,j.id);
  assert.equal(receipt.body,'此回信只可手工读取');
  assert.equal(receipt.notify,'suppressed');
  assert.equal(worker.canNotify(j.id),false);
});
test('主控 2% 暂停不回退本地、不许手动绕过，刷新后只接受新请求',async t=>{
  const {a,worker,advance,sample,tickOne,tport,events,reply}=setup(t);worker.start();
  const data=fraction=>({...sample(),codex:{at:sample().google.at,plan:'pro',codex:{weekly:{fraction,reset:null}}}});
  a.meter.configure({autoDelegate:true,codexBelowPct:10,criticalAction:'ask',criticalWeek:0});
  a.meter.record(data(.02001));
  assert.equal(a.decide(C,'offline-test').workload.mode,'prefer-antigravity');
  const j=a.submit(C,'未投递');
  advance(10);worker.meter.record(data(.02));
  assert.equal(a.read(C,j.id).issue,'codex-paused');
  assert.equal(a.status(C).workload.mode,'paused');
  assert.equal(a.decide(C,'offline-test').action,'pause');
  assert.equal(a.agenda(C,'quick').rounds,0);
  assert.throws(()=>a.submit(C,'绕过'),/codex-paused/);
  assert.throws(()=>a.approve(C,j.id),/blocked/);
  advance(20);worker.meter.record({});
  assert.throws(()=>a.submit(C,'无有效读数'),/codex-paused/);
  advance(20);worker.meter.record(data(.2));await tickOne();
  assert.equal(events.length,0);
  const next=a.submit(C,'新任务',true);
  advance(10);tport.quota=async()=>data(.3);await tickOne();
  assert.equal(events.length,1);reply(next.id,'回信仍可读取');
  advance(10);tport.quota=async()=>data(.02);await tickOne();
  assert.equal(a.read(C,next.id).body,'回信仍可读取');
  assert.equal(a.read(C,next.id).notify,'suppressed');
  assert.equal(events.length,1);
});
test('暂停清除既有低量确认，取单后曾停用的任务即使余额已更新也不会重放',async t=>{
  const {a,worker,events,set,sample,tickOne,advance}=setup(t);worker.start();
  const update=f=>{advance(1);set(f,.7);worker.meter.record(sample());};
  set(.04,.7);const j=a.submit(C,'确认');await tickOne();
  assert.equal(a.read(C,j.id).status,'held');
  update(.02);update(.4);
  assert.throws(()=>a.approve(C,j.id),/blocked/);
  const k=a.submit(C,'取单');const pending=worker.claim(k.id);
  update(.02);update(.3);
  assert.equal(worker.beforeSend(pending),false);
  assert.equal(a.read(C,k.id).issue,'antigravity-paused');
  assert.equal(events.length,0);
});
test('预警升级去重，周 1% 拦截，不发送；5% 可单次确认，0% 禁止，派发中收到提前预警',async t=>{
  const {a,events,tickOne,set,reply,advance,alerts,sample}=setup(t); await tickOne();
  set(.6,.01);
  let j=a.submit(C,'只有周低',false);
  await tickOne();
  assert.equal(a.read(C,j.id).status,'blocked');
  assert.equal(a.read(C,j.id).issue,'antigravity-paused');
  assert.equal(events.length,0);
  assert.equal(alerts[0].alerts[0].window,'weekly');
  assert.throws(()=>a.approve(C,j.id),/blocked/);
  advance(1);set(.05,.7);a.meter.record(sample());
  j=a.submit(C,'警告确认',false);await tickOne();
  assert.equal(events.length,0);
  a.approve(C,j.id);await tickOne();assert.equal(events.length,1);
  reply(j.id,'正常');await tickOne();
  advance(1);set(.7,0);
  j=a.submit(C,'空额度',false);await tickOne();assert.equal(events.length,1);
  assert.equal(a.read(C,j.id).issue,'antigravity-paused');assert.throws(()=>a.approve(C,j.id));
  advance(1);set(.95,.7);a.meter.record(sample());
  j=a.submit(C,'长任务',false);await tickOne();set(.09,.8);
  advance(46000);await tickOne();
  assert.equal(a.status(C).quota.google.level,'notice');
  assert.equal(a.read(C,j.id).status,'sent');
});
test('追问有轮数、时长和账号窗口用量限制，进度提示不虚构授权状态',async t=>{
  const {a,tickOne,reply,advance}=setup(t);
  await tickOne();a.meter.configure({maxRounds:2});
  const j=a.submit(C,'第一个问题');await tickOne();
  advance(61000);await tickOne();assert.equal(a.read(C,j.id).hint,'check-permissions');
  reply(j.id,'答一');await tickOne();
  const j2=a.submit(C,'追问',false,{follow:j.id});await tickOne();reply(j2.id,'答二');await tickOne();
  assert.throws(()=>a.submit(C,'再追问',false,{follow:j2.id}),/round-limit/);
  assert.throws(()=>a.submit(C,'绕过次数',false,{follow:j.id}),/round-limit/);
});
test('新建后未通过首封回信核验，错误、超时、重启和取消都不放行业务消息',async t=>{
  for(const failure of ['mismatch','timeout','cancel','restart']){
    const {b,worker,reply,tickOne,advance,events}=setup(t);
    await tickOne();const j=b.createProject(C,true);await tickOne();
    if(failure==='mismatch')reply(j.id,'来自别处',A);
    if(failure==='timeout')advance(601000);
    if(failure==='cancel')b.cancel(C,j.id);
    if(failure==='restart')worker.start();
    await tickOne();
    assert.equal(b.status(C).binding,'unconfirmed');
    assert.equal(b.status(C).target,B);
    assert.throws(()=>b.submit(D,'不得投递'),/project-unbound/);
    assert.throws(()=>b.createProject(C,true),/unconfirmed/);
    assert.equal(events.length,1);
    assert.throws(()=>b.bind(C,B,false),/approval/);
  }
});
test('新建尚未调用外部接口就超时、取消或重启，释放项目占位并重新询问',async t=>{
  for(const how of ['pending','held','restart','cancel']){
    const {b,worker,advance,tickOne,events,set}=setup(t);
    await tickOne();const j=b.createProject(C,true);
    if(how==='held'){set(.05,.8);await tickOne();assert.equal(b.read(C,j.id).status,'held');}
    if(how==='restart')worker.start();
    else if(how==='cancel')b.cancel(C,j.id);
    else advance(601000);
    await tickOne();
    assert.equal(b.status(C).binding,'unbound');
    assert.ok(b.createProject(C,false).confirmationRequired);
    assert.ok(b.createProject(C,true).id);
    assert.equal(events.length,0);
  }
});
test('第二个收发进程拿不到独占锁时不打断已接收的请求',async t=>{
  const {a,b,worker,tickOne}=setup(t);
  worker.start();const j=a.submit(C,'进行中');
  await tickOne();
  assert.throws(()=>b.start(),/worker-already-running/);
  assert.equal(a.read(C,j.id).status,'sent');
});
test('等待一个慢通知时不同项目的派发与收件不被阻塞',async t=>{
  const {a,b,tport,worker,reply,tickOne,events}=setup(t);
  const inFlight=new Set();
  await tickOne();const link=b.bind(D,B,true);await tickOne();reply(link.id,'READY '+link.id,B);await tickOne();
  const j=a.submit(C,'异步提问',true);await tickOne();
  let release;
  tport.notifyCodex=()=>new Promise(resolve=>{release=resolve;});
  reply(j.id,'已完成');
  const k=b.submit(D,'第二项目');
  const tickNow=()=>tick(worker,tport,0,inFlight);
  const running=tickNow();
  await new Promise(resolve=>setImmediate(resolve));
  try{
    assert.equal(b.read(D,k.id).status,'sent');
    assert.ok(events.some(e=>e.id===B));
    reply(k.id,'答复',B);await tickNow();assert.equal(b.read(D,k.id).body,'答复');
  }finally{release();await running;await Promise.all(inFlight);}
});
test('讨论预算按较紧窗口计算，放弃预算不足的后续轮次',async t=>{
  const {a,events,tickOne,set,reply}=setup(t);
  await tickOne();a.meter.configure({budgetPct:2});
  const j=a.submit(C,'讨论');await tickOne();set(.64,.48);reply(j.id,'已答');await tickOne();
  const k=a.submit(C,'追问',false,{follow:j.id});await tickOne();
  assert.equal(a.read(C,k.id).issue,'budget');
  assert.equal(events.length,1);
});
test('只有已配对线程可复用专属聊天自己的回信目录',async t=>{
  const {worker,config,brain,events,reply,tickOne,now}=setup(t);
  const folder=path.join(config.root,'排班演练');
  fs.mkdirSync(folder);
  const s=openStore(config,now,folder);
  try{
    await tickOne();const j=s.createProject(C,true);await tickOne();
    assert.match(events[0].label,/^排班演练 · [a-f0-9]{6}$/);
    assert.ok(events[0].msg.includes(path.join(brain,'<当前会话ID>','scratch','agentlink-'+j.id+'.txt')));
    assert.ok(!events[0].msg.includes(config.root));
    reply(j.id,'READY '+j.id,B);await tickOne();
    assert.equal(s.status(C).binding,'bound');
    assert.throws(()=>s.submit(D,'另一条聊天'),/project-unbound/);
    const ask=s.submit(C,'这次咨询');await tickOne();
    assert.ok(events[1].msg.includes(path.join(brain,B,'scratch','agentlink-'+ask.id+'.txt')));
    assert.equal(events[1].id,B);
    reply(ask.id,'已收到',B);await tickOne();
    assert.equal(s.read(C,ask.id).body,'已收到');
    assert.throws(()=>s.read(D,ask.id),/unknown-job/);
  }finally{s.close();}
});
test('写回被拒后只准在已授权的原候选会话重新核验，旧回信、错目录和未授权重试均无效',async t=>{
  const {b,events,root,brain,reply,tickOne}=setup(t);
  await tickOne();const j=b.createProject(C,true);await tickOne();b.cancel(C,j.id);
  assert.equal(b.status(C).binding,'unconfirmed');
  assert.throws(()=>b.verify(C,B,false),/approval-required/);
  assert.throws(()=>b.verify(C,A,true),/invalid-candidate/);
  assert.throws(()=>b.verify(D,B,true),/invalid-candidate/);
  const v=b.verify(C,B,true);await tickOne();
  assert.equal(events.filter(e=>e.op==='new').length,1);
  assert.equal(events[1].id,B);
  assert.equal(v.channel,'scratch');
  assert.ok(events[1].msg.includes(path.join(brain,B,'scratch','agentlink-'+v.id+'.txt')));
  reply(j.id,'旧结果',B);
  fs.writeFileSync(path.join(root,'replies',v.id+'.txt'),B+'\n错误目录');
  await tickOne();assert.equal(b.status(C).binding,'verifying');
  assert.ok(events[1].msg.includes('READY '+v.id));
  reply(v.id,'READY '+v.id,B);await tickOne();
  assert.equal(b.status(C).binding,'bound');
  assert.equal(b.status(D).binding,'unbound');
  assert.equal(b.read(C,v.id).body,'READY '+v.id);
  assert.throws(()=>b.verify(C,B,true),/invalid-candidate/);
});
test('候选 UUID 正确但缺少本次就绪校验串、沿用旧号或拒绝都不能绑定',async t=>{
  for(const body of ['已经就绪','READY 0000000000000000','拒绝操作']){
    const {b,events,tickOne,reply}=setup(t);
    await tickOne();const j=b.createProject(C,true);await tickOne();
    assert.ok(events[0].msg.includes('READY '+j.id));
    reply(j.id,body,B);await tickOne();
    assert.equal(b.read(C,j.id).issue,'invalid-confirmation');
    assert.equal(b.status(C).binding,'unconfirmed');
    assert.throws(()=>b.submit(C,'不发送'),/project-unbound/);
  }
});
test('会话的 scratch 暂缺时仅指明该目录，由反重力创建后再接收',async t=>{
  const {b,brain,tickOne,events,reply}=setup(t);
  await tickOne();const j=b.createProject(C,true);await tickOne();b.cancel(C,j.id);
  const dir=path.join(brain,B,'scratch');
  fs.rmdirSync(dir);
  const v=b.verify(C,B,true);await tickOne();
  assert.equal(events[1]?.id,B);
  assert.equal(fs.existsSync(dir),false);
  fs.mkdirSync(dir);
  reply(v.id,'READY '+j.id,B);await tickOne();
  assert.equal(b.read(C,v.id).issue,'invalid-confirmation');
  assert.equal(b.status(C).binding,'unconfirmed');
});
test('标题先还原中文再截短，裸编码和两次编码都以可读标题传给反重力',async t=>{
  const {a,b,tickOne,events,reply}=setup(t);
  const name='花园排班表与周末活动',raw=encodeURIComponent(name);
  await tickOne();
  const j=b.createProject(D,true,raw);
  await tickOne();
  assert.equal(events[0].label,'同名项目 · '+name);
  reply(j.id,'READY '+j.id,B);await tickOne();
  assert.equal(b.status(D).displayTitle,'同名项目 · '+name);
  const clone=a.createProject(D,true,encodeURIComponent(raw));
  assert.match(a.status(D).requestedTitle,/^同名项目 · 花园排班表与周末活动 · [0-9a-f]{6}$/);
  a.cancel(D,clone.id);
  assert.throws(()=>a.createProject(D,true,'%E6%95%B0%E5%AD%A6%0a坏'),/invalid-title/);
  assert.throws(()=>a.createProject(D,true,raw.slice(0,49)),/invalid-title/);
  assert.equal(b.status(D).target,B);
});
test('标题历史只还原已知前缀，不更改历史原文或路由，百分比和加号原样保留',async t=>{
  const {a,b,root,tickOne}=setup(t);
  await tickOne();
  const encoded=encodeURIComponent('花园排班表与周末活动').slice(0,49),raw='样例农场 · '+encoded;
  const db=new (require('node:sqlite').DatabaseSync)(path.join(root,'agentlink.sqlite'));
  db.prepare('UPDATE thread_routes SET requestedTitle=? WHERE source=?').run(raw,C);db.close();
  const row=a.projects(C).find(r=>r.current);
  assert.equal(row.displayTitle,'样例农场 · 花园排班表…');assert.equal(row.titleStatus,'truncated');
  assert.equal(row.requestedTitle,raw);assert.equal(row.target,A);
  assert.equal(a.status(C).displayTitle,row.displayTitle);
  b.createProject(D,true,'C++ 覆盖率 100% · %20');
  assert.equal(b.status(D).requestedTitle,'同名项目 · C++ 覆盖率 100% · %20');
});
test('中英混排标题整段还原编码，处理中间的井号、加号与百分号',()=>{
  const {labelText}=require('./routing.cjs');
  for(const label of ['数学 C++ 100%','数学 Git#12','数学 C++ A&B','数学 100% + 试卷','数学 %20']){
    const raw=encodeURIComponent(label);
    assert.equal(labelText(raw).displayTitle,label);
    assert.equal(labelText(encodeURIComponent(raw)).displayTitle,label);
    assert.equal(labelText(label).displayTitle,label);
  }
});
