'use strict';
const assert=require('node:assert/strict'),{test}=require('node:test');
const {parse,assess,estimate,policy,defaultPolicy,query}=require('./quota.cjs');
const at=Date.parse('2030-01-01T00:00:00Z');
function usage(five=.69234,week=.58456){
  return {num_turns:0,command:{name:'usage',data:{groups:[{name:'Gemini Models',buckets:[
    {id:'gemini-weekly',window:'weekly',remaining_fraction:week,reset_time:'2030-01-08T00:00:00Z'},
    {id:'gemini-5h',window:'5h',remaining_fraction:five,reset_time:'2030-01-01T04:00:00Z'}]},
    {name:'Claude and GPT models',buckets:[{id:'3p-weekly',window:'weekly',remaining_fraction:1},{id:'3p-5h',window:'5h',remaining_fraction:1}]}]}}};
}
test('官方 usage 结构，窗口按 ID 匹配，重置按服务器时刻算，不从本地加 5 小时',()=>{
  const sample=parse(usage(),at);
  const view=assess(sample,defaultPolicy,at);
  assert.equal(view.action,'allow');
  assert.equal(view.windows['5h'].pct,69.23);
  assert.equal(view.windows.weekly.pct,58.46);
  assert.equal(view.windows['5h'].seconds,14400);
  assert.equal(view.windows.weekly.seconds,(Date.parse('2030-01-08T00:00:00Z')-at)/1000);
  assert.equal(assess(sample,policy({group:'3p'}),at).windows.weekly.seconds,null);
});
test('取两窗口中更严格的一侧，2 和 5 包含边界，0 禁止使用，不能将未知当正常',()=>{
  for(const [f,w,level,action] of [[.05,.6,'low','ask'],[.8,.02,'critical','block'],[0,.2,'empty','block'],[.04,.006,'critical','block'],[.7,.2,'normal','allow']]){
    const v=assess(parse(usage(f,w),at),defaultPolicy,at);
    assert.equal(v.level,level);assert.equal(v.action,action);
  }
  const a=usage();a.command.data.groups[0].buckets.pop();
  for(const bad of [null,parse(a,at),parse(usage(1.1,1),at),parse(usage('1',.25),at),parse(usage(),at-600000)]) {
    assert.equal(assess(bad,defaultPolicy,at).action,'check');
  }
  assert.equal(assess(parse(usage(0,.01),at),defaultPolicy,at).action,'block');
});
test('可单独设置阈值和策略，拒绝非法范围与未知字段',()=>{
  const pol=policy({notice5h:20,noticeWeek:25,warn5h:15,warnWeek:20,criticalWeek:9,criticalAction:'ask',maxRounds:4});
  assert.equal(assess(parse(usage(.8,.08),at),pol,at).action,'ask');
  assert.equal(assess(parse(usage(.15,.9),at),pol,at).level,'low');
  for(const p of [{warn5h:-5},{warnWeek:104},{critical5h:8,warn5h:5},{criticalAction:'allow'},{group:'other'},{maxRounds:0},{timeoutMinutes:500},{typo:true},{budgetPct:'1'}])assert.throws(()=>policy(p));
});
test('Codex 按时长和实际套餐识别，Plus 双窗口，Pro 缺失不补满，Pro 可加开 5h',()=>{
  const {parseCodex,codexView}=require('./quota.cjs');
  const p={usedPercent:26,windowDurationMins:10080,resetsAt:1894060800};
  const short={usedPercent:97,windowDurationMins:300,resetsAt:1893474000};
  const mk=(plan,secondary)=>parseCodex({rateLimitsByLimitId:{codex:{planType:plan,primary:p,secondary}},accountId:'hidden'},at);
  const a=codexView(mk('promax'),defaultPolicy,at);
  assert.equal(a.windows.weekly.pct,74);assert.equal(a.windows['5h'].pct,null);assert.equal(a.level,'normal');
  assert.equal(a.windows.weekly.reset,1894060800000);
  assert.equal(codexView(mk('plus',short),defaultPolicy,at).level,'low');
  assert.equal(codexView(mk('pro',short),defaultPolicy,at).level,'normal');
  assert.equal(codexView(mk('pro',short),policy({codex5h:true}),at).level,'low');
  assert.equal(codexView(mk('plus',null),defaultPolicy,at).level,'unknown');
  assert.equal(codexView(mk('plus',{...short,usedPercent:null}),defaultPolicy,at).windows['5h'].pct,null);
  assert.ok(!JSON.stringify(a).includes('hidden'));
});
test('估算只统计同一模型组同一窗口未刷新且有可测消耗的同类样本',()=>{
  const base=parse(usage(.8,.8),at);
  const items=[.79,.78,.795].map(x=>({before:base,after:parse(usage(x,.796),at+60000),kind:'short'}));
  const now=at+62000;
  const current=parse(usage(.5,.6),now);
  assert.equal(estimate(items.slice(0,2),current,defaultPolicy,'short',now),null);
  assert.equal(estimate(items,current,defaultPolicy,'long',now),null);
  const out=estimate(items,current,defaultPolicy,'short',now);
  assert.equal(out.samples,3);assert.ok(out.min<=25&&out.max>=90);
  assert.equal(estimate(items,current,defaultPolicy,'short',now+91000),null);
  const past=structuredClone(current);
  past.gemini.weekly.reset=now-10;
  assert.equal(estimate(items,past,defaultPolicy,'short',now),null);
  items[0].after.gemini['5h'].reset+=3600000;
  assert.equal(estimate(items,current,defaultPolicy,'short',now),null);
});
test('部分额度缺失不会因另一窗口进入预警区而放宽派发',()=>{
  for(const [f,action] of [[.8,'check'],[.09,'check'],[.05,'ask'],[.01,'block'],[0,'block']]){
    const s=parse(usage(f,.6),at);
    delete s.gemini.weekly;
    const v=assess(s,defaultPolicy,at);
    assert.equal(v.action,action);
    assert.deepEqual(v.missing,['weekly']);
  }
});
test('查询失败或敏感的额外字段不会泄漏到结果',async()=>{
  const raw=usage();raw.private='private';
  const sample=await query(async()=>JSON.stringify(raw));
  assert.ok(sample.gemini);assert.ok(!JSON.stringify(sample).includes('private'));
  assert.equal(await query(async()=>{throw Error('private');}),null);
  assert.equal(await query(async()=>JSON.stringify({...raw,num_turns:1})),null);
  const notes=[];
  assert.equal(await query(async()=>{throw Object.assign(Error('private'),{code:'ETIMEDOUT'});},x=>notes.push(x)),null);
  assert.equal(await query(async()=>{throw Error('private');},x=>notes.push(x)),null);
  assert.deepEqual(notes,['timeout']);
});
test('10% 先告警，5% 先问，周额度 1% 即使 5h 充足也按周处理',()=>{
  const h=assess(parse(usage(.10,.52),at),defaultPolicy,at);
  assert.equal(h.level,'notice');assert.equal(h.action,'allow');
  const v=assess(parse(usage(.60,.01),at),defaultPolicy,at);
  assert.equal(v.level,'critical');assert.deepEqual(v.limits,['weekly']);
  assert.equal(v.windows['5h'].level,'normal');
  assert.equal(policy({notice5h:20}).notice5h,20);
  for(const settings of [{pollSeconds:0},{noticeWeek:1},{desktopAlert:'yes'}])assert.throws(()=>policy(settings));
});
