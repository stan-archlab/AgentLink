'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {randomUUID}=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {openStore}=require('./store.cjs');
const {tick}=require('./worker.cjs');
const notes=[
  ['intent','requirement','intent.md','On ties keep every submitted row.'],
  ['oracle','acceptance','checks.md','Expected length is three.'],
  ['logic','code','reduce.js','const reduce = a => new Set(a);'],
  ['trial','evidence','observation.md','Trial returned two rows.']
];
const refs=notes.map(([key,,,quote])=>({key,line:1,quote}));
const ask={read:notes.map(([key])=>key+':1')};
const blind={finding:'集合会合并相等值，少一行。',alternative:'保留数组顺序并按序号稳定排序。',refs};
const verdict={...blind,verdict:'disagree',test:'检查相等值出现两次时输出总行数。',artifact:'对照三个输入，行数应保持为三。'};
function room(t,desktop=true){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'study-')),project=path.join(root,'p'),replies=path.join(root,'replies');
  fs.mkdirSync(replies);fs.mkdirSync(project);
  const C=randomUUID(),A=randomUUID(),cfg={root,project,codex:C,ag:A,home:root};
  let at=Date.now();
  const s=openStore(cfg,()=>at);
  let w=openStore(cfg,()=>at);
  const restart=()=>{w.close();w=openStore(cfg,()=>at);w.start();};
  t.after(()=>{s.close();w.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:4});});
  w.start();
  const bin=fraction=>({fraction,reset:at+9999999});
  let pct=.9;
  const quota=()=>({google:{at,gemini:{'5h':bin(pct),weekly:bin(.8)}},codex:{at,plan:'pro',codex:{weekly:bin(.85)}}});
  const update=v=>{at+=500;pct=v;w.meter.record(quota());};
  update(.9);
  s.meter.configure({autoDelegate:true});s.delivery(true);
  const {threadKey:key,projectKey:box}=s.status(C);
  for(const [,,file,body] of notes)fs.writeFileSync(path.join(project,file),body);
  const files=notes.map(([key,kind,path])=>({key,kind,path}));
  const grant=()=>{const p=s.scopePlan(C,{files,desktop});return s.scopeAllow(C,box,p.digest,true);};
  const spec={object:'ranking',role:'review',kind:'doc',sanitized:true,purpose:'检查排序需求和失败实证。',hypothesis:'主助手认为按分值去重完全正确。',digest:grant().digest};
  const start=(input=spec)=>s.studyStart(C,key,A,input);
  const messages=[];
  const transport={quota,sendAg:async(msg,target)=>{assert.equal(target,A);messages.push(msg);}};
  const step=()=>tick(w,transport);
  const reply=async(j,body,kind='doc')=>{
    fs.writeFileSync(path.join(replies,j.id+'.txt'),A+'\nBEGIN '+j.id+' '+kind+'\n'+JSON.stringify(body)+'\nEND '+j.id,{flag:'wx'});
    at+=500;await step();return s.read(C,j.id);
  };
  const next=id=>s.studyNext(C,id);
  return {s,get w(){return w;},restart,cfg,root,transport,project,C,A,key,box,spec,start,grant,messages,step,reply,next,update,advance:n=>{at+=n;}};
}
test('盲查由对方选原件，引用逐行核对，初判后才揭示假设，最后需主助手交叉验证',async t=>{
  const {s,C,project,key,box,A,start,step,reply,next,spec,messages,root}=room(t);
  const main=s.work(C,'claim',{object:'ranking',stage:'testing',note:'共享进度甲',share:true,result:'failed',evidence:'trial'});
  const unrelated=s.work(randomUUID(),'claim',{object:'other',note:'此项没有许可'});
  fs.writeFileSync(path.join(project,'other.md'),'unapproved');
  const j=start();assert.equal(j.study.phase,'catalog');
  assert.equal(s.work(C,'list').active.length,3);
  await step();
  const first=messages[0];
  for(const [name,kind,,line]of notes){assert.ok(first.includes(name)&&first.includes(kind));assert.ok(!first.includes(line));}
  for(const v of [C,A,key,box,root,spec.hypothesis,'other.md','unapproved','此项没有许可',project])assert.ok(!first.includes(v),v);
  assert.doesNotMatch(first,/共享进度甲/);assert.ok(first.includes(main.owner));
  const request=await reply(j,ask);
  assert.equal(request.study.state,'ready');
  assert.throws(()=>s.candidate(C,j.id),/candidate/);
  const read=next(j.id);assert.throws(()=>next(j.id),/study-stale/);
  await step();assert.equal(messages.length,2);
  for(const r of refs)assert.ok(messages[1].includes(r.quote));
  assert.ok(!messages[1].includes(spec.hypothesis));
  const opinion=await reply(read,blind);assert.equal(opinion.study.state,'ready');
  const final=next(read.id);await step();
  assert.ok(messages[2].includes(spec.hypothesis));assert.match(messages[2],/共享进度甲/);
  const response=await reply(final,verdict);
  assert.equal(response.status,'received');assert.equal(response.postState,'done');
  assert.equal(response.body,null);assert.equal(response.study.state,'staged');
  const report=s.studyReport(C,j.id);assert.equal(report.head,final.id);assert.equal(report.initial.finding,blind.finding);
  assert.equal(report.rounds.length,3);assert.equal(report.final.verdict,'disagree');
  assert.equal(report.final.refs.length,4);
  assert.throws(()=>s.studyReport(randomUUID(),j.id),/unknown-job/);
  assert.throws(()=>next(final.id),/study-closed/);
  const candidate=s.candidate(C,final.id);
  assert.equal(JSON.parse(candidate.content).artifact,verdict.artifact);
  const resolve=()=>s.resolveDelivery(C,final.id,candidate.digest,'adopted','content-reviewed');
  assert.throws(resolve,/study-check-required/);
  assert.throws(()=>s.studyCheck(C,final.id,candidate.digest,{outcome:'agree',note:'需检查',refs:refs.slice(1)}),/citation/);
  s.studyCheck(C,final.id,candidate.digest,{outcome:'agree',note:'已比对三行与实测两行，保留相同值。',refs});
  resolve();
  assert.deepEqual(s.work(C,'list').active.map(x=>x.id),[main.id,unrelated.id]);
  assert.equal(s.studyReport(C,j.id).state,'adopted');
  assert.equal(s.workItems(C,24).length,1);
});
test('普通交付不附资料，无法借讨论或假冒身份扩大范围，禁用与低额仍拦截',async t=>{
  const {s,C,A,key,spec,start,update,step,messages,box}=room(t);
  assert.throws(()=>start({...spec,digest:'0'.repeat(64)}),/scope/);
  assert.throws(()=>start({...spec,files:['other.md']}),/invalid/);
  assert.throws(()=>s.studyStart(C,key,randomUUID(),spec),/wrong-thread/);
  s.delivery(false);assert.throws(()=>start(),/delivery-disabled/);
  s.delivery(true);s.meter.configure({autoDelegate:false});assert.throws(()=>start(),/auto-disabled/);
  s.meter.configure({autoDelegate:true,maxRounds:2});assert.throws(()=>start(),/round-limit/);
  s.meter.configure({maxRounds:null});update(.02);assert.throws(()=>start(),/antigravity-paused/);update(.9);
  s.autoDeliver(C,key,A,{kind:'doc',brief:'写排序示例。',criteria:'给一例。',sanitized:true});
  await step();assert.equal(messages.length,1);
  assert.doesNotMatch(messages[0],/intent|requirement|observation|提交原件/);
  s.scopeRevoke(C,box,true);assert.equal(s.status(C).jobs[0].status,'sent');
});
test('桌面与命令行传输须在授权范围内，主领冲突不派发',t=>{
  const {s,C,start,spec}=room(t,false);
  assert.throws(()=>start(),/scope-transport/);
  const other=room(t);other.s.work(other.C,'claim',{object:'ranking'});
  assert.throws(()=>other.start({...other.spec,role:'primary'}),/work-conflict/);
  assert.equal(other.s.status(other.C).jobs.length,0);
});
test('跨范围读取、请求路径及伪造引文止步本轮，取消、过期和接收失败释放工作',async t=>{
  for(const bad of [{read:['../other:1']},{read:['other:1']},{read:['intent:2']},{read:['intent:1','intent:1']},{read:['intent:1'],command:'run'},blind]){
    const {s,C,start,step,reply,messages}=room(t);
    const j=start();await step();const v=await reply(j,bad);
    assert.equal(v.status,'invalid');assert.equal(messages.length,1);
    assert.equal(s.work(C,'list').active.length,0);
  }
  for(const bad of [{...blind,refs:refs.map((x,i)=>i?x:{...x,quote:'not there'})},{...blind,refs:refs.slice(0,3)},{read:['trial:1']} ]){
    const {s,C,start,step,reply,next}=room(t);const j=start();await step();await reply(j,ask);
    const read=next(j.id);await step();assert.equal((await reply(read,bad)).status,'invalid');
    assert.equal(s.work(C,'list').active.length,0);
  }
});
test('只给出自选页，读过的子集不能作为全部依据，不允许后台夹带另一个来源',async t=>{
  const {s,C,step,reply,next,start,messages}=room(t);
  const j=start();await step();await reply(j,{read:['logic:1']});
  const a=next(j.id);await step();
  assert.ok(messages[1].includes(notes[2][3]));
  assert.ok(!messages[1].includes(notes[0][3]));
  const b=await reply(a,blind);assert.equal(b.status,'invalid');assert.match(b.issue,/citation/);
  assert.equal(s.work(C,'list').active.length,0);
});
test('撤销或更改授权、旧任务跨过配对变更、换内容、关开开关、取消和超时都不续发',async t=>{
  for(const how of ['revoke','grant','target','edited','policy','auto','cancel','timeout']){
    const {s,C,box,root,start,step,reply,next,messages,grant,project,advance}=room(t);
    const job=start();await step();await reply(job,ask);
    if(how==='revoke')s.scopeRevoke(C,box,true);
    if(how==='grant')grant();
    if(how==='target'){const db=new DatabaseSync(path.join(root,'agentlink.sqlite'));db.prepare('UPDATE thread_routes SET target=? WHERE source=?').run(randomUUID(),C);db.close();}
    if(how==='edited')fs.writeFileSync(path.join(project,'intent.md'),'substitution');
    if(how==='policy'){s.delivery(false);s.delivery(true);}
    if(how==='auto'){s.meter.configure({autoDelegate:false});s.meter.configure({autoDelegate:true});}
    if(how==='cancel')s.studyStop(C,job.id);
    if(how==='timeout')advance(601000);
    assert.throws(()=>next(job.id),undefined,how);
    await step();assert.equal(messages.length,1,how);
    assert.equal(s.work(C,'list').active.length,0,how);
  }
});
test('临发撤权不交出原文，取消已入队的任务不影响普通历史',t=>{
  const {s,C,w,start,box}=room(t);const j=start();
  const pending=w.claim(j.id);assert.ok(pending.study);
  s.scopeRevoke(C,box,true);assert.equal(w.beforeSend(pending),false);
  assert.equal(s.work(C,'list').active.length,0);
});

