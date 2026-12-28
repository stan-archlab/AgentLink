'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {openStore,area}=require('./store.cjs');
const {tick}=require('./worker.cjs');
const id=n=>'12345678-1234-1234-1234-'+String(n).padStart(12,'0');
const [S,A,C,D,E,B,F,G]=[1,2,3,4,5,6,7,8].map(id);
function setup(t,legacy=false,wallClock=false){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'agentlink-threads-'));
  const mkdir=(...args)=>{const d=path.join(dir,...args);fs.mkdirSync(d,{recursive:true});return d;};
  const root=mkdir('local'),project=mkdir('seed'),other=mkdir('排班工具'),brain=mkdir('chats');
  mkdir('local','replies');
  for(const x of [A,B,F,G])mkdir('chats',x,'scratch');
  const cfg={ag:A,codex:S,root,project,brain};
  let ts=1800000000000;const now=wallClock?Date.now:()=>ts;
  const file=path.join(root,'agentlink.sqlite');
  if(legacy){
    const db=new DatabaseSync(file);
    db.exec("CREATE TABLE projects(project TEXT PRIMARY KEY,label TEXT,box TEXT UNIQUE,target TEXT UNIQUE,state TEXT,created INTEGER,requestedTitle TEXT,channel TEXT);"+
      "CREATE TABLE jobs(id TEXT PRIMARY KEY,source TEXT,target TEXT,status TEXT,created INTEGER,deadline INTEGER,question TEXT,body TEXT,notify TEXT,sent INTEGER,received INTEGER,issue TEXT,project TEXT,action TEXT,channel TEXT,box TEXT);"+
      "CREATE UNIQUE INDEX one_job_per_project ON jobs(project) WHERE status IN ('pending','sending','sent');");
    const old=area(other);
    db.prepare("INSERT INTO projects VALUES(?,?,?,?,'bound',?,?,'scratch')").run(old.key,old.label,old.box,B,ts,old.label);
    for(const [i,src] of legacy==='empty'?[]:[[1,C],[2,D]])db.prepare("INSERT INTO jobs(id,source,target,status,created,deadline,body,sent,project,action,box) VALUES(?,?,?,'received',?,?,?,?,?,'ask',?)")
      .run(String(i).padStart(16,'0'),src,B,ts-60000,ts+60000,'旧记录'+i,ts-59000,old.key,old.box);
    db.close();
  }
  const a=openStore(cfg,now,other),b=openStore(cfg,now,other),w=openStore(cfg,now);
  t.after(()=>{for(const s of [a,b,w])s.close();fs.rmSync(dir,{force:true,recursive:true});});
  const calls=[],notices=[],slots=[B,F,G];let checks=0;
  const api={
    newAg:async(text,title)=>{const target=slots.shift();calls.push({op:'new',target,text,title});return target;},
    sendAg:async(text,target)=>{calls.push({op:'send',target,text});},
    notifyCodex:async(src,job)=>{notices.push([src,job]);},
    quota:async()=>{checks++;return {google:{at:now(),gemini:{'5h':{fraction:.9,reset:null},weekly:{fraction:.7,reset:null}}}};},
    metadata:async target=>({conversationId:target,projectId:'native-7'})
  };
  function reply(target,j,body='READY '+j.id,from=target){
    fs.writeFileSync(path.join(brain,target,'scratch','agentlink-'+j.id+'.txt'),from+'\n'+body,{flag:'wx'});
  }
  const step=()=>tick(w,api);
  w.start();
  return {a,b,w,other,cfg,api,calls,notices,step,reply,slots,now,advance:n=>ts+=n,checks:()=>checks,file};
}
test('已配对的桌面聊天按来源和目标分别拦截，正常路由下可继续使用原配对',async t=>{
  const {a,calls,api,step,reply}=setup(t);
  const first=a.createProject(C,true,'测试');
  await step();reply(B,first);await step();
  const good=api.quota;
  api.quota=async()=>({...await good(),origins:new Map([[C,{id:C,restricted:true}]])});
  const x=a.submit(C,'一');await step();
  assert.equal(a.read(C,x.id).issue,'anthropic-restricted');
  api.quota=good;
  api.metadata=async()=>({conversationId:B,model:'us.anthropic.claude'});
  const y=a.submit(C,'二');await step();
  assert.equal(a.read(C,y.id).issue,'anthropic-restricted');
  assert.equal(calls.length,1);
  api.metadata=async()=>({conversationId:B,model:'gemini'});
  const z=a.submit(C,'提到 Claude 不代表选中了它');await step();
  assert.equal(a.read(C,z.id).status,'sent');assert.equal(calls.length,2);
});
test('桌面新建后才报告受限模型不确认绑定，原配对中途切换时拒收，不发送通知',async t=>{
  const {a,b,api,step,reply,notices}=setup(t);
  const first=a.createProject(C,true,'测试'),second=b.createProject(D,true,'常规');
  await step();reply(B,first);reply(F,second);
  api.metadata=async target=>target===B?{conversationId:B,provider:'anthropic'}:null;
  await step();assert.notEqual(a.status(C).binding,'bound');
  assert.equal(a.read(C,first.id).issue,'anthropic-restricted');assert.equal(b.status(D).binding,'bound');
  const q=b.submit(D,'测试',true);await step();
  api.metadata=async target=>({conversationId:target,actualModelId:'claude-3'});reply(F,q,'受限回信');
  await step();const result=b.read(D,q.id);
  assert.equal(result.issue,'anthropic-restricted');assert.equal(result.body,null);
  assert.equal(b.status(D).binding,'bound');assert.equal(notices.length,0);
});
test('回信检查期间不重复查询。同一来源切到受限模型后禁止再发唤醒通知',async t=>{
  const {a,w,api,step,reply,notices}=setup(t);
  const first=a.createProject(C,true,'通知');await step();reply(B,first);await step();
  const q=a.submit(C,'异步',true);await step();reply(B,q,'完成');
  const good=api.quota;
  api.quota=async sources=>({...await good(),origins:new Map(sources.map(id=>[id,{id,restricted:true}]))});
  let count=0,release;
  const pause=new Promise(r=>{release=r;});
  api.metadata=async()=>{count++;await pause;return {conversationId:B};};
  const running=new Set();
  await tick(w,api,0,running);await tick(w,api,0,running);
  release();await Promise.all(running);await step();
  assert.equal(count,1);assert.equal(notices.length,0);
  assert.equal(a.read(C,q.id).notify,'suppressed');
});
test('截止前已观察到的回信在核对期间不丢失，拒收和取消都不允许迟到取件',async t=>{
  for(const mode of ['ok','restricted','cancel']){
    const {a,api,step,reply,advance,notices,now}=setup(t);
    const j=a.createProject(C,true,'核验');
    await step();advance(j.deadline-now()-1000);reply(B,j);
    const observed=now();
    api.metadata=async()=>{
      advance(2000);
      a.status(C);
      if(mode==='cancel')a.cancel(C,j.id);
      return {conversationId:B,model:mode==='restricted'?'claude-4':'gemini'};
    };
    await step();
    const r=a.read(C,j.id);
    assert.equal(r.status,mode==='ok'?'received':mode==='cancel'?'cancelled':'invalid');
    if(mode==='ok'){
      assert.equal(r.received,observed);assert.equal(a.status(C).binding,'bound');
    }else{
      if(mode==='restricted')assert.equal(r.issue,'anthropic-restricted');
      assert.notEqual(a.status(C).binding,'bound');assert.equal(r.body,null);assert.throws(()=>a.late(C,j.id));
    }
    assert.equal(notices.length,0);
  }
});
test('迟到回信必须由原目标重新核对，已知受限结果无法再取，正常结果只作参考',async t=>{
  const {a:side,cfg,api,step,reply,advance}=setup(t);
  const first=side.createProject(C,true,'确认');await step();reply(B,first);await step();
  for(const restricted of [false,true]){
    api.metadata=async()=>null;
    const j=side.submit(C,'超时');await step();advance(650000);await step();
    reply(B,j,'迟到结果');
    const file=path.join(cfg.brain,B,'scratch','agentlink-'+j.id+'.txt');
    fs.utimesSync(file,new Date(0),new Date(0));
    assert.throws(()=>side.late(C,j.id),/late-check-required/);
    const token=side.inspect(C);
    api.metadata=async()=>({conversationId:B,model:restricted?'anthropic/claude':'gemini'});
    await step();
    if(restricted){
      assert.throws(()=>side.late(C,j.id,token),/anthropic-restricted/);
      assert.equal(side.read(C,j.id).issue,'anthropic-restricted');
      assert.throws(()=>side.late(C,j.id,token));
    }else assert.equal(side.late(C,j.id,token).body,'迟到结果');
  }
});
test('一项目两线程各自询问、并发建立、乱序验收、并发问答、原线程取件',async t=>{
  const {a,b,calls,notices,step,reply,checks}=setup(t);
  const c=a.status(C),d=b.status(D);
  assert.ok(c.threadKey&&c.threadKey!==d.threadKey);
  assert.equal(c.projectKey,d.projectKey);
  assert.equal(c.placement.mode,'undecided');
  assert.throws(()=>a.submit(C,'未授权'),/unbound/);
  assert.equal(a.createProject(C,false).confirmationRequired,true);
  const x=a.createProject(C,true,'部署'),y=b.createProject(D,true,'检查更新');
  assert.equal(b.status(E).binding,'unbound');
  await step();
  assert.equal(checks(),1);
  assert.deepEqual(calls.map(v=>v.title),['排班工具 · 部署','排班工具 · 检查更新']);
  reply(F,y);await step();
  assert.equal(a.status(C).binding,'verifying');
  assert.equal(b.status(D).binding,'bound');
  reply(B,x);await step();
  assert.equal(a.status(C).target,B);assert.equal(b.status(D).target,F);
  assert.throws(()=>b.bind(E,F,true),/target-in-use/);
  const x2=a.submit(C,'甲的问题',true),y2=b.submit(D,'乙的问题',true);
  assert.throws(()=>a.submit(C,'重复'),/busy/);
  await step();
  assert.deepEqual(calls.slice(2).map(v=>v.target),[B,F]);
  assert.ok(calls[2].text.includes('甲的问题')&&!calls[2].text.includes('乙的问题'));
  assert.ok(calls[3].text.includes('乙的问题')&&!calls[3].text.includes('甲的问题'));
  reply(F,y2,'先收到乙');await step();
  assert.throws(()=>a.collect(C,y2.id),/unknown-job/);
  assert.throws(()=>b.cancel(D,x2.id),/unknown-job/);
  assert.equal(b.collect(D,y2.id).body,'先收到乙');
  assert.equal(a.read(C,x2.id).status,'sent');
  reply(B,x2,'后收到甲');await step();
  assert.equal(a.collect(C,x2.id).body,'后收到甲');
  assert.deepEqual(notices,[[D,y2.id],[C,x2.id]]);
  assert.equal(a.projects(C).filter(z=>z.current).length,1);
  assert.throws(()=>a.submit(C,'跨线程追问',false,{follow:y2.id}),/unknown-job/);
});
test('历史共享聊天只归档，新旧发起线程不能自动沿用或重新绑定旧目标',async t=>{
  const {a,b,w,slots,cfg,other,now,step,reply}=setup(t,true);
  assert.equal(w.status(S).target,A);
  for(const src of [C,D]){
    const s=a.status(src);assert.equal(s.binding,'unbound');assert.equal(s.target,null);
    assert.ok(s.sharedHistory);
    assert.throws(()=>a.submit(src,'不继承'),/unbound/);
    assert.throws(()=>a.bind(src,B,true),/target-in-use/);
  }
  assert.equal(a.read(C,'0000000000000001').body,'旧记录1');
  assert.throws(()=>a.read(C,'0000000000000002'),/unknown-job/);
  assert.equal(a.projects(C).filter(r=>r.state==='history'&&r.target===B).length,1);
  slots.shift();const x=a.createProject(C,true),y=b.createProject(D,true);
  await step();reply(F,x);reply(G,y);await step();
  const again=openStore(cfg,now,other);
  try{
    assert.equal(again.status(C).target,F);assert.equal(again.status(D).target,G);
    assert.equal(again.status(E).binding,'unbound');
    assert.equal(again.read(D,'0000000000000002').body,'旧记录2');
    assert.throws(()=>again.bind(E,B,true),/target-in-use/);
  }finally{again.close();}
});
test('取消一个待建线程不会删除或解锁同项目另一条候选会话',async t=>{
  const {a,b,step,reply,calls}=setup(t);
  const x=a.createProject(C,true),y=b.createProject(D,true);
  a.cancel(C,x.id);
  assert.equal(a.status(C).binding,'unbound');
  assert.equal(b.status(D).binding,'opening');
  await step();assert.equal(calls.length,1);
  reply(B,y);await step();
  assert.equal(b.status(D).target,B);assert.equal(a.status(C).target,null);
});

