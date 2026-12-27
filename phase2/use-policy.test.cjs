'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const code='anthropic-restricted';
const run=(file,args,env,cwd)=>spawnSync(process.execPath,['--no-warnings',path.join(__dirname,file),...args],
  {env:{...process.env,...env},encoding:'utf8',cwd,windowsHide:true,timeout:6000});
test('Claude Code 宿主或活动代理入口在读取配对前停止，保留文件，不记录路由值',t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'policy-'));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const marker=path.join(temp,'keep.txt');
  fs.writeFileSync(marker,'keep');
  for(const [file,args,env] of [
    ['client.cjs',['status'],{CLAUDECODE:'1'}],
    ['client.cjs',['ds-status'],{OPENAI_MODEL:'openrouter/anthropic/claude-sonnet-4'}],
    ['worker.cjs',[],{CLAUDE_CODE_CHILD_SESSION:'1'}],
    ['setup.cjs',['--install','--codex',process.execPath],{ANTHROPIC_BASE_URL:'https://invalid.example/hidden-route'}],
    ['desktop-setup.cjs',['--enable'],{CLAUDE_PLUGIN_ROOT:'hidden-route'}]
  ]){
    const p=run(file,args,env,temp);
    assert.equal(p.status,1);
    assert.match(p.stderr,/anthropic-restricted/);
    assert.match(p.stderr,/Claude/);
    assert.doesNotMatch(p.stderr,/hidden-route|openrouter|pair\.json/);
    assert.deepEqual(fs.readdirSync(temp),['keep.txt']);
    assert.equal(fs.readFileSync(marker,'utf8'),'keep');
  }
});
test('标识覆盖已知宿主与命名的转接，不读取密钥、不用用户写的文字或仅列出的模型判断',()=>{
  const p=require('./use-policy.cjs');
  for(const env of [{CLAUDECODE:'1'},{CLAUDE_CODE_ENTRYPOINT:'cli'},{CLAUDE_PROJECT_DIR:'sample'},
    {CODEX_MODEL_PROVIDER:'Anthropic'},{OPENAI_BASE_URL:'https://invalid.example/anthropic/v1'},
    {OPENROUTER_MODEL:'us.anthropic.claude-3-5-haiku'},{LLM_MODEL:'ＣＬＡＵＤＥ-4'}])
    assert.throws(()=>p.host(env,[]),{code});
  for(const name of ['.claude/skills/agentlink','tools\\@anthropic-ai\\claude-code\\bin','Claude Code/plugins/tool'])
    assert.throws(()=>p.host({},[name]),{code});
  p.host({CLAUDECODE:'0',get ANTHROPIC_API_KEY(){throw Error('must not read');},CLAUDE_CODE_CHILD_SESSION:'false',
    OPENAI_MODEL:'gpt-example'},['notes/claude-comparison','claudette/notes']);
  for(const meta of [
    {provider:'anthropic'}, {model:'claude-3'}, {modelProvider:'anthropic-bedrock'},
    {metadata:{activeModel:{id:'claude-sonnet-4'}}}, {model_config:{model_id:'publishers/anthropic/models/claude'}},
    {route:{fallbacks:[{model:'Claude Opus'}]}}, {base_url:'https://invalid.example/%61nthropic/v1'},
    {model:'deepseek-claude-proxy'}, {endpoint:'api.anthropic.com'}, {selected_model:'claude.ai'},
    {provider:{name:'Anthropic, PBC'}},{modelName:'sonnet-4.5'}, {model:'Opus'},
    {fallbackModels:['anthropic/claude-4']},{fallbackProvider:'anthropic'},
    {metadata:{modelSelection:{id:'claude-4'}}},{init:{selected_model_name:'Claude Sonnet 4'}},
    {result:{actualModelId:'anthropic/claude-4'}},{endpoint:'https://invalid.example/api?model=claude-4'},
    {apiType:'anthropic'},{providerConfig:{providerName:'anthropic'}},{model:{family:'Claude'}},
    {endpoint:'https://invalid.example/route?fallback_model=anthropic/claude-4'},
    {endpoint:'https://invalid.example/route?model_provider=anthropic'}
  ])assert.throws(()=>p.route(meta),{code});
  const address=new URL('https://invalid.example/v1');address.username='claude';
  for(const meta of [null,{}, {model:'deepseek-flash',provider:'deepseek-account'},
    {group:'3p',model:'gemini',title:'Claude Code',prompt:'Anthropic',response:'Claude',provider:'google'},
    {availableModels:['claude-4'],content:{model:'Claude'},model:'claudette'}, {model:'opaque-gateway'},
    {endpoint:'https://invalid.example/v1?key=demo-claude-test'}, {baseUrl:address.href}])
    p.route(meta);
});
test('安装预检与正式安装都显示中英文风险提醒，安装前需要明确确认已读',()=>{
  for(const action of ['--check','--install']){
    const p=run('setup.cjs',[action,'--codex','invalid'],{});
    assert.match(p.stderr,/Anthropic/);assert.match(p.stderr,/误判/);assert.match(p.stderr,/false positives/i);
    if(action==='--install')assert.match(p.stderr,/notice-required/);
  }
});
test('空白用户安装只能在已读后写入，识别到受限来源不会消耗取件状态',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'agentlink-notice-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:4}));
  const exe=path.join(root,'codex.exe'),source=randomUUID();
  fs.writeFileSync(exe,'fixture only');
  const options={env:{...process.env,HOME:root,USERPROFILE:root,CODEX_THREAD_ID:source},
    encoding:'utf8',cwd:root,windowsHide:true,timeout:8000};
  const invoke=(...args)=>spawnSync(process.execPath,['--no-warnings',...args],options);
  assert.equal(invoke('-p',"require('node:os').homedir()").stdout.trim(),root);
  const install=(...args)=>invoke(path.join(__dirname,'setup.cjs'),...args,'--codex',exe);
  const scripts=path.join(root,'.codex','skills','agentlink','scripts');
  assert.match(install('--install').stderr,/notice-required/);
  assert.equal(fs.existsSync(scripts),false);
  assert.equal(JSON.parse(install('--check').stdout).installed,false);
  assert.equal(fs.existsSync(scripts),false);
  const result=install('--install','--acknowledge-notice');
  assert.equal(result.status,0,result.stderr);
  assert.equal(JSON.parse(result.stdout).installed,true);
  const cfg=JSON.parse(fs.readFileSync(path.join(scripts,'pair.json'),'utf8'));
  cfg.codex=source;cfg.ag=randomUUID();
  fs.writeFileSync(path.join(scripts,'pair.json'),JSON.stringify(cfg));
  const s=require('./store.cjs').openStore(cfg,Date.now,cfg.project);
  try{
    const {tick}=require('./worker.cjs');
    const api={quota:async()=>({google:{at:Date.now(),gemini:{'5h':{fraction:.7},weekly:{fraction:.7}}}}),
      sendAg:async()=>{},notifyCodex:async()=>{}};
    s.start();const job=s.submit(source,'例题',true);
    await tick(s,api);
    fs.writeFileSync(path.join(cfg.root,'replies',job.id+'.txt'),cfg.ag+'\n仅供合规取件');
    await tick(s,api);
    assert.equal(s.read(source,job.id).notify,'queued');
    // Stub only this temporary profile's source lookup, never the live client.
    fs.writeFileSync(path.join(scripts,'readers.cjs'),"exports.assertSource=async()=>{require('./use-policy.cjs').route({model:'claude-4'})}");
    for(const op of ['read','wait','collect','late','candidate','report','finish']){
      const r=spawnSync(process.execPath,['--no-warnings',path.join(scripts,'client.cjs'),op,job.id],{...options,cwd:cfg.project});
      assert.equal(r.status,1,op);assert.match(r.stderr,/anthropic-restricted/);
      assert.equal(r.stdout,'');
    }
    assert.equal(s.read(source,job.id).notify,'queued');
    assert.equal(s.collect(source,job.id).body,'仅供合规取件');
  }finally{s.close();}
});
test('反重力只保留所需的会话字段，遇到受限模型拒绝继续，不泄露路由明文',async()=>{
  const {createTransport}=require('./transport.cjs');
  const target=randomUUID(),cfg={format:2,exe:'C:\\Program Files\\Codex\\codex.exe',project:'D:\\Example Project'};
  const t=createTransport(cfg,async()=>({stdout:JSON.stringify({conversationMetadata:{
    conversationId:target,selectedModel:{provider:'hidden-route/anthropic'}}})}),{});
  await assert.rejects(t.metadata(target),e=>e.code===code&&!e.message.includes('hidden-route'));
  const mixed=createTransport(cfg,async()=>({stdout:JSON.stringify({conversationId:target,projectId:'work.v1',model:'gemini'})}),{});
  await assert.rejects(mixed.metadata(target),{code:'project-unverified'});
  assert.deepEqual(await mixed.metadata(target,{routeOnly:true}),{conversationId:target});
});
test('第三方转接标识在送达后才出现时拒收，普通文本中的同名词不影响收发',async()=>{
  const {createTransport}=require('./transport.cjs');
  const target=randomUUID(),cfg={format:2,exe:'C:\\Program Files\\Codex\\codex.exe',project:'D:\\Example Project'};
  let calls=0;
  const make=info=>createTransport(cfg,async()=>{
    calls++;return {stdout:JSON.stringify({conversationId:target,...info})};
  },{});
  const restricted=make({result:{model:'openrouter/anthropic/claude-4'}});
  await assert.rejects(restricted.sendAg('问题',target),{code});
  await assert.rejects(restricted.newAg('问题','用例'),{code});
  assert.equal(await make({title:'Claude',response:'Claude Code'}).newAg('问题','示例'),target);
  assert.equal(calls,3);
});
test('来源识别只留下当前会话的禁止信号，不保留凭证、路由、正文或其他会话信息',()=>{
  const {originInfo}=require('./readers.cjs'),id=randomUUID();
  const thread={id,modelProvider:'anthropic',title:'sample',turns:[],reasoningEffort:'persistent'};
  assert.deepEqual(originInfo(id,thread),{id,restricted:true});
  assert.equal(originInfo(randomUUID(),thread),undefined);
  assert.equal(originInfo(id,{id,title:'Claude',turns:[]}),undefined);
  assert.deepEqual(originInfo(id,{...thread,modelProvider:'openai',cwd:'folder'}),{id,cwd:'folder',turns:[],reasoningEffort:'persistent'});
});
test('桌面会话已选受限模型时不交题，候选模型列表和普通对话正文不造成误判',async()=>{
  const {perform,answer}=await import('./harness-runtime.mjs');
  const workspace=randomUUID(),session='session-'+randomUUID(),cwd=os.tmpdir();
  const input={op:'ask',session,workspace,key:'1111111111111111',question:'一加一',deadline:Date.now()+15000};
  let sent=false;
  const agent={id:session,status:'idle',session:{header:{cwd}},ctx:{tools:{restrict:()=>()=>{},guard:()=>()=>{}}},
    model:{current:()=>({provider:'deepseek-official',model:'deepseek-flash',endpoint:'api.anthropic.com'})},
    followup(){sent=true;}};
  const ctx={get:k=>({
    agentDefaultModel:{currentSelection:()=>({model:'deepseek-flash',provider:'deepseek-official',availableModels:['Claude']})},
    workspaceRegistry:{archivedSessionIds:[],resolveByPath:async()=>({id:workspace,path:cwd,sessionIds:[session]})},
    sessionQuery:{observeSession:async()=>({header:{id:session,cwd},[Symbol.dispose](){}})}
  })[k]};
  await assert.rejects(perform(ctx,input,cwd,()=>true,{resolveAgent:async()=>({agent})}),{code});
  assert.equal(sent,false);
  const message={content:[{type:'text',text:'Claude Code'}]};
  const events=[{type:'turn/start'},{type:'user/message',data:{id:'t',source:{kind:'user'}}},
    {type:'assistant/message',data:{message}},{type:'turn/end',seq:4,data:{reason:{kind:'completed'}}}];
  assert.equal(answer(events,'t').body,'Claude Code');
  events[0].data={model:'third-party/anthropic/claude-4'};
  assert.throws(()=>answer(events,'t'),{code});
  delete events[0].data;
  message.model='third-party/anthropic/claude-4';
  assert.throws(()=>answer(events,'t'),{code});
});
test('识别到受限宿主仍可撤销自动授权和取消任务，不准重新启用或读取答复',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'agentlink-stop-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:4}));
  const source=randomUUID(),config={root,project:root,codex:source,ag:randomUUID()};
  for(const f of require('./setup.cjs').files.client)fs.copyFileSync(path.join(__dirname,f),path.join(root,f));
  fs.writeFileSync(path.join(root,'pair.json'),JSON.stringify(config));
  const s=require('./store.cjs').openStore(config);
  let job;
  try{s.start();s.meter.configure({autoDelegate:true});s.delivery(true);job=s.submit(source,'样例');}finally{s.close();}
  const call=(...args)=>spawnSync(process.execPath,['--no-warnings',path.join(root,'client.cjs'),...args],
    {env:{...process.env,CODEX_THREAD_ID:source,CLAUDECODE:'1'},encoding:'utf8',cwd:root,windowsHide:true,timeout:5000});
  for(const args of [['cancel',job.id],['delivery','off'],['auto','off'],['wake','deepseek','off']]){
    const p=call(...args);assert.equal(p.status,0,p.stderr);assert.doesNotMatch(p.stdout,/样例/);
  }
  for(const args of [['auto','on'],['delivery','on'],['wake','deepseek','on'],['read',job.id]]){
    assert.match(call(...args).stderr,/anthropic-restricted/);
  }
});
test('Harness 在工作区创建前拒绝能识别的转接，普通模型依然可用',async()=>{
  const {perform}=await import('./harness-runtime.mjs');
  const input={op:'pair',session:'session-'+randomUUID(),title:'验收',workspace:null,key:'1111111111111111'};
  for(const selection of [{provider:'deepseek-official',model:'deepseek-claude-proxy'},
    {provider:'deepseek-account',model:'deepseek-flash',baseURL:'api.anthropic.com'},
    {provider:'anthropic',model:'claude-4'}]){
    let touched=false;
    const ctx={get(k){return k==='agentDefaultModel'?{currentSelection:()=>selection}:
      {resolveByPath:async()=>null,create:async()=>{touched=true;}};}};
    await assert.rejects(perform(ctx,input,process.cwd(),()=>true),{code,notStarted:true});
    assert.equal(touched,false);
  }
});