test('等待自主选页期间同对话保留，其他消息不能污染初判。停止后正常派单',async t=>{
  const {s,C,start,step,reply,spec}=room(t);
  const j=start();await step();await reply(j,ask);
  assert.equal(s.decide(C,'review').reason,'busy');
  assert.throws(()=>s.submit(C,'unrelated'),/busy/);
  assert.throws(()=>start({...spec,object:'else'}),/busy/);
  s.studyStop(C,j.id);assert.equal(s.submit(C,'restored').status,'pending');
});
test('初判前隔离主方诱导，完成后的已共享失败仍可追溯。临发撤回不泄露旧进度',async t=>{
  const {s,C,w,start,step,reply,next,spec,messages}=room(t);
  const old=s.work(C,'claim',{object:'ranking',note:spec.hypothesis,approach:'预先分组',evidence:'trial',share:true,result:'failed'});
  const ended=s.work(C,'done',{id:old.id,rev:old.rev});
  for(let n=0;n<17;n++)s.work(randomUUID(),'claim',{object:'else'+n,share:true,note:'无关话题'});
  const j=start({...spec,purpose:spec.hypothesis});await step();
  assert.ok(!messages[0].includes(spec.hypothesis));
  await reply(j,ask);const p=next(j.id);await step();
  assert.ok(!messages[1].includes(spec.hypothesis));await reply(p,blind);
  const z=next(p.id),packet=w.claim(z.id);
  const full=JSON.stringify(packet.study);
  assert.match(full,/预先分组/);assert.doesNotMatch(full,/无关话题/);
  s.work(C,'unshare',{id:old.id,rev:ended.rev});
  assert.equal(w.beforeSend(packet),false);
  assert.equal(messages.length,2);
});
test('交叉核对后合入源码可登记采纳，撤权后不能采纳，过期交付不重夺主领',async t=>{
  for(const mode of ['changed','revoked','expired','unresolved']){
    const {s,C,start,step,reply,next,project,advance,box,spec}=room(t);
    const j=start({...spec,role:'primary',kind:'patch'});await step();await reply(j,ask,'patch');
    const r=next(j.id);await step();await reply(r,blind,'patch');
    const v=next(r.id);await step();await reply(v,verdict,'patch');const d=s.candidate(C,v.id);
    const adopt=()=>s.resolveDelivery(C,v.id,d.digest,'adopted','tests-passed');
    if(mode==='unresolved'){
      s.resolveDelivery(C,v.id,d.digest,'rejected','not-needed');
      assert.equal(s.studyReport(C,j.id).decision,'unresolved');continue;
    }
    s.studyCheck(C,v.id,d.digest,{outcome:'agree',note:'独立核对实测差异',refs});
    if(mode==='changed'){
      fs.writeFileSync(path.join(project,'reduce.js'),'const reduce = a => a.slice();');
      assert.equal(adopt().state,'adopted');
    }else if(mode==='revoked'){
      s.scopeRevoke(C,box,true);assert.throws(adopt,/scope-revoked/);
    }else{
      advance(601000);assert.equal(s.work(C,'claim',{object:'ranking'}).ok,true);
      assert.throws(adopt,/work-closed/);assert.equal(s.work(C,'list').active.length,1);
    }
  }
});
test('交给反重力的主领必须是自己刚确认的同项工作，旧版本失效',t=>{
  const {s,C,start,spec}=room(t);
  const a=s.work(C,'claim',{object:'ranking',note:'仅在本地保留'});
  const takeover={id:a.id,rev:a.rev};
  assert.throws(()=>start({...spec,role:'primary',takeover,object:'unrelated'}),/work-conflict/);
  const j=start({...spec,role:'primary',takeover});
  const view=s.work(C,'list');
  assert.equal(view.active.length,1);assert.equal(view.active[0].agent,'antigravity');
  assert.equal(view.active[0].id,a.id);assert.equal(view.active[0].note,null);
  assert.throws(()=>s.work(C,'done',takeover),/work-stale|work-owner/);
  s.cancel(C,j.id);assert.equal(s.work(C,'list').active.length,0);
});

