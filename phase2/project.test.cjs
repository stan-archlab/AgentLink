'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const {execFile}=require('node:child_process');
const {openStore}=require('./store.cjs');
const {tick}=require('./worker.cjs');
const C='11111111-1111-1111-1111-111111111111', A='22222222-2222-2222-2222-222222222222';
const D='33333333-3333-3333-3333-333333333333', B='44444444-4444-4444-4444-444444444444';
const P='55555555-5555-5555-5555-555555555555',candidate={id:P,target:B,expected:3};
const files=['spec/check.test.cjs','src/math.cjs'];
function setup(t,base=os.tmpdir()){
  const home=fs.mkdtempSync(path.join(base,"协作 撇'号 "));
  const mk=(...parts)=>{const p=path.join(home,...parts);fs.mkdirSync(p,{recursive:true});return p;};
  const project=mk('一','同名项目'),other=mk('二','同名项目'),root=mk('state');
  mk('一','同名项目','work');
  const projFile=path.join(mk('.gemini','config','projects'),P+'.json');
  const projectConfig=(dir,extras=[])=>fs.writeFileSync(projFile,JSON.stringify({id:P,name:'同名项目',projectResources:{resources:[{folderUri:pathToFileURL(dir).href},...extras]}}));
  projectConfig(project);mk('.gemini','antigravity-cli','brain',B);
  mk('一','同名项目','spec');mk('一','同名项目','src');
  const entry=path.join(project,files[0]),dep=path.join(project,files[1]);
  fs.writeFileSync(dep,'module.exports=(a,b)=>a+b');
  fs.writeFileSync(entry,[
    "const t=require('node:test').test, a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');",
    "t('main',()=>a.equal(require('../src/math.cjs')(3,8),11));",
    "t('real root',()=>a.equal(path.relative(process.cwd(),__filename).replaceAll('\\\\','/'),'spec/check.test.cjs'));",
    "t('permission',()=>{a.equal(process.permission.has('fs.read',process.cwd()),false);a.throws(()=>fs.readFileSync('secret.txt'),{code:'ERR_ACCESS_DENIED'});a.equal(process.permission.has('fs.write'),false)})"
  ].join('\n'));
  fs.writeFileSync(path.join(project,'secret.txt'),'must not read');
  const cfg={root,project,codex:C,ag:A,home};
  const s=openStore(cfg),w=openStore(cfg);
  w.start({base:project,home});
  t.after(()=>{s.close();w.close();fs.rmSync(home,{recursive:true,force:true,maxRetries:3});});
  const plan=(src=C,opts=candidate)=>s.planTest(src,files,'project',opts);
  const send=(p,opts=candidate,src=C)=>s.assignTest(src,files,p.threadKey,p.planId,true,'project',opts);
  const calls=[];
  const run=(line,cwd=project)=>new Promise(resolve=>{
    const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(SystemRoot|WINDIR|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA|ProgramFiles|PSModulePath|PATH|PATHEXT|ComSpec)$/i.test(k)));
    execFile(path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
      ['-NoProfile','-NonInteractive','-Command',line],{env,cwd,windowsHide:true,shell:false,timeout:11000},(e,out,err)=>resolve({exit:e?.code||0,out:out.trim(),err:err.trim()}));
  });
  const api={quota:async()=>({google:{at:Date.now(),gemini:{'5h':{fraction:.7,reset:null},weekly:{fraction:.6,reset:null}}}}),
    cli:async(j,text,begin)=>{
      const command=text.split('\n').find(line=>line.startsWith('& '));
      calls.push({id:j.id,target:j.target,projectId:j.nativeId,command});
      if(!begin())throw Error('closed');
      if(j.action==='ask')return {body:'复核收到',ran:false};
      const r=await run(command);
      if(!r.out)throw Error(r.err||'blank');
      return {body:r.out,ran:true};
    }};
  return {home,project,other,root,entry,dep,projectConfig,s,w,plan,send,run,calls,api};
}
test('已授权的新 CLI 目标仅在真实项目的测试通过后接替旧配对，历史保留，下一次咨询仍找新聊天',async t=>{
  const f=setup(t),p=f.plan();
  assert.equal(p.scope,'project-original');assert.equal(p.target,B);assert.equal(p.previousTarget,A);
  assert.equal(f.s.status(C).target,A);
  const j=f.send(p);
  assert.equal(f.s.status(C).target,A);
  await tick(f.w,f.api);await tick(f.w,f.api);
  const r=f.s.read(C,j.id);
  assert.equal(r.status,'received',r.issue);assert.equal(r.execution.result.tests,3);assert.equal(r.execution.result.passed,3);
  assert.equal(r.execution.result.evidence,'cli-project-lease');
  assert.equal(r.postState,'done');assert.equal(f.calls.length,1);assert.equal(f.calls[0].projectId,P);
  assert.ok(f.calls[0].command.includes('run.cmd'));assert.ok(r.execution.ticketClaimed<=r.execution.started);assert.ok(!f.calls[0].command.includes('secret.txt'));
  assert.equal(f.s.status(C).target,B);assert.equal(f.s.status(C).routePlace,'cli');
  assert.ok(f.s.projects(C).some(x=>x.state==='history'&&x.target===A));
  assert.throws(()=>f.s.bind(D,A,true),/target-in-use/);
  const a=f.s.submit(C,'请只复核');
  await tick(f.w,f.api);await tick(f.w,f.api);
  assert.equal(f.s.read(C,a.id).body,'复核收到');assert.equal(f.calls.at(-1).target,B);
  const next=f.s.planTest(C,files);
  assert.equal(next.method,'project');assert.equal(next.target,B);
  assert.throws(()=>f.send(p));
});
test('换绑必须声明预期测试数量，计数不合要求时保留旧目标且计划不能复用',async t=>{
  const f=setup(t),opt={...candidate,expected:4};
  assert.throws(()=>f.plan(C,{...candidate,expected:0}),/invalid-test-count/);
  const p=f.plan(C,opt);
  assert.equal(p.expected,4);
  assert.throws(()=>f.send(p,{...opt,expected:5}),/test-changed/);
  const j=f.send(p,opt);await tick(f.w,f.api);await tick(f.w,f.api);
  const r=f.s.read(C,j.id);
  assert.equal(r.execution.result.outcome,'incomplete');assert.equal(r.execution.result.tests,3);
  assert.equal(f.s.status(C).target,A);assert.throws(()=>f.send(p,opt),/invalid-test-plan/);
});
test('CLI 原会话交付与执行分开核验，异常无正文，统计只记有凭证的结果',async t=>{
  const f=setup(t),prior=f.send(f.plan());
  await tick(f.w,f.api);await tick(f.w,f.api);
  assert.equal(f.s.read(C,prior.id).status,'received');
  const s=f.s,key=s.status(C).threadKey,quota=f.api.quota;
  s.meter.configure({autoDelegate:true});s.delivery(true);
  f.api.quota=async()=>({...await quota(),codex:{at:Date.now(),plan:'pro',codex:{weekly:{fraction:.5,reset:null}}}});
  s.meter.record(await f.api.quota());
  const give=()=>s.autoDeliver(C,key,B,{kind:'code',brief:'独立的纯函数',criteria:'兼容大数',sanitized:true});
  const mock={...f.api,cli:async (j,text,begin)=>{
    assert.equal(j.target,B);assert.equal(j.nativeId,P);assert.equal(j.action,'deliver');
    assert.match(text,/禁止调用任何工具/);assert.match(text,/兼容大数/);assert.doesNotMatch(text,/只读咨询|run\.cmd/);
    assert.equal(begin(),true);
    return {body:'BEGIN '+j.id+' code\n'+ 'x'.repeat(9600)+'\nEND '+j.id,ran:false};
  }};
  const job=give();await tick(f.w,mock);
  assert.throws(()=>s.candidate(C,job.id),/not-ready/);
  await tick(f.w,mock);
  assert.equal(s.candidate(C,job.id).content.length,9601);
  mock.cli=async(j,text,begin)=>{
    assert.equal(begin(),true);throw Object.assign(Error('private text'),{code:'cli-oversize'});
  };
  const failed=give();await tick(f.w,mock);
  assert.equal(s.read(C,failed.id).issue,'cli-oversize');
  assert.throws(()=>s.candidate(C,failed.id),/not-ready/);
  const plan=s.planTest(C,files),run=s.autoTest(C,files,key,plan.planId,plan.digest);
  await tick(f.w,f.api);await tick(f.w,f.api);
  assert.equal(s.read(C,run.id).execution.result.outcome,'passed');
  const rows=s.workItems(C,24);
  assert.equal(rows.length,3);
  assert.deepEqual(rows.filter(r=>r.action==='test'),[{action:'test',status:'received',verdict:null,outcome:'passed'}]);
  assert.equal(rows.filter(r=>r.verdict==='staged').length,1);
  assert.equal(rows.filter(r=>r.status==='failed').length,1);
});
test('同名错误路径、额外工作区和已占用聊天都不能接管当前配对',t=>{
  const f=setup(t);
  f.projectConfig(f.other);assert.throws(f.plan,/project-mismatch/);
  f.projectConfig(f.project,[{folderUri:pathToFileURL(f.other).href}]);assert.throws(f.plan,/project-mismatch/);
  f.projectConfig(f.project);
  assert.throws(()=>f.plan(C,{...candidate,target:A}),/target-in-use/);
  assert.throws(()=>f.plan(C,{...candidate,target:C}),/invalid-target/);
  const p=f.plan();
  assert.throws(()=>f.s.assignTest(C,files,p.threadKey,p.planId,false,'project',candidate),/approval-required/);
  const j=f.send(p);
  assert.throws(()=>f.plan(D),/target-in-use/);assert.throws(()=>f.s.bind(D,B,true),/target-in-use/);
  f.s.cancel(C,j.id);assert.equal(f.s.status(C).target,A);
});
test('部署前或等待中变更项目映射、文件、目录、作答目标和回执都不改变原路由',async t=>{
  for(const mode of ['move','edit','changed-after','fake','norun','cancel','mismatch','blocked','failure']){
    const f=setup(t);
    if(mode==='failure')fs.writeFileSync(f.entry,"require('node:test')('error',()=>{throw Error('fail')})");
    const p=f.plan(),j=f.send(p);
    if(mode==='move')f.projectConfig(f.other);
    if(mode==='edit')fs.appendFileSync(f.dep,'\n');
    f.api.cli=async(job,text,begin)=>{
      assert.ok(begin());
      const cmd=text.split('\n').find(l=>l.startsWith('& '));
      if(mode==='fake')return {body:'RESULT '+job.id+' 1+2 0 3/3 '+('a'.repeat(32)),ran:true};
      if(mode==='blocked')return {body:'BLOCKED '+job.id+' EPERM',ran:false};
      if(mode==='cancel'){f.s.cancel(C,j.id);return {body:'OK',ran:false};}
      const run=await f.run(cmd);
      if(mode==='changed-after')fs.appendFileSync(f.dep,'\n');
      if(mode==='mismatch')f.projectConfig(f.other);
      return {body:run.out,ran:mode!=='norun'};
    };
    await tick(f.w,f.api);await tick(f.w,f.api);
    const r=f.s.read(C,j.id);
    assert.equal(f.s.status(C).target,A,mode);
    assert.ok(!['sent','sending','pending'].includes(r.status),mode);
    if(mode==='failure'){assert.equal(r.execution.result.outcome,'failed');assert.equal(r.execution.result.exitCode,1);}
    else assert.notEqual(r.status,'received',mode);
  }
});
test('只用一个从未配对的来源建立新的 CLI 配对，不牵连原来源',async t=>{
  const f=setup(t),p=f.plan(D);
  assert.equal(p.previousTarget,null);const j=f.send(p,candidate,D);
  await tick(f.w,f.api);await tick(f.w,f.api);
  assert.equal(f.s.read(D,j.id).status,'received');assert.equal(f.s.status(C).target,A);
  assert.equal(f.s.status(D).target,B);
  assert.equal(f.s.status(D).projectCheck,'local-project');
});
test('原目录命令不能在另一目录使用，派发后更改输入必须拒绝，终端只能读取列出的文件',async t=>{
  const f=setup(t),j=f.send(f.plan());
  let line;
  f.api.cli=async(job,text,begin)=>{line=text.split('\n').find(l=>l.startsWith('& '));begin();return {body:'BLOCKED',ran:false};};
  await tick(f.w,f.api);
  assert.ok(line);assert.equal(f.s.status(C).target,A);
  assert.equal(f.s.read(C,j.id).issue,'test-unverified');
  assert.ok(!(await f.run(line,f.other)).out.includes('RESULT'));
  fs.appendFileSync(f.entry,'\n');
  const r=await f.run(line);
  assert.ok(!r.out.includes('RESULT'));assert.notEqual(r.exit,0);
});
test('已发出的候选即使失败也归原来源所有，禁止跨线程复用',async t=>{
  const f=setup(t),j=f.send(f.plan());
  f.api.cli=async(job,text,begin)=>{begin();return {body:'BLOCKED EPERM',ran:false};};
  await tick(f.w,f.api);
  assert.equal(f.s.read(C,j.id).status,'failed');
  assert.throws(()=>f.plan(D),/target-in-use/);assert.throws(()=>f.s.bind(D,B,true),/target-in-use/);
  assert.equal(f.plan().target,B);assert.equal(f.s.status(C).target,A);
});
test('Windows 大小写混用的真实项目入口和依赖名保持可用',async t=>{
  if(process.platform!=='win32')return;
  const f=setup(t),names=['Spec/Check.test.cjs','src/Math.cjs'];
  const p=f.s.planTest(C,names,'project',candidate),j=f.s.assignTest(C,names,p.threadKey,p.planId,true,'project',candidate);
  await tick(f.w,f.api);await tick(f.w,f.api);assert.equal(f.s.read(C,j.id).status,'received');
});
test('原件执行一次后不可再领，临时目录不包含用户的测试代码和依赖，测试后自动回收',async t=>{
  const f=setup(t);
  const j=f.send(f.plan());let observed;
  f.api.cli=async(job,text,begin)=>{
    if(!begin())throw Error('stopped');
    const line=text.split('\n').find(l=>l.startsWith('& '));
    const contents=fs.readdirSync(job.task.dir).sort();
    const r=await f.run(line),again=await f.run(line);
    observed={contents,code:r.exit,replayed:again.out.includes('RESULT'),again:again.exit};
    return {body:r.out,ran:true};
  };
  await tick(f.w,f.api);await tick(f.w,f.api);
  assert.equal(f.s.read(C,j.id).status,'received');
  assert.deepEqual(observed.contents,['inputs.json','run.cmd','start.once','terminal-runner.cjs']);
  assert.equal(observed.code,0);assert.equal(observed.replayed,false);assert.notEqual(observed.again,0);
  assert.deepEqual(fs.readdirSync(path.join(f.project,'work')),[]);
});
test('已取消的原目录任务不能再启动或领取凭据',async t=>{
  const f=setup(t);
  const j=f.send(f.plan());let result;
  f.api.cli=async(job,text,begin)=>{
    if(!begin())throw Error('stopped');
    const line=text.split('\n').find(l=>l.startsWith('& '));
    f.s.cancel(C,j.id);result=await f.run(line);
    return {body:result.out,ran:true};
  };
  await tick(f.w,f.api);
  assert.equal(f.s.read(C,j.id).status,'cancelled');assert.equal(f.s.read(C,j.id).execution.ticketClaimed,null);
  assert.ok(result.exit!==0&&!result.out.includes('RESULT'));assert.equal(f.s.status(C).target,A);
});
test('普通 CLI 用户入口不接受未核对的数字、同意开关和错误配对',t=>{
  const f=setup(t);
  const {spawnSync}=require('node:child_process');
  for(const name of ['use-policy','client','project','discussion','x-news','assignment','store','board','library','study','delivery','receipt','quota','routing','monitor'])
    fs.copyFileSync(path.join(__dirname,name+'.cjs'),path.join(f.root,name+'.cjs'));
  fs.writeFileSync(path.join(f.root,'pair.json'),JSON.stringify({home:f.home,codex:C,ag:A,root:f.root,project:f.project}));
  const cli=(...args)=>{
    const r=spawnSync(process.execPath,['--no-warnings',path.join(f.root,'client.cjs'),...args],{cwd:f.project,env:{...process.env,CODEX_THREAD_ID:C},encoding:'utf8',windowsHide:true});
    return JSON.parse(r.stdout||r.stderr);
  };
  const names='uri:'+encodeURIComponent(JSON.stringify(files));
  const title='uri:'+encodeURIComponent('专属验收');
  const named=cli('cli-plan',P,B,'3',names,title);
  assert.equal(named.alias,cli('pair-plan','test',title).title);
  assert.equal(cli('cli-test','--approved',named.threadKey,named.planId,P,B,'3',names).error,'test-changed');
  const plan=cli('cli-plan',P,B,'3',names);
  assert.equal(plan.previousTarget,A);assert.equal(plan.target,B);assert.equal(plan.expected,3);
  assert.equal(cli('cli-plan',P,B,'-1',names).error,'invalid-test-count');
  assert.equal(cli('cli-test','no',plan.threadKey,plan.planId,P,B,'3',names).error,'thread-approval-required');
  assert.equal(cli('cli-test','--approved',plan.threadKey,plan.planId,P,B,'5',names).error,'test-changed');
  assert.equal(cli('cli-test','--approved',plan.threadKey,plan.planId,P,B,'3',names).status,'pending');
  assert.equal(cli('status').target,A);
});
test('CLI 只传短的本地启动器名，路径和用户文件名不进入批处理命令正文',async t=>{
  const f=setup(t);
  const j=f.send(f.plan());
  let observed;
  f.api.cli=async(job,text,begin)=>{
    const command=text.split('\n').find(l=>l.startsWith('& '));
    const file=path.join(job.task.dir,'run.cmd');
    observed={command,script:fs.existsSync(file)?fs.readFileSync(file,'utf8'):''};
    if(!begin())throw Error('stopped');
    return {body:'BLOCKED',ran:false};
  };
  await tick(f.w,f.api);
  assert.match(observed.command,/^& '\.\\work\\proof-[a-f0-9]{16}-[a-f0-9]{24}\\run\.cmd'$/);
  assert.ok(observed.command.length<91&&observed.command.includes(j.id));
  assert.ok(observed.script.includes('--permission'));
  assert.doesNotMatch(observed.script,/check\.test|Math\.cjs|--allow-fs-write|-ExecutionPolicy|Bypass|EncodedCommand|Invoke-Expression|[^\x00-\x7f]/i);
});
test('项目所在盘的受限终端用标准路径核对原件，不能要求整个父目录的原生句柄',async t=>{
  const work=path.join(__dirname,'..','work');
  const f=setup(t,fs.existsSync(work)?work:os.tmpdir()),j=f.send(f.plan());
  let stderr='';
  f.api.cli=async(job,text,begin)=>{
    const line=text.split('\n').find(l=>l.startsWith('& '));
    if(!begin())throw Error('stopped');
    const r=await f.run(line);
    stderr=r.err.match(/AgentLink test stopped: [\w-]+/)?.[0]||String(r.exit);
    return {body:r.out||'BLOCKED',ran:true};
  };
  await tick(f.w,f.api);await tick(f.w,f.api);
  const r=f.s.read(C,j.id);assert.equal(r.status,'received',stderr+' '+r.issue);
  assert.equal(r.execution.result.passed,3);
});
test('同一目录不同线程先查已核验的 CLI 项目，只复用项目编号，目标聊天必须单独授权',async t=>{
  const f=setup(t);
  f.send(f.plan());await tick(f.w,f.api);await tick(f.w,f.api);
  const one=f.s.pairPlan(C,'test');
  assert.equal(one.action,'use-current');assert.equal(one.confirmationRequired,false);
  const next=f.s.pairPlan(D,'test','同名子任务');
  assert.equal(next.action,'new-cli-chat');assert.equal(next.projectId,P);
  assert.equal(next.target,null);assert.ok(next.confirmationRequired);
  assert.equal(f.s.pairPlan(D,'discuss').action,'choose-location');
  assert.equal(f.s.pairPlan(D,'discuss').projectId,P);
  f.projectConfig(f.other);
  assert.equal(f.s.pairPlan(D,'test').action,'check-project');
  assert.equal(f.s.pairPlan(C,'test').action,'check-project');
  assert.equal(f.s.status(C).target,B);assert.equal(f.calls.length,1);
});
test('在途或失败的 CLI 试单提示核对原候选，不建议另建，不覆盖旧绑定',async t=>{
  const f=setup(t);
  const j=f.send(f.plan());
  const check=()=>{
    const p=f.s.pairPlan(C,'test','测试');
    assert.equal(p.action,'check-candidate');assert.equal(p.projectId,P);
    assert.equal(p.candidateTarget,B);assert.equal(p.target,A);assert.equal(p.candidateJob,j.id);
    assert.equal(f.s.pairPlan(C,'discuss').action,'use-current');
    assert.equal(f.s.pairPlan(D,'test').candidateTarget,undefined);
  };
  check();
  f.api.cli=async (_j,_msg,begin)=>{begin();return {body:'BLOCKED',ran:false};};
  await tick(f.w,f.api);await tick(f.w,f.api);
  assert.equal(f.s.read(C,j.id).status,'failed');check();
  assert.equal(f.s.status(C).target,A);assert.equal(f.s.projects(C).length,1);
});
test('候选中文别名与测试计划一同确认，只在通过后出现在本地映射中',async t=>{
  const f=setup(t),alias=encodeURIComponent('花园排班表与周末活动'),opt={...candidate,alias};
  const preview=f.s.pairPlan(C,'test',alias),p=f.plan(C,opt);
  assert.equal(p.alias,preview.title);assert.equal(p.alias,'同名项目 · 花园排班表与周末活动');
  assert.throws(()=>f.send(p,{...opt,alias:'另一个名字'}),/test-changed/);
  const j=f.send(p,opt);
  assert.notEqual(f.s.status(C).displayTitle,p.alias);
  await tick(f.w,f.api);await tick(f.w,f.api);
  assert.equal(f.s.read(C,j.id).execution.result.outcome,'passed');
  assert.equal(f.s.status(C).displayTitle,p.alias);assert.equal(f.s.status(C).titleStatus,'alias');
  assert.equal(f.s.pairPlan(C,'test').action,'use-current');
  assert.equal(f.s.projects(C).find(r=>r.current).displayTitle,p.alias);
  assert.equal(f.s.projects(C).filter(r=>r.state==='history').length,1);
});
test('反重力离线唤醒只复用已核验 CLI 会话，一次授权不扩权，不产生假心跳，额度和撤销仍拦截',async t=>{
  const f=setup(t);
  const {fallback}=require('./standby.cjs');
  const payload={depth:'quick',topic:'复核',position:'先检查五小时与周额度',question:'最先看哪个窗口？'};
  const go=(s,allowed=true,ops={},prior)=>fallback(s,C,s.status(C).threadKey,prior?{position:'还需考虑周窗口',question:'另有重置时间'}:payload,prior,{...f.api,enabled:()=>true,allowed:()=>allowed,...ops});
  const s=f.s;
  await assert.rejects(go(s),/receiver-online/);
  const j=f.send(f.plan());await tick(f.w,f.api);await tick(f.w,f.api);
  assert.equal(s.read(C,j.id).execution.result.outcome,'passed');
  f.w.close();f.w.close=()=>{};
  assert.equal(s.online(),false);
  await assert.rejects(go(s,false),/wake-required/);
  await assert.rejects(go(s,true,{enabled:()=>false}),/receiver-disabled/);
  await assert.rejects(go(s,true,{quota:async()=>({})}),/quota/);
  assert.equal(f.calls.length,1);
  const normal=async()=>({...await f.api.quota(),codex:{at:Date.now(),plan:'pro',codex:{weekly:{fraction:.6,reset:null}}}});
  const first=await go(s,true,{quota:normal});
  assert.equal(first.status,'received');assert.equal(first.target,B);assert.equal(first.body,'复核收到');assert.equal(first.postState,'done');
  assert.equal(s.online(),false);
  const v=s.review(C,first.id,{outcome:'gap',peer:'需要看阈值',difference:'未传规则',conclusion:'补充依据'});
  assert.equal(v.state,'continue');
  const second=await go(s,true,{quota:normal},first.id);
  assert.equal(second.chain,first.id);assert.equal(second.discussion.round,2);assert.equal(f.calls.length,3);
  let allowed=true;
  await assert.rejects(go(s,true,{allowed:()=>allowed,quota:async()=>{allowed=false;return normal();}}),/wake-required/);
  assert.equal(f.calls.length,3);
});
test('反重力桌面专属会话离线时不切到 CLI，不自动开桌面窗口',async t=>{
  const {s,w,api,calls}=setup(t);w.close();w.close=()=>{};
  const {fallback}=require('./standby.cjs');
  await assert.rejects(fallback(s,C,s.status(C).threadKey,{},undefined,{...api,allowed:()=>true,enabled:()=>true}),/desktop-required/);
  assert.equal(calls.length,0);
});
async function silentFixture(t){
  const f=setup(t),{s,w,api}=f;
  const probe={position:'加入新的复核结果',question:'需要再检查什么？'};
  const first={depth:'standard',topic:'复核',position:'先复核周额度',question:'这条规则是否一致？'};
  const quota=async()=>({...await api.quota(),codex:{at:Date.now(),plan:'pro',codex:{weekly:{fraction:.6,reset:null}}}});
  const j=f.send(f.plan());await tick(w,api);await tick(w,api);
  assert.equal(s.read(C,j.id).execution.result.outcome,'passed');
  const stop=()=>{w.close();w.close=()=>{};};
  return {...f,first,probe,stop,key:s.status(C).threadKey,ops:{...api,quota,enabled:()=>true,allowed:()=>true}};
}
test('离线手动直连不能接续自主讨论，取额度和启动 CLI 前分别核验',async t=>{
  const {s,w,key,stop,ops,first,probe,calls}=await silentFixture(t);
  s.meter.configure({autoDelegate:true});s.meter.record(await ops.quota());
  const j=s.autoConsult(C,key,{...first,reason:'review',sanitized:true});
  await tick(w,ops);await tick(w,ops);
  assert.equal(s.read(C,j.id).status,'received');
  assert.equal(s.review(C,j.id,{outcome:'gap',peer:'窗口不同',difference:'缺少联合样本',conclusion:'可补充数据'}).state,'continue');
  stop();let seen=0;
  await assert.rejects(require('./standby.cjs').fallback(s,C,key,probe,j.id,{...ops,quota:async()=>{seen++;return ops.quota();}}),/receiver-required/);
  assert.equal(seen,0);
  assert.throws(()=>s.direct(C,key,probe,j.id),/receiver-required/);
  assert.equal(calls.length,2);
});
test('收发组件重新上线不会取消直连或冒领回执，直连只由发起端保存额度快照',async t=>{
  const {s,key,stop,ops,first,home,project,root}=await silentFixture(t);
  stop();
  const start=()=>{const w=openStore({root,home,project,codex:C,ag:A});w.start({base:project,home});return w;};
  let worker,checked=false;
  try{
    const v=await require('./standby.cjs').fallback(s,C,key,first,undefined,{...ops,
      cli:async (j,text,begin)=>{
        assert.ok(begin());worker=start();assert.equal(worker.waiting().length,0);
        return {body:'继续',ran:false};
      },quota:async()=>{
        if(worker){assert.equal(worker.postReady().length,0);worker.close();worker=undefined;worker=start();checked=true;}
        return ops.quota();
      }});
    assert.equal(v.status,'received');assert.equal(v.postState,'done');assert.ok(checked);
  }finally{worker?.close();}
});
