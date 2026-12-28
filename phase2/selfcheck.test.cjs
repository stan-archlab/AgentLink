'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFile}=require('node:child_process');
const {openStore}=require('./store.cjs');
const {tick}=require('./worker.cjs');
const source='11111111-1111-1111-1111-111111111111',target='22222222-2222-2222-2222-222222222222';
const files=['phase2/quota.test.cjs','phase2/quota.cjs'];
function setup(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"自检 '"));
  const project=path.join(dir,'proj'),root=path.join(dir,'state');
  fs.mkdirSync(path.join(project,'phase2'),{recursive:true});
  fs.mkdirSync(path.join(root,'replies'),{recursive:true});
  for(const f of files)fs.copyFileSync(path.join(__dirname,path.basename(f)),path.join(project,f));
  const cfg={root,project,codex:source,ag:target};
  const s=openStore(cfg),w=openStore(cfg);
  const calls=[];
  const api={quota:async()=>({google:{at:Date.now(),gemini:{'5h':{fraction:.8,reset:null},weekly:{fraction:.8,reset:null}}}}),
    metadata:async conversationId=>({conversationId,model:'gemini'}),
    sendAg:async(text,peer)=>{assert.equal(peer,target);calls.push(text);}};
  w.start({base:project,home:dir});
  t.after(()=>{s.close();w.close();fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});});
  const plan=()=>s.planTest(source,files,'selfcheck');
  const dispatch=async(p=plan())=>{
    const j=s.assignTest(source,files,p.threadKey,p.planId,true,'selfcheck');
    await tick(w,api);return j;
  };
  const cmd=()=>calls.at(-1).split('\n').find(line=>line.startsWith('& '));
  const run=(line=cmd())=>new Promise(resolve=>{
    const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(SystemRoot|WINDIR|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA|ProgramFiles|PSModulePath|PATH|PATHEXT|ComSpec)$/i.test(k)));
    execFile(path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
      ['-NoProfile','-NonInteractive','-Command',line],{env,cwd:dir,windowsHide:true,shell:false,timeout:10000},(e,out,err)=>resolve({exit:e?.code||0,out:out.trim(),err:err.trim()}));
  });
  async function reply(j,body,who=target){
    fs.writeFileSync(path.join(root,'replies',j.id+'.txt'),who+'\n'+body,{flag:'wx'});
    await tick(w,api);return s.read(source,j.id);
  }
  return {root,project,cfg,api,s,w,calls,cmd,run,reply,dispatch,plan};
}
test('自检派发在来源或目标受限时停止，执行凭证不保留可运行状态',async t=>{
  const f=setup(t),good=f.api.quota;
  f.api.quota=async()=>({...await good(),origins:new Map([[source,{id:source,restricted:true}]])});
  const before=await f.dispatch();
  f.api.quota=good;f.api.metadata=async()=>({conversationId:target,model:'Claude'});
  const after=await f.dispatch();
  for(const job of [before,after]){
    const r=f.s.read(source,job.id);
    assert.equal(r.execution.state,'blocked');assert.equal(r.issue,'anthropic-restricted');
  }
  assert.equal(f.calls.length,0);
});
test('内置额度自检通过标准终端读取安装副本，无启动文件或项目目录依赖，验证同一 8 项',async t=>{
  const f=setup(t),p=f.plan();
  assert.equal(p.method,'selfcheck');assert.equal(p.scope,'installed-quota');
  const j=await f.dispatch(p);
  assert.equal(f.calls.length,1);const line=f.cmd();
  assert.ok(!line.includes(f.root)&&!line.includes(f.project)&&!line.includes('start.once'));
  assert.ok(!line.includes('allow-fs-write')&&!line.includes('allow-child-process')&&!line.includes('pair.json'));
  assert.ok(line.includes('--permission')&&line.includes('quota.test.cjs'));
  const run=await f.run();assert.equal(run.exit,0,run.err);
  assert.match(run.out,/^RESULT [0-9a-f]{16} \d+\+\d+ 0 8\/8 [0-9a-f]{32}$/);
  const r=await f.reply(j,run.out+'\n8 项通过');
  assert.equal(r.status,'received');assert.equal(r.execution.method,'selfcheck');
  assert.equal(r.execution.state,'completed');assert.equal(r.execution.result.outcome,'passed');
  assert.equal(r.execution.result.passed,8);assert.equal(r.execution.result.tests,8);
  assert.equal(r.execution.result.evidence,'installed-input-checksum');
  assert.equal(r.execution.result.exitCode,0);assert.equal(r.execution.digest,p.digest);
  assert.equal(r.body,'8 项通过');assert.equal(r.execution.ticketClaimed,null);
  await assert.rejects(f.dispatch(p),/invalid-test-plan/);
});
test('内置自检拒绝更换测试、替换计划方法、修改文件、改变执行选项与虚报成绩',async t=>{
  const f=setup(t),p=f.plan();
  assert.throws(()=>f.s.planTest(source,[files[0]],'selfcheck'),/invalid-test/);
  assert.throws(()=>f.s.assignTest(source,files,p.threadKey,p.planId,true,'terminal'),/test-changed/);
  const j=await f.dispatch(p);
  const tamper=await f.run(f.cmd().replace("'--permission'","'--permission' '--allow-child-process'"));
  assert.notEqual(tamper.exit,0);assert.doesNotMatch(tamper.out,/^RESULT /);
  const line=(await f.run()).out;
  assert.equal((await f.reply(j,line.replace('8/8','9/9'))).issue,'no-test-proof');
  const second=await f.dispatch();
  assert.equal((await f.reply(second,line.replace(j.id,second.id))).issue,'no-test-proof');
  const third=await f.dispatch();assert.equal((await f.reply(third,'8项全部通过')).issue,'no-test-proof');
  const fourth=await f.dispatch();assert.equal((await f.reply(fourth,(await f.run()).out,source)).issue,'wrong-thread');
  fs.appendFileSync(path.join(f.project,files[1]),'\n// changed');
  const count=f.calls.length;
  const last=await f.dispatch();
  assert.equal(f.s.read(source,last.id).status,'failed');
  assert.equal(f.calls.length,count);
});
test('内置自检在取消后不接纳结果，工作区复用须另走项目配对',async t=>{
  const f=setup(t),j=await f.dispatch(),answer=(await f.run()).out;
  f.s.cancel(source,j.id);
  const r=await f.reply(j,answer);assert.equal(r.status,'cancelled');assert.equal(r.execution.result,null);
  const cross=openStore(f.cfg,Date.now,f.root);
  try{assert.throws(()=>cross.planTest(source,files,'selfcheck'),/invalid-test|project-unbound/);}finally{cross.close();}
});