test('自主查找只返回获批原件内的页码和行号，自选后才取得该页原文',async t=>{
  const {s,C,project,grant,spec,start,step,reply,next,messages}=room(t);
  const lines=[...Array.from({length:64},(_,i)=>'// '+i+' '+('a b c d '.repeat(6))),'const stableSort = preserveRows(input);'];
  fs.writeFileSync(path.join(project,'reduce.js'),lines.join('\n'));
  const j=start({...spec,digest:grant().digest});await step();
  const v=await reply(j,{find:{key:'logic',text:'stableSort'}});
  assert.equal(v.study.state,'ready');
  const search=next(j.id);await step();assert.equal(search.study.phase,'index');
  assert.ok(!messages[1].includes(lines[64]));
  const hit=s.studyReport(C,j.id).matches.hits[0];
  assert.equal(hit.line,65);assert.notEqual(hit.page,'logic:1');assert.ok(messages[1].includes(hit.page));
  await reply(search,{read:[hit.page]});const p=next(search.id);await step();
  assert.ok(messages[2].includes(lines[64]));assert.ok(!messages[2].includes(lines[0]));
  const repeat=await reply(p,{find:{key:'logic',text:'stableSort'}});
  assert.equal(repeat.status,'invalid');
});
test('本项目其他原生会话只给出参与阶段，过滤异项目、题目、目标和实际会话号',async t=>{
  const {root,s,project,C,A,start,step,messages}=room(t);
  const uid=randomUUID(),session=randomUUID(),other=path.join(root,'elsewhere');
  const db=new DatabaseSync(path.join(root,'partners.sqlite'));
  db.exec('CREATE TABLE ds_jobs(project TEXT,source TEXT,session TEXT,created INTEGER,status TEXT,ended INTEGER,deadline INTEGER,question TEXT)');
  for(const d of [project,other])db.prepare('INSERT INTO ds_jobs VALUES(?,?,?,?,?,?,?,?)').run(process.platform==='win32'?d.toLowerCase():d,uid,session,Date.now()+700,d===project?'running':'failed',null,Date.now()+60000,'secret-message');
  db.close();
  const q=s.submit(C,'内部文字仅本机');s.cancel(C,q.id);
  const agents=s.work(C,'list').activity;
  assert.ok(agents.some(x=>x.agent==='deepseek'&&x.stage==='running'));
  assert.ok(agents.some(x=>x.agent==='antigravity'&&x.stage==='cancelled'));
  assert.equal(agents.filter(x=>x.agent==='deepseek').length,1);
  start();await step();
  assert.match(messages[0],/deepseek/);
  for(const privateValue of [other,project,uid,session,A,'secret-message','内部文字仅本机'])assert.ok(!messages[0].includes(privateValue));
});
test('主领已转交反重力时不能再用普通交接给不可签收的反重力身份',t=>{
  const {s,C,start}=room(t);start();
  const w=s.work(C,'claim',{object:'other'});
  const peer=s.work(C,'list').active.find(a=>a.agent==='antigravity');
  assert.throws(()=>s.work(C,'handoff',{id:w.id,rev:w.rev,to:peer.owner}),/work-offer/);
});

test('按当前批准范围共享，不得混入授权前历史。只读看板的来源也要与已有配对一致',async t=>{
  const {s,C,cfg,root,spec,grant,start,step,messages,advance}=room(t);
  const dir=path.join(root,'sibling');fs.mkdirSync(dir);
  const outside=openStore(cfg,Date.now,dir);
  try{
    assert.throws(()=>outside.work(C,'list'),/project-mismatch/);
    assert.throws(()=>outside.scopeRevoke(C,outside.status(C).projectKey,true),/project-unbound|project-mismatch/);
  }finally{outside.close();}
  const stale=s.submit(C,'旧咨询');s.cancel(C,stale.id);advance(30);
  const current=grant();start({...spec,digest:current.digest});await step();
  assert.ok(!messages[0].includes('antigravity.discussion.cancelled'));
});
test('范围关闭或工作有冲突时预检列出本项目负责人，不派单也不误判独立复查',t=>{
  const {s,C,box,spec}=room(t);
  const task=s.work(C,'claim',{object:'ranking'});
  const check=s.work(C,'check',{object:'ranking',role:'primary'});
  assert.equal(check.ok,false);assert.equal(check.conflict.owner,task.owner);
  assert.equal(s.work(C,'check',{object:'ranking',role:'review'}).ok,true);
  assert.equal(s.status(C).coordination.scope.digest,spec.digest);
  assert.equal(s.status(C).coordination.active,1);
  assert.equal(s.status(C).jobs.length,0);
  s.scopeRevoke(C,box,true);
  assert.equal(s.status(C).coordination.scope.enabled,false);
});

