'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {meter}=require('./monitor.cjs');
const {parseCodex}=require('./quota.cjs');
function setup(t){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  let date=1800000000000;
  const now=()=>date,advance=n=>date+=n;
  const m=meter(db,now);
  const reset=now()+7200000;
  function sample(plan='plus',five=.6,week=.8,used=91,epoch=reset){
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
  assert.equal(m.view().google.action,'check');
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
