'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFileSync,execFile}=require('node:child_process'),{randomUUID}=require('node:crypto');
const {promisify}=require('node:util');
const {openStore}=require('./store.cjs');
const {tick}=require('./worker.cjs');
const {files}=require('./setup.cjs');
test('安装布局的命令行从目录授权走到自动选页、复议与核验，未授权项目不暴露任何材料',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'native-review-')),project=path.join(root,'source'),dir=path.join(root,'contracts');
  fs.mkdirSync(project);fs.mkdirSync(dir);fs.mkdirSync(path.join(root,'replies'));
  const cfg={project,root,codex:randomUUID(),ag:randomUUID()};
  for(const f of files.client)fs.copyFileSync(path.join(__dirname,f),path.join(dir,f));
  fs.writeFileSync(path.join(dir,'pair.json'),JSON.stringify(cfg));
  const w=openStore(cfg);
  t.after(()=>{w.close();fs.rmSync(root,{recursive:true,force:true});});
  const opts={cwd:project,env:{...process.env,CODEX_THREAD_ID:cfg.codex},windowsHide:true,stdio:'pipe',timeout:25000};
  const args=a=>['--no-warnings',path.join(dir,'client.cjs'),...a.map(x=>typeof x==='string'?x:'uri:'+encodeURIComponent(JSON.stringify(x)))];
  const run=(...a)=>JSON.parse(execFileSync(process.execPath,args(a),opts));
  const bin={fraction:.8,reset:null},quota=()=>({codex:{at:Date.now(),plan:'pro',codex:{weekly:bin}},google:{at:Date.now(),gemini:{weekly:bin,'5h':bin}}});
  w.start();w.meter.configure({autoDelegate:true,timeoutMinutes:1});w.delivery(true);w.meter.record(quota());
  const status=run('status');
  assert.equal(run('scope').enabled,false);
  const docs=['requirement','acceptance','code','evidence','attempt'].map((kind,i)=>({kind,key:'item'+i,path:'item'+i+(kind==='code'?'.cjs':'.md')}));
  for(const r of docs)fs.writeFileSync(path.join(project,r.path),'row-'+r.key);
  const plan=run('scope-plan',{files:docs,desktop:true});
  assert.equal(run('scope-allow','--approved',status.projectKey,plan.digest).enabled,true);
  assert.equal(run('scope-verify').verified,true);
  const main=run('work','claim',{object:'ledger',share:true,note:'明细核对'});
  assert.equal(run('work','list').me,main.owner);
  const input={object:'ledger',kind:'doc',purpose:'核实明细',hypothesis:'允许相同明细合并',digest:plan.digest,role:'review',sanitized:true};
  const j=run('study-start',status.threadKey,cfg.ag,input);
  const refs=docs.map(({key})=>({key,line:1,quote:'row-'+key}));
  const first={finding:'应保留记录',alternative:'先按编号区分',refs};
  const answering=[{read:['item0:1']},{read:docs.slice(1).map(r=>r.key+':1')},first,{...first,verdict:'disagree',test:'相同明细各自展示',artifact:'按每项编号分别统计。'}];
  let calls=0,ticking=false,err;
  const relay={quota,sendAg:async(msg,target)=>{
    assert.equal(target,cfg.ag);
    const id=msg.match(/BEGIN ([a-f0-9]{16}) doc/)[1];
    if(calls===0){assert.doesNotMatch(msg,/明细核对/);assert.ok(msg.includes(main.owner));}
    if(calls<3)assert.ok(!msg.includes(input.hypothesis));
    if(calls===1){assert.ok(msg.includes('row-item0'));assert.ok(!msg.includes('row-item4'));}
    if(calls===2)assert.ok(msg.includes('row-item4'));
    if(calls===3)assert.ok(msg.includes(input.hypothesis));
    fs.writeFileSync(path.join(root,'replies',id+'.txt'),cfg.ag+'\nBEGIN '+id+' doc\n'+JSON.stringify(answering[calls++])+'\nEND '+id,{flag:'wx'});
  }};
  const timer=setInterval(async()=>{if(!ticking){ticking=true;try{await tick(w,relay);}catch(ex){err=ex;}finally{ticking=false;}}},75);
  let result;
  try{result=JSON.parse((await promisify(execFile)(process.execPath,args(['study-wait',j.id]),opts)).stdout);}
  finally{clearInterval(timer);}
  if(err)throw err;
  assert.equal(calls,4);assert.equal(result.study.state,'staged');
  const report=run('study-report',j.id);assert.equal(report.head,result.id);
  assert.equal(run('study-wait',j.id).study.state,'staged');
  const d=run('candidate',result.id);
  assert.equal(d.reviewDeadline,result.received+600000);
  assert.equal(report.reviewDeadline,d.reviewDeadline);
  // Use a private test clock only in these short-lived client processes.
  const clock=path.join(root,'review-clock.cjs');
  fs.writeFileSync(clock,'Date.now=()=>'+(j.deadline+120000)+';');
  const later=(...a)=>JSON.parse(execFileSync(process.execPath,['--require',clock,...args(a)],opts));
  const waiting=later('study-wait',j.id);
  assert.equal(waiting.fresh,false);
  assert.equal(waiting.study.reviewExpired,false);
  assert.equal(waiting.study.reviewDeadline,d.reviewDeadline);
  assert.equal(later('status').coordination.currentStudy.reviewDeadline,d.reviewDeadline);
  assert.equal(later('candidate',result.id).opened,d.opened);
  later('study-check','--reviewed',result.id,d.digest,{outcome:'agree',note:'已核对记录',refs});
  later('resolve','--reviewed',result.id,d.digest,'adopted','content-reviewed');
  assert.equal(later('study-report',j.id).state,'adopted');
  assert.equal(calls,4);
  assert.equal(run('scope-revoke','--approved',status.projectKey).enabled,false);
  assert.equal(run('work','done',{id:main.id,rev:main.rev}).state,'done');
  assert.equal(run('work','list').active.length,0);
  assert.equal(run('worklog').summary.adopted,1);
});