test('模拟原生 CLI 的独立项目和流式会话，全程保持同一目录与会话，不接工具或新会话',async t=>{
  const {s,C,A,project,root,transport,spec,step,next}=room(t,false);
  const pid=randomUUID(),config=path.join(root,'.gemini','config','projects');
  fs.mkdirSync(config,{recursive:true});
  fs.mkdirSync(path.join(root,'.gemini','antigravity-cli','brain',A),{recursive:true});
  const uri=require('node:url').pathToFileURL(project).href;
  fs.writeFileSync(path.join(config,pid+'.json'),JSON.stringify({id:pid,projectResources:{resources:[{folderUri:uri}]}}));
  const db=new DatabaseSync(path.join(root,'agentlink.sqlite'));
  db.prepare("UPDATE thread_routes SET place='cli',channel='cli',nativeId=? WHERE source=?").run(pid,C);db.close();
  const answers=[ask,blind,verdict],captured=[];
  transport.cli=async(j,text,begin,alive)=>{
    assert.equal(j.nativeId,pid);assert.equal(j.target,A);
    const child=new (require('node:events').EventEmitter)();
    child.stdout=new (require('node:stream').PassThrough)();
    child.stdin=new (require('node:stream').PassThrough)();
    child.kill=()=>{};
    child.stdin.on('data',buf=>captured.push(JSON.parse(String(buf)).message.content));
    const send=e=>child.stdout.write(JSON.stringify(e)+'\n');
    const result=require('./ag-cli.cjs').exchange(child,j,text,begin,alive,()=>{});
    send({event:'init',conversation_id:A,init:{cwd:j.project,project_id:pid,permission_mode:'request-review'}});
    send({event:'result',result:{status:'SUCCESS',conversation_id:A,response:'BEGIN '+j.id+' doc\n'+JSON.stringify(answers.shift())+'\nEND '+j.id}});
    child.stdout.end();child.emit('close',0);return await result;
  };
  let j=s.studyStart(C,s.status(C).threadKey,A,spec);
  for(let i=0;i<3;i++){
    await step();await step();
    const state=s.read(C,j.id);
    assert.equal(state.status,'received',state.issue);
    if(i<2)j=next(j.id);
  }
  assert.equal(captured.length,3);
  assert.ok(captured.every(msg=>!msg.includes(project)&&!msg.includes(A)));
  assert.ok(!captured[1].includes(spec.hypothesis)&&captured[2].includes(spec.hypothesis));
  assert.equal(s.candidate(C,j.id).artifact,verdict.artifact);
});
test('交接和签收不能将旧批准的工作对象带进新范围，下一任须主动分享',async t=>{
  const {s,C,grant,start,step,messages,spec}=room(t);
  const next=randomUUID(),a=s.work(C,'claim',{object:'oldbrief',share:true});
  const g=grant(),to=s.work(next,'list').me;
  const offer=s.work(C,'handoff',{id:a.id,rev:a.rev,to});
  assert.equal(offer.shareEpoch,a.shareEpoch);
  const accepted=s.work(next,'accept',{id:a.id,rev:offer.rev});
  assert.equal(accepted.share,false);
  assert.equal(s.work(next,'history',{id:a.id}).events[0].share,true);
  start({...spec,digest:g.digest});await step();
  assert.ok(!messages[0].includes('oldbrief'));
});
test('同一授权下签收也不能代替下一位分享其参与范围',async t=>{
  const {s,C,start,step,messages}=room(t),peer=randomUUID();
  const a=s.work(C,'claim',{object:'handovertext',share:true});
  const o=s.work(C,'handoff',{id:a.id,rev:a.rev,to:s.work(peer,'list').me});
  const b=s.work(peer,'accept',{id:o.id,rev:o.rev});
  assert.equal(b.share,false);
  start();await step();assert.doesNotMatch(messages[0],/handovertext/);
});
test('超长同一行分多页，不能猜出未查看分段的引文。末页可按符号定位并逐行核实',async t=>{
  for(const seenEnd of [false,true]){
    const {s,C,project,spec,grant,start,step,reply,next,messages}=room(t);
    const prefix='int check(int a) { return a + ',tail='finalMarker; }';
    const body=prefix+'1 + '.repeat(950)+tail;
    fs.writeFileSync(path.join(project,'reduce.js'),body);
    const auth=grant(),original=auth.files.find(f=>f.key==='logic');
    assert.ok(original.pages>=3);
    const j=start({...spec,digest:auth.digest});await step();
    await reply(j,{find:{key:'logic',text:'finalMarker'}});
    const index=next(j.id);await step();
    const page=s.studyReport(C,j.id).matches.hits[0].page;
    assert.equal(page,'logic:'+original.pages);
    await reply(index,{read:['intent:1','oracle:1','trial:1',seenEnd?page:'logic:1']});
    const read=next(index.id);await step();
    assert.equal(messages.at(-1).includes('finalMarker'),seenEnd);
    const r=await reply(read,{...blind,refs:refs.map(ref=>ref.key==='logic'?{...ref,quote:tail}:ref)});
    assert.equal(r.status,seenEnd?'received':'invalid');
  }
});
test('确认成文的新规范与既有原件在清单区分，按原始摘要给出内容，不混入发起方主张',async t=>{
  const {s,C,box,project,spec,start,step,reply,next,messages}=room(t);
  const files=notes.map(([key,kind,path],i)=>({key,kind,path,...(i<2?{origin:'ratified'}:{})}));
  const p=s.scopePlan(C,{files,desktop:true});
  assert.equal(p.enabled,false);
  const auth=s.scopeAllow(C,box,p.digest,true,true);
  const j=start({...spec,digest:auth.digest});await step();
  assert.match(messages[0],/"origin":"ratified"/);
  assert.ok(messages[0].includes(p.files[0].sha));
  await reply(j,ask);const r=next(j.id);await step();
  assert.ok(messages[1].includes(notes[0][3])&&!messages[1].includes(spec.hypothesis));
  fs.appendFileSync(path.join(project,notes[0][2]),' changed');
  assert.notEqual((await reply(r,blind)).study.state,'ready');
});
test('大型实现、独立成文规范、补丁和压成单行的数值失败记录可按需闭环，未选页不外发',async t=>{
  const {s,C,project,box,spec,step,reply,next,start,messages}=room(t);
  const key='runFinalPairCheck',cpp='/* GNU General Public License\n * See <'+['https:','','www.gnu.org','licenses',''].join('/')+'>.\n */\n'+
    '// unselectedMarker\n'+'for (int i=0; i < count; ++i) { add(i); }\n'.repeat(42500)+'bool '+key+'() { return false; }\n';
  const evidence=JSON.stringify({cases:Array.from({length:320},()=>({expected:2,actual:1})),failed:320,sha256:'d'.repeat(64)});
  const docs=[
    ['spec','requirement','criteria.md','Every pair should count twice.'],
    ['rules','acceptance','checks.md','A pair returns two.'],
    ['engine','code','engine.inc',cpp],
    ['change','attempt','trial.patch','--- a/engine.inc\n+++ b/engine.inc\n@@ -1 +1 @@\n-return 1;\n+return 2;\n'],
    ['observed','evidence','results.json',evidence]
  ];
  const files=docs.map(([key,kind,file,data],i)=>{
    fs.writeFileSync(path.join(project,file),data);
    return {key,kind,path:file,...(i<2?{origin:'ratified'}:{})};
  });
  const p=s.scopePlan(C,{files,desktop:true}),grant=s.scopeAllow(C,box,p.digest,true,true);
  const j=start({...spec,digest:grant.digest});await step();
  assert.ok(!messages[0].includes('unselectedMarker'));
  await reply(j,{find:{key:'engine',text:key}});
  const index=next(j.id);await step();
  const hit=s.studyReport(C,j.id).matches.hits[0];
  assert.equal(hit.line,42505);assert.equal(hit.page,'engine:'+p.files[2].pages);
  await reply(index,{read:['spec:1','rules:1',hit.page,'change:1','observed:'+p.files[4].pages]});
  const read=next(index.id);await step();
  assert.ok(messages.at(-1).includes(key));
  assert.ok(messages.at(-1).includes('d'.repeat(64)));
  assert.ok(!messages.at(-1).includes('unselectedMarker'));
  const refs=[['spec',1,'Every pair'],['rules',1,'returns two'],['engine',hit.line,key],['change',5,'+return 2;'],['observed',1,'"failed":320']]
    .map(([key,line,quote])=>({key,line,quote}));
  const v=await reply(read,{...blind,refs});
  assert.equal(v.study.state,'ready');
  const f=next(read.id);await step();const r=await reply(f,{...verdict,refs});
  assert.equal(r.study.state,'staged');
  assert.equal(s.studyReport(C,j.id).seen.length,5);
  assert.equal(messages.some(m=>m.includes('unselectedMarker')),false);
});
test('等待原生投递时同项目其他对话状态变化不误停，自身已撤回的分工仍拒发',t=>{
  const {s,w,C,project,root,start}=room(t);
  const actor=randomUUID(),session=randomUUID();
  const db=new DatabaseSync(path.join(root,'partners.sqlite'));
  try{
    db.exec('CREATE TABLE ds_jobs(project TEXT,source TEXT,session TEXT,status TEXT,created INTEGER,deadline INTEGER)');
    db.prepare('INSERT INTO ds_jobs VALUES(?,?,?,?,?,?)').run(process.platform==='win32'?project.toLowerCase():project,actor,session,'running',Date.now()+1000,Date.now()+10000);
    const j=start(),packet=w.claim(j.id);
    assert.ok(Object.keys(packet.study.board.activity).some(k=>k.includes('running')));
    db.exec("UPDATE ds_jobs SET status='received'");
    s.work(randomUUID(),'claim',{object:'unrelated',share:true});
    assert.equal(w.beforeSend(packet),true);
    s.studyStop(C,j.id);
    const row=s.work(C,'claim',{object:'ranking',share:true});
    const two=start(),send=w.claim(two.id);
    s.work(C,'unshare',{id:row.id,rev:row.rev});
    assert.equal(w.beforeSend(send),false);
  }finally{db.close();}
});
test('末轮取额失败时只隔离本次查证，不能提取、复核或登记采纳',async t=>{
  for(const state of ['unknown','missed']){
    const {s,C,root,start,step,reply,next}=room(t);
    const j=start();await step();await reply(j,ask);
    const r=next(j.id);await step();await reply(r,blind);
    const f=next(r.id);await step();await reply(f,verdict);
    const db=new DatabaseSync(path.join(root,'agentlink.sqlite'));
    const row=db.prepare('SELECT digest FROM deliveries WHERE job=?').get(f.id);
    db.prepare('UPDATE jobs SET postState=? WHERE id=?').run(state,f.id);db.close();
    assert.throws(()=>s.candidate(C,f.id),/study-unverified/);
    assert.throws(()=>s.studyCheck(C,f.id,row.digest,{outcome:'agree',note:'已确认',refs}),/study-unverified|study-closed/);
    const report=s.studyReport(C,j.id);
    assert.equal(report.state,'stopped');assert.equal(report.issue,'study-unverified');
    assert.equal(report.final,undefined);
    assert.throws(()=>s.resolveDelivery(C,f.id,row.digest,'adopted','content-reviewed'));
    assert.equal(s.work(C,'list').active.length,0);
    assert.equal(s.workItems(C,1)[0].verdict,'unverified');
  }
});

