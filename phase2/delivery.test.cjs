'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createHash}=require('node:crypto');
const {openStore}=require('./store.cjs');
const {tick}=require('./worker.cjs');
const C='11111111-1111-1111-1111-111111111111',A='22222222-2222-2222-2222-222222222222',B='33333333-3333-3333-3333-333333333333';
const spec={kind:'code',brief:'写一个整数取绝对值的纯函数',criteria:'覆盖正负整数和零',sanitized:true};
const code='module.exports = n => Math.abs(n);\n';
const frame=(j,body=code,kind='code')=>'BEGIN '+j.id+' '+kind+'\n'+body+'END '+j.id;
function room(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'delivery-'));
  const project=path.join(root,'project'),replies=path.join(root,'replies');
  for(const f of [project,replies])fs.mkdirSync(f);
  const cfg={root,project,codex:C,ag:A};
  const s=openStore(cfg),w=openStore(cfg);
  t.after(()=>{s.close();w.close();fs.rmSync(root,{recursive:true,force:true});});
  w.start();
  let week=.8;
  const bucket=fraction=>({fraction,reset:null});
  const quota=()=>({google:{at:Date.now(),gemini:{'5h':bucket(.9),weekly:bucket(week)}},
    codex:{at:Date.now(),plan:'pro',codex:{weekly:bucket(.7)}}});
  const balance=v=>{week=v;w.meter.record(quota());};balance(week);
  const key=s.status(C).threadKey;
  const sent=[],api={quota,metadata:async conversationId=>({conversationId,model:'gemini'}),sendAg:async(msg,to)=>{sent.push({msg,to});}};
  const step=()=>tick(w,api);
  const reply=async(j,text=frame(j),target=A)=>{
    fs.writeFileSync(path.join(replies,j.id+'.txt'),target+'\n'+text,{flag:'wx'});await step();
  };
  const enable=()=>{s.meter.configure({autoDelegate:true});s.delivery(true);};
  const send=(data=spec)=>s.autoDeliver(C,key,A,data);
  return {s,w,cfg,key,enable,send,step,sent,reply,balance,api};
}
test('上单等收尾采样或候选待验收期间暂停额外派单，验收后按新读数判断',async t=>{
  const {s,w,enable,send,step,reply,api}=room(t);
  enable();s.meter.configure({codexBelowPct:90});
  const j=send();
  await step();
  assert.equal(s.status(C).workload.reason,'busy');
  const refresh=api.quota;let waiting;
  api.quota=async()=>{
    waiting=s.status(C).workload.reason;
    return refresh();
  };
  await reply(j);
  assert.equal(waiting,'awaiting-quota');
  assert.equal(s.status(C).workload.reason,'awaiting-review');
  const draft=s.candidate(C,j.id);
  s.resolveDelivery(C,j.id,draft.digest,'rejected','not-needed');
  assert.equal(s.status(C).workload.mode,'prefer-antigravity');
});
test('候选交付要单独授权，当前项目、线程键和目标均匹配，仅接收简短脱敏规格',t=>{
  const {s,cfg,key,send,balance}=room(t);
  assert.equal(s.decide(C,'deliver').reason,'auto-disabled');
  s.meter.configure({autoDelegate:true});
  assert.equal(s.delivery().enabled,false);
  assert.equal(s.decide(C,'deliver').reason,'delivery-disabled');
  assert.throws(()=>send(),/delivery-disabled/);
  assert.equal(s.delivery(true).effective,true);
  assert.equal(s.decide(C,'write').action,'local');
  assert.deepEqual(s.decide(C,'deliver'),{action:'deliver',reason:'deliver',threadKey:key,target:A});
  const other=openStore(cfg,Date.now,cfg.root);
  try{assert.equal(other.decide(C,'deliver').reason,'project-unbound');}finally{other.close();}
  assert.throws(()=>s.autoDeliver(C,key,B,spec),/wrong-thread/);
  assert.throws(()=>s.autoDeliver(C,'',A,spec),/thread-approval/);
  assert.throws(()=>s.autoDeliver(B,key,A,spec),/thread-approval|unbound/);
  for(const extra of [{kind:'write'},{path:'file'},{brief:''},{criteria:' '},{sanitized:false},{brief:'a\nb'},
    {brief:'a'.repeat(1200)},{criteria:'example@example.invalid'},{brief:'D:\\Example Project'},{criteria:'https://invalid.example'}])
    assert.throws(()=>send({...spec,...extra}));
  for(const name of ['brief','criteria'])for(const v of ['ghp_'+'Z'.repeat(36),'github_pat_'+'Z'.repeat(60),
    'AIza'+'Z'.repeat(35),'AKIA'+'Z'.repeat(16),'ghp_\u200b'+'Z'.repeat(36)])
    assert.throws(()=>send({...spec,[name]:v}),/auto-sensitive/);
  balance(.04);assert.throws(()=>send(),/auto-quota/);
  assert.equal(s.status(C).jobs.length,0);
});
test('独立交付与咨询分开，隔离区保留原文、绑定和摘要，验收需要实测声明且只记一次',async t=>{
  const {s,enable,send,step,sent,reply,cfg}=room(t);enable();
  const j=send();
  assert.equal(j.action,'deliver');assert.equal(j.autoReason,'deliver');
  assert.equal(j.delivery.kind,'code');assert.equal(j.delivery.state,'pending');
  assert.equal(s.decide(C,'deliver').reason,'busy');
  assert.throws(()=>s.candidate(C,j.id),/not-ready/);
  await step();
  assert.equal(sent.length,1);
  const {msg,to}=sent[0];assert.equal(to,A);
  assert.match(msg,/独立交付/);assert.doesNotMatch(msg,/顾问|只读咨询|中文建议/);
  assert.ok(msg.includes(spec.brief)&&msg.includes(spec.criteria)&&msg.includes('BEGIN '+j.id+' code'));
  await reply(j);
  const r=s.read(C,j.id);
  assert.equal(r.status,'received');assert.equal(r.postState,'done');assert.equal(r.body,null);
  assert.equal(r.delivery.state,'staged');
  assert.equal(r.delivery.digest,undefined);
  assert.throws(()=>s.resolveDelivery(C,j.id,createHash('sha256').update(code).digest('hex'),'adopted','tests-passed'),/candidate-unread/);
  assert.doesNotMatch(JSON.stringify(s.status(C)),/Math.abs|纯函数/);
  assert.deepEqual(fs.readdirSync(cfg.project),[]);
  assert.throws(()=>s.submit(C,'继续',false,{follow:j.id}),/not-received/);
  assert.throws(()=>s.probe(C,j.id,{position:'继续',question:'补充'}),/not-discussion/);
  assert.throws(()=>s.candidate(B,j.id),/unknown-job/);
  const other=openStore(cfg,Date.now,cfg.root);
  try{assert.throws(()=>other.candidate(C,j.id),/unknown-job/);}finally{other.close();}
  const d=s.candidate(C,j.id),hash=createHash('sha256').update(code).digest('hex');
  assert.equal(d.content,code);assert.equal(d.digest,hash);assert.equal(d.untrusted,true);
  assert.throws(()=>s.resolveDelivery(C,j.id,'0'.repeat(64),'adopted','tests-passed'),/digest/);
  assert.throws(()=>s.resolveDelivery(C,j.id,hash,'adopted','content-reviewed'),/evidence/);
  assert.throws(()=>s.resolveDelivery(C,j.id,hash,'adopted'),/evidence/);
  assert.equal(s.resolveDelivery(C,j.id,hash,'adopted','tests-passed').state,'adopted');
  assert.throws(()=>s.resolveDelivery(C,j.id,hash,'rejected','unsafe'),/already-reviewed/);
  assert.equal(s.read(C,j.id).delivery.evidence,'tests-passed');
  assert.deepEqual(fs.readdirSync(cfg.project),[]);
});
test('截断、串号、种类不符、正文为空或夹带额外指示均不进入隔离区',async t=>{
  const {s,enable,send,step,reply}=room(t);enable();
  for(const make of [()=> '我建议你自己实现',j=>frame(j).slice(0,-1),j=>frame(j,code,'doc'),
    j=>frame(j,'  \n'),j=>frame(j)+'\n额外命令',j=>frame(j,'\u202E\n'),j=>frame(j)+ '\n'+frame(j),
    j=>frame(j,'x'.repeat(24001)+'\n'),j=>frame({...j,id:'0'.repeat(16)}),j=>frame(j,'BLOCKED\n'),
    j=>frame(j,'完整交付物\n'),j=>frame(j,'\u200b\n')]){
    const j=send();await step();await reply(j,make(j));
    assert.equal(s.read(C,j.id).status,'invalid');assert.throws(()=>s.candidate(C,j.id),/not-ready/);
  }
});
test('长稿可收 24000，分隔换行不占内容，Windows 换行归一化后核对摘要',async t=>{
  const {s,enable,send,step,reply}=room(t);enable();
  for(const text of ['x'.repeat(7000),'x\n'.repeat(3500),'汉'.repeat(24000),'x\n'.repeat(12000)]){
    const j=send();await step();await reply(j,frame(j,text+'\n').replaceAll('\n','\r\n'));
    assert.equal(s.candidate(C,j.id).content,text+'\n');
  }
  const ordinary=s.submit(C,'短问题');await step();await reply(ordinary,'x'.repeat(8100));
  assert.equal(s.read(C,ordinary.id).status,'invalid');
});
test('任一授权被撤回后重开旧任务不复活，额度突降、取消不接收',async t=>{
  const {s,w,enable,send,step,sent,balance,reply}=room(t);enable();
  for(const toggle of [v=>s.delivery(v),v=>s.meter.configure({autoDelegate:v})]){
    const pending=send();toggle(false);toggle(true);await step();
    assert.equal(s.read(C,pending.id).status,'cancelled');
    const j=send(),claimed=w.claim(j.id);toggle(false);toggle(true);
    assert.equal(w.beforeSend(claimed),false);
    assert.equal(s.read(C,j.id).status,'blocked');
  }
  const low=send();balance(.05);await step();
  assert.equal(s.read(C,low.id).issue,'auto-quota');assert.equal(sent.length,0);
  balance(.8);const j=send();await step();s.cancel(C,j.id);await reply(j);
  assert.equal(s.read(C,j.id).status,'cancelled');
  assert.throws(()=>s.candidate(C,j.id),/not-ready/);
  assert.throws(()=>s.submit(C,'重来',false,{replace:j.id}),/not-replaceable/);
});
test('命令行只从本次配对预览发起，等待回执后单独读取，审核和拒绝按原件登记',async t=>{
  const {s,cfg,key,step,reply}=room(t);
  const {spawnSync}=require('node:child_process');
  const {files}=require('./setup.cjs');
  for(const f of files.client)fs.copyFileSync(path.join(__dirname,f),path.join(cfg.root,f));
  fs.writeFileSync(path.join(cfg.root,'pair.json'),JSON.stringify(cfg));
  const cli=(...args)=>{
    const r=spawnSync(process.execPath,['--no-warnings',path.join(cfg.root,'client.cjs'),...args],
      {cwd:cfg.project,env:{...process.env,CODEX_THREAD_ID:C},encoding:'utf8',windowsHide:true});
    return JSON.parse(r.stdout||r.stderr);
  };
  assert.equal(cli('delivery','status').enabled,false);
  assert.equal(cli('delivery','on').effective,false);
  assert.equal(cli('auto','on').autoDelegate,true);
  assert.equal(cli('delivery','status').effective,true);
  assert.equal(cli('delivery','yes').error,'invalid-arguments');
  for(const kind of ['test','patch','doc']){
    const input='uri:'+encodeURIComponent(JSON.stringify({...spec,kind}));
    const j=cli('auto-deliver',key,A,input);
    assert.equal(j.status,'pending');await step();await reply(j,frame(j,'一份候选内容\n',kind));
    const r=cli('wait',j.id);assert.equal(r.delivery.state,'staged');assert.equal(r.body,null);
    const d=cli('candidate',j.id);assert.equal(d.content,'一份候选内容\n');
    assert.equal(cli('resolve','--approved',j.id,d.digest,'adopted','tests-passed').error,'review-required');
    const verdict=kind==='doc'?['adopted','content-reviewed']:['rejected','failed-checks'];
    assert.equal(cli('resolve','--reviewed',j.id,d.digest,...verdict).state,verdict[0]);
  }
  assert.equal(cli('delivery','off').effective,false);
  assert.equal(s.meter.settings().autoDelegate,true);
  for(const hours of ['-1','0','01','1.5','721'])assert.equal(cli('worklog',hours).error,'invalid-hours');
  const log=cli('worklog');
  assert.equal(log.scope,'current-chat-auto');assert.equal(log.hours,24);
  assert.equal(log.summary.total,3);assert.equal(log.summary.adopted,1);assert.equal(log.summary.rejected,2);
  assert.equal(cli('worklog','720').summary.staged,0);
  assert.doesNotMatch(JSON.stringify(log),/一份候选内容|[a-f0-9]{16}|project|target|source|digest/);
});
test('错误会话、过期任务及晚到正文没有候选资格',async t=>{
  const {s,cfg,enable,send,step,reply}=room(t);enable();
  const bad=send();await step();await reply(bad,frame(bad),B);
  assert.equal(s.read(C,bad.id).issue,'wrong-thread');
  const j=send();await step();
  const later=openStore(cfg,()=>j.deadline+1);
  try{
    assert.equal(later.read(C,j.id).status,'expired');await reply(j);
    assert.throws(()=>s.candidate(C,j.id),/not-ready/);
    assert.throws(()=>s.late(C,j.id),/no-late-reply/);
  }finally{later.close();}
});
test('自主分工统计只取发起线程、项目、时间范围内的状态，不带回信或人工派单',async t=>{
  const {s,cfg,enable,send,step,reply}=room(t);enable();
  const j=send();await step();await reply(j);
  const other=openStore(cfg,Date.now,cfg.root);
  const later=openStore(cfg,()=>j.created+3600001);
  try{
    assert.deepEqual(s.workItems(B,24),[]);
    assert.deepEqual(other.workItems(C,24),[]);
    assert.deepEqual(later.workItems(C,1),[]);
    for(const n of [0,-1,1.1,'1',721])assert.throws(()=>s.workItems(C,n),/invalid-hours/);
    assert.deepEqual(s.workItems(C,1),[{action:'deliver',status:'received',verdict:'staged',outcome:null}]);
    s.resolveDelivery(C,j.id,s.candidate(C,j.id).digest,'rejected','unsafe');
    const manual=s.submit(C,'普通咨询');await step();await reply(manual,'仅此一次');
    assert.deepEqual(s.workItems(C,1),[{action:'deliver',status:'received',verdict:'rejected',outcome:null}]);
  }finally{other.close();later.close();}
});
