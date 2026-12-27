'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFile}=require('node:child_process');
const {openStore}=require('./store.cjs');
const {tick}=require('./worker.cjs');
const source='11111111-1111-1111-1111-111111111111',target='22222222-2222-2222-2222-222222222222';
const suite=['phase2/quota.test.cjs','phase2/quota.cjs'];
function setup(t,code,options={}){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"测 '"));
  const root=path.join(dir,'state'),project=path.join(dir,'项目');
  fs.mkdirSync(path.join(root,'replies'),{recursive:true});
  fs.mkdirSync(path.join(project,'phase2'),{recursive:true});
  const files=code==null?suite:['phase2/simple.test.cjs'];
  if(code!=null)fs.writeFileSync(path.join(project,files[0]),code);
  else for(const name of files)fs.copyFileSync(path.join(__dirname,path.basename(name)),path.join(project,name));
  const config={root,project,codex:source,ag:target};
  const s=openStore(config),w=openStore(config);
  const calls=[];
  const api={quota:async()=>({google:{at:Date.now(),gemini:{'5h':{fraction:.6,reset:null},weekly:{fraction:.7,reset:null}}}}),
    metadata:async conversationId=>({conversationId,model:'gemini'}),
    sendAg:async(text,peer)=>{assert.equal(peer,target);calls.push(text);}};
  const home=path.join(dir,'p'),data=path.join(home,'.gemini','antigravity','sidecar_data','agentlink','data');
  fs.mkdirSync(data,{recursive:true});
  const work=path.join(project,'work');
  fs.mkdirSync(work);
  const ctx={home,data,base:options.badRoot?root:project};
  w.start(ctx);
  let closed=false;
  const shutdown=()=>{if(!closed){w.close();closed=true;}};
  t.after(()=>{s.close();shutdown();fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});});
  const step=()=>tick(w,api);
  const plan=()=>s.planTest(source,files);
  const dispatch=async()=>{
    const p=plan();
    const j=s.assignTest(source,files,p.threadKey,p.planId,true);
    await step();
    return j;
  };
  const line=()=>calls.at(-1).split('\n').find(text=>text.startsWith('& '));
  function argv(){
    const command=line().split(' | ').at(-1).split('; $rc =')[0];
    const parts=[...command.matchAll(/'((?:[^']|'')*)'|([^\s']+)/g)].map(x=>x[2]||x[1].replace(/''/g,"'"));
    assert.equal(parts[0],'&');
    assert.ok(parts[1].endsWith('node.exe'));
    return parts.slice(2);
  }
  const execute=(args=argv())=>new Promise(resolve=>{
    const shell=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
    const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(SystemRoot|WINDIR|TEMP|TMP|USERPROFILE|HOME|APPDATA|LOCALAPPDATA|ProgramFiles|PSModulePath|PATH|PATHEXT|ComSpec)$/i.test(k)));
    const extra=args.slice(0,args.length-argv().length);
    const cmd=extra.length?line().replace("'--no-warnings'",extra.map(v=>"'"+v+"'").join(' ')+" '--no-warnings'"):line();
    execFile(shell,['-NoLogo','-NonInteractive','-NoProfile','-Command',cmd],{env,cwd:dir,windowsHide:true,shell:false,timeout:11000},
      (e,out,err)=>resolve({exit:e?.code||0,out:out.trim(),err:err.trim()}));
  });
  async function reply(j,body,from=target){
    fs.writeFileSync(path.join(root,'replies',j.id+'.txt'),from+'\n'+body,{flag:'wx'});
    await step();return s.read(source,j.id);
  }
  return {s,w,shutdown,ctx,data,work,root,project,source,target,files,api,calls,plan,step,dispatch,argv,execute,reply};
}
test('默认按原生只读终端派单，运行真实 8 项并用原回信验收，不接触数据库或管道',async t=>{
  const x=setup(t);
  const p=x.plan();assert.equal(p.method,'terminal');assert.equal(p.files.length,2);
  const j=await x.dispatch();
  const args=x.argv();
  assert.ok(args.includes('--permission'));
  assert.ok(args.every(x=>!x.includes('allow-fs-write')&&!x.includes('allow-child-process')));
  assert.ok(!x.calls[0].includes('run-test.cjs')&&!x.calls[0].includes(source));
  const outcome=await x.execute();
  assert.equal(outcome.exit,0,outcome.err);
  assert.match(outcome.out,/^RESULT [0-9a-f]{16} /);
  assert.equal(outcome.out.split('\n').length,1);
  assert.equal(x.s.read(source,j.id).status,'sent');
  const r=await x.reply(j,outcome.out+'\n八项通过');
  assert.equal(r.status,'received');assert.equal(r.execution.method,'terminal');
  assert.equal(r.execution.state,'completed');assert.equal(r.execution.result.outcome,'passed');
  assert.equal(r.execution.result.tests,8);assert.equal(r.execution.result.passed,8);
  assert.equal(r.execution.result.exitCode,0);
  assert.ok(r.execution.started<=r.execution.finished&&r.execution.finished<=r.received);
  assert.ok(r.sent<=r.execution.ticketClaimed&&r.execution.ticketClaimed<=r.execution.started);
  assert.equal(r.body,'八项通过');
  assert.doesNotMatch((await x.execute(args)).out,/^RESULT/);
});