// Build a real three-turn study in an isolated database. Drive the final
// receipt and its post-check independently with the store's injected clock.
async function reviewFixture(t,overrides={},minutes=10){
  const ctx=room(t);
  const {s,w,C,start,step,reply,next,spec,advance,transport}=ctx;
  s.meter.configure({timeoutMinutes:minutes});
  const input={...spec,role:'primary',...overrides};
  const first=start(input);await step();await reply(first,ask,input.kind);
  const read=next(first.id);await step();await reply(read,blind,input.kind);
  const head=next(read.id);await step();
  const sent=w.waiting().find(j=>j.id===head.id);
  assert.equal(sent?.status,'sent');
  const at=value=>{
    const current=transport.quota().google.at;
    assert.ok(value>=current,'monotonic fixture');advance(value-current);
  };
  const receive=(value,body=verdict)=>{
    at(value);
    return w.receive(sent,'BEGIN '+head.id+' '+input.kind+'\n'+JSON.stringify(body)+'\nEND '+head.id);
  };
  const ready=(value,ok=true)=>{at(value);w.saveAfter(head.id,ok?transport.quota():{});};
  const open=()=>s.candidate(C,head.id);
  const check=(digest,outcome='agree')=>s.studyCheck(C,head.id,digest,{outcome,note:'核对需求及验收数据',refs});
  const adopt=digest=>s.resolveDelivery(C,head.id,digest,'adopted',input.kind==='doc'?'content-reviewed':'tests-passed');
  const reject=(digest,reason='incomplete')=>s.resolveDelivery(C,head.id,digest,'rejected',reason);
  const report=()=>s.studyReport(C,first.id);
  return {...ctx,first,head,at,receive,ready,open,check,adopt,reject,report,end:first.deadline};
}
test('独立复核：研究截止前一毫秒已交付，取稿后跨过研究截止仍可交叉核验和采纳',async t=>{
  const v=await reviewFixture(t);
  const {s,C,end,head}=v;
  assert.equal(v.receive(end-1),1);v.ready(end-1);
  const d=v.open();
  assert.equal(d.state,'staged');
  v.at(end+120000);
  assert.equal(v.check(d.digest).checked,true);
  v.at(end+165000);
  assert.equal(v.adopt(d.digest).state,'adopted');
  assert.equal(v.report().decision,'confirmed');
  assert.equal(s.read(C,head.id).deadline,end);
  assert.equal(s.work(C,'list').active.length,0);
  assert.equal(v.messages.length,3);
});
// Times below use a 20-second unit. The synthetic research cut-off is
// 100 and the fixed ten-minute review budget is 30 units.
test('独立复核：临近截止交稿与长任务提前交稿，按收件锚点保留较晚的期限',async t=>{
  for(const [arrival,post,checked,until] of [[95,98,124,125],[20,25,80,100]]){
    const v=await reviewFixture(t,{},40);
    const {s,C,head,end}=v,clock=i=>end+(i-100)*20000;
    assert.equal(v.receive(clock(arrival)),1);v.ready(clock(post));
    const d=v.open();
    v.at(clock(checked));
    const report=v.report();
    assert.equal(report.deadline,end);
    assert.equal(report.reviewDeadline,clock(until));
    assert.equal(s.work(C,'list').active[0].expires,clock(until));
    assert.equal(s.read(C,head.id).study.reviewDeadline,clock(until));
    assert.equal(s.status(C).coordination.currentStudy.reviewDeadline,clock(until));
    assert.equal(d.reviewDeadline,clock(until));
    assert.equal(d.reviewExpired,false);
    assert.equal(v.check(d.digest).reviewDeadline,clock(until));
    assert.equal(v.adopt(d.digest).state,'adopted');
  }
});
test('独立复核：校验拖延、重复取稿、重复回包和重新开库都不能续时，正好到期拒绝且允许登记退稿',async t=>{
  for(const [post,at] of [[95,121],[118,125],[118,120]]){
    const v=await reviewFixture(t);
    const {s,C,head,cfg,end}=v,clock=i=>end+(i-100)*20000;
    assert.equal(v.receive(clock(90)),1);
    const lease=s.work(C,'list').active[0];
    assert.equal(lease.stage,'awaiting-review');
    assert.equal(lease.expires,clock(120));
    v.at(clock(101));
    assert.throws(()=>v.open(),/study-unverified/);
    assert.throws(()=>v.check('0'.repeat(64)),/study-unverified/);
    assert.equal(s.work(randomUUID(),'claim',{object:'ranking'}).error,'work-conflict');
    assert.equal(s.work(randomUUID(),'review',{object:'ranking'}).ok,true);
    v.ready(clock(Math.max(post,101)));
    const d=v.open();
    assert.throws(()=>v.adopt(d.digest),/study-check-required/);
    assert.equal(v.receive(clock(119)),0);
    v.ready(clock(119));
    assert.equal(v.open().opened,d.opened);
    assert.throws(()=>v.next(head.id),/study-closed/);
    assert.equal(v.messages.length,3);
    const restored=openStore(cfg,()=>clock(at));
    try{
      assert.throws(()=>restored.studyCheck(C,head.id,d.digest,{outcome:'agree',note:'核对记录',refs}),/work-closed/);
      assert.equal(restored.studyReport(C,v.first.id).reviewExpired,true);
      assert.equal(restored.candidate(C,head.id).reviewDeadline,clock(120));
    }finally{restored.close();}
    v.at(clock(at));
    const newOwner=randomUUID(),replacement=s.work(newOwner,'claim',{object:'ranking'});
    assert.equal(replacement.ok,true);
    assert.throws(()=>v.check(d.digest),/work-closed/);
    assert.throws(()=>v.reject(d.digest,'tests-passed'),/invalid-evidence/);
    assert.equal(v.reject(d.digest).state,'rejected');
    assert.equal(v.report().decision,'unresolved');
    assert.ok(s.work(newOwner,'list').active.some(row=>row.id===replacement.id&&row.rev===replacement.rev));
  }
});
test('独立复核：刚好踩到研究截止及过期后补交都没有复核时间，也不允许补发',async t=>{
  for(const delta of [0,100000]){
    const v=await reviewFixture(t);
    v.at(v.end+delta);
    if(delta)assert.equal(v.s.read(v.C,v.head.id).status,'expired');
    assert.equal(v.receive(v.end+delta),0);
    assert.equal(v.s.read(v.C,v.head.id).status,'expired');
    assert.equal(v.report().state,'stopped');
    assert.equal(v.report().reviewDeadline,undefined);
    assert.equal(v.s.work(v.C,'list').active.length,0);
    assert.throws(()=>v.next(v.head.id),/study-closed/);
    assert.throws(()=>v.open(),/study-unverified|candidate-not-ready/);
    assert.equal(v.messages.length,3);
  }
});
test('独立复核：取得交付后变更授权、版本、采纳证据和未交叉验证均不能借用复核期',async t=>{
  for(const mode of ['revoked','regrant','changed','auto','delivery','no-check','disagree','other','bad-digest']){
    const v=await reviewFixture(t);
    const {s,C,box,project,head,end}=v;
    v.receive(end-100);v.ready(end-50);
    v.at(end+1000);
    assert.throws(()=>v.check('0'.repeat(64)),/candidate-unread/);
    const d=v.open();
    if(mode==='revoked')s.scopeRevoke(C,box,true);
    if(mode==='regrant'){s.scopeRevoke(C,box,true);v.grant();}
    if(mode==='changed')fs.writeFileSync(path.join(project,'intent.md'),'New rule.');
    if(mode==='auto'){s.meter.configure({autoDelegate:false});s.meter.configure({autoDelegate:true});}
    if(mode==='delivery'){s.delivery(false);s.delivery(true);}
    if(mode==='other')assert.throws(()=>s.studyCheck(randomUUID(),head.id,d.digest,{outcome:'agree',note:'已复核',refs}),/unknown-job/);
    if(mode==='bad-digest')assert.throws(()=>v.check('f'.repeat(64)),/candidate-unread|candidate-digest/);
    if(mode==='disagree')assert.equal(v.check(d.digest,'disagree').checked,true);
    if(['revoked','regrant','changed','auto','delivery'].includes(mode)){
      assert.throws(()=>v.check(d.digest),/scope-revoked|scope-changed|source-changed|auto-revoked|delivery-revoked/,mode);
    }
    assert.throws(()=>v.adopt(d.digest),/study-check-required/);
    assert.throws(()=>v.reject('0'.repeat(64)),/candidate-digest/);
    assert.equal(v.reject(d.digest,'unsafe').state,'rejected');
    assert.equal(v.report().decision,mode==='disagree'?'disputed':'unresolved');
  }
});

