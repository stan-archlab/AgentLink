'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {meter}=require('./monitor.cjs');
const {parseCodex}=require('./quota.cjs');
test('旧版数据库升级后空回包、重开和迟到的旧高额均不解除原有订阅暂停',t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  const time=1800000000000,now=()=>time;
  const snapshot=(at,fraction)=>({
    google:{at,gemini:{'5h':{fraction}},'3p':{weekly:{fraction}}},
    codex:{at,plan:'pro',codex:{weekly:{fraction}}}
  });
  let m=meter(db,now);
  db.prepare("UPDATE meter SET payload=?,checked=? WHERE id=1").run(JSON.stringify(snapshot(time-2000,.01)),time-2000);
  const states=()=>[m.view().codex.paused,m.view().google.paused,m.view().googleOther?.paused];
  assert.deepEqual(states(),[true,true,true]);
  m.record({});m=meter(db,now);
  m.record(snapshot(time-3000,.92));assert.deepEqual(states(),[true,true,true]);
  // Verify the fallback for a partial prior record without source stamps.
  m.record({});
  const h=JSON.parse(db.prepare("SELECT detail FROM meter_event WHERE kind='subscription-holds'").get().detail);
  delete h.codexAt;delete h.googleAt;
  db.prepare("UPDATE meter_event SET detail=? WHERE kind='subscription-holds'").run(JSON.stringify(h));
  m.record(snapshot(time-2000,.95));assert.deepEqual(states(),[true,true,true]);
  m.record(snapshot(time-1000,.9));assert.deepEqual(states(),[false,false,false]);
});
function setup(t){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  let date=1800000000000;
  const now=()=>date,advance=n=>date+=n;
  const m=meter(db,now);
  const reset=now()+7200000;
  function sample(plan='plus',five=.6,week=.8,used=91,epoch=reset){
    advance(1); // Distinct responses have a strictly increasing capture time.
    return {google:{at:date,gemini:{'5h':{fraction:five,reset:epoch},weekly:{fraction:week,reset:epoch+600000}}},codex:parseCodex({rateLimits:{planType:plan,
      primary:{windowDurationMins:10080,usedPercent:8,resetsAt:epoch/1000},
      secondary:{windowDurationMins:300,usedPercent:used,resetsAt:epoch/1000}}},date)};
  }
  return {m,sample,advance,now,reset};
}
test('Codex 提醒线独立，分工设置只保存在扩展项，旧配置可读，非法修改整体回滚',t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  const m=meter(db),opts={codexNoticePct:15,codexBelowPct:10,googleReservePct:32};
  assert.equal(m.settings().codexNoticePct,null);
  assert.equal(m.settings().codexBelowPct,null);
  const configured=m.configure(opts);
  const legacy=JSON.parse(db.prepare('SELECT options FROM meter').get().options);
  for(const k of Object.keys(opts))assert.equal(Object.hasOwn(legacy,k),false);
  const again=meter(db);
  assert.deepEqual(again.settings(),configured);
  const at=Date.now(),b={fraction:.15,reset:at+60000};
  const data={google:{at,gemini:{'5h':b,weekly:b}},codex:{at,plan:'pro',codex:{weekly:b}}};
  assert.deepEqual(again.record(data).alerts.map(a=>a.group),['codex']);
  assert.equal(again.view().google.level,'normal');
  assert.equal(again.record(data).alerts.length,0);
  for(const bad of [{codexNoticePct:4},{codexNoticePct:'10'},{codexBelowPct:-1},{codexBelowPct:0},{codexBelowPct:101},
    {googleReservePct:101},{googleReservePct:null},{googleReservePct:NaN},{codexBelowPct:true}]){
    assert.throws(()=>again.configure({...bad,autoDelegate:true}),/invalid-policy/);
    assert.deepEqual(m.settings(),configured);
  }
  again.configure({codexNoticePct:null,codexBelowPct:null});
  assert.equal(m.view().codex.level,'normal');assert.equal(m.settings().googleReservePct,32);
  assert.equal(m.settings().autoDelegate,false);
});
test('旧客户端提高低量阈值后仍能查看、关闭自主协作和重新设置提醒',t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  const m=meter(db);
  m.configure({codexNoticePct:10,codexBelowPct:10,autoDelegate:true});
  const old=JSON.parse(db.prepare('SELECT options FROM meter').get().options);
  db.prepare('UPDATE meter SET options=?').run(JSON.stringify({...old,notice5h:20,warn5h:12}));
  assert.equal(m.view().policy.codexNoticePct,null);
  assert.equal(m.configure({autoDelegate:false}).autoDelegate,false);
  assert.throws(()=>m.configure({codexNoticePct:10}),/invalid-policy/);
  assert.equal(m.configure({codexNoticePct:13}).codexNoticePct,13);
});
test('套餐每次重查，Plus 升 Pro 和回退均生效，查询失败不改套餐，手动偏好保留',t=>{
  const {m,sample}=setup(t);
  assert.equal(m.record(sample()).alerts.length,1);
  assert.equal(m.view().codex.level,'notice');
  assert.equal(m.record({google:null,codex:null}).alerts.length,0);
  assert.equal(m.view().codex.level,'unknown');
  assert.equal(m.view().lastPlan,'plus');
  const upgraded=m.record(sample('promax'));
  assert.deepEqual(upgraded.planChange.from,'plus');assert.equal(upgraded.planChange.to,'promax');
  assert.deepEqual(m.view().codex.enabled,['weekly']);
  assert.equal(m.record(sample('promax')).planChange,null);
  m.configure({codex5h:true,noticeWeek:19});
  m.record(sample('plus'));m.record(sample('pro'));
  assert.equal(m.view().codex.level,'notice');
  assert.equal(m.view().policy.noticeWeek,19);
  assert.equal(m.view().lastPlanChange.to,'pro');
  assert.throws(()=>m.configure({notice5h:1}),/invalid-policy/);
});
test('每个窗口每档只提醒一次，升级和周期重置再提醒，警报包含刷新时间',t=>{
  const {m,sample,reset,advance}=setup(t);
  const check=(f,w,epoch)=>m.record(sample('pro',f,w,91,epoch)).alerts;
  const alerts=check(.60,.01);
  assert.equal(alerts.length,1);assert.equal(alerts[0].window,'weekly');
  assert.equal(alerts[0].level,'critical');assert.equal(alerts[0].reset,reset+600000);
  assert.equal(check(.6,.01).length,0);
  assert.equal(check(.09,.009).length,1);
  assert.equal(check(.04,.009).length,1);
  assert.equal(check(.042,.009).length,0);
  assert.equal(check(.042,.009,reset+5000).length,0);
  assert.equal(check(.042,.009,reset+3600000).length,2);
  advance(100000);
  assert.equal(m.view().google.level,'unknown');
  assert.equal(m.view().google.action,'block');
  assert.equal(m.view().google.paused,true);
});
test('升级只汇报一次，套餐字段暂缺保持上次规则，降级恢复同周期的 5h 低量提醒',t=>{
  const {m,sample}=setup(t);
  assert.equal(m.record(sample()).alerts.length,1);
  assert.equal(m.takePlanChange(),null);
  const up=m.record(sample('promax'));
  assert.equal(up.planChange.from,'plus');
  assert.equal(up.planChange.to,'promax');
  assert.equal(m.record(sample('promax')).planChange,null);
  assert.deepEqual(m.takePlanChange(),up.planChange);
  assert.equal(m.takePlanChange(),null);
  for(const invalid of [null,'unknown']){
    assert.equal(m.record(sample(invalid)).planChange,null);
    assert.equal(m.view().lastPlan,'promax');
    assert.deepEqual(m.view().codex.enabled,['weekly']);
    assert.equal(m.view().codex.plan,'unknown');
  }
  const down=m.record(sample('plus'));
  assert.equal(down.planChange.from,'promax');
  assert.equal(down.planChange.to,'plus');
  assert.deepEqual(m.view().codex.enabled,['5h','weekly']);
  assert.equal(down.alerts[0].window,'5h');
  assert.equal(m.record(sample('plus')).alerts.length,0);
  m.configure({codex5h:false});m.record(sample());
  m.configure({codex5h:true});
  assert.equal(m.record(sample()).alerts[0].window,'5h');
});
test('只在主动查询和进行中的任务按需刷新，空闲不产生轮询',t=>{
  const {m,advance,sample}=setup(t);
  assert.equal(m.due(false),false);
  const id=m.request();
  assert.equal(m.due(false),true);
  m.record(sample(),id);
  assert.equal(m.due(false),false);
  assert.equal(m.due(true),false);
  advance(46000);
  assert.equal(m.due(true),true);assert.equal(m.due(false),false);
});