test('口头通过、数字被改、换单、换会话、旧码复用均不能登记通过',async t=>{
  const x=setup(t),j=await x.dispatch(),line=(await x.execute()).out;
  const r=await x.reply(j,line.replace(' 8/8 ',' 9/9 '));
  assert.equal(r.status,'invalid');assert.equal(r.issue,'no-test-proof');
  assert.equal(r.execution.result,null);
  const second=await x.dispatch();
  const replay=await x.reply(second,line.replace(j.id,second.id));
  assert.equal(replay.status,'invalid');assert.equal(replay.execution.result,null);
  const third=await x.dispatch();
  assert.equal((await x.reply(third,'8/8 已经过了')).issue,'no-test-proof');
  const fourth=await x.dispatch();
  const wrong=await x.reply(fourth,(await x.execute()).out,source);
  assert.equal(wrong.issue,'wrong-thread');assert.equal(wrong.execution.result,null);
});
test('测试副本变化、越权请求和上次的启动参数都必须拒绝',async t=>{
  for(const extra of ['--allow-child-process','--allow-fs-write=*','--allow-fs-read=*']){
    const other=setup(t);await other.dispatch();
    const reply=await other.execute([extra,...other.argv()]);
    assert.doesNotMatch(reply.out,/^RESULT/);
    assert.notEqual(reply.exit,0);
  }
  const x=setup(t),j=await x.dispatch(),args=x.argv();
  const dir=args.at(-3);
  assert.ok(path.relative(x.work,dir).startsWith('trial-'));
  assert.ok(!args.some(x=>x.startsWith('--allow-fs-write')));
  fs.writeFileSync(path.join(dir,'src','phase2','quota.cjs'),'// modified');
  const changed=await x.execute();assert.notEqual(changed.exit,0);
  assert.match(changed.err,/test-changed/);assert.doesNotMatch(changed.out,/^RESULT/);
  const r=await x.reply(j,'BLOCKED '+j.id+'\ntest-changed');
  assert.equal(r.status,'failed');assert.equal(r.execution.result,null);
  assert.equal(fs.existsSync(dir),false);
});
test('原生终端真实失败、空文件、跳过和迟发异常的核验分类',async t=>{
  const header="const {test,describe}=require('node:test');";
  for(const [code,expected] of [
    ["test('ok',()=>{});test('bad',()=>{throw Error('failed')});",'failed'],
    ["test('ok',()=>{});test.skip('todo',()=>{});",'incomplete'],
    ["test('ok',()=>{});describe.skip('group',()=>{test('skip',()=>{})});",'incomplete'],
    ["test('ok',()=>{setTimeout(()=>{throw Error('late-error')},25)});",'failed'],
    ['/* empty */','incomplete']
  ]){
    const x=setup(t,header+code);
    const j=await x.dispatch(),res=await x.execute();
    assert.match(res.out,/^RESULT /,res.err);
    const info=await x.reply(j,res.out+'\n全部通过');
    assert.equal(info.status,'received');
    assert.equal(info.execution.result.outcome,expected,code);
    if(expected==='failed')assert.notEqual(res.exit,0);
    assert.equal(info.execution.result.exitCode,res.exit);
  }
});
test('执行参数不含密钥，测试内无写权限和外部进程权限，常规输出不泄漏',async t=>{
  const code="const assert=require('node:assert/strict');require('node:test').test('private',()=>{console.log('untrusted test output');assert.throws(()=>require('node:fs').writeFileSync('x','x'));assert.equal(process.permission.has('child'),false);});";
  const x=setup(t,code),j=await x.dispatch();
  const key=fs.readFileSync(path.join(x.argv().at(-3),'start.once'),'utf8');
  assert.ok(!x.calls[0].includes(key));
  const res=await x.execute();assert.equal(res.exit,0,res.err);
  assert.ok(!res.out.includes('untrusted')&&!res.out.includes(key));
  const r=await x.reply(j,res.out);assert.equal(r.execution.result.outcome,'passed');
});
test('撤回待执行或进行中的原生任务时回收副本，不接收成果', {timeout:7500},async t=>{
  const x=setup(t,"require('node:test').test('long',()=>new Promise(resolve=>setTimeout(resolve,6000)));");
  const j=await x.dispatch(),args=x.argv(),dir=args.at(-3);
  const run=x.execute();
  const until=Date.now()+3500;
  while(!fs.existsSync(path.join(dir,'lease.json'))&&Date.now()<until)await new Promise(resolve=>setTimeout(resolve,30));
  assert.ok(fs.existsSync(path.join(dir,'lease.json')));
  await new Promise(resolve=>setTimeout(resolve,180));x.s.cancel(source,j.id);
  const outcome=await run;
  assert.doesNotMatch(outcome.out,/^RESULT/);
  assert.notEqual(outcome.exit,0);assert.equal(fs.existsSync(dir),false);
  assert.equal(x.s.read(source,j.id).status,'cancelled');
  assert.doesNotMatch((await x.execute(args)).out,/^RESULT/);
});