test('选择独立反重力项目后只能配指定聊天，先做空白核验，随后按项目 ID 校验，禁止默认回退',async t=>{
  const {a,b,api,calls,step,reply,other,cfg,now}=setup(t);
  assert.throws(()=>a.location(C,'native','独立排班',false),/approval/);
  assert.throws(()=>a.location(C,'native','',true),/invalid-location/);
  a.location(C,'native','独立排班',true);
  const reopened=openStore(cfg,now,other);
  try{assert.deepEqual(reopened.status(D).placement,{mode:'native',name:'独立排班',hasProjectId:false});}
  finally{reopened.close();}
  assert.throws(()=>b.createProject(D,true),/native-project-required/);
  assert.throws(()=>a.submit(C,'不能偷发'),/unbound/);
  const x=a.bind(C,B,true);await step();
  assert.deepEqual(calls.map(c=>c.op),['send']);
  assert.equal(calls[0].target,B);assert.ok(!calls[0].text.includes('不能偷发'));
  assert.equal(a.status(C).binding,'verifying');
  assert.throws(()=>a.location(C,'agentlink',null,true),/busy/);
  reply(B,x);await step();
  assert.equal(a.status(C).projectCheck,'metadata');
  assert.equal(a.status(C).placement.hasProjectId,true);
  api.metadata=async target=>({conversationId:target,projectId:'wrong'});
  const y=b.bind(D,F,true);await step();
  assert.equal(b.read(D,y.id).issue,'project-mismatch');
  assert.equal(b.status(D).binding,'unbound');
  assert.equal(calls.length,1);
  const bad=a.submit(C,'已经被移走的聊天不能收业务');await step();
  assert.equal(a.read(C,bad.id).issue,'project-mismatch');
  assert.equal(calls.length,1);
  api.metadata=async target=>({conversationId:target,projectId:'native-7'});
  const z=b.bind(D,G,true);await step();reply(G,z);await step();
  assert.equal(b.status(D).target,G);assert.equal(b.status(C).target,B);
  assert.throws(()=>b.createProject(E,true),/native-project-required/);
});
test('用户核对项目的方式明确标记，不假装拿到官方项目 ID，用户可为未配对线程切回默认位置',async t=>{
  const {a,api,step,reply,calls}=setup(t);
  a.location(C,'native','独立排班',true);
  api.metadata=async()=>null;
  const x=a.bind(C,B,true);await step();reply(B,x);await step();
  assert.equal(a.status(C).projectCheck,'user-confirmed');
  assert.equal(a.status(C).placement.hasProjectId,false);
  a.location(C,'agentlink',null,true);
  assert.equal(a.status(C).routePlace,'native');
  assert.equal(a.status(C).target,B);
  assert.equal(a.status(D).placement.mode,'agentlink');
  assert.equal(a.status(D).binding,'unbound');
  a.createProject(D,true,'测试');await step();
  assert.deepEqual(calls.map(c=>c.op),['send','new']);
});
test('只要正式项目 ID 已固定，无法识别或指向不同会话时拒发，不因反重力报错改投',async t=>{
  const {a,api,calls,step,reply}=setup(t);
  a.location(C,'native','排班',true);
  const j=a.bind(C,B,true);await step();reply(B,j);await step();
  for(const [metadata,issue] of [[null,'project-unverified'],[{conversationId:F,projectId:'native-7'},'wrong-thread']]){
    api.metadata=async()=>metadata;
    const q=a.submit(C,'保密');await step();
    assert.equal(a.read(C,q.id).issue,issue);
  }
  api.metadata=async()=>{throw Object.assign(Error('private'),{code:'denied'});};
  const q=a.submit(C,'保密');await step();
  assert.equal(a.read(C,q.id).issue,'denied');assert.equal(calls.length,1);
});
test('等待外部项目元数据时取消，不再投递',async t=>{
  const {a,api,calls,step}=setup(t);
  a.location(C,'native','排班',true);
  const j=a.bind(C,B,true);
  api.metadata=async()=>{a.cancel(C,j.id);return {conversationId:B,projectId:'native-7'};};
  await step();
  assert.equal(a.read(C,j.id).status,'cancelled');
  assert.equal(calls.length,0);
});

