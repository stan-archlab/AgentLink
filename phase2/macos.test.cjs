'use strict';
// No account, network or real desktop is needed. The child receives only
// temporary paths, fake executables, mock transports and synthetic messages.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFileSync}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const root=fs.realpathSync.native(os.tmpdir());
const apple=process.platform==='darwin';
test('Mac 只认同一个用户的桌面主程序，后台 SDK、其他账户或未知身份不能借用唤醒许可',async()=>{
  const {desktopOnline}=require('./mac.cjs'),exe='/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness';
  const probe=(uid,line)=>async(file,args,opts,cb)=>{
    assert.equal(file,'/usr/bin/pgrep');assert.equal(opts.shell,false);
    const account=args.includes('-u')?Number(args[args.indexOf('-u')+1]):uid;
    const pattern=new RegExp(args.includes('-x')?'^(?:'+args.at(-1)+')$':args.at(-1));
    cb(null,uid===account&&pattern.test(line)?'456\n':'');
  };
  assert.equal(await desktopOnline(exe,probe(501,exe),501),true);
  assert.equal(await desktopOnline(exe,probe(502,exe),501),false);
  assert.equal(await desktopOnline(exe,probe(501,exe+' --expose-internals cli.js --profile sdk'),501),false);
  assert.equal(await desktopOnline(exe,probe(501,exe+' --type=renderer'),501),false);
  assert.equal(await desktopOnline(exe,probe(501,exe),null),false);
});
function sandbox(t){
  const home=fs.mkdtempSync(path.join(root,"AgentLink Mac 本地 ' "));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  return home;
}
function darwin(t,fn){
  const home=sandbox(t);
  const code="const path=require('node:path'),os=require('node:os'),fs=require('node:fs'),assert=require('node:assert/strict');"+
    "const home=process.argv[1];os.homedir=()=>home;"+
    "if(process.platform!=='darwin')Object.defineProperty(process,'platform',{value:'darwin'});"+
    "("+fn.toString()+")().catch(e=>{console.error(e);process.exitCode=1;});";
  return execFileSync(process.execPath,['--no-warnings','-e',code,home],{
    cwd:__dirname,stdio:'pipe',windowsHide:true,timeout:16000,
    env:{HOME:home,USERPROFILE:home,PATH:process.env.PATH,SystemRoot:process.env.SystemRoot}
  }).toString().trim();
}
test('Mac 预检不写入，安装到用户技能与独立数据目录，拒绝冲突与伪装路径',t=>{
  darwin(t,async()=>{
    const {setup,capabilities}=require('./setup.cjs');
    const exe=path.join(home,'Applications','Codex.app','Contents','Resources','codex');
    const harness=path.join(home,'Applications','DeepSeek Harness.app','Contents');
    const files=[exe,path.join(harness,'MacOS','DeepSeek Harness'),path.join(harness,'Resources','app.asar')];
    for(const f of files){
      fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,'fixture',{mode:0o700});
    }
    const modern=path.join(home,'Applications','ChatGPT.app','Contents','Resources','codex-cli','CodexCLI.app','Contents','MacOS','codex');
    const modernExe=require('./mac.cjs').codexPath;
    assert.equal(modernExe(home),exe);
    fs.mkdirSync(path.dirname(modern),{recursive:true});
    fs.writeFileSync(modern,'fixture',{mode:0o700});
    assert.equal(modernExe(home),modern);
    assert.equal(modernExe(home,exe),exe);
    const agent=path.join(home,'Applications','Antigravity.app','Contents','Resources','bin','language_server');
    fs.mkdirSync(path.dirname(agent),{recursive:true});
    fs.writeFileSync(agent,'fixture',{mode:0o700});
    const project=path.join(home,'package');
    fs.mkdirSync(path.join(project,'phase2'),{recursive:true});
    for(const f of fs.readdirSync('.').filter(x=>/\.(m?js|cjs|md)$/.test(x)))fs.copyFileSync(f,path.join(project,'phase2',f));
    const args={home,project,node:process.execPath,exe,google:true};
    const check=setup(args);
    assert.equal(check.root,path.join(home,'Library','Application Support','AgentLink'));
    assert.equal(check.skill,path.join(home,'.agents','skills','agentlink'));
    assert.equal(check.sidecar,path.join(home,'.gemini','config','sidecars','agentlink'));
    for(const dir of [check.root,check.skill,check.sidecar])assert.ok(!fs.existsSync(dir));
    const tools=await capabilities(args);
    assert.equal(tools.antigravityApp,'present');assert.equal(tools.harness,'present');assert.equal(tools.googleCli,'missing');
    assert.throws(()=>setup({...args,exe:exe+'.exe'}),/invalid-codex/);
    setup({...args,approved:true});
    for(const dir of [path.join(check.skill,'scripts'),check.sidecar]){
      const config=JSON.parse(fs.readFileSync(path.join(dir,'pair.json')));
      assert.equal(config.exe,exe);assert.equal(config.format,2);
      assert.equal(config.codex,undefined);assert.equal(config.ag,undefined);
      assert.equal(typeof require(path.join(dir,'store.cjs')).openStore,'function');
      assert.ok(fs.existsSync(path.join(dir,'mac.cjs')));
    }
    assert.equal(fs.existsSync(path.join(home,'.gemini','config','config.json')),false);
    assert.throws(()=>setup({...args,approved:true}),/destination-exists/);
    const ds=require('./harness.cjs');
    const profile=path.join(home,'.dsh','profiles','desktop');
    fs.mkdirSync(profile,{recursive:true});
    const patch=require('./desktop-setup.cjs').manage;
    assert.equal(patch(home,'--enable').configured,true);
    assert.equal(patch(home,'--check').configured,true);
    assert.equal(patch(home,'--disable').configured,false);
    const uuid=require('node:crypto').randomUUID,source=uuid(),target=uuid();
    const brain=path.join(home,'brain'),repo=path.join(home,'示例');
    fs.mkdirSync(repo);fs.mkdirSync(path.join(brain,target,'scratch'),{recursive:true});
    const open=(dir,base)=>require(path.join(dir,'store.cjs')).openStore(
      {...require(path.join(dir,'pair.json')),home,brain},()=>clock,base);
    let clock=Date.now(),balance=.8;
    const a=open(path.join(check.skill,'scripts'),repo),worker=open(check.sidecar,project);
    const {tick}=require(path.join(check.sidecar,'worker.cjs'));
    const sent=[];
    const api={newAg:async()=>target,sendAg:async(text,id)=>sent.push(id),
      quota:async()=>({codex:{at:clock,plan:'pro',codex:{weekly:{fraction:balance}}},
        google:{at:clock,gemini:{'5h':{fraction:.88},weekly:{fraction:.7}}}})};
    const step=()=>{clock+=5;return tick(worker,api);};
    const reply=(id,text)=>fs.writeFileSync(path.join(brain,target,'scratch','agentlink-'+id+'.txt'),target+'\n'+text,{flag:'wx'});
    try{
      worker.start();const p=a.createProject(source,true,a.status(source).threadKey);
      await step();reply(p.id,'READY '+p.id);await step();
      assert.equal(a.status(source).binding,'bound');
      const ask=a.submit(source,'test');await step();reply(ask.id,'response');await step();
      assert.equal(a.read(source,ask.id).body,'response');
      const stop=a.submit(source,'stop');balance=.02;await step();
      assert.equal(a.read(source,stop.id).issue,'codex-paused');
      assert.equal(a.status(source).workload.mode,'paused');
      balance=.52;a.meter.request();await step();
      assert.equal(a.status(source).quota.codex.paused,false);
      assert.deepEqual(sent,[target]);
      // Both sides use the installed files under a simulated Mac layout.
      const b=a.status(source),sample=[
        ['goal','requirement','规范.md','Keep equal entries.'],
        ['check','acceptance','验收.md','Expect two entries.'],
        ['logic','code','unit.inc','int count = 1;'],
        ['attempt','attempt','choice.patch','--- a/unit.inc\n+++ b/unit.inc\n@@ -1 +1 @@\n-int count = 1;\n+int count = 2;'],
        ['trial','evidence','sample.json',JSON.stringify({expected:2,actual:1,failed:1,sha256:'a'.repeat(64)})]
      ];
      const files=sample.map(([key,kind,file,text],i)=>{
        fs.writeFileSync(path.join(repo,file),text);
        return {key,kind,path:file,...(i===0?{origin:'ratified'}:{})};
      });
      const plan=a.scopePlan(source,{files,desktop:true});
      assert.equal(a.scope(source).enabled,false);
      assert.throws(()=>a.scopeAllow(source,b.projectKey,plan.digest,true),/records-not-confirmed/);
      a.scopeAllow(source,b.projectKey,plan.digest,true,true);
      assert.equal(a.scopeVerify(source).files.length,5);
      a.meter.configure({autoDelegate:true});a.delivery(true);
      const main=a.work(source,'claim',{object:'ties',stage:'testing',share:true});
      assert.equal(a.work(source,'check',{object:'ties',role:'primary'}).ok,false);
      const study=a.studyStart(source,b.threadKey,target,{role:'review',kind:'doc',object:'ties',digest:plan.digest,
        purpose:'Review the count.',hypothesis:'Ties collapse.',sanitized:true});
      const refs=sample.map(([key,,,text])=>({key,line:1,quote:text.split('\n')[0]}));
      const first={refs,finding:'The count is one.',alternative:'Keep both items.'};
      const messages=[];
      api.sendAg=async(text,id)=>{assert.equal(id,target);messages.push(text);};
      const give=async(row,answer)=>{
        await step();reply(row.id,'BEGIN '+row.id+' doc\n'+JSON.stringify(answer)+'\nEND '+row.id);await step();
      };
      await give(study,{read:files.map(f=>f.key+':1')});
      const read=a.studyNext(source,study.id);
      await give(read,first);
      const final=a.studyNext(source,read.id);
      await give(final,{...first,verdict:'disagree',test:'Use two equal values.',artifact:'Retain duplicate values.'});
      assert.equal(messages.length,3);
      assert.equal(messages.some(m=>m.includes(home)||m.includes(repo)),false);
      assert.ok(!messages[0].includes('int count')&&messages[0].includes(main.owner));
      for(const [i,row]of [study,read,final].entries())assert.ok(messages[i].includes('agentlink-'+row.id+'.txt'));
      assert.ok(messages[1].includes('int count')&&!messages[1].includes('Ties collapse.'));
      assert.ok(messages[2].includes('Ties collapse.'));
      const d=a.candidate(source,final.id);
      a.studyCheck(source,final.id,d.digest,{outcome:'agree',note:'Two entries are required.',refs});
      a.resolveDelivery(source,final.id,d.digest,'adopted','content-reviewed');
      assert.equal(a.studyReport(source,study.id).decision,'confirmed');
      a.work(source,'done',{id:main.id,rev:main.rev});
      assert.equal(a.work(source,'list').active.length,0);
      assert.equal(a.scopeRevoke(source,b.projectKey,true).enabled,false);
    }finally{a.close();worker.close();}
    assert.equal(ds.overlay().includes('agentlink-harness'),true);
  });
});
test('Mac 用户路径可含空格、中文和单引号，命令按参数传递，保留来源与一次性边界',t=>{
  darwin(t,async()=>{
    const native=require('./mac.cjs');
    const exe=path.join(home,'Codex.app','Contents','Resources','codex');
    const project=path.join(home,"A '$ B");
    const env={HOME:home,PATH:'/usr/bin:/bin',LANG:'en_US.UTF-8',TMPDIR:home,OPENAI_API_KEY:'do-not-pass',CODEX_THREAD_ID:'do-not-pass'};
    const calls=[],id=require('node:crypto').randomUUID(),source=require('node:crypto').randomUUID();
    const transport=require('./transport.cjs').createTransport({format:2,exe,project},async(...args)=>{calls.push(args);return {stdout:id}},env);
    const text="中文 ' $HOME ; test";
    assert.equal(await transport.newAg(text,'标题'),id);
    await transport.sendAg(text,id);
    await transport.notifyCodex(source,'a'.repeat(16));
    assert.deepEqual(calls[0].slice(0,2),['agentapi',['new-conversation','--title=标题',text]]);
    assert.deepEqual(calls[1].slice(0,2),['agentapi',['send-message',id,text]]);
    assert.equal(calls[2][0],exe);
    assert.equal(calls[2][2].env.HOME,home);
    assert.equal(calls[2][2].env.OPENAI_API_KEY,undefined);
    assert.ok(calls[2][1].at(-1).includes(native.locations(home).client));
    for(const [,args,opts] of calls){assert.ok(Array.isArray(args));assert.equal(opts.shell,false);}
    assert.equal(native.locations(home).root,path.join(home,'Library','Application Support','AgentLink'));
    assert.equal(native.cleanEnv(env).CODEX_THREAD_ID,undefined);
    assert.equal(native.cleanEnv(env).OPENAI_API_KEY,undefined);
    assert.equal(native.cleanEnv(env).TMPDIR,home);
    assert.equal(calls[0][2].env.OPENAI_API_KEY,undefined);
    assert.equal(native.quote("a'b"),"'a'\\''b'");
    assert.throws(()=>native.quote('x\nrm'),/invalid-test-path/);
    const run=require('./terminal.cjs'),ag=require('./ag-cli.cjs');
    const j={id:'a'.repeat(16),target:id,project,deadline:Date.now()+30000,task:{method:'project'}};
    j.task.dir=path.join(project,'proof-'+j.id+'-'+'b'.repeat(24));
    const line=run.instructions(j)[1];
    assert.equal(line,"/bin/sh './proof-"+j.id+'-'+'b'.repeat(24)+"/run.sh'");
    assert.ok(ag.sameCommand(line,line));
    assert.ok(!ag.sameCommand(line+'; echo fail',line));
    assert.throws(()=>run.instructions({...j,task:{...j.task,dir:path.dirname(project)}}),/invalid-test-path/);
    const local=run.instructions({...j,task:{...j.task,method:'terminal'}})[2],self=run.selfInstructions(j)[2];
    for(const cmd of [self,local]){
      assert.ok(cmd.includes(native.quote(process.execPath)));
      assert.ok(cmd.includes('--permission'));
      assert.doesNotMatch(cmd,/PowerShell|OpenRead|FileShare/);
    }
    const api=require('./quota.cjs');
    const bin=path.join(home,'.local','bin','agy');
    fs.mkdirSync(path.dirname(bin),{recursive:true});
    fs.writeFileSync(bin,'invalid',{mode:0o700});
    await assert.rejects(api.cliExecutable(project,home)(),/invalid-cli/);
    const inbox=require('./receipt.cjs').inbox;
    const brain=path.join(home,'.gemini','antigravity','brain');
    const newChat={id:j.id,action:'new',channel:'scratch'};
    assert.ok(inbox(project,newChat,true,brain).endsWith('agentlink-'+j.id+'.txt'));
    assert.ok(!fs.existsSync(brain));
    assert.throws(()=>inbox(project,{...newChat,target:id},false,brain));
    const changes={alerts:[{group:'codex',level:'critical',window:'weekly',pct:2,reset:null,paused:true}]};
    const spy=[];
    require('./alert.cjs').desktop(changes,(...a)=>{spy.push(a);return {on(){}}});
    assert.equal(spy[0][0],'/usr/bin/osascript');
    assert.equal(spy[0][2].shell,false);
    assert.match(spy[0][1].at(-1),/2%.*暂停/);
  });
});