for(const [version,shell] of [
  ['Windows PowerShell 5.1',path.join(process.env.SystemRoot||'', 'System32','WindowsPowerShell','v1.0','powershell.exe')],
  ['PowerShell 7',path.join(os.homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','native','powershell','pwsh.exe')]
])test(version+' 按实际收到的整行命令运行，含中文、空格及单引号的路径', {skip:process.platform!=='win32'||!fs.existsSync(shell),timeout:16000},async t=>{
  const x=setup(t),j=await x.dispatch();
  const command=x.calls[0].split('\n').find(line=>line.startsWith('& '));
  assert.ok(command.startsWith("& { ")&&!command.includes('\0'));
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(SystemRoot|WINDIR|TEMP|TMP|USERPROFILE|HOME|APPDATA|LOCALAPPDATA|ProgramFiles|PSModulePath|PATH|PATHEXT|ComSpec)$/i.test(k)));
  const stdout=await new Promise((resolve,reject)=>execFile(shell,['-NoLogo','-NonInteractive','-NoProfile','-Command',command],
    {cwd:x.root,env,windowsHide:true,shell:false,timeout:13000},(e,out,err)=>{
      if(e||!out.trim())reject(Error('native shell '+(e?.code??'no-output')+' '+String(err).slice(0,230)));else resolve(out.trim());
    }));
  assert.match(stdout,/^RESULT /);
  const r=await x.reply(j,stdout);
  assert.equal(r.execution.result.outcome,'passed');
  assert.equal(r.execution.result.tests,8);
});