test('核对项目只查询当前已绑定聊天元数据，不发送消息，不改绑定也不保存原文',async t=>{
  const {a,w,api,calls,checks,step}=setup(t);
  assert.throws(()=>a.inspect(C),/unbound/);
  const looked=[];
  api.metadata=async target=>{looked.push(target);return {conversationId:target,projectId:'some-id',projectName:'不留存'};};
  const key=w.inspect(S);
  assert.throws(()=>w.inspection(D,key),/unknown-check/);
  assert.throws(()=>a.inspection(S,key),/unknown-check/);
  await step();
  const report=w.inspection(S,key);
  assert.equal(report.state,'available');assert.ok(report.projectIdAvailable);
  assert.ok(!JSON.stringify(report).includes('不留存'));
  assert.equal(checks(),0);assert.deepEqual(calls,[]);assert.deepEqual(looked,[A]);
  api.metadata=async()=>null;
  const unknown=w.inspect(S);await step();
  assert.equal(w.inspection(S,unknown).state,'not-reported');
  api.metadata=async()=>({conversationId:F});
  const bad=w.inspect(S);await step();
  assert.equal(w.inspection(S,bad).state,'wrong-thread');
  assert.equal(w.status(S).target,A);assert.deepEqual(calls,[]);
});

test('新建返回不明时只允许原线程明确指定已存在的 UUID 重新核验，未派发的补救取消后仍禁重复创建',async t=>{
  const {a,api,calls,step,reply}=setup(t);
  api.newAg=async()=>{throw Object.assign(Error('no id'),{code:'creation-unconfirmed'});};
  a.createProject(C,true,'验收');await step();
  assert.equal(a.status(C).binding,'unconfirmed');assert.equal(a.status(C).target,null);
  assert.throws(()=>a.createProject(C,true),/unconfirmed/);
  assert.throws(()=>a.bind(C,B,false),/approval/);
  assert.throws(()=>a.bind(C,A,true),/target-in-use/);
  const cancelled=a.bind(C,B,true);a.cancel(C,cancelled.id);
  assert.equal(a.status(C).binding,'unconfirmed');assert.equal(a.status(C).target,null);
  const fix=a.bind(C,B,true);await step();
  assert.equal(a.status(C).binding,'verifying');
  assert.equal(calls.length,1);assert.equal(calls[0].target,B);
  reply(B,fix);await step();assert.equal(a.status(C).binding,'bound');
  assert.equal(a.status(D).binding,'unbound');
});
test('首次核验前文件不可用、拒绝握手均不得锁死对应项目 ID',async t=>{
  const {a,api,step,reply,calls}=setup(t);
  a.location(C,'native','排班',true);
  api.metadata=async()=>({projectId:'incorrect'});
  const miss=a.bind(C,id(123),true);await step();
  assert.equal(a.read(C,miss.id).issue,'unavailable-inbox');
  assert.equal(a.status(C).placement.hasProjectId,false);
  const bad=a.bind(C,B,true);await step();
  reply(B,bad,'REJECT');await step();assert.equal(a.status(C).placement.hasProjectId,false);
  api.metadata=async()=>({projectId:'correct'});
  const x=a.bind(D,G,true);await step();assert.equal(calls.at(-1).target,G);
  reply(G,x);await step();
  assert.equal(a.status(D).projectCheck,'metadata');assert.equal(a.status(D).placement.hasProjectId,true);
});