test('独立复核：截止前一毫秒可交叉核对，正好到期或过期不能采纳，拒绝不能复用或代写',async t=>{
  for(const offset of [0,1]){
    const v=await reviewFixture(t,{kind:'patch'});
    const {s,C,end,head,at}=v,until=end-200+600000;
    v.receive(end-200);v.ready(end+200);
    const d=v.open();
    at(until-1);assert.equal(v.check(d.digest).reviewDeadline,until);
    assert.throws(()=>v.check(d.digest),/study-closed/);
    assert.throws(()=>s.resolveDelivery(randomUUID(),head.id,d.digest,'rejected','incomplete'),/unknown-job/);
    at(until+offset);
    assert.throws(()=>v.adopt(d.digest),/work-closed/);
    assert.equal(v.open().reviewExpired,true);
    assert.equal(v.open().state,'staged');
    assert.throws(()=>v.reject('b'.repeat(64)),/candidate-digest/);
    assert.equal(v.reject(d.digest).state,'rejected');
    assert.throws(()=>v.reject(d.digest),/already-reviewed/);
    assert.equal(v.report().state,'rejected');
    assert.equal(s.work(C,'history',{id:v.report().work}).events.at(-1).state,'expired');
  }
});
test('独立复核：缺少新期限的历史待审单仍按原截止，查看状态及取稿均不能补发时间',async t=>{
  const v=await reviewFixture(t);
  const {s,C,end,root,first,head}=v;
  v.receive(end-1000);v.ready(end-500);
  const work=v.report().work;
  const db=new DatabaseSync(path.join(root,'agentlink.sqlite'));
  try{
    // Reproduce exactly the earlier schema's stored deadline fields in this fixture.
    db.prepare("UPDATE studies SET data=json_remove(data,'$.reviewDeadline') WHERE id=?").run(first.id);
    db.prepare("UPDATE shared_work SET expires=?,data=json_set(data,'$.expires',?) WHERE id=?").run(end,end,work);
  }finally{db.close();}
  v.at(end);
  assert.equal(v.report().reviewExpired,true);
  assert.equal(s.status(C).coordination.currentStudy.reviewDeadline,end);
  const d=v.open();
  assert.equal(d.reviewExpired,true);
  assert.equal(s.read(C,head.id).deadline,end);
  assert.throws(()=>v.check(d.digest),/work-closed/);
  assert.equal(s.work(randomUUID(),'claim',{object:'ranking'}).ok,true);
  assert.equal(v.reject(d.digest).state,'rejected');
});
test('独立复核：已交叉核对的原件到采纳时仍检查授权、订阅暂停代际、版本及负责人',async t=>{
  for(const mode of ['grant','file','delivery','auto','pause','owner','mismatch']){
    const v=await reviewFixture(t);
    const {s,C,end,project,root}=v;
    v.receive(end-500);v.ready(end+1000);
    const d=v.open();
    v.check(d.digest);
    if(mode==='grant')v.grant();
    if(mode==='file')fs.writeFileSync(path.join(project,'checks.md'),'Changed.');
    if(mode==='delivery'){s.delivery(false);s.delivery(true);}
    if(mode==='auto'){s.meter.configure({autoDelegate:false});s.meter.configure({autoDelegate:true});}
    if(mode==='pause'){v.update(.01);v.update(.9);}
    if(mode==='owner'||mode==='mismatch'){
      const work=v.report().work;
      const db=new DatabaseSync(path.join(root,'agentlink.sqlite'));
      try{
        if(mode==='owner')db.prepare("UPDATE shared_work SET data=json_set(data,'$.owner','another') WHERE id=?").run(work);
        else db.prepare("UPDATE shared_work SET expires=expires+1,data=json_set(data,'$.expires',expires+1) WHERE id=?").run(work);
      }finally{db.close();}
    }
    assert.throws(()=>v.adopt(d.digest),/scope-revoked|scope-changed|source-changed|delivery-revoked|auto-revoked|antigravity-paused|work-closed/,mode);
    assert.equal(v.open().state,'staged');
    assert.equal(s.read(C,v.head.id).delivery.state,'staged');
  }
});
test('独立复核：中间回复、协议失败和未交付的原始时限不变',async t=>{
  const v=await reviewFixture(t);
  const {s,C,end,head}=v;
  assert.equal(v.report().reviewDeadline,undefined);
  assert.equal(s.work(C,'list').active[0].expires,end);
  assert.equal(v.receive(end-1,{...verdict,refs:[]}),0);
  assert.equal(s.read(C,head.id).status,'invalid');
  assert.equal(v.report().state,'stopped');
  assert.equal(v.report().reviewDeadline,undefined);
  assert.equal(s.work(C,'list').active.length,0);
  assert.equal(v.receive(end+1),0);
});