test('第二个聊天在一次 18 秒查询期间加入，不排第二个 18 秒的队，不复用已完成的查询',t=>{
  const {m,advance,sample}=setup(t);
  const first=m.request();
  const running=m.wanted();
  advance(1000);
  const second=m.request();
  advance(17000);
  m.record(sample(),running);
  assert.equal(m.view().done,first);
  assert.equal(m.view().done,second);
  assert.equal(m.due(false),false);
  const next=m.request();
  assert.equal(next,first+1);
  m.record({},next);
  assert.equal(m.view().google.checked,null);
  assert.equal(m.due(false),false);
  assert.equal(m.request(),next+1);
});
test('并发的主控查询共享未完成的请求，空回包结束等待且不解除暂停，不代领双端查额',t=>{
  const {m,advance,sample}=setup(t);
  m.record(sample('plus',.9,.8,99));
  const full=m.request(),first=m.requestCodex();
  advance(2000);
  const second=m.requestCodex();
  m.recordWorker({codex:null},first,true);
  assert.equal(m.codexDone(),second);
  assert.equal(m.codexPending(),0);
  assert.equal(m.view().codex.paused,true);
  assert.ok(m.view().done<full);
  assert.ok(m.requestCodex()>second);
});
test('区分上游超时、无读数、过期和成功，诊断信息不保存原始报错',t=>{
  const {m,advance,sample}=setup(t);
  const s=sample();
  m.record({...s,google:null,issues:{google:'timeout'}});
  assert.equal(m.view().google.reading,'timeout');
  assert.equal(m.view().codex.reading,'ok');
  m.record({issues:{google:'private',codex:'timeout'}});
  assert.equal(m.view().codex.reading,'timeout');
  assert.equal(m.view().google.reading,'unavailable');
  assert.ok(!JSON.stringify(m.current()).includes('private'));
  m.recordCodex(sample().codex);
  assert.equal(m.view().google.reading,'unavailable');
  assert.equal(m.view().codex.reading,'ok');
  const incomplete=sample();delete incomplete.google.gemini.weekly;
  m.record(incomplete);
  assert.equal(m.view().google.reading,'incomplete');
  m.record(sample());
  assert.equal(m.view().google.reading,'ok');
  advance(90001);
  assert.equal(m.view().google.reading,'expired');
  assert.equal(m.view().codex.reading,'expired');
});
test('Google 失败分类、耗时与上一次失败可跨单端刷新和恢复，旧暂停不能被空读数解除',t=>{
  const {m,sample,now,advance}=setup(t);
  m.record(sample('pro',.02,.6));
  advance(13000);
  const s=sample('pro',.7,.9),event={at:now(),reason:'network-eof',durationMs:12000};
  m.record({...s,google:null,issues:{google:'network-eof',detail:'private'},googleDurationMs:12000});
  const check=()=>{
    const g=m.view().google;
    assert.equal(g.reading,'unavailable');assert.equal(g.reason,'network-eof');
    assert.equal(g.checked,null);assert.equal(g.durationMs,12000);assert.deepEqual(g.lastFailure,event);
    assert.equal(g.paused,true);assert.equal(g.action,'block');
    assert.ok(!JSON.stringify(m.current()).includes('private'));
  };
  check();m.recordCodex(sample().codex);check();
  m.record({...sample(),googleDurationMs:2500});
  const recovered=m.view().google;
  assert.equal(recovered.reason,null);assert.equal(recovered.reading,'ok');assert.equal(recovered.paused,false);
  assert.equal(recovered.durationMs,2500);assert.deepEqual(recovered.lastFailure,event);
  advance(90001);
  assert.equal(m.view().google.reading,'expired');assert.equal(m.view().google.reason,null);
  assert.deepEqual(m.view().google.lastFailure,event);
});
test('诊断只接受固定类别和有限数字，确认超时与未知原因分开',t=>{
  const {m,now,advance}=setup(t);
  assert.equal(m.view().google.lastFailure,null);assert.equal(m.view().google.reason,null);
  for(const issue of ['timeout','cli-timeout','request-timeout','service-unavailable','private','toString']){
    advance(3000);m.record({issues:{google:issue},googleDurationMs:'private',lastGoogleFailure:{at:1,reason:'private'}});
    const view=m.view().google;
    assert.equal(view.reading,issue.endsWith('timeout')?'timeout':'unavailable');
    const reason=['private','toString'].includes(issue)?'unknown':issue;
    assert.equal(view.reason,reason);
    assert.deepEqual(view.lastFailure,{at:now(),reason,durationMs:null});
    assert.equal(view.durationMs,null);assert.ok(!JSON.stringify(m.current()).includes('private'));
  }
});
test('乱序样本既不覆盖最近失败的原因和耗时，也不污染新读数的耗时',t=>{
  const {m,sample,advance}=setup(t);
  const old=sample();
  m.record({...sample(),googleDurationMs:456});
  m.record({...old,googleDurationMs:123});assert.equal(m.view().google.durationMs,456);
  advance(10);
  m.record({google:null,googleDurationMs:789,issues:{google:'network-eof'}});
  const event=m.view().google.lastFailure;
  advance(10);m.record({...old,googleDurationMs:123});
  const g=m.view().google;
  assert.equal(g.checked,null);assert.equal(g.reason,'network-eof');
  assert.equal(g.durationMs,789);assert.deepEqual(g.lastFailure,event);
  advance(90001);m.record({...old,googleDurationMs:111});
  assert.equal(m.view().google.reason,'network-eof');
  assert.equal(m.view().google.durationMs,789);assert.deepEqual(m.view().google.lastFailure,event);
});
test('明确的服务失败不能凭同一回包的高额度解除已有暂停',async t=>{
  const {m,sample}=setup(t);
  m.record(sample('pro',.01,.7));
  const usage={status:503,num_turns:0,command:{name:'usage',data:{groups:[{buckets:['5h','weekly'].map(window=>
    ({id:'gemini-'+window,window,remaining_fraction:.98}))}]}}};
  const issues={};
  const google=await require('./quota.cjs').query(async()=>JSON.stringify(usage),reason=>{issues.google=reason;});
  m.record({google,issues});
  const view=m.view().google;
  assert.equal(view.paused,true);assert.equal(view.action,'block');assert.equal(view.reason,'service-unavailable');
  assert.equal(view.checked,null);assert.equal(view.reading,'unavailable');
});
test('额度有数值但缺刷新字段时仍可保存，重复样本不重发预警',t=>{
  const {m,sample}=setup(t);const item=sample('promax',.08,.8,12);
  delete item.google.gemini['5h'].reset;
  assert.equal(m.record(item).alerts.length,1);
  assert.equal(m.record(item).alerts.length,0);
  assert.equal(m.view().google.windows['5h'].seconds,null);
});

