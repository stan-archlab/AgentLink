'use strict';
const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {openStore}=require('./store.cjs');
const {tick}=require('./worker.cjs');
test('安装布局下从环境识别线程，命令行只取本线程结果，拒绝无效参数',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'AgentLink 聊天 '));
  const config={root,project:root,codex:'11111111-1111-1111-1111-111111111111',ag:'22222222-2222-2222-2222-222222222222'};
  const store=openStore(config);
  t.after(()=>{store.close();fs.rmSync(root,{force:true,recursive:true});});
  fs.mkdirSync(path.join(root,'replies'));
  for(const f of ['use-policy.cjs','client.cjs','store.cjs','routing.cjs','assignment.cjs','receipt.cjs','discussion.cjs','delivery.cjs','x-news.cjs','project.cjs','monitor.cjs','quota.cjs'])fs.copyFileSync(path.join(__dirname,f),path.join(root,f));
  fs.writeFileSync(path.join(root,'pair.json'),JSON.stringify(config));
  const run=(args,id=config.codex)=>JSON.parse(execFileSync(process.execPath,['--no-warnings',path.join(root,'client.cjs'),...args],
    {cwd:root,windowsHide:true,stdio:'pipe',env:{...process.env,CODEX_THREAD_ID:id}}));
  assert.equal(run(['status']).online,false);
  assert.equal(run(['quota']).estimates,null);
  assert.throws(()=>run(['status'],''));
  let delivered;
  const api={quota:async()=>({google:{at:Date.now(),gemini:{'5h':{fraction:.9,reset:null},weekly:{fraction:.8,reset:null}}}}),sendAg:async x=>{delivered=x;},notifyCodex:async()=>{}};
  await tick(store,api);
  assert.throws(()=>run(['send','q','wrong']));
  const raw="中文‘’ '测试\n50% $() ` ‘ ; | &";
  const input='uri:'+encodeURIComponent(raw).replace(/'/g,'%27');
  const send=async arg=>{
    const exec=require('node:util').promisify(require('node:child_process').execFile);
    const timer=setInterval(()=>tick(store,api),60);
    try{
      const {stdout}=await exec(process.execPath,['--no-warnings',path.join(root,'client.cjs'),'send',arg],
        {cwd:root,windowsHide:true,timeout:5000,env:{...process.env,CODEX_THREAD_ID:config.codex}});
      return JSON.parse(stdout);
    }finally{clearInterval(timer);}
  };
  const a=await send(input);
  assert.equal(a.status,'sent');
  assert.ok(delivered.includes(JSON.stringify(raw)));
  fs.writeFileSync(path.join(root,'replies',a.id+'.txt'),config.ag+'\n收到，中文回信。');
  await tick(store,api);
  assert.equal(run(['read',a.id]).body,'收到，中文回信。');
  assert.throws(()=>run(['read',a.id],'33333333-3333-3333-3333-333333333333'));
  assert.equal(run(['status']).jobs[0].notify,'queued');
  assert.equal(run(['cancel',(await send('取消')).id]).status,'cancelled');
  api.quota=async()=>({});
  const held=await send('未知余额');
  assert.equal(held.status,'held');
  assert.equal(held.issue,'check');
  run(['cancel',held.id]);
  api.quota=async()=>({google:{at:Date.now(),gemini:{'5h':{fraction:.9,reset:null},weekly:{fraction:.01,reset:null}}}});
  assert.equal((await send('周余额临界')).status,'blocked');
});
test('另一个进程从不同目录发问，等回信，保留中文和弯引号，不追加唤醒', {timeout:12000},async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'两个进程 '));
  const config={root,project:path.join(root,'replies'),codex:'11111111-1111-1111-1111-111111111111',ag:'22222222-2222-2222-2222-222222222222'};
  const replies=path.join(root,'replies');
  fs.mkdirSync(replies);
  const store=openStore(config);
  t.after(()=>{store.close();fs.rmSync(root,{recursive:true,force:true});});
  for(const f of ['use-policy.cjs','client.cjs','store.cjs','routing.cjs','assignment.cjs','receipt.cjs','discussion.cjs','delivery.cjs','x-news.cjs','project.cjs','monitor.cjs','quota.cjs'])fs.copyFileSync(path.join(__dirname,f),path.join(root,f));
  fs.writeFileSync(path.join(root,'pair.json'),JSON.stringify(config));
  const sent=[];
  const api={quota:async()=>({google:{at:Date.now(),gemini:{'5h':{fraction:.9,reset:null},weekly:{fraction:.8,reset:null}}}}),sendAg:async text=>{
    sent.push(text);
    const id=store.status(config.codex).jobs[0].id;
    fs.writeFileSync(path.join(replies,id+'.txt'),config.ag+'\n“已发送”只表示提交成功。');
  },notifyCodex:async()=>assert.fail('同步模式不应唤醒')};
  store.start();
  await tick(store,api,750);
  const input='uri:'+encodeURIComponent('“已发送”意味着什么？');
  const timer=setInterval(()=>tick(store,api,750),100);
  t.after(()=>clearInterval(timer));
  const run=require('node:util').promisify(require('node:child_process').execFile);
  const {stdout}=await run(process.execPath,['--no-warnings',path.join(root,'client.cjs'),'ask',input],
    {cwd:replies,windowsHide:true,timeout:9500,env:{...process.env,CODEX_THREAD_ID:config.codex}});
  clearInterval(timer);
  const result=JSON.parse(stdout);
  assert.equal(sent.length,1);
  assert.ok(sent[0].includes('“已发送”意味着什么？'));
  assert.equal(result.body,'“已发送”只表示提交成功。');
  assert.equal(result.status,'received');
  assert.equal(result.notify,'off');
});