test('另一线程改了位置，旧确认不得偷偷按新规则配对，即使位置改回也需重新确认',t=>{
  const {a,b}=setup(t);
  a.location(C,'native','排班',true);
  const current=a.status(C);
  b.location(D,'agentlink',null,true);
  assert.notEqual(current.threadKey,a.status(C).threadKey);
  assert.throws(()=>a.bind(C,B,true,current.threadKey),/location-changed/);
  b.location(D,'native','排班',true);
  assert.throws(()=>a.bind(C,B,true,current.threadKey),/location-changed/);
  assert.equal(a.status(C).binding,'unbound');
});
test('没有任务历史的 2.2 手动目标只允许在本项目经本人明确确认后重新配对',async t=>{
  const {a,w,step,reply}=setup(t,'empty');
  assert.equal(a.status(C).binding,'unbound');
  assert.equal(a.projects(C).find(x=>x.target===B).state,'needs-confirmation');
  assert.throws(()=>w.bind(E,B,true),/target-in-use/);
  assert.throws(()=>a.bind(C,B,false),/approval/);
  const j=a.bind(C,B,true);
  assert.throws(()=>a.bind(D,B,true),/target-in-use/);
  await step();reply(B,j);await step();
  assert.equal(a.status(C).binding,'bound');
  assert.equal(a.projects(C).filter(x=>x.target===B).length,1);
});
test('异步消息收信后额度检查跨过截止时间，不再留下发送中标记，不唤醒',async t=>{
  const {w,notices,step,advance,api,cfg}=setup(t);
  const j=w.submit(S,'问题',true);await step();
  advance(599000);
  fs.writeFileSync(path.join(cfg.root,'replies',j.id+'.txt'),A+'\n收到');
  const before=api.quota;
  api.quota=async()=>{advance(2000);return before();};
  await step();
  assert.equal(w.read(S,j.id).notify,'suppressed');
  assert.deepEqual(notices,[]);
});