test('刷新时间在缺失与已知间交替时，保留仍有效的同一周期告警',t=>{
  const {m,sample}=setup(t);
  const known=sample('promax',.08,.8,12),missing=structuredClone(known);
  delete missing.google.gemini['5h'].reset;
  const counts=[known,missing,known,missing].map(s=>m.record(s).alerts.length);
  assert.deepEqual(counts,[1,0,0,0]);
  assert.equal(m.record(sample('promax',.02,.8,12)).alerts.length,1);
});
test('多订阅独立暂停与恢复，逐次核对边界、缺报、迟到和乱序',t=>{
  // Each event is [sequence, host short/week, peer short/week, other week,
  // host paused, peer paused, other paused]. Only numeric account limits.
  const cases=[
    ["exact_boundary_two_and_above",[1,2.1,3,2.1,3,2.1,false,false,false],[2,2,3,2.1,2,2,true,true,true],[3,2.1,3,2.1,2.1,2.1,false,false,false]],
    ["host_pause_does_not_mark_targets",[1,0,50,40,60,70,true,false,false],[2,10,2,40,60,70,true,false,false],[3,10,15,40,60,70,false,false,false]],
    ["independent_targets_isolation",[1,50,50,1,50,50,false,true,false],[2,50,50,20,50,2,false,false,true],[3,50,50,20,1,2,false,true,true],[4,50,50,20,10,10,false,false,false]],
    ["sequential_window_trips_host",[1,2,30,50,50,50,true,false,false],[2,25,1,50,50,50,true,false,false],[3,25,2,50,50,50,true,false,false],[4,25,5,50,50,50,false,false,false]],
    ["partial_recovery_both_windows_tripped",[1,40,40,1,2,40,false,true,false],[2,40,40,30,2,40,false,true,false],[3,40,40,30,null,40,false,true,false],[4,40,40,30,8,40,false,false,false]],
    ["missing_readings_never_clear_pause",[1,1,40,40,1,0,true,true,true],[2,null,40,40,null,null,true,true,true],[10,null,60,60,null,null,true,true,true],[11,12,60,60,15,9,false,false,false]],
    ["initial_null_readings_not_paused",[1,null,null,null,50,null,false,false,false],[2,null,2,50,50,1,true,false,true],[3,30,null,50,50,null,true,false,true],[4,30,10,50,50,10,false,false,false]],
    ["stale_higher_reading_cannot_resume",[5,1,50,50,2,2,true,true,true],[3,90,90,90,90,90,true,true,true],[5,90,90,90,90,90,true,true,true],[4,90,90,90,90,90,true,true,true],[6,90,90,90,90,90,false,false,false]],
    ["stale_low_reading_cannot_pause",[4,50,50,50,50,50,false,false,false],[2,0,0,0,0,0,false,false,false],[4,1,1,1,1,1,false,false,false],[5,50,50,1,50,50,false,true,false]],
    ["stale_after_recovery_ignored",[2,1,40,40,40,1,true,false,true],[6,20,40,40,40,20,false,false,false],[3,0,0,0,0,0,false,false,false],[6,0,0,0,0,0,false,false,false],[7,20,40,40,40,2,false,false,true]],
    ["staggered_multi_assistant_recovery",[1,1,1,2,2,1,true,true,true],[2,10,1,2,10,5,true,true,false],[3,10,8,2,10,5,false,true,false],[4,10,8,6,10,5,false,false,false]],
    ["retrip_before_full_recovery",[1,1,2,50,50,50,true,false,false],[2,15,2,50,50,50,true,false,false],[3,1,20,50,50,50,true,false,false],[4,null,20,50,50,50,true,false,false],[5,10,20,50,50,50,false,false,false]],
    ["duplicate_seq_mixed_updates_ignored",[3,2,40,50,50,50,true,false,false],[3,50,40,0,0,0,true,false,false],[4,50,40,50,1,50,false,true,false]],
    ["zero_and_fractional_boundaries",[1,2.01,100,100,2.01,2.01,false,false,false],[2,1.99,100,0,2.01,2,true,true,true],[3,2,100,2.01,2.01,1.5,true,false,true],[4,2.01,100,2.01,2.01,2.01,false,false,false]]
  ];
  for(const [name,...events] of cases){
    const db=new DatabaseSync(':memory:');
    try{
      let now=1800000000000;
      const m=meter(db,()=>now);
      const values=(short,week)=>Object.fromEntries([['5h',short],['weekly',week]]
        .filter(([,v])=>v!=null).map(([w,v])=>[w,{fraction:v/100,reset:null}]));
      for(const [seq,c5,cw,g5,gw,other,...paused] of events){
        const at=1800000000000+seq;
        now=Math.max(now,at);
        m.record({codex:{at,plan:'plus',codex:values(c5,cw)},google:{at,gemini:values(g5,gw),'3p':values(null,other)}});
        const v=m.view();
        assert.deepEqual([v.codex.paused,v.google.paused,v.googleOther.paused],paused,name+' #'+seq);
      }
    }finally{db.close();}
  }
});
test('仅主控采样不充值另一方，不冒领收发刷新，有效数据才解除',t=>{
  const {m,advance,sample}=setup(t);
  m.record(sample('plus',.5,.8,98));
  const before=m.view(),want=m.request();
  advance(8000);
  m.recordCodex(null);
  assert.equal(m.view().codex.paused,true);
  advance(1);m.recordCodex(sample('plus',.8,.9,97).codex);
  const after=m.view();
  assert.equal(after.codex.paused,false);
  assert.equal(after.google.checked,before.google.checked);
  assert.equal(after.google.windows['5h'].pct,50);
  assert.equal(after.checked,before.checked);
  assert.ok(after.done<want);
});
test('暂停跨重启、配置变更、时间预告和额度接口故障保留，需本窗口新读数解除',t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  let time=1800000000000;
  const now=()=>time;
  let m=meter(db,now);
  const snapshot=(fraction,reset=time+3000)=>({codex:{at:time,plan:'pro',codex:{weekly:{fraction,reset}}}});
  const items=m.record(snapshot(.02));
  assert.equal(items.alerts[0].paused,true);
  assert.equal(m.view().pausePct,2);
  time+=91000;
  m=meter(db,now);m.configure({codexWeekly:false,criticalAction:'ask'});
  for(const data of [{},snapshot(.9,time-1),snapshot(null),snapshot(2)]){
    m.record(data);time++;
    const c=m.view().codex;
    assert.equal(c.paused,true);assert.equal(c.action,'block');
    assert.equal(c.pausedWindows.weekly.pct,2);
  }
  m.record(snapshot(.02001));
  assert.equal(m.view().codex.paused,false);
  assert.equal(m.view().codex.action,'inform');
  time++;
  assert.equal(m.record(snapshot(.02)).alerts[0].paused,true);
});
test('4.2 新装默认不限轮、十分钟、自主关闭，旧版数字上限和其它设置不会被覆盖',t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  const m=meter(db);
  assert.equal(m.settings().maxRounds,null);
  assert.equal(m.settings().timeoutMinutes,10);
  assert.equal(m.settings().autoDelegate,false);
  db.prepare("UPDATE meter SET options=?").run(JSON.stringify({maxRounds:3,noticeWeek:14,timeoutMinutes:23}));
  m.configure({xMonitor:true});
  assert.equal(m.settings().maxRounds,3);
  m.configure({maxRounds:null,autoDelegate:true});
  const reload=meter(db);
  assert.equal(reload.settings().autoDelegate,true);
  assert.equal(reload.settings().maxRounds,null);
  assert.equal(reload.settings().noticeWeek,14);
  assert.equal(reload.settings().timeoutMinutes,23);
  assert.equal(reload.settings().xMonitor,true);
  const saved=()=>JSON.parse(db.prepare('SELECT options FROM meter').get().options);
  assert.ok(!Object.hasOwn(saved(),'maxRounds')&&!Object.hasOwn(saved(),'autoDelegate'));
  reload.configure({maxRounds:30});assert.equal(m.settings().maxRounds,30);assert.ok(!Object.hasOwn(saved(),'maxRounds'));
  m.configure({maxRounds:4});assert.equal(reload.settings().maxRounds,4);assert.equal(saved().maxRounds,4);
  for(const v of [0,-1,'3',false,1.2,Number.MAX_SAFE_INTEGER+1])assert.throws(()=>m.configure({maxRounds:v}),/invalid-policy/);
  for(const v of ['true',1,null,{}])assert.throws(()=>m.configure({autoDelegate:v}),/invalid-policy/);
  assert.equal(m.settings().maxRounds,4);assert.ok(m.settings().autoDelegate);
});
