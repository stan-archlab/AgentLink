'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {link}=require('./harness.cjs');
const desktop=require('./harness-host.cjs');
function bench(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'offline-dsh-host-'));
  const folder=path.join(root,'项目目录');
  fs.mkdirSync(folder);
  const cfg={root,project:folder},workspace=randomUUID(),source=randomUUID(),seen=[],connections=[];
  const host=(fn)=>{
    const box=desktop.serve(root,fn|| (async (data,dir,active)=>{
      assert.ok(active());seen.push({data,dir});
      return {session:data.session,workspace,key:data.key,member:true,sessionTitle:data.title,
        completed:true,replyProof:'a'.repeat(64),body:'结果'};
    }));
    connections.push(box);return box;
  };
  const enabled=path.join(root,'ds-desktop','enabled');
  const enable=()=>{fs.mkdirSync(path.dirname(enabled),{recursive:true});fs.writeFileSync(enabled,'1');};
  const endpoint=(key=source,opts={})=>{
    const a=link(cfg,folder,key,{online:async()=>true,desktopOnly:true,...opts});connections.push(a);return a;
  };
  t.after(()=>{for(const a of connections.reverse())a.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:4});});
  return {cfg,root,folder,endpoint,host,seen,enable,enabled};
}
test('桌面插件只接当前用户已授权的请求，首次配对、问答、回读走同一进程，不存消息正文',async t=>{
  const {endpoint,seen,enable,host,folder,root}=bench(t);
  enable();host();
  const a=endpoint(),k=a.status().threadKey;
  assert.equal(a.status().desktopPlugin,'ready');
  const p=await a.pair(true,k,'同步');
  assert.equal(p.transport,'harness-desktop');
  const r=await a.ask(k,'合成测试口令不落盘');
  assert.equal(r.transport,'harness-desktop');assert.equal(r.desktopVisibility,'host-confirmed');
  assert.equal((await a.inspect(k)).persistence,'verified');
  assert.deepEqual(seen.map(c=>c.data.op),['pair','ask','check']);
  for(const {dir,data} of seen){
    assert.equal(fs.realpathSync.native(dir).toLowerCase(),fs.realpathSync.native(folder).toLowerCase());
    assert.equal(data.session,p.session);
  }
  const entries=fs.readdirSync(path.join(root,'ds-desktop'));
  assert.equal(entries.filter(n=>n.startsWith('send-')).length,0);
  assert.equal(fs.readFileSync(path.join(root,'partners.sqlite')).includes(Buffer.from('合成测试口令不落盘')),false);
});
test('桌面插件未开启、离线、重复实例、回信超时均不得切换 SDK 重发或误开新会话',async t=>{
  const {endpoint,enable,host,seen,enabled}=bench(t);
  assert.throws(()=>host(),/disabled/);enable();
  const a=endpoint(),k=a.status().threadKey;
  assert.equal(a.status().desktopPlugin,'not-loaded');
  await assert.rejects(a.pair(true,k,'首次'),/plugin-offline/);
  assert.equal(a.status().binding,'unbound');
  const owner=host();
  assert.throws(()=>host(),/plugin-busy/);
  const p=await a.pair(true,k,'首次');
  assert.equal(seen.length,1);
  owner.close();assert.equal(a.status().desktopPlugin,'not-loaded');
  await assert.rejects(a.ask(k,'不可自动转发'),/plugin-offline/);
  assert.equal(seen.length,1);assert.equal(a.status().session,p.session);
  fs.unlinkSync(enabled);assert.equal(a.status().desktopPlugin,'off');
});
test('桌面通道只接收本机已预约的会话与进行中的任务，不接受任意指令、伪造消息或陈旧任务',async t=>{
  const {endpoint,enable,host,seen,root,folder}=bench(t);enable();host();
  const a=endpoint(),k=a.status().threadKey,p=await a.pair(true,k,'测试');
  const raw={key:'f'.repeat(16),op:'ask',session:p.session,workspace:p.workspace,question:'未预约问题',deadline:Date.now()+10000};
  for(const bad of [raw,{...raw,op:'run'},{...raw,session:'session-'+randomUUID()},{...raw,op:'ask',command:'bad'}]){
    await assert.rejects(desktop.request(root,bad,folder),/unapproved|invalid|unknown/);
  }
  assert.equal(seen.length,1);
});
test('桌面插件的多个请求可以乱序完成，不能把回信交给错误来源',async t=>{
  const {endpoint,enable,host}=bench(t);enable();
  const workspace=randomUUID();
  const owner=host(async (d,folder,active)=>{
    const base={session:d.session,workspace,key:d.key,sessionTitle:d.title,member:true};
    if(d.op!=='ask')return base;
    await new Promise(r=>setTimeout(r,d.question==='慢'?70:1));assert.ok(active());
    return {...base,body:'回信-'+d.question,completed:true};
  });
  const a=endpoint(),b=endpoint(randomUUID());
  const first=await a.pair(true,a.status().threadKey,'慢'),second=await b.pair(true,b.status().threadKey,'快');
  const [x,y]=await Promise.all([a.ask(first.threadKey,'慢'),b.ask(second.threadKey,'快')]);
  assert.equal(x.body,'回信-慢');assert.equal(y.body,'回信-快');
  assert.notEqual(x.session,y.session);owner.close();
});
test('桌面插件已在线不依赖可见窗口，探测后退出不切换到 SDK',async t=>{
  const {endpoint,enable,host,seen}=bench(t);
  enable();const owner=host();
  const a=endpoint(undefined,{online:async()=>false,persistent:async()=>{owner.close();return false;}});
  const p=await a.pair(true,a.status().threadKey,'窗口已收起');
  assert.equal(p.transport,'harness-desktop');
  await assert.rejects(a.ask(p.threadKey,'探测后退出'),/plugin-offline/);
  assert.equal(seen.length,1);
});
test('桌面同一轮严查多段事件，额外回合、夹入其他用户输入一律拒收',async()=>{
  const {answer}=await import('./harness-runtime.mjs');
  const message={type:'assistant/message',data:{message:{content:[{type:'text',text:'A'}]}}};
  const turn=[{type:'turn/start'},{type:'user/message',data:{id:'one',source:{kind:'user'}}},message,{type:'turn/end',seq:4,data:{reason:{kind:'completed'}}}];
  assert.equal(answer(turn,'one').body,'A');
  assert.equal(answer([turn[0],turn[1],{type:'user/message',data:{id:'system',source:{kind:'time-context'}}},...turn.slice(2)],'one').body,'A');
  for(const v of [[...turn,...turn],[...turn,{type:'turn/start'}],[turn[0],turn[1],{type:'user/message',data:{id:'two',source:{kind:'user'}}},...turn.slice(2)]]){
    assert.throws(()=>answer(v,'one'),/turn-conflict/);
  }
  assert.throws(()=>answer(turn,'other'),/turn-conflict/);
});
test('断连时停止等待该次未结束的本机任务，不向其他会话发送任何请求',async()=>{
  const {untilIdle}=await import('./harness-runtime.mjs');
  let alive=true,cancelled=0;
  const fake={whenIdle:()=>new Promise(()=>{}),cancel:()=>{cancelled++;}};
  const waiting=untilIdle(fake,()=>alive,10);
  alive=false;
  await assert.rejects(waiting,/harness-request-closed/);
  assert.equal(cancelled,1);
});
test('桌面原生会话留给客户端管理，显示已有会话只激活本人已绑定的会话，不发问或释放',async t=>{
  const {endpoint,enable,host,root,folder}=bench(t);enable();
  const {perform}=await import('./harness-runtime.mjs');
  const workspace=randomUUID(),seen=[],requests=[],clients=new Map();
  let title='',released=0;
  const ws={path:folder,id:workspace,sessionIds:[],attachSession(){throw Error('controller owns membership');}};
  const controller={
    async create({sessionId,workspaceId}){
      assert.equal(workspaceId,workspace);ws.sessionIds.push(sessionId);
      const agent={id:sessionId,status:'idle',session:{id:sessionId,header:{cwd:folder}},whenIdle:async()=>{},dispose(){released++;},followup(){requests.push('sent');}};
      clients.set(sessionId,agent);return {sessionId};
    },
    async resolveAgent(id){seen.push(id);return {agent:clients.get(id)};}
  };
  const ctx={get(k){return {
    workspaceRegistry:{resolveByPath:async()=>ws,archivedSessionIds:[]},agentDefaultModel:{currentSelection:()=>({provider:'deepseek-official',model:'deepseek-flash'})},
    agents:{get:id=>clients.get(id)},sessions:{flush:async()=>{}},sessionController:controller,
    sessionTitle:{rename(s,v){title=v;return {title};}},
    sessionQuery:{observeSession:async id=>({header:{id,cwd:folder},events:[{type:'session/title',data:{title}}],[Symbol.dispose](){}})}
  }[k];}};
  const box=host((input,dir,active)=>perform(ctx,input,dir,active,controller));
  const a=endpoint(),k=a.status().threadKey;
  await assert.rejects(a.present(k),/unbound/);
  const p=await a.pair(true,k,'显示验收');
  const v=await a.present(k);
  assert.equal(v.activated,true);assert.equal(v.member,true);assert.equal(v.session,p.session);
  assert.ok(seen.includes(p.session));assert.equal(clients.size,1);
  assert.equal(released,0);assert.equal(requests.length,0);
  await assert.rejects(a.present('000'),/approval/);
  box.close();await assert.rejects(a.present(k),/plugin-offline/);
  assert.equal(fs.existsSync(path.join(root,'ds-desktop','ready.json')),false);
});
test('由桌面管理的问答只在本轮禁用工具，用户在用时不接管，不处置原有句柄',async()=>{
  const {withTextAgent}=await import('./harness-runtime.mjs');
  const steps=[];
  const target={status:'idle',ctx:{tools:{
    restrict:({allow})=>{assert.deepEqual(allow,[]);steps.push('restrict');return ()=>steps.push('unrestrict');},
    guard:fn=>{assert.ok(fn());steps.push('guard');return ()=>steps.push('unguard');}
  }},dispose:()=>steps.push('disposed')};
  await assert.rejects(withTextAgent(target,async()=>{steps.push('asked');throw Error('simulated');}),/simulated/);
  assert.deepEqual(steps,['restrict','guard','asked','unguard','unrestrict']);
  target.status='running';
  await assert.rejects(withTextAgent(target,async()=>steps.push('bad')),/harness-session-busy/);
  assert.equal(steps.length,5);
});