function cliFor(cfg,other){
  const invoke=require('node:util').promisify(require('node:child_process').execFile);
  const client=path.join(cfg.root,'client.cjs');
  for(const f of ['use-policy','client','store','board','library','study','delivery','routing','assignment','receipt','quota','discussion','x-news','project','monitor'])fs.copyFileSync(path.join(__dirname,f+'.cjs'),path.join(cfg.root,f+'.cjs'));
  fs.writeFileSync(path.join(cfg.root,'pair.json'),JSON.stringify(cfg));
  return async(source,...args)=>JSON.parse((await invoke(process.execPath,['--no-warnings',client,...args],
    {cwd:other,env:{...process.env,CODEX_THREAD_ID:source},windowsHide:true,timeout:10000})).stdout);
}
test('两个独立 CLI 进程在同一项目并发咨询、乱序回件，异步通知和读取各回原线程',{timeout:18000},async t=>{
  const {a,step:exercise,api,cfg,other,reply,notices,calls}=setup(t,false,true);
  const run=cliFor(cfg,other);
  const [u,v]=await Promise.all([run(C,'status'),run(D,'status')]);
  assert.ok(u.online&&v.online);assert.notEqual(u.threadKey,v.threadKey);
  const [x,y]=await Promise.all([run(C,'create','--approved',u.threadKey,'部署'),run(D,'create','--approved',v.threadKey,'更新')]);
  function write(j,body){
    const entry=calls.find(c=>c.text.includes(j.id+'.txt'));
    assert.ok(entry);reply(entry.target,j,body);return entry.target;
  }
  api.newAg=async(text,title)=>{
    const target=title.endsWith('部署')?B:F;calls.push({text,title,target});return target;
  };
  await exercise();assert.equal(write(y),F);assert.equal(write(x),B);await exercise();
  const timer=setInterval(exercise,50);
  let j,k;
  try{[j,k]=await Promise.all([run(C,'send','部署问题'),run(D,'send','更新问题')]);}
  finally{clearInterval(timer);}
  assert.equal(j.status,'sent');assert.equal(k.status,'sent');
  assert.equal(write(k,'更新答复'),F);await exercise();
  await assert.rejects(run(C,'collect',k.id));
  assert.equal((await run(D,'collect',k.id)).body,'更新答复');
  assert.equal(write(j,'部署答复'),B);await exercise();
  assert.equal((await run(C,'collect',j.id)).body,'部署答复');
  assert.deepEqual(notices,[[D,k.id],[C,j.id]]);
  assert.equal(a.projects(C).filter(r=>r.sameProject).length,2);
});

