'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const path=require('node:path'),os=require('node:os'),fs=require('node:fs');
const {randomUUID}=require('node:crypto');
const {link,runtimeRequest}=require('./harness.cjs');
function setup(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'AgentLink harness '));
  const dir=path.join(root,'demo'),other=path.join(root,'new','demo');
  for(const p of [dir,other])fs.mkdirSync(p,{recursive:true});
  const source=randomUUID(),next=randomUUID(),workspace=randomUUID();
  let clock=1800000000000,active=true;
  const calls=[],instances=[],cfg={root,project:dir};
  const runtime=async data=>{
    calls.push(data);
    return {key:data.key,session:data.session,workspace,member:true,sessionTitle:data.title,
      ...(data.op==='ask'?{body:'收到消息',completed:true,model:'deepseek-flash',replyProof:'1'.repeat(64)}:{})};
  };
  function open(id=source,project=dir,adapter=runtime,options={}){
    const api=link(cfg,project,id,{runtime:adapter,online:async()=>active,now:()=>clock,...options});
    instances.push(api);return api;
  }
  t.after(()=>{for(const a of instances)a.close();fs.rmSync(root,{recursive:true,force:true});});
  return {a:open(),cfg,open,next,source,other,calls,runtime,workspace,active:v=>{active=v;},advance:ms=>{clock+=ms;}};
}
test('DeepSeek 配对和派发均核实来源，拒绝时不走另一入口，已配对的会话保持原状',async t=>{
  const {a,open,calls}=setup(t);
  const k=a.status().threadKey,code='anthropic-restricted';
  const refused=open(undefined,undefined,undefined,{origin:async()=>{throw Object.assign(Error(code),{code});}});
  await assert.rejects(refused.pair(true,k,'测试'),{code});
  assert.equal(calls.length,0);assert.equal(a.status().binding,'unbound');
  await a.pair(true,k,'测试');
  await assert.rejects(refused.ask(k,'核对'),{code});
  assert.equal(calls.length,1);assert.equal(a.status().binding,'ready');
  await a.ask(k,'核对');assert.equal(calls.length,2);assert.equal(a.status().binding,'bound');
});
test('DeepSeek 来源在交题后切换为受限模型时不登记成功，也不允许接续',async t=>{
  const {a,open,calls}=setup(t);
  const k=a.status().threadKey,code='anthropic-restricted';
  await a.pair(true,k,'测试');
  const switched=open(undefined,undefined,undefined,{origin:async()=>{
    if(calls.length>1)throw Object.assign(Error(code),{code});
    return false;
  }});
  await assert.rejects(switched.ask(k,'核对'),{code});
  assert.equal(a.status().latest.status,'failed');
  assert.equal(a.status().binding,'ready');
  await assert.rejects(a.ask(k,'继续',a.status().latest.id),/unknown-job/);
  assert.equal(calls.length,2);
});
test('DeepSeek 首次按工作区和聊天一对一配对，复用工作区，同名目录和其他聊天隔离',async t=>{
  const {a,open,next,other,calls,source}=setup(t);
  const plan=a.status();assert.equal(plan.binding,'unbound');assert.equal(calls.length,0);
  await assert.rejects(a.pair(false,plan.threadKey,'评审'),/approval/);
  await assert.rejects(a.ask(plan.threadKey,'你好'),/unbound/);
  const b=await a.pair(true,plan.threadKey,'评审');
  assert.equal(b.binding,'ready');assert.match(b.title,/demo.*评审/);
  assert.equal(calls.length,1);assert.ok(!calls[0].question);assert.equal(calls[0].op,'pair');
  await assert.rejects(a.pair(true,plan.threadKey,'再来'),/already-bound/);
  const q=await a.ask(b.threadKey,'第一问'),r=await a.ask(b.threadKey,'这次补充',q.id);
  assert.equal(q.status,'received');assert.equal(q.body,'收到消息');assert.equal(r.session,q.session);
  assert.equal(r.chain,q.id);assert.equal(r.round,2);assert.equal(open().status().binding,'bound');
  assert.equal(open(source,other).status().binding,'unbound');
  const two=open(next),p2=await two.pair(true,two.status().threadKey,'另一条');
  assert.equal(p2.workspace,b.workspace);assert.notEqual(p2.session,b.session);
  await assert.rejects(two.ask(p2.threadKey,'跨线程追问',q.id),/unknown-job/);
  await assert.rejects(a.ask(b.threadKey,'不是最后一轮',q.id),/not-latest/);
  assert.ok(!JSON.stringify(a.status()).includes('第一问'));
  await assert.rejects(a.ask(b.threadKey,'password：abc'),/invalid/);
});
test('唤醒独立开关默认关闭，只准本次不持久化，在线可直接接话，静默模式独立保存',async t=>{
  const {a,active,calls,open}=setup(t);active(false);
  assert.equal(a.wake('deepseek').enabled,false);assert.equal(a.wake('antigravity').enabled,false);
  assert.throws(()=>a.wake('other',true),/invalid/);
  const k=a.status().threadKey;await assert.rejects(a.pair(true,k,'首次'),/wake-required/);assert.equal(calls.length,0);
  await a.pair(true,k,'首次',true);assert.equal(a.wake('deepseek').enabled,false);
  await assert.rejects(a.ask(k,'试试'),/wake-required/);
  a.wake('deepseek',true);assert.equal(open().wake('deepseek').enabled,true);assert.equal(a.wake('antigravity').enabled,false);
  await a.ask(k,'测试');a.wake('deepseek',false);
  active(true);await a.ask(k,'再测试');assert.equal(calls.length,3);
});
test('DeepSeek 不重建结果不明的配对，回信验证会话工作区及本次编号',async t=>{
  for(const fault of ['session','workspace','key','completed','member']){
    const {a,open,runtime}=setup(t);const k=a.status().threadKey;
    await a.pair(true,k,'验收');
    const invalid=open(undefined,undefined,async p=>({...await runtime(p),[fault]:false}));
    await assert.rejects(invalid.ask(k,'一条消息'),/unverified/);
    assert.equal(a.status().binding,'ready');
  }
  const {a,open}=setup(t),b=open(undefined,undefined,async()=>{throw Error('uncertain');});
  const k=a.status().threadKey;await assert.rejects(b.pair(true,k,'尝试'));
  assert.equal(a.status().binding,'unconfirmed');
  await assert.rejects(a.pair(true,k,'尝试'),/already-bound/);
});
test('DeepSeek 读取真实会话编号前不发消息，运行器解析拒绝额外数据或混淆编号',()=>{
  const valid={op:'ask',session:'session-'+randomUUID(),workspace:randomUUID(),key:'a'.repeat(16),question:'试题',deadline:Date.now()+1000};
  assert.equal(runtimeRequest(valid).key,valid.key);
  for(const x of [{session:'latest'},{op:'new'},{key:'oops'},{workspace:''},{raw:'x'}])assert.throws(()=>runtimeRequest({...valid,...x}),/invalid/);
});
test('独立进程的客户端可以本地查开关，预览不依赖已登录谷歌或已开启的自动化',t=>{
  const {a,cfg,source}=setup(t);
  const run=(args,thread=source)=>JSON.parse(require('node:child_process').execFileSync(process.execPath,['--no-warnings',path.join(cfg.root,'client.cjs'),...args],
    {env:{...process.env,CODEX_THREAD_ID:thread},stdio:'pipe',encoding:'utf8',cwd:cfg.project,windowsHide:true}));
  for(const n of ['use-policy','client','routing','assignment','project','quota','monitor','store','board','library','study','delivery','discussion','receipt','x-news','harness','harness-host'])
    fs.copyFileSync(path.join(__dirname,n+'.cjs'),path.join(cfg.root,n+'.cjs'));
  fs.writeFileSync(path.join(cfg.root,'pair.json'),JSON.stringify({...cfg,ag:randomUUID(),codex:randomUUID()}));
  assert.equal(run(['ds-status']).threadKey,a.status().threadKey);
  assert.equal(run(['wake','deepseek'],'').enabled,false);
  assert.equal(run(['wake','deepseek','on'],'').enabled,true);
  assert.equal(run(['wake','antigravity','status']).enabled,false);
  assert.equal(run(['auto']).autoDelegate,false);
  assert.equal(run(['wake','deepseek','off']).enabled,false);
  assert.throws(()=>run(['wake','agent','on']));
  assert.throws(()=>run(['ds-ask',a.status().threadKey,'测试']));
  assert.throws(()=>run(['ds-pair','--once',a.status().threadKey,'test']));
  assert.throws(()=>run(['ds-pair','--approved','fake-key','test']));
  assert.throws(()=>run(['ds-status'],''));
  assert.equal(a.status().binding,'unbound');
});
test('DeepSeek 同一配对并发只派一次，连续追问遵守时限和本地轮数上限',async t=>{
  const {open,advance,runtime,a}=setup(t);const key=a.status().threadKey;
  await a.pair(true,key,'测试');
  let go;const waiting=new Promise(resolve=>{go=resolve;});
  const run=open(undefined,undefined,async data=>{await waiting;return runtime(data);});
  const initial=run.ask(key,'测试一');await new Promise(resolve=>setImmediate(resolve));
  await assert.rejects(a.ask(key,'测试二'),/busy/);
  go();const v=await initial;advance(600001);
  await assert.rejects(a.ask(key,'超时追问',v.id),/timeout/);
});
test('首配回执中断后只读核验原预约，目录、标题和会话必须吻合，不新建也不提问',async t=>{
  const {a,open,runtime,calls}=setup(t),key=a.status().threadKey;
  let sent;
  const pair=open(undefined,undefined,async data=>{sent=await runtime(data);throw Error('timeout');});
  await assert.rejects(pair.pair(true,key,'讨论'),/timeout/);
  const verify=(title)=>open(undefined,undefined,async data=>{
    runtimeRequest(data);assert.equal(data.op,'check');assert.equal(data.session,sent.session);assert.equal(data.question,undefined);
    return {...sent,key:data.key,sessionTitle:title};
  });
  await assert.rejects(verify('其他标题').inspect(key),/harness-unverified/);
  assert.equal(a.status().binding,'unconfirmed');
  const r=await verify(sent.sessionTitle).inspect(key);
  assert.equal(r.member,true);assert.equal(r.binding,'ready');assert.equal(r.workspace,sent.workspace);
  assert.equal(r.session,sent.session);assert.equal(calls.length,1);
  await a.ask(key,'查看恢复后的问答');assert.equal(a.status().binding,'bound');
});
test('同项目并发首配先占用一个创建名额，完成后另一聊天复用工作区',async t=>{
  const {a,open,next,calls,runtime}=setup(t);
  let release;const stop=new Promise(r=>{release=r;});
  const first=open(undefined,undefined,async d=>{await stop;return runtime(d);}),b=open(next);
  const v=first.pair(true,a.status().threadKey,'第一条');await new Promise(r=>setImmediate(r));
  try{await assert.rejects(b.pair(true,b.status().threadKey,'第二条'),/pairing-busy/);}
  finally{release();await v;}
  assert.equal(calls.length,1);
  const r=await b.pair(true,b.status().threadKey,'第二条');
  assert.equal(calls[1].workspace,a.status().workspace);assert.equal(r.workspace,a.status().workspace);
});
test('DeepSeek 超时前收紧轮数或撤销唤醒对等待中的派发立即生效，持续模式另做逐轮检查',async t=>{
  for(const why of ['off','toggle','round','shorter','persistent','lost','original']){
    const {a,active,calls,open,advance}=setup(t),k=a.status().threadKey;
    await a.pair(true,k,'复核');a.wake('deepseek',true);active(false);
    let n=0,settings={maxRounds:null,timeoutMinutes:10};
    const b=open(undefined,undefined,undefined,{settings:()=>settings,persistent:async()=>{
      if(++n===2){
        if(why==='off'||why==='toggle')a.wake('deepseek',false);
        if(why==='toggle')a.wake('deepseek',true);
        if(why==='round')settings={...settings,maxRounds:1};
        if(why==='shorter'){settings={...settings,timeoutMinutes:5};advance(300001);}
      }
      return why==='persistent'||why==='lost'&&n===1||why==='original'&&n===2;
    }});
    const r=await b.ask(k,'第一问');
    if(['persistent','lost','original'].includes(why))advance(600001);
    const go=b.ask(k,'第二问',r.id);
    if(why==='persistent'){
      const v=await go;assert.equal(v.round,2);assert.equal(v.timeMode,'persistent');assert.equal(calls.length,3);
    }else{
      await assert.rejects(go,why==='round'?/round-limit/:['off','toggle'].includes(why)?/wake-required/:/discussion-timeout/,why);
      assert.equal(calls.length,2);
    }
  }
});
test('DeepSeek 只读调用要有可见客户端或独立授权，标题也要挡住常见敏感字段',async t=>{
  const {a,calls,open,runtime}=setup(t),k=a.status().threadKey;
  for(const title of ['password：example','api_key = example','Authorization: example']){
    await assert.rejects(a.pair(true,k,title),/sensitive|invalid/);
  }
  assert.equal(calls.length,0);
  const b=open(undefined,undefined,runtime,{online:async()=>true});
  await b.pair(true,k,'核对');
  let visible=true;
  const c=open(undefined,undefined,runtime,{online:async()=>visible,persistent:async()=>{visible=false;return false;}});
  await assert.rejects(c.ask(k,'客户端刚刚关闭'),/wake-required/);
  assert.equal(calls.length,1);
});
test('确定未启动的配对会释放，开关撤销后旧的唤醒许可不能复活',async t=>{
  const {a,open,calls}=setup(t),key=a.status().threadKey;
  const b=open(undefined,undefined,async()=>{throw Object.assign(Error('launch-failed'),{notStarted:true});});
  await assert.rejects(b.pair(true,key,'空白'),/launch-failed/);
  assert.equal(a.status().binding,'unbound');assert.equal(calls.length,0);
  await a.pair(true,key,'成功');
  for(const agent of ['antigravity','deepseek']){
    const old=a.wakeGrant(agent,false);
    a.wake(agent,true);assert.equal(old(),false);
    const allowed=a.wakeGrant(agent,false);assert.equal(allowed(),true);
    a.wake(agent,false);a.wake(agent,true);assert.equal(allowed(),false);
  }
});
test('DeepSeek 独立 SDK 区分已回信、原生落盘核验与桌面刷新，忙碌不会另建会话',async t=>{
  const {a,calls,runtime,open}=setup(t),k=a.status().threadKey;
  const r=await a.pair(true,k,'收发');
  const x=await a.ask(k,'人工核对');
  assert.equal(x.status,'received');assert.equal(x.transport,'harness-sdk');
  assert.equal(x.desktopVisibility,'unverified');assert.equal(x.persistence,'unverified');
  const b=open(undefined,undefined,async d=>({...await runtime(d),replyProof:'1'.repeat(64)}));
  const result=await b.inspect(k);
  assert.equal(result.member,true);assert.equal(result.persistence,'verified');assert.equal(result.desktopVisibility,'unverified');
  const z=open(undefined,undefined,async d=>({...await runtime(d),replyProof:'0'.repeat(64)}));
  assert.equal((await z.inspect(k)).persistence,'unverified');
  const blocked=open(undefined,undefined,async()=>{throw Object.assign(Error('harness-session-busy'),{code:'harness-session-busy'});});
  await assert.rejects(blocked.ask(k,'再次核对'),/session-busy/);
  assert.equal(a.status().session,r.session);assert.equal(a.status().binding,'bound');
  assert.equal(calls.filter(d=>d.op==='pair').length,1);
});