test('命令行区分项目位置选择与按线程确认，项目键不能代替当前线程许可',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'新的独立项目 '));
  const config={root,project:path.join(root,'项目甲'),codex:'11111111-1111-1111-1111-111111111111',ag:'22222222-2222-2222-2222-222222222222'};
  fs.mkdirSync(config.project);
  const cwd=path.join(root,'项目乙');
  fs.mkdirSync(cwd);
  const store=openStore(config);store.start();
  t.after(()=>{store.close();fs.rmSync(root,{recursive:true,force:true});});
  for(const f of ['use-policy.cjs','client.cjs','store.cjs','routing.cjs','assignment.cjs','receipt.cjs','discussion.cjs','delivery.cjs','x-news.cjs','project.cjs','monitor.cjs','quota.cjs'])fs.copyFileSync(path.join(__dirname,f),path.join(root,f));
  fs.writeFileSync(path.join(root,'pair.json'),JSON.stringify(config));
  const run=(...args)=>JSON.parse(execFileSync(process.execPath,['--no-warnings',path.join(root,'client.cjs'),...args],{
    cwd,windowsHide:true,stdio:'pipe',env:{...process.env,CODEX_THREAD_ID:config.codex}
  }));
  const state=run('status');
  assert.equal(state.binding,'unbound');
  assert.throws(()=>run('ask','不能向默认项目投递'));
  assert.throws(()=>run('create','--approved','a'.repeat(24)));
  assert.throws(()=>run('create',state.projectKey));
  assert.equal(run('status').jobs.length,0);
  assert.throws(()=>run('create','--approved',state.projectKey));
  assert.throws(()=>run('location','--approved',state.threadKey,'agentlink'));
  assert.throws(()=>run('location','--approved',state.projectKey,'native'));
  assert.equal(run('location','--approved',state.projectKey,'native','uri:'+encodeURIComponent('反重力项目')).mode,'native');
  assert.throws(()=>run('create','--approved',state.threadKey));
  assert.equal(run('location','--approved',state.projectKey,'agentlink').mode,'agentlink');
  assert.throws(()=>run('create','--approved',state.threadKey));
  assert.equal(run('create','--approved',run('status').threadKey,'uri:'+encodeURIComponent('检测更新')).status,'pending');
  assert.equal(run('status').requestedTitle,'项目乙 · 检测更新');
  const cfg=run('configure','uri:'+encodeURIComponent('{"notice5h":18}'));
  assert.equal(cfg.notice5h,18);
  assert.equal(run('status').quota.policy.notice5h,18);
  assert.throws(()=>run('configure','{"warn5h":-1}'));
});
test('候选复验的 CLI 必须同时匹配原线程、当前项目、显式同意和目标会话',async t=>{
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'AgentLink 复验 '));
  const root=path.join(base,'state'),cwd=path.join(base,'项目二'),project=path.join(base,'项目一');
  const [C,A,B,D]=[1,2,3,4].map(n=>'00000000-0000-0000-0000-00000000000'+n);
  const config={root,project,codex:C,ag:A,brain:path.join(base,'chats')};
  for(const dir of [root,cwd,project,path.join(config.brain,B,'scratch')])fs.mkdirSync(dir,{recursive:true});
  for(const file of ['use-policy','client','store','delivery','routing','assignment','receipt','discussion','x-news','project','monitor','quota'])fs.copyFileSync(path.join(__dirname,file+'.cjs'),path.join(root,file+'.cjs'));
  fs.writeFileSync(path.join(root,'pair.json'),JSON.stringify(config));
  const worker=openStore(config),client=openStore(config,Date.now,cwd);
  t.after(()=>{worker.close();client.close();fs.rmSync(base,{recursive:true,force:true});});
  const run=(thread,...args)=>JSON.parse(execFileSync(process.execPath,['--no-warnings',path.join(root,'client.cjs'),...args],
    {cwd,windowsHide:true,stdio:'pipe',env:{...process.env,CODEX_THREAD_ID:thread}}));
  const calls=[];
  const api={quota:async()=>({google:{at:Date.now(),gemini:{'5h':{fraction:.9,reset:null},weekly:{fraction:.9,reset:null}}}}),
    newAg:async(msg,title)=>{calls.push(title);return B;},
    sendAg:async(msg,id)=>{calls.push(id);}};
  worker.start();
  const key=run(C,'status').threadKey;
  assert.throws(()=>run(D,'create','--approved',key));
  const j=run(C,'create','--approved',key);await tick(worker,api);
  run(C,'cancel',j.id);
  assert.equal(run(C,'status').binding,'unconfirmed');
  assert.throws(()=>run(C,'verify','--approved',key,A));
  assert.throws(()=>run(C,'verify','--approved','0'.repeat(24),B));
  assert.throws(()=>run(D,'verify','--approved',key,B));
  assert.throws(()=>run(C,'verify','--skip',key,B));
  const v=run(C,'verify','--approved',key,B);
  assert.notEqual(v.id,j.id);
  assert.equal(v.status,'pending');
  await tick(worker,api);
  assert.match(calls[0],/^项目二 · [a-f0-9]{6}$/);assert.equal(calls[1],B);assert.equal(calls.length,2);
  fs.writeFileSync(path.join(config.brain,B,'scratch','agentlink-'+v.id+'.txt'),B+'\nREADY '+v.id);
  await tick(worker,api);
  assert.equal(run(C,'read',v.id).status,'received');
  assert.equal(run(C,'status').binding,'bound');
  assert.equal(run(C,'projects').find(p=>p.current).requestedTitle,calls[0]);
});
test('用户入口实时识别 Plus 升降级，变化只报一次且不覆盖手动提醒', {timeout:15000},async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'AgentLink 套餐 '));
  const config={root,project:root,codex:'11111111-1111-1111-1111-111111111111',ag:'22222222-2222-2222-2222-222222222222'};
  const worker=openStore(config);
  for(const file of ['use-policy','client','store','delivery','routing','assignment','receipt','discussion','x-news','project','monitor','quota'])fs.copyFileSync(path.join(__dirname,file+'.cjs'),path.join(root,file+'.cjs'));
  fs.writeFileSync(path.join(root,'pair.json'),JSON.stringify(config));
  const exec=require('node:util').promisify(require('node:child_process').execFile);
  const run=async(...args)=>JSON.parse((await exec(process.execPath,['--no-warnings',path.join(root,'client.cjs'),...args],
    {cwd:root,windowsHide:true,timeout:5000,env:{...process.env,CODEX_THREAD_ID:config.codex}})).stdout);
  let plan='plus';
  const alerts=[];
  const api={quota:async()=>({codex:plan?{plan,at:Date.now(),codex:{'5h':{fraction:.04,reset:null},weekly:{fraction:.45,reset:null}}}:null}),
    alert:record=>alerts.push(record)};
  worker.start();
  const timer=setInterval(()=>tick(worker,api),50);
  t.after(()=>{clearInterval(timer);worker.close();fs.rmSync(root,{recursive:true,force:true});});
  const check=async()=>{const r=await run('quota');assert.ok(r.refreshed);return r.quota;};
  assert.deepEqual((await check()).codex.enabled,['5h','weekly']);
  plan='promax';const upgraded=await check();
  assert.deepEqual(upgraded.codex.enabled,['weekly']);
  assert.equal(upgraded.planChange.from,'plus');
  assert.equal(upgraded.planChange.to,'promax');
  assert.equal((await check()).planChange,null);
  plan=null;const unavailable=await check();
  assert.equal(unavailable.lastPlan,'promax');
  assert.equal(unavailable.codex.plan,'unknown');
  assert.equal(unavailable.codex.level,'unknown');
  plan='plus';const back=await check();
  assert.equal(back.codex.level,'low');assert.equal(back.planChange.to,'plus');
  assert.equal(alerts.filter(x=>x.alerts.some(b=>b.group==='codex'&&b.window==='5h')).length,2);
  await run('configure','uri:'+encodeURIComponent(JSON.stringify({codex5h:true,noticeWeek:14})));
  plan='pro';const manual=await check();
  assert.equal(manual.policy.noticeWeek,14);
  assert.deepEqual(manual.codex.enabled,['5h','weekly']);
  assert.equal(manual.codex.level,'low');
});
