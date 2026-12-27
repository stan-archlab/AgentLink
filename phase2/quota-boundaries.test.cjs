'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {parse,assess,defaultPolicy}=require('./quota.cjs');
const now=1800000000000;
function sample(h,w){
  return assess(parse({num_turns:0,command:{name:'usage',data:{groups:[{buckets:
    [['5h',h],['weekly',w]].map(([window,remaining_fraction])=>({id:'gemini-'+window,window,remaining_fraction}))
  }]}}},now),defaultPolicy,now);
}
test('反重力复核建议：精确阈值和两侧取值，周窗口与五小时窗口同等适用',()=>{
  for(const [fraction,level,action] of [
    [0,'empty','block'],[.0099,'critical','block'],[.01,'critical','block'],[.0101,'critical','block'],
    [.019999,'critical','block'],[.02,'critical','block'],[.020001,'low','ask'],
    [.0499,'low','ask'],[.05,'low','ask'],[.0501,'notice','allow'],
    [.0999,'notice','allow'],[.10,'notice','allow'],[.1001,'normal','allow']
  ]){
    for(const [h,w] of [[fraction,.6],[.6,fraction]]){
      const view=sample(h,w);assert.equal(view.level,level);assert.equal(view.action,action);
    }
  }
});
test('反重力复核建议：负数和非数值只标未知，不擅自放行，也不盖过真实的临界窗口',()=>{
  for(const value of [-.001,NaN,Infinity,-Infinity,1.001,null,'0.01']){
    for(const [h,w] of [[value,.6],[.6,value]]){
      const r=sample(h,w);
      assert.equal(r.action,'check');assert.equal(r.level,'unknown');
    }
    assert.equal(sample(value,.01).action,'block');
    assert.equal(sample(0,value).action,'block');
  }
});

test('两窗口同时到 2% 时暂停，受限列表完整保留短时与周窗口',()=>{
  const both=sample(.02,.02);
  assert.equal(both.action,'block');
  assert.equal(both.paused,true);
  assert.equal(both.level,'critical');
  assert.deepEqual(both.limits,['5h','weekly']);
  assert.equal(both.windows['5h'].pct,2);
  assert.equal(both.windows.weekly.pct,2);
  const {codexView,policy,parseCodex}=require('./quota.cjs');
  const p=policy({criticalAction:'ask',criticalWeek:0,critical5h:0,codex5h:false});
  for(const usedPercent of [98,99,100]){
    const c=codexView(parseCodex({rateLimits:{planType:'pro',primary:{usedPercent,windowDurationMins:300}}},now),p,now);
    assert.equal(c.action,'block');
    assert.deepEqual(Object.keys(c.pausedWindows),['5h']);
  }
  assert.equal(assess({at:now,gemini:{weekly:{fraction:.02}}},p,now).action,'block');
  assert.equal(sample(.020001,.9).paused,false);
});