// Inspect the committed transaction before any status/report call has a
// chance to reconcile the project, as a separate maintenance process would.
function storedReview(v,at){
  const db=new DatabaseSync(path.join(v.root,'agentlink.sqlite'),{readOnly:true});
  try{
    const state=JSON.parse(db.prepare('SELECT data FROM studies WHERE id=?').get(v.first.id).data);
    const draft=db.prepare('SELECT digest,content,verdict FROM deliveries WHERE job=?').get(v.head.id);
    const job=db.prepare('SELECT status,received,postState FROM jobs WHERE id=?').get(v.head.id);
    const work=db.prepare('SELECT state,expires FROM shared_work WHERE id=?').get(state.work);
    return {state,draft,job,work,busy:require('./study.cjs').busy(db,at)};
  }finally{db.close();}
}
test('独立复核：已取稿且取额完成，收发端关闭再启动不续时也不丢失待核验的单据',async t=>{
  const v=await reviewFixture(t),end=v.end;
  v.receive(end-10);v.ready(end-5);
  const draft=v.open();
  v.at(end+20000);v.restart();
  const saved=storedReview(v,end+20000);
  assert.equal(saved.busy,true);
  assert.equal(saved.state.reviewDeadline,end-10+600000);
  assert.equal(saved.job.postState,'done');
  assert.equal(v.open().opened,draft.opened);
  assert.equal(v.check(draft.digest).checked,true);
  assert.equal(v.adopt(draft.digest).state,'adopted');
  assert.equal(storedReview(v,end+20000).busy,false);
  assert.equal(v.messages.length,3);
});
for(const reason of ['unknown','missed']){
  test('独立复核：末轮校验 '+reason+' 在原事务内释放，不依赖再次查看原项目',async t=>{
    const v=await reviewFixture(t),end=v.end;
    v.receive(end-10);v.at(end+3000);
    assert.equal(storedReview(v,end+3000).busy,true);
    if(reason==='missed')v.restart();
    else v.ready(end+3000,false);
    const saved=storedReview(v,end+3000);
    assert.equal(saved.job.postState,reason);
    assert.equal(saved.busy,false);
    assert.equal(saved.state.state,'stopped');
    assert.equal(saved.state.issue,'study-unverified');
    assert.equal(saved.state.reviewDeadline,undefined);
    assert.equal(saved.state.final,undefined);
    assert.equal(saved.work.state,'released');
    assert.equal(saved.draft.verdict,'unverified');
    assert.throws(v.open,/study-unverified/);
    assert.throws(()=>v.check(saved.draft.digest),/study-closed|study-unverified/);
    assert.throws(()=>v.adopt(saved.draft.digest));
    assert.equal(v.s.work(randomUUID(),'claim',{object:'ranking'}).ok,true);
    assert.equal(v.messages.length,3);
  });
}
test('独立复核：回写历史失败须回滚整份末轮交付及工作期限，仅留下失败状态',async t=>{
  const v=await reviewFixture(t),end=v.end;
  const db=new DatabaseSync(path.join(v.root,'agentlink.sqlite'));
  try{
    db.exec("CREATE TRIGGER fail_review BEFORE INSERT ON work_history WHEN json_extract(NEW.data,'$.stage')='awaiting-review' "+
      "BEGIN SELECT RAISE(ABORT,'synthetic write failure'); END");
  }finally{db.close();}
  assert.equal(v.receive(end-10),0);
  const saved=storedReview(v,end+1);
  assert.equal(saved.job.status,'invalid');
  assert.equal(saved.job.received,null);
  assert.equal(saved.draft.digest,null);
  assert.equal(saved.draft.content,null);
  assert.notEqual(saved.state.state,'staged');
  assert.equal(saved.state.reviewDeadline,undefined);
  assert.equal(saved.state.final,undefined);
  assert.equal(saved.work.expires,end);
  assert.equal(saved.busy,false);
  assert.equal(v.receive(end-5),0);
  assert.equal(v.report().state,'stopped');
  assert.equal(v.messages.length,3);
});