test('两个终端同时领取，仅一个运行，回信前重复也不能运行', {timeout:16000},async t=>{
  const x=setup(t),j=await x.dispatch();
  const results=await Promise.all([x.execute(),x.execute()]);
  const proofs=results.filter(v=>/^RESULT /.test(v.out));
  assert.equal(proofs.length,1);
  assert.doesNotMatch((await x.execute()).out,/RESULT/);
  const r=await x.reply(j,proofs[0].out);
  assert.equal(r.status,'received');assert.equal(r.execution.result.passed,8);
});
test('投递尚未确认时无法运行，投递失败后撤销', {timeout:13000},async t=>{
  const x=setup(t);let early;
  x.api.sendAg=async text=>{x.calls.push(text);early=await x.execute();throw Error('not-delivered');};
  const j=await x.dispatch();
  assert.ok(early);assert.doesNotMatch(early.out,/RESULT/);
  assert.equal(x.s.read(source,j.id).status,'failed');
  assert.equal(x.s.read(source,j.id).execution.ticketClaimed,null);
  assert.equal(fs.existsSync(x.argv().at(-3)),false);
});
test('测试自己的退出钩子不能把真实的非零进程退出伪报成通过',async t=>{
  const x=setup(t,"require('node:test').test('late',()=>{});process.on('exit',()=>{process.exitCode=1})");
  const j=await x.dispatch();
  const r=await x.execute();
  assert.notEqual(r.exit,0);
  assert.doesNotMatch(r.out,/RESULT/);
  assert.match(r.err,/exit-mismatch/);
  const res=await x.reply(j,'BLOCKED '+j.id+'\nexit-mismatch');
  assert.equal(res.issue,'test-unverified');assert.equal(res.body,'exit-mismatch');
  assert.ok(res.execution.ticketClaimed);assert.equal(res.execution.result,null);
});
test('受阻回信保留安全错误代号，剔除新旧运行参数、临时路径和回执串',async t=>{
  const x=setup(t),j=await x.dispatch(),dir=x.argv().at(-3);
  const body=['BLOCKED '+j.id,'EPERM',x.calls[0].split('\n').find(l=>l.startsWith('& ')),dir,
    'C:\\some\\RUN-test.cjs','C:\\other\\terminal-RUNNER.cjs','--allow-fs-read=C:\\safe',
    'start.once','lease.json','回执是 RESULT '+j.id+' 8/8 '+'a'.repeat(32),'b'.repeat(64)].join('\n');
  const r=await x.reply(j,body);
  assert.equal(r.issue,'test-not-run');
  assert.equal(r.body,'EPERM');
});
test('3.3 预览不破坏 3.2 的七列插入，旧计划不复用，重新预览使旧计划失效',t=>{
  const x=setup(t),{DatabaseSync}=require('node:sqlite'),db=new DatabaseSync(path.join(x.root,'agentlink.sqlite'));
  try{
    const p=x.plan();
    const row=db.prepare('SELECT * FROM test_previews').get();
    assert.equal(Object.keys(row).length,7);
    db.prepare('INSERT OR REPLACE INTO test_previews VALUES (?,?,?,?,?,?,?)').run(row.project,row.source,row.target,p.planId,p.digest,p.threadKey,p.expires);
    assert.throws(()=>x.s.assignTest(source,x.files,p.threadKey,p.planId,true),/test-changed|invalid-test-plan/);
    const old=x.plan();x.plan();
    assert.throws(()=>x.s.assignTest(source,x.files,old.threadKey,old.planId,true),/invalid-test-plan/);
  }finally{db.close();}
});

test('组件重启仅回收清单里的旧副本，保留其他目录，不能恢复旧执行',async t=>{
  const x=setup(t),j=await x.dispatch();
  const packet=x.argv().at(-3),slug=path.basename(packet);
  x.shutdown();
  assert.equal(fs.existsSync(packet),false);
  // Recreate only the inventory and abandoned local data of the crashed host.
  const other=path.join(x.work,'trial-0000000000000000-'+'1'.repeat(24));
  for(const dir of [packet,other]){fs.mkdirSync(dir);fs.writeFileSync(path.join(dir,'start.once'),'orphan');}
  const {DatabaseSync}=require('node:sqlite'),db=new DatabaseSync(path.join(x.root,'agentlink.sqlite'));
  const replacement=openStore({root:x.root,project:x.project,codex:source,ag:target});
  try{
    db.prepare('INSERT INTO test_packets(job,slug,identity) VALUES (?,?,?)').run(j.id,slug,require('./terminal.cjs').dirId(packet));
    replacement.start(x.ctx);
    const r=x.s.read(source,j.id);
    assert.equal(r.status,'cancelled');assert.equal(r.issue,'worker-restarted');
    assert.equal(fs.existsSync(packet),false);assert.equal(fs.existsSync(other),true);
    assert.equal(db.prepare('SELECT count(*) AS n FROM test_packets').get().n,0);
    assert.doesNotMatch((await x.execute()).out,/RESULT/);
  }finally{replacement.close();db.close();}
});

