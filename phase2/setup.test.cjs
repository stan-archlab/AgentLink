'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {setup,files}=require('./setup.cjs');
function example(t){
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'AgentLink new user '));
  const home=path.join(base,'demo'),project=path.join(base,'agentlink'),src=path.join(project,'phase2');
  const exe=path.join(base,'program','codex.exe'),node=process.execPath;
  fs.mkdirSync(src,{recursive:true});fs.mkdirSync(home);
  const put=f=>{fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,'test');};
  put(exe);put(path.join(home,'AppData','Local','Programs','antigravity','resources','bin','language_server.exe'));
  for(const f of new Set([...files.client,...files.worker,'SKILL.md']))fs.copyFileSync(path.join(__dirname,f),path.join(src,f));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true,maxRetries:4}));
  return {home,project,exe,node};
}
test('全新安装不依赖开发机或第一阶段，初始映射为空，所有自主及唤醒开关默认关闭',t=>{
  const cfg=example(t);
  const check=setup({...cfg,google:true});
  assert.equal(check.installed,false);assert.equal(fs.existsSync(check.skill),false);assert.equal(fs.existsSync(check.sidecar),false);
  const v=setup({...cfg,google:true,approved:true});
  assert.equal(v.installed,true);
  const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
  const client=path.join(v.skill,'scripts');
  const c=read(path.join(client,'pair.json')),w=read(path.join(v.sidecar,'pair.json'));
  assert.deepEqual(c,w);assert.equal(c.format,2);assert.equal(c.codex,undefined);assert.equal(c.ag,undefined);
  assert.deepEqual(Object.keys(c).sort(),['exe','format','project','root']);
  const manifest=read(path.join(v.sidecar,'sidecar.json'));
  assert.equal(manifest.enabled,undefined);assert.equal(manifest.restart_policy,'never');
  for(const f of files.client)assert.equal(fs.readFileSync(path.join(client,f),'utf8'),fs.readFileSync(path.join(__dirname,f),'utf8'));
  for(const f of files.worker)assert.equal(fs.readFileSync(path.join(v.sidecar,f),'utf8'),fs.readFileSync(path.join(__dirname,f),'utf8'));
  const s=require(path.join(client,'store.cjs')).openStore(c),id=randomUUID();
  try{
    const r=s.status(id);assert.equal(r.binding,'unbound');assert.equal(r.quota.policy.autoDelegate,false);
    assert.equal(r.quota.policy.maxRounds,null);assert.equal(r.quota.policy.timeoutMinutes,10);assert.equal(r.online,false);
    assert.equal(r.target,null);
    const dispatch=require(path.join(v.sidecar,'transport.cjs')).createTransport(w,()=>{throw Error('unexpected');});
    assert.equal(typeof dispatch.newAg,'function');
    const peer=require(path.join(client,'harness.cjs')).link(c,cfg.project,id);
    try{
      assert.equal(peer.wake('antigravity').enabled,false);assert.equal(peer.wake('deepseek').enabled,false);
      assert.equal(peer.status().binding,'unbound');
    }finally{peer.close();}
  }finally{s.close();}
  assert.throws(()=>setup({...cfg,google:true,approved:true}),/destination-exists/);
});
test('从其他源目录安装时核对实际要写入的规则内容，校验失败不创建任何安装路径',t=>{
  const cfg=example(t);
  const source=path.join(cfg.project,'phase2','use-policy.cjs');
  const saved=fs.readFileSync(source);
  fs.appendFileSync(source,'\n// changed\n');
  for(const approved of [false,true]){
    assert.throws(()=>setup({...cfg,google:true,approved}),{code:'policy-integrity'});
    for(const dir of ['.codex','.gemini','Documents'])assert.equal(fs.existsSync(path.join(cfg.home,dir)),false);
  }
  fs.writeFileSync(source,saved);
  assert.equal(setup({...cfg,google:true}).installed,false);
});
test('不接反重力时不创建或依赖 Google 目录，安装不会改写账密和现有配置',t=>{
  const cfg=example(t);const settings=path.join(cfg.home,'.gemini','config','config.json');
  fs.mkdirSync(path.dirname(settings),{recursive:true});fs.writeFileSync(settings,'{"other":1}');
  const v=setup({...cfg,approved:true});
  assert.equal(v.sidecar,null);assert.equal(fs.readFileSync(settings,'utf8'),'{"other":1}');
  assert.equal(fs.existsSync(path.join(cfg.home,'.gemini','config','sidecars','agentlink')),false);
  assert.equal(fs.existsSync(path.join(v.skill,'scripts','harness-runtime.mjs')),true);
  assert.equal(fs.existsSync(path.join(v.root,'partners.sqlite')),false);
});
test('发布安装器遇到冲突或缺文件会在写入前退出，不接受其他可执行程序',t=>{
  const cfg=example(t),full={...cfg,google:true,approved:true};
  assert.throws(()=>setup({...full,exe:process.execPath}),/invalid-codex/);
  const settings=path.join(cfg.home,'.gemini','config','config.json');
  fs.mkdirSync(path.dirname(settings),{recursive:true});fs.writeFileSync(settings,'{"sidecars":{"AgentLink":{}}}');
  assert.throws(()=>setup(full),/sidecar-conflict/);
  fs.writeFileSync(settings,'{}');
  fs.unlinkSync(path.join(cfg.project,'phase2','client.cjs'));
  assert.throws(()=>setup(full),/invalid-file/);
  assert.equal(fs.existsSync(path.join(cfg.home,'.codex','skills','agentlink')),false);
});
test('预检按原生客户端、Google CLI 完整性和测试运行器分别提示缺项，不触发安装',async t=>{
  const cfg=example(t),{capabilities}=require('./setup.cjs');
  const read=()=>capabilities({...cfg,google:true});
  const empty=await read();
  assert.deepEqual(empty,{googleCli:'missing',testNode:'missing',harness:'missing'});
  const put=f=>{fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,'fixture');};
  const harness=path.join(cfg.home,'AppData','Local','Programs','DeepSeek Harness');
  put(path.join(harness,'DeepSeek Harness.exe'));put(path.join(harness,'resources','app.asar'));
  put(path.join(cfg.home,'.cache','codex-runtimes','codex-primary-runtime','dependencies','node','bin','node.exe'));
  put(path.join(cfg.project,'work','agentlink-tools','agy.exe'));
  assert.deepEqual(await read(),{googleCli:'unverified',testNode:'present',harness:'present'});
  assert.deepEqual(await capabilities(cfg),{googleCli:'not-selected',testNode:'not-selected',harness:'present'});
  assert.equal(fs.existsSync(path.join(cfg.home,'.codex','skills')),false);
});
test('桌面加载器默认不注册，保留既有配置，安装幂等，关闭仅移除自己的段落',t=>{
  const cfg=example(t),v=setup({...cfg,approved:true});
  const d=path.join(cfg.home,'.dsh','profiles','desktop'),f=path.join(d,'cordis.patch.yml');
  fs.mkdirSync(d,{recursive:true});
  const original='# 原有配置\r\n- id: custom-settings\r\n  disabled: true\r\n';
  fs.writeFileSync(f,original);
  const change=op=>require('./desktop-setup.cjs').manage(cfg.home,op);
  assert.equal(change('--check').configured,false);assert.equal(fs.readFileSync(f,'utf8'),original);
  assert.equal(change('--enable').changed,true);
  const content=fs.readFileSync(f,'utf8');
  assert.ok(content.startsWith(original));assert.match(content,/harness-desktop\.mjs/);
  assert.equal(change('--enable').changed,false);assert.equal(change('--check').configured,true);
  const suffix='- id: another-setting\r\n  disabled: true\r\n';fs.appendFileSync(f,suffix);
  assert.equal(change('--disable').configured,false);assert.equal(fs.readFileSync(f,'utf8'),original+suffix);
  assert.equal(change('--disable').changed,false);
  assert.equal(fs.existsSync(path.join(v.root,'ds-desktop','enabled')),false);
  const saved=fs.readdirSync(d).filter(n=>n.endsWith('.bak')).map(n=>fs.readFileSync(path.join(d,n),'utf8'));
  assert.ok(saved.includes(original));assert.ok(saved.includes(content+suffix));
});
test('规则丢失后仍能停用桌面插件且保留原配置，不允许再次启用',t=>{
  const cfg=example(t),src=path.join(cfg.project,'phase2');
  setup({...cfg,approved:true});
  const dir=path.join(cfg.home,'.dsh','profiles','desktop'),file=path.join(dir,'cordis.patch.yml');
  fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(file,'- id: keep-this\n');
  const script=path.join(src,'desktop-setup.cjs');
  fs.copyFileSync(path.join(__dirname,'desktop-setup.cjs'),script);
  const call=arg=>require('node:child_process').spawnSync(process.execPath,['--no-warnings',script,arg],
    {encoding:'utf8',windowsHide:true,cwd:cfg.project,timeout:6000,
      env:{...process.env,DSH_HOME:'',HOME:cfg.home,USERPROFILE:cfg.home}});
  assert.equal(call('--enable').status,0);
  fs.unlinkSync(path.join(src,'use-policy.cjs'));
  assert.match(call('--enable').stderr,/policy-integrity/);
  const p=call('--disable');assert.equal(p.status,0,p.stderr);
  assert.equal(fs.readFileSync(file,'utf8'),'- id: keep-this\n');
});
test('停用中断后可凭完整的受管配置段恢复，拒绝修改指向无关目录的段落',t=>{
  const cfg=example(t),v=setup({...cfg,approved:true});
  const d=path.join(cfg.home,'.dsh','profiles','desktop'),f=path.join(d,'cordis.patch.yml');
  const change=op=>require('./desktop-setup.cjs').manage(cfg.home,op);
  fs.mkdirSync(d,{recursive:true});fs.writeFileSync(f,'- id: owned-by-user\n');
  change('--enable');
  const body=fs.readFileSync(f,'utf8'),marker=path.join(v.root,'ds-desktop','enabled');
  fs.unlinkSync(marker);
  const altered=body.replace('/ds-desktop/','/user-plugin/');
  assert.notEqual(altered,body);
  fs.writeFileSync(f,altered);
  assert.throws(()=>change('--disable'),/profile-conflict/);
  assert.equal(fs.readFileSync(f,'utf8'),altered);
  fs.writeFileSync(f,body);
  assert.equal(change('--disable').changed,true);
  assert.equal(fs.readFileSync(f,'utf8'),'- id: owned-by-user\n');
  assert.equal(change('--disable').changed,false);
});
test('不改写冲突或无法核实的桌面配置与安装文件，可无损还原空白配置',t=>{
  const cfg=example(t),v=setup({...cfg,approved:true}),d=path.join(cfg.home,'.dsh','profiles','desktop');
  const f=path.join(d,'cordis.patch.yml'),change=op=>require('./desktop-setup.cjs').manage(cfg.home,op);
  fs.mkdirSync(d,{recursive:true});
  for(const payload of ['unexpected: mapping','- id: agentlink-desktop\n','- id: x\n...\n']){
    fs.writeFileSync(f,payload);
    assert.throws(()=>change('--enable'),/profile|conflict/);assert.equal(fs.readFileSync(f,'utf8'),payload);
  }
  for(const empty of ['[]\n','','- id: original','# A\n- id: original\n']){
    fs.writeFileSync(f,empty);
    change('--enable');change('--disable');assert.equal(fs.readFileSync(f,'utf8'),empty);
  }
  fs.appendFileSync(path.join(v.skill,'scripts','harness-desktop.mjs'),'//changed');
  assert.throws(()=>change('--enable'),/mismatch/);
});
test('原来是空数组时停用插件也保留后来插到插件前面的用户内容',t=>{
  const cfg=example(t);setup({...cfg,approved:true});
  const d=path.join(cfg.home,'.dsh','profiles','desktop'),f=path.join(d,'cordis.patch.yml');
  fs.mkdirSync(d,{recursive:true});fs.writeFileSync(f,'[]\n');
  const manage=op=>require('./desktop-setup.cjs').manage(cfg.home,op);
  manage('--enable');
  fs.writeFileSync(f,'- id: user-change\n'+fs.readFileSync(f,'utf8'));
  manage('--disable');
  assert.equal(fs.readFileSync(f,'utf8'),'- id: user-change\n');
});
test('插件代码切换使用独立版本目录，拒绝复用改过的运行副本，关闭不依赖副本内容',t=>{
  const cfg=example(t),v=setup({...cfg,approved:true}),d=path.join(cfg.home,'.dsh','profiles','desktop');
  fs.mkdirSync(d,{recursive:true});const change=op=>require('./desktop-setup.cjs').manage(cfg.home,op);
  change('--enable');
  const root=path.join(v.root,'ds-desktop');
  const build=fs.readdirSync(root).find(n=>/^plugin-[a-f0-9]{24}$/.test(n));
  assert.ok(build);const file=path.join(root,build,'harness-runtime.mjs');
  assert.equal(fs.readFileSync(file,'utf8'),fs.readFileSync(path.join(__dirname,'harness-runtime.mjs'),'utf8'));
  fs.appendFileSync(file,'//changed');
  assert.throws(()=>change('--check'),/mismatch/);
  assert.equal(change('--disable').configured,false);
  assert.throws(()=>change('--enable'),/mismatch/);
});
test('空白安装复制后的客户端、收发组件与模拟桌面实际完成两条独立会话的乱序握手和回信',async t=>{
  const cfg=example(t),v=setup({...cfg,google:true,approved:true}),source=randomUUID(),other=randomUUID();
  const load=(where,name)=>require(path.join(where,name));
  const scripts=path.join(v.skill,'scripts'),brain=path.join(cfg.home,'brain');
  const project=path.join(cfg.home,'sample project');fs.mkdirSync(project);
  const config={...load(scripts,'pair.json'),brain,home:cfg.home},a=load(scripts,'store.cjs').openStore(config,Date.now,project);
  const worker=load(v.sidecar,'store.cjs').openStore({...load(v.sidecar,'pair.json'),brain,home:cfg.home});
  const {tick}=load(v.sidecar,'worker.cjs');
  const targets=[randomUUID(),randomUUID()],pending=[];
  for(const id of targets)fs.mkdirSync(path.join(brain,id,'scratch'),{recursive:true});
  const api={newAg:async (text,title)=>{assert.ok(title.startsWith('sample project'));return targets.shift();},
    sendAg:async(text,id)=>pending.push(id),quota:async()=>({google:{at:Date.now(),gemini:{'5h':{fraction:.9,reset:null},weekly:{fraction:.8,reset:null}}}})};
  const step=()=>tick(worker,api);
  const reply=(p,id,text)=>fs.writeFileSync(path.join(brain,p,'scratch','agentlink-'+id+'.txt'),p+'\n'+text,{flag:'wx'});
  try{
    worker.start();
    const bind=key=>a.createProject(key,true,a.status(key).threadKey);
    assert.throws(()=>a.submit(source,'not bound'),/unbound/);
    const x=bind(source),y=bind(other);await step();await step();
    const px=a.status(source).target,py=a.status(other).target;
    assert.ok(px&&py);assert.notEqual(px,py);
    reply(py,y.id,'READY '+y.id);reply(px,x.id,'READY '+x.id);await step();
    assert.equal(a.status(source).binding,'bound');assert.equal(a.status(other).binding,'bound');
    const q=a.submit(source,'首问'),b=a.submit(other,'另一问');await step();await step();
    reply(py,b.id,'B');reply(px,q.id,'A');await step();
    assert.equal(a.read(source,q.id).body,'A');assert.equal(a.read(other,b.id).body,'B');
    assert.throws(()=>a.read(source,b.id),/unknown-job/);
    assert.equal(pending.length,2);
  }finally{a.close();worker.close();}
});