test('独立复核：末轮任务未成功登记收件时，暂存内容及延长的工作时间也要回滚',async t=>{
  const v=await reviewFixture(t),end=v.end;
  const db=new DatabaseSync(path.join(v.root,'agentlink.sqlite'));
  try{
    db.exec("CREATE TRIGGER skip_receipt BEFORE UPDATE OF status ON jobs WHEN NEW.status='received' "+
      "BEGIN SELECT RAISE(IGNORE); END");
  }finally{db.close();}
  assert.equal(v.receive(end-10),0);
  const saved=storedReview(v,end+1);
  assert.equal(saved.job.received,null);
  assert.equal(saved.job.status,'invalid');
  assert.equal(saved.draft.digest,null);
  assert.equal(saved.state.reviewDeadline,undefined);
  assert.equal(saved.work.expires,end);
  assert.equal(saved.busy,false);
  assert.equal(v.receive(end-5),0);
  assert.equal(v.messages.length,3);
});
test('独立复核：跨期核验前所有代码类交付都须匹配原源码，核验后非源码版本仍受保护',async t=>{
  for(const kind of ['code','test','patch']){
    const v=await reviewFixture(t,{kind});
    v.receive(v.end-100);v.ready(v.end+500);
    const d=v.open(),file=path.join(v.project,'reduce.js'),original=fs.readFileSync(file);
    fs.writeFileSync(file,'const reduce = xs => xs;');
    assert.throws(()=>v.check(d.digest),/source-changed/);
    fs.writeFileSync(file,original);
    assert.equal(v.check(d.digest).checked,true);
    fs.writeFileSync(file,'const reduce = xs => xs;');
    fs.writeFileSync(path.join(v.project,'observation.md'),'Replaced result.');
    assert.throws(()=>v.adopt(d.digest),/source-changed/);
    assert.equal(v.reject(d.digest).state,'rejected');
  }
});

test('原生回信在截止前出现，核对模型期间查看进度和并发领取都不能抢走末轮',async t=>{
  const v=await reviewFixture(t),end=v.end,observed=end-1;
  const j=v.w.waiting().find(j=>j.id===v.head.id);
  const body='BEGIN '+j.id+' doc\n'+JSON.stringify(verdict)+'\nEND '+j.id;
  v.at(observed);
  const commit=v.w.reviewReceipt(j,body);
  assert.equal(typeof commit,'function');
  assert.equal(v.w.reviewReceipt(j,body),undefined);
  v.at(end+12000);
  assert.equal(v.report().state,'active');
  assert.equal(v.report().reviewDeadline,undefined);
  assert.equal(v.s.work(randomUUID(),'claim',{object:'ranking'}).error,'work-conflict');
  assert.throws(v.open,/study-unverified|candidate-not-ready/);
  assert.equal(commit(),1);
  assert.equal(commit(),0);
  v.ready(end+16000);
  const d=v.open();
  assert.equal(d.reviewDeadline,observed+600000);
  assert.equal(v.s.read(v.C,j.id).deadline,end);
  assert.equal(v.check(d.digest).checked,true);
  assert.equal(v.adopt(d.digest).state,'adopted');
  assert.equal(v.messages.length,3);
});
test('模型复查超时、路由禁用、取消和撤销不会成为新复核授权',async t=>{
  for(const mode of ['timeout','restricted','revoked','cancelled']){
    const v=await reviewFixture(t),end=v.end,observed=end-1;
    const j=v.w.waiting().find(j=>j.id===v.head.id);
    v.at(observed);
    const commit=v.w.reviewReceipt(j,'BEGIN '+j.id+' doc\n'+JSON.stringify(verdict)+'\nEND '+j.id);
    v.at(observed+(mode==='timeout'?35000:1000));
    if(mode==='restricted')v.w.issue(j.id,require('./routing.cjs').policy.code);
    if(mode==='revoked')v.s.scopeRevoke(v.C,v.box,true);
    if(mode==='cancelled')v.s.studyStop(v.C,v.first.id);
    assert.equal(commit(),0,mode);
    assert.equal(v.report().reviewDeadline,undefined);
    assert.throws(v.open,/study-unverified|candidate-not-ready/);
    assert.equal(v.s.work(randomUUID(),'claim',{object:'ranking'}).ok,true,mode);
    assert.equal(v.messages.length,3);
  }
});

test('提早两分钟收件，模型检查达到时限即使尚未到研究截止也要释放且不重发',async t=>{
  for(const mode of ['callback','status','report']){
    const v=await reviewFixture(t),at=v.end-120000;
    const j=v.w.waiting().find(row=>row.id===v.head.id);
    const body='BEGIN '+j.id+' doc\n'+JSON.stringify(verdict)+'\nEND '+j.id;
    v.at(at);
    const commit=v.w.reviewReceipt(j,body);
    assert.equal(v.w.receive(j,body),0);
    v.at(at+34999);
    assert.equal(v.report().state,'active');
    v.at(at+35000);
    if(mode==='callback')assert.equal(commit(),0);
    if(mode==='status')v.s.status(v.C);
    if(mode==='report')assert.equal(v.report().state,'stopped');
    const row=storedReview(v,at+35000);
    assert.equal(row.job.status,'invalid',mode);
    assert.equal(row.state.state,'stopped',mode);
    assert.equal(row.state.issue,'model-check-timeout',mode);
    assert.equal(row.state.reviewDeadline,undefined);
    assert.equal(row.work.state,'released');
    assert.equal(row.draft.digest,null);
    assert.equal(commit(),0);
    assert.equal(v.s.work(randomUUID(),'claim',{object:'ranking'}).ok,true);
    assert.equal(v.messages.length,3);
  }
});