test('仅使用 AgentLink 项目专用临时副本，配对库和反重力配置区都不放测试材料',async t=>{
  const x=setup(t),j=await x.dispatch();
  const packet=x.argv().at(-3);
  assert.equal(path.dirname(packet),x.work);
  assert.equal(path.dirname(x.argv().at(-4)),packet);
  assert.equal(fs.readdirSync(x.data).length,0);
  assert.deepEqual(fs.readFileSync(x.argv().at(-4)),fs.readFileSync(path.join(__dirname,'terminal-runner.cjs')));
  assert.ok(!x.calls[0].includes(x.project+'\\phase2'));
  assert.ok(fs.readdirSync(x.root).every(f=>!/^packet-|^bundle-/.test(f)));
  assert.ok(x.calls[0].includes('start-file-denied'));
  const res=await x.execute();
  assert.equal(res.exit,0,res.err);
  const r=await x.reply(j,res.out);
  assert.equal(r.execution.result.passed,8);
  assert.equal(fs.readdirSync(x.work).length,0);
});
test('缺少项目的专用工作目录或指向另一项目时不改投其他位置',async t=>{
  for(const badRoot of [true,false]){
    const x=setup(t,null,{badRoot});
    if(!badRoot)fs.rmdirSync(x.work);
    const j=await x.dispatch(),r=x.s.read(source,j.id);
    assert.equal(x.calls.length,0);assert.equal(r.status,'failed');
    assert.equal(r.issue,'test-data-unavailable');
    assert.equal(fs.readdirSync(x.root).some(n=>/^(?:packet|bundle|trial)-/.test(n)),false);
    assert.equal(x.s.status(source).binding,'bound');
  }
});
test('阻塞原因夹杂文件路径或提及 RESULT 时仅提取实际错误码，不显示命令、回执或临时路径',async t=>{
  const x=setup(t),j=await x.dispatch();
  const info=await x.reply(j,'BLOCKED '+j.id+'\n打开 '+x.argv().at(-3)+'\\start.once 时触发 UnauthorizedAccessException 并抛出 test-stopped，未产生 RESULT 行。');
  assert.equal(info.issue,'test-not-run');
  assert.equal(info.body,'UnauthorizedAccessException, test-stopped');
});
test('3.3 的遗留包仅在旧位置回收，保留同名的其他目录',t=>{
  const x=setup(t);x.shutdown();
  const job='76543210abcdefff',slug='packet-'+job+'-'+'c'.repeat(24);
  const {DatabaseSync}=require('node:sqlite'),db=new DatabaseSync(path.join(x.root,'agentlink.sqlite'));
  const w=openStore({root:x.root,project:x.project,codex:source,ag:target});
  try{
    for(const p of [x.data,x.root])fs.mkdirSync(path.join(p,slug));
    db.prepare('INSERT INTO test_packets(job,slug) VALUES (?,?)').run(job,slug);
    w.start(x.ctx);
    assert.equal(fs.existsSync(path.join(x.root,slug)),false);
    assert.equal(fs.existsSync(path.join(x.data,slug)),true);
  }finally{w.close();db.close();}
});

test('受阻说明可分行，诊断代号与安全文字一起保留且去重，不摘录命令的候选提示',async t=>{
  const x=setup(t),j=await x.dispatch();
  const cmd=x.calls[0].split('\n').find(line=>line.startsWith('& '));
  const info=await x.reply(j,['BLOCKED '+j.id,'启动失败','C:\\private\\start.once start-file-denied','start.once 读取失败 start-file-denied',cmd].join('\n'));
  assert.equal(info.body,'启动失败\nstart-file-denied');
  const j2=await x.dispatch();
  const second=await x.reply(j2,'BLOCKED '+j2.id+'\n运行 terminal-runner.cjs 时遇到 EACCES');
  assert.equal(second.body,'EACCES');
});

