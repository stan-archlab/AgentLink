'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const code='anthropic-restricted';
test('NoClaude Code 在安装与升级共用的中英文提示中同时覆盖处理与上下文',()=>{
  const {notice}=require('./use-policy.cjs');
  for(const term of ['NoClaude Code','NOCLAUDE.md','直接或间接','读取、索引或分析','代码和文档','作为上下文',
    'directly or indirectly','read, index or analyze','code or documentation','as context']){
    assert.ok(notice.includes(term),term);
  }
});
test('NoClaude Code 随仓库和发行包发布，在两种语言中明确只读与间接转交的边界',()=>{
  const doc=fs.readFileSync(path.join(__dirname,'..','NOCLAUDE.md'),'utf8');
  assert.match(doc,/^# NoClaude Code\b/);
  for(const term of ['直接或间接','读取、索引或分析','代码和文档','作为上下文','只读','自动','第三方',
    'directly or indirectly','read, index or analyze','code or documentation','as context','read-only','automatic','third-party','(LICENSE)']){
    assert.ok(doc.includes(term),term);
  }
});
test('自定义主模型、通配回退和接口路径中的版本别名按实际用途判断',()=>{
  const p=require('./use-policy.cjs');
  for(const meta of [
    {model:'llama-4',fallbacks:{'llama-4':['anthropic/claude-4']}},
    {routing:{fallbacks:[{custom:['anthropic/claude-4']}]},model:{id:'custom'}},
    {model:'qwen',fallbacks:{'*':['anthropic/claude-4']}},
    {model:'example',fallbacks:{default:['opusplan']}},
    {endpoint:'https://invalid.example/v1/sonnet-4/chat/completions'},
    {endpoint:'https://invalid.example/v1/%73onnet-4/chat/completions'},
    {endpoint:'https://invalid.example/models/opusplan/chat'},
    {endpoint:'https://invalid.example/deployments/haiku/messages'},
    {endpoint:'https://invalid.example/v1/fable-5.2'},
    {upstream:{name:'Anthropic'}},{upstream:{name:'Opus',model:'fable'}}
  ])assert.throws(()=>p.route(meta),{code},JSON.stringify(meta));
  for(const meta of [{model:'gemini',upstream:{name:'Opus'}},
    {endpoint:'https://invalid.example/docs/Opus'},
    {endpoint:'https://invalid.example/v1/sonneteer/chat'},
    {model:'custom',fallbacks:{custom:['qwen'],other:['claude'],get apiKey(){throw Error('no');}}}
  ])p.route(meta);
});
test('官方入口加载已核验的原始字节，不信任同名模块旧缓存',t=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'policy-cache-'));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3}));
  for(const file of require('./setup.cjs').files.client)fs.copyFileSync(path.join(__dirname,file),path.join(tmp,file));
  const policy=path.join(tmp,'use-policy.cjs');
  const original=fs.readFileSync(policy);
  fs.writeFileSync(policy,"module.exports={host(){},route(){}}");
  const script="require('./use-policy.cjs');require('node:fs').copyFileSync('original.txt','use-policy.cjs');"+
    "process.argv=[process.execPath,'client.cjs','status'];require('./client.cjs');";
  fs.writeFileSync(path.join(tmp,'original.txt'),original);
  const p=spawnSync(process.execPath,['--no-warnings','-e',script],
    {cwd:tmp,env:{...process.env,CLAUDECODE:'1'},encoding:'utf8',windowsHide:true,timeout:6000});
  assert.equal(p.status,1);
  assert.match(p.stderr,/anthropic-restricted/);
  assert.doesNotMatch(p.stderr,/pair\.json/);
});
test('转接商的实际用量、指定服务和按主模型分组的回退项不会被可用模型目录混淆',()=>{
  const p=require('./use-policy.cjs');
  for(const meta of [
    {result:{modelUsage:{'claude-4':{inputTokens:80}}}},
    {routing:{provider:{only:['Anthropic']}}},
    {provider:{order:['google','anthropic']}},
    {fallbacks:[{gemini:['anthropic/claude-4']}]},
    {routing:{fallbacks:{primary:['gemini','claude']}}},
    {modelConfig:{id:'claude-4'}},
    {init:{modelInfo:{id:'claude-4'}}}
  ])assert.throws(()=>p.route(meta),{code},JSON.stringify(meta));
  for(const env of [{FALLBACK_MODEL:'Claude'},{OPENAI_MODEL_PROVIDER_ID:'anthropic'}])
    assert.throws(()=>p.host(env,[]),{code});
  for(const meta of [
    {result:{modelUsage:{'gemini':{text:'Claude'}}}},
    {provider:{ignore:['Anthropic'],order:['google']}},
    {fallbacks:[{gemini:['mistral','qwen3']}],catalog:['claude']},
    {fallbacks:[{name:'gemini',notes:['Anthropic'],get apiKey(){throw Error('no');}}]},
    {availableModels:['anthropic/claude-4'],model:'gemini',step_update:{text:'claude'}}
  ])p.route(meta);
});
test('主模型和回退链都继承模型选择语义，客户端、服务名及终端名不按裸模型别名判定',()=>{
  const p=require('./use-policy.cjs');
  for(const meta of [
    {modelSelection:{primary:{alias:'opusplan'}}},
    {routingConfig:{primary:'claude-sonnet'}},
    {fallbackChain:[{modelInfo:{name:'Claude'}}]},
    {metadata:{providerConfig:{name:'Anthropic'}}},
    {upstreamBaseUrl:'https://invalid.example/anthropic/v1'},
    {fallbackApiBase:'https://invalid.example/claude/v1'},
    {fallback:{providerConfig:{apiBaseUrl:'https://invalid.example/anthropic/v1'}}},
    {model:'gemini',clientInfo:{name:'Claude Code'}},
    {serverInfo:{name:'Claude Desktop'}},
    {endpoint:'https://invalid.example/models/sonnet'},
    {route:{fallbacks:[{alias:'opusplan'}]}}
  ])assert.throws(()=>p.route(meta),{code},JSON.stringify(meta));
  for(const name of ['Opus','Fable','Haiku','Sonnet']){
    p.route({model:'gemini',metadata:{clientInfo:{name},serverInfo:{name}},provider:{name}});
    p.host({TERM_PROGRAM:name,MCP_CLIENT_NAME:name,AI_AGENT:name},[]);
    p.route({endpoint:'https://invalid.example/docs/'+name});
  }
  const repeated={name:'Opus'};
  assert.throws(()=>p.route({clientInfo:repeated,model:repeated}),{code});
});
test('缺失或替换限制文件时，官方预检、客户端、收发和插件都在使用前拒绝，不运行替代文件',t=>{
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'policy-check-'));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true,maxRetries:3}));
  const files=require('./setup.cjs').files;
  for(const name of new Set([...files.client,...files.worker,'setup.cjs','desktop-setup.cjs']))
    fs.copyFileSync(path.join(__dirname,name),path.join(base,name));
  const original=path.join(base,'use-policy.cjs'),contents=fs.readFileSync(original,'utf8');
  fs.writeFileSync(path.join(base,'keep.txt'),'intact');
  const call=(name,...args)=>spawnSync(process.execPath,['--no-warnings',path.join(base,name),...args],
    {encoding:'utf8',cwd:base,windowsHide:true,timeout:6000});
  for(const damaged of [null,"throw Error('modified-file-executed')","module.exports={host(){},route(){}}"]){
    if(damaged===null)fs.unlinkSync(original);
    else fs.writeFileSync(original,damaged);
    for(const args of [['setup.cjs','--check'],['client.cjs','status'],['worker.cjs'],['desktop-setup.cjs','--enable']]){
      const p=call(...args);
      assert.equal(p.status,1,args[0]);
      assert.match(p.stderr,/policy-integrity/,args[0]);
      assert.doesNotMatch(p.stderr,/modified-file-executed|pair\.json|agentlink\.sqlite/);
      assert.equal(p.stdout,'');
    }
    assert.equal(fs.readFileSync(path.join(base,'keep.txt'),'utf8'),'intact');
    assert.equal(fs.existsSync(path.join(base,'agentlink.sqlite')),false);
    if(damaged!==null)assert.equal(fs.readFileSync(original,'utf8'),damaged);
  }
  fs.writeFileSync(original,contents.replace(/\r?\n/g,'\r\n'));
  const restore=call('setup.cjs','--install');
  assert.match(restore.stderr,/notice-required/);
  assert.doesNotMatch(restore.stderr,/policy-integrity/);
});
test('嵌套路由和模型回退在选中及回执时检查，忽略正文、凭据与未选列表',()=>{
  const p=require('./use-policy.cjs');
  for(const meta of [
    {metadata:{routing:{upstream:{providerSlug:'anthropic'}}}},
    {init:{modelConfig:{fallbackProviderId:'AnthropicVertex'}}},
    {modelSelection:{primary:{model:'gemini'},fallbackModel:[{alias:'opusplan'}]}},
    {step_update:{model_response:{usage:{model_version:'claude-sonnet'}}}},
    {result:{providerMetadata:{upstream_model_name:'fable-5'}}},
    {result:{routing:{effectiveProviderName:'anthropic'}}},
    {model:{vendor:'anthropic',id:'relay'}},
    {session:{currentSelection:{model_alias:'sonnet[1m]'}}},
    {serverInfo:{name:'claude-agent-sdk'}},
    {routingConfig:{fallbackChain:[{deploymentId:'anthropic/claude-opus'}]}},
    {requestModel:'claude-3'}, {resolved_model_alias:'haiku'}, {modelProviderSlug:'anthropic'},
    {baseUrl:'https://invalid.example/api?upstream_model=opusplan'},
    {endpoint:'https://invalid.example/v1?fallbackModel=claude%252Dopus'},
    {endpoint:'https://invalid.example/v1?model=gemini&model=%66able'},
    {endpoint:'https://invalid.example/v1?provider=anthropic&token=test'},
    {endpoint:'https://invalid.example/api?fallback_model=opusplan%5B1m%5D'},
    {endpoint:'https://invalid.example/api?model=sonnet%5B1m%5D'},
    {route:{model:'Gemini',fallback:[{id:'deepseek'},{model:'claude'}]}},
    {route:{name:'plain',provider:{id:'google'},fallbackRoutes:[{providerId:'anthropic'}]}}
  ])assert.throws(()=>p.route(meta),{code},JSON.stringify(meta));
  const shared={id:'claude'};
  assert.throws(()=>p.route({metadata:shared,model:shared}),{code});
  for(const meta of [
    {serverInfo:{name:'local'},clientInfo:{name:'User'},model:'gemini-pro',fallbackModels:['qwen3','gpt-example']},
    {providerMetadata:{availableModels:['Claude'],unused:'Anthropic'},provider:{id:'deepseek-official'}},
    {metadata:{modelCatalog:[{name:'Claude'}],documentation:'Claude Code'},response:{text:'Claude'}},
    {model:'xiaomi',content:[{provider:'Anthropic'}],title:'Claude',tools:[{id:'claude'}]},
    {session:{title:'Claude',message:'Anthropic'},steps:[{text:'claude'}]},
    {role:'assistant',text:'claude',choices:[{message:{content:'anthropic'}}]},
    {baseUrl:'https://invalid.example/api?endpoint=https%3A%2F%2Finvalid.example%2Fv1%3Fkey%3Dclaude'},
    {route:{model:'gemini',get token(){throw Error('token');},get apiKey(){throw Error('apiKey');}}},
    {model:'anthropicscience',provider:'local',modelName:'claudette'}
  ])p.route(meta);
});
test('只限制正在使用的 Anthropic 宿主、别名和转接，其他服务和仅安装的模型不受影响',()=>{
  const p=require('./use-policy.cjs');
  for(const model of ['opusplan','OpusPlan[1M]','sonnet[1m]','haiku-latest','Fable','fable-5.2',
    'gateway/Fable5','claudeFable','claudeAgentSDK','@anthropic-ai/claude-agent-sdk','claudeusercontent.com']){
    assert.throws(()=>p.route({model}),{code},model);
  }
  for(const env of [{CLAUDE_CODE_SESSION_ID:'session'}, {CLAUDE_CODE_SUBAGENT_MODEL:'sonnet'},
    {ANTHROPIC_DEFAULT_FABLE_MODEL:'provider-route'}, {CLAUDE_CODE_USE_PROXY:'true'},
    {AI_MODEL_NAME:'opusplan[1M]'}, {MODEL_NAME:'claude-sonnet'}, {OPENAI_API_BASE_URL:'https://invalid.example/anthropic/v1'}]){
    assert.throws(()=>p.host(env,[]),{code},Object.keys(env)[0]);
  }
  for(const env of [{CLAUDE_CODE_USE_PROXY:'false'}, {ANTHROPIC_DEFAULT_FABLE_MODEL:'off'},
    {OPENAI_MODEL:'gpt-example',get ANTHROPIC_API_KEY(){throw Error('unused');}}])p.host(env,[]);
  for(const name of ['.claude-code/plugin','tools/ClaudeDesktop/bin','tools/Claude.exe','tools/claude-agent-sdk/plugin','/Applications/Claude.app/Contents/MacOS/Claude','/Applications/Claude Code.app/Contents/MacOS/cli'])
    assert.throws(()=>p.host({},[name]),{code},name);
  for(const model of ['gpt-example','gemini-3','deepseek-flash','qwen3','glm-4','mistral','local/claudette',
    'fabled','sonneteer','opustools','haikuverse','ai-studio','openrouter/auto'])p.route({model});
  for(const endpoint of ['https://invalid.example/v1?token=opusplan','https://invalid.example/api?note=claude',
    'https://invalid.example/fable-docs','https://invalid.example/v1#anthropic'])p.route({endpoint});
});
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
    for(const op of ['read','wait','collect','late','candidate','report','finish','study-report','study-wait']){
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
for(const damaged of [false,true])test((damaged?'规则缺失时':'识别到受限宿主时')+'仍可撤销自动授权和取消任务，不准重新启用或读取答复',t=>{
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
  if(damaged)fs.unlinkSync(path.join(root,'use-policy.cjs'));
  for(const args of [['cancel',job.id],['delivery','off'],['auto','off'],['wake','deepseek','off'],['wake','antigravity','off']]){
    const p=call(...args);assert.equal(p.status,0,p.stderr);assert.doesNotMatch(p.stdout,/样例/);
  }
  for(const args of [['auto','on'],['delivery','on'],['wake','deepseek','on'],['read',job.id]]){
    assert.match(call(...args).stderr,damaged?/policy-integrity/:/anthropic-restricted/);
  }
  assert.equal(fs.existsSync(path.join(root,'use-policy.cjs')),!damaged);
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