// This test deliberately cannot "pass" on another OS. It exercises the
// actual shell, restricted Node, FIFO, SQLite receipt and single-use claim.
test('仅 macOS 实机：本地运行受限单测，收取一次回执，拒绝第二次启动',
  {skip:!apple,timeout:35000},async t=>{
  const {openStore}=require('./store.cjs'),{tick}=require('./worker.cjs');
  const {pathToFileURL}=require('node:url');
  const exec=require('node:util').promisify(require('node:child_process').execFile);
  const home=sandbox(t),source=randomUUID(),old=randomUUID(),target=randomUUID(),id=randomUUID();
  const folder=(...parts)=>{const dir=path.join(home,...parts);fs.mkdirSync(dir,{recursive:true});return dir;};
  const project=folder("测试 ' $ 目录"),root=folder('state');
  folder("测试 ' $ 目录",'work');folder('.gemini','antigravity-cli','brain',target);
  const projects=folder('.gemini','config','projects'),files=['sample.test.cjs','math.cjs'];
  fs.writeFileSync(path.join(projects,id+'.json'),JSON.stringify({
    id,name:'本地检查',projectResources:{resources:[{folderUri:pathToFileURL(project).href}]}
  }));
  fs.writeFileSync(path.join(project,files[0]),[
    "const test=require('node:test'),assert=require('node:assert/strict');",
    "test('sum',()=>assert.equal(require('./math.cjs')(4,5),9));",
    "test('read only',()=>{assert.ok(!process.permission.has('fs.write'));",
    "assert.ok(!process.permission.has('fs.read',process.cwd()));assert.ok(!process.permission.has('child'));});"
  ].join('\n'));
  fs.writeFileSync(path.join(project,files[1]),'module.exports=(a,b)=>a+b');
  const cfg={root,project,codex:source,ag:old,home};
  const store=openStore(cfg),worker=openStore(cfg);
  const run=line=>exec('/bin/sh',['-c',line],{cwd:project,timeout:10000,env:{HOME:home,PATH:'/usr/bin:/bin'}});
  try{
    worker.start({base:project,home});
    const opt={id,target,expected:2},p=store.planTest(source,files,'project',opt);
    const job=store.assignTest(source,files,p.threadKey,p.planId,true,'project',opt);
    let first=false,rejected=false;
    const api={
      quota:async()=>({google:{at:Date.now(),gemini:{weekly:{fraction:.8},'5h':{fraction:.8}}}}),
      cli:async(j,text,begin)=>{
        const line=text.split('\n').find(s=>s.startsWith('/bin/sh '));
        assert.match(line,/^\/bin\/sh '\.\/work\/proof-[0-9a-f]{16}-[0-9a-f]{24}\/run\.sh'$/);
        assert.ok(begin());
        const {stdout}=await run(line);
        first=true;
        await assert.rejects(run(line));rejected=true;
        return {body:stdout.trim(),ran:true};
      }
    };
    await tick(worker,api);await tick(worker,api);
    const r=store.read(source,job.id);
    assert.equal(r.status,'received',r.issue);assert.ok(first&&rejected);
    assert.equal(r.execution.result.passed,2);assert.equal(r.execution.result.outcome,'passed');
    assert.equal(store.status(source).target,target);
    assert.deepEqual(fs.readdirSync(path.join(project,'work')).filter(s=>s.startsWith('proof-')),[]);
    const args={id:job.id,target,deadline:Date.now()+25000};
    const {stdout}=await run(require('./terminal.cjs').selfInstructions(args)[2]);
    assert.match(stdout.trim(),/^RESULT [0-9a-f]{16} \d+\+\d+ 0 8\/8 [0-9a-f]{32}$/);
  }finally{store.close();worker.close();}
});