test('旧共用聊天拆分后从 CLI 选择对应项目，未报告项目编号时仍需两条独立授权及回执',{timeout:18000},async t=>{
  const {step,api,cfg,other,reply,calls}=setup(t,true,true);
  const run=cliFor(cfg,other);
  const [old,old2]=await Promise.all([run(C,'status'),run(D,'status')]);
  assert.ok(old.sharedHistory&&old2.sharedHistory);
  assert.equal(old.binding,'unbound');assert.equal(old2.binding,'unbound');
  const name="排班工具 · A 'B' 50%";
  const encoded='uri:'+encodeURIComponent(name).replace(/'/g,'%27');
  assert.equal((await run(C,'location','--approved',old.projectKey,'native',encoded)).name,name);
  const refused=async(p,code)=>assert.rejects(p,e=>JSON.parse(e.stderr).error===code);
  await refused(run(D,'bind','--approved',old2.threadKey,G),'thread-approval-required');
  const [u,v]=await Promise.all([run(C,'status'),run(D,'status')]);
  assert.deepEqual(v.placement,{mode:'native',name,hasProjectId:false});
  await refused(run(C,'bind','--approved',u.threadKey,B),'target-in-use');
  await refused(run(D,'create','--approved',v.threadKey),'native-project-required');
  await refused(run(D,'bind','--approved',u.threadKey,G),'thread-approval-required');
  assert.deepEqual(calls,[]);
  api.metadata=async target=>({conversationId:target,projectId:null});
  const x=await run(C,'bind','--approved',u.threadKey,F);
  assert.equal((await run(D,'status')).binding,'unbound');
  const y=await run(D,'bind','--approved',v.threadKey,G);
  await step();
  assert.deepEqual(calls.map(c=>[c.op,c.target]),[['send',F],['send',G]]);
  for(const c of calls)assert.ok(!c.text.includes('旧记录'));
  reply(G,y);await step();
  assert.equal((await run(C,'status')).binding,'verifying');
  assert.equal((await run(D,'status')).projectCheck,'user-confirmed');
  reply(F,x);await step();
  assert.equal((await run(C,'status')).projectCheck,'user-confirmed');
  const map=(await run(C,'projects')).filter(row=>row.sameProject);
  assert.equal(map.length,3);
  assert.equal(map.find(r=>r.current).target,F);
  assert.equal(map.find(r=>r.source===D).target,G);
  assert.equal(map.find(r=>r.state==='history').target,B);
});
test('配对预览只读。新项目接入测试优先对应项目，咨询可选桌面，旧配对换绑需同意',async t=>{
  const {a,step,reply,calls}=setup(t);
  const label=encodeURIComponent('花园排班表与周末活动');
  const p=a.pairPlan(C,'test',label);
  assert.equal(p.action,'create-project-and-chat');assert.ok(p.confirmationRequired);
  assert.equal(p.title,'排班工具 · 花园排班表与周末活动');
  assert.equal(a.pairPlan(C,'discuss',label).action,'choose-location');
  assert.equal(a.status(C).jobs.length,0);assert.deepEqual(calls,[]);
  const j=a.createProject(C,true,label,p.threadKey);await step();
  assert.equal(a.pairPlan(C,'discuss').action,'check-pending');
  assert.equal(calls[0].title,p.title);
  reply(B,j);await step();
  assert.equal(a.pairPlan(C,'discuss').action,'use-current');
  assert.equal(a.pairPlan(C,'test').confirmationRequired,true);
  assert.equal(a.pairPlan(C,'test').keepsExisting,true);
  assert.equal(a.pairPlan(D,'discuss').action,'new-agentlink-chat');
  assert.equal(a.pairPlan(D,'test').action,'create-project-and-chat');
  assert.throws(()=>a.pairPlan(C,'free'),/invalid-purpose/);
  assert.equal(calls.length,1);
});
test('中文本地别名仅本人当前已确认配对可写，显示与原申请名、远端和标识分离',async t=>{
  const {a,b,step,reply,calls,cfg,now,other}=setup(t);
  const j=a.createProject(C,true,'原名');await step();reply(B,j);await step();
  const key=a.status(C).threadKey,rename=(src,target,name,ok=true,k=key)=>a.setAlias(src,target,name,ok,k);
  assert.throws(()=>rename(C,B,'xx',false),/approval/);
  assert.throws(()=>rename(C,F,'xx'),/wrong-thread/);
  assert.throws(()=>rename(D,B,'xx'),/thread-approval/);
  assert.throws(()=>rename(C,B,'换行\n名字'),/invalid-title/);
  const title='排班工具 · 花园排班表与周末活动';
  const next=rename(C,B,encodeURIComponent('花园排班表与周末活动'));
  assert.equal(next.displayTitle,title);assert.equal(next.titleStatus,'alias');
  const row=b.projects(D).find(x=>x.target===B);
  assert.equal(row.requestedTitle,'排班工具 · 原名');
  assert.equal(row.displayTitle,title);assert.equal(a.status(C).target,B);
  const reopened=openStore(cfg,now,other);
  try{assert.equal(reopened.pairPlan(C,'discuss').title,title);}finally{reopened.close();}
  assert.equal(calls.length,1);
});
test('首次绑定在元数据核验后、外发前被额度拦截时释放预约，允许下次重新确认',async t=>{
  for(const op of ['native','new']){
    const {a,w,api,now,advance}=setup(t);
    if(op==='native')a.location(C,'native','排班',true);
    const start=()=>op==='native'?a.bind(C,B,true):a.createProject(C,true);
    a.meter.record(await api.quota());
    const x=start(),j=w.claim(x.id);assert.ok(j);
    if(op==='native')assert.equal(w.checkNative(j,await api.metadata(B)),true);
    advance(1);a.meter.record({google:{at:now(),gemini:{'5h':{fraction:.03,reset:null},weekly:{fraction:.77,reset:null}}}});
    assert.equal(w.beforeSend(j),false);assert.equal(a.read(C,x.id).status,'blocked');
    assert.equal(a.status(C).binding,'unbound');assert.equal(a.status(C).target,null);
    advance(1);a.meter.record(await api.quota());assert.equal(start().status,'pending');
  }
});