test('自检使用真实 CLI 的独立入口，禁止用户给出任意脚本、选项和额外参数',async t=>{
  const f=setup(t);
  for(const name of ['use-policy','client','store','board','library','study','delivery','discussion','x-news','project','monitor','quota','receipt','assignment','routing'])fs.copyFileSync(path.join(__dirname,name+'.cjs'),path.join(f.root,name+'.cjs'));
  fs.writeFileSync(path.join(f.root,'pair.json'),JSON.stringify(f.cfg));
  const cli=async(...args)=>{
    const {stdout}=await require('node:util').promisify(execFile)(process.execPath,['--no-warnings',path.join(f.root,'client.cjs'),...args],{cwd:f.project,windowsHide:true,timeout:6000,env:{...process.env,CODEX_THREAD_ID:source}});
    return JSON.parse(stdout);
  };
  await assert.rejects(cli('selfcheck-plan','script'));
  const p=await cli('selfcheck-plan');
  assert.equal(p.scope,'installed-quota');assert.deepEqual(p.files,files);
  await assert.rejects(cli('selfcheck','--approved',p.threadKey,p.planId,'arg'));
  await assert.rejects(cli('selfcheck','--approved','1'.repeat(24),p.planId));
  const j=await cli('selfcheck','--approved',p.threadKey,p.planId);
  await tick(f.w,f.api);
  assert.equal(f.calls.length,1);
  const reply=await f.run();
  await f.reply(j,reply.out);
  const info=await cli('read',j.id);assert.equal(info.status,'received');
  assert.equal(info.execution.result.passed,8);assert.equal(info.execution.method,'selfcheck');
});

test('自检没有启动票据，遇到 BLOCKED 时只标记无法核实，保留错误原因',async t=>{
  const f=setup(t),j=await f.dispatch();
  const r=await f.reply(j,'BLOCKED '+j.id+'\nexit-mismatch');
  assert.equal(r.status,'failed');assert.equal(r.issue,'test-unverified');
  assert.equal(r.execution.issue,'test-unverified');assert.equal(r.body,'exit-mismatch');
  assert.equal(r.execution.result,null);
});
test('对端在发送调用返回前完成时只在投递确认后验收，送达失败不认领',async t=>{
  for(const failed of [false,true]){
    const f=setup(t);let answer;
    f.api.sendAg=async text=>{
      f.calls.push(text);answer=(await f.run()).out;
      if(failed)throw Error('not-delivered');
    };
    const j=await f.dispatch(),r=await f.reply(j,answer);
    assert.match(answer,/^RESULT/);
    assert.equal(r.status,failed?'failed':'received');
    if(failed)assert.equal(r.execution.result,null);else assert.equal(r.execution.result.passed,8);
  }
});