test('3.4 的残留副本只认原来的组件数据目录，不清理工作区同名目录',t=>{
  const x=setup(t);x.shutdown();
  const job='a123456789abcdef',slug='bundle-'+job+'-'+'e'.repeat(24);
  const {DatabaseSync}=require('node:sqlite'),db=new DatabaseSync(path.join(x.root,'agentlink.sqlite'));
  const w=openStore({root:x.root,project:x.project,codex:source,ag:target});
  try{
    for(const p of [x.data,x.work])fs.mkdirSync(path.join(p,slug));
    db.prepare('INSERT INTO test_packets(job,slug) VALUES (?,?)').run(job,slug);
    w.start(x.ctx);
    assert.equal(fs.existsSync(path.join(x.data,slug)),false);
    assert.equal(fs.existsSync(path.join(x.work,slug)),true);
  }finally{w.close();db.close();}
});
test('临时目录只准当前用户和系统访问，不放宽父目录或文件权限，不接受替换运行器',async t=>{
  const x=setup(t),j=await x.dispatch();
  const dir=x.argv().at(-3),file=x.argv().at(-4);
  assert.equal(path.dirname(file),dir);
  require('./terminal.cjs').checkPrivate(dir);
  assert.throws(()=>require('./terminal.cjs').checkPrivate(x.work));
  fs.appendFileSync(file,'\n// changed');
  const run=await x.execute();
  assert.doesNotMatch(run.out,/^RESULT/);assert.match(run.err,/test-changed/);
  const reply=await x.reply(j,'BLOCKED '+j.id+'\ntest-changed');
  assert.equal(reply.execution.result,null);assert.equal(fs.existsSync(dir),false);
});

test('私有目录创建后校验进程中断时不遗失清单，不清理身份未确认的目录',async t=>{
  const x=setup(t),cp=require('node:child_process');
  let interrupted;
  const stub=t.mock.method(cp,'execFileSync',(_exe,_args,options)=>{
    interrupted=options.env.AGENTLINK_STAGING;
    fs.mkdirSync(interrupted);
    throw Error('simulated timeout');
  });
  const j=await x.dispatch();stub.mock.restore();
  assert.equal(x.s.read(source,j.id).issue,'test-data-unavailable');
  assert.equal(x.calls.length,0);
  const {DatabaseSync}=require('node:sqlite'),db=new DatabaseSync(path.join(x.root,'agentlink.sqlite'));
  try{
    const pending=db.prepare('SELECT slug,identity FROM test_packets WHERE job=?').get(j.id);
    assert.ok(pending);assert.equal(pending.slug,path.basename(interrupted));
    assert.equal(pending.identity,null);assert.deepEqual(fs.readdirSync(interrupted),[]);
  }finally{db.close();}
});
test('启动文件短暂被共享读占用时只等待释放，权限拒绝与文件不存在不等待',async t=>{
  const x=setup(t),j=await x.dispatch();
  const cmd=x.calls[0].split('\n').find(l=>l.startsWith('& '));
  const ticket=path.join(x.argv().at(-3),'start.once');
  const quote=s=>"'"+s.replaceAll("'","''")+"'";
  const shell=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  // The first read sees a real Windows sharing violation. Drop our test reader
  // at the wait point, before the single terminal invocation can start.
  const line="$held=[IO.File]::Open("+quote(ticket)+",'Open','Read','ReadWrite,Delete'); "+
    cmd.replace('Start-Sleep -Milliseconds','$held.Dispose(); Start-Sleep -Milliseconds');
  const run=await new Promise(resolve=>{
    const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(SystemRoot|WINDIR|TEMP|TMP|USERPROFILE|HOME|APPDATA|LOCALAPPDATA|ProgramFiles|PSModulePath|PATH|PATHEXT|ComSpec)$/i.test(k)));
    execFile(shell,['-NoProfile','-NonInteractive','-Command',line],{windowsHide:true,cwd:x.root,env,timeout:11000},(e,out,err)=>resolve({exit:e?.code||0,out:out.trim(),err}));
  });
  assert.equal(run.exit,0,run.err);assert.equal((await x.reply(j,run.out)).execution.result?.passed,8);
});
