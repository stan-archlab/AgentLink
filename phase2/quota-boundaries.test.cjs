'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {parse,assess,defaultPolicy}=require('./quota.cjs');
const now=1800000000000;
test('查额失败按本次请求归因，退出遥测和旁路错误不能代替取数结果',()=>{
  const {usageResult}=require('./quota.cjs');
  const output=JSON.stringify({num_turns:0,status:'success',command:{name:'usage',data:{groups:[{buckets:[
    {id:'gemini-weekly',window:'weekly',remaining_fraction:.5},
    {id:'gemini-5h',window:'5h',remaining_fraction:.6}]}]}}});
  const trace=['Cache(loadCodeAssistResponse): Singleflight refresh failed: Post "https://invalid.example/loadCodeAssist": EOF',
    'Validation failed: Post "https://invalid.example/loadCodeAssist": EOF',
    'Language server telemetry shutdown timed out'].join('\n');
  const good=usageResult(output,null,trace);
  assert.equal(good.sample.gemini.weekly.fraction,.5);
  assert.deepEqual(usageResult('',{code:1},trace),{sample:null,issue:'network-eof'});
  assert.equal(usageResult('',null,trace).issue,'network-eof');
  assert.equal(usageResult('',{code:1},'Plugin usage: EOF\nLanguage server telemetry shutdown timed out').issue,'cli-failed');
  assert.equal(usageResult('bad-json',null,'private').issue,'invalid-response');
  assert.equal(usageResult('',null,'Language server telemetry shutdown timed out').issue,'empty-response');
  assert.equal(usageResult('',{killed:true,signal:'SIGTERM',code:null},trace).issue,'cli-timeout');
  assert.equal(usageResult(output,{code:1}).sample,null);
  assert.equal(usageResult(output.replace('"success"','"error"')).sample,null);
  for(const [field,code,issue] of [['status',503,'service-unavailable'],['status','UNAVAILABLE','service-unavailable'],
    ['code',429,'rate-limited'],['status',401,'auth-required'],['status','DEADLINE_EXCEEDED','request-timeout'],
    ['code','INTERNAL','invalid-response'],['status','NOT_FOUND','invalid-response'],
    ['status','CANCELLED','invalid-response'],['code','INVALID_ARGUMENT','invalid-response']]){
    const contradictory={...JSON.parse(output),[field]:code};
    assert.equal(parse(contradictory),null);
    assert.deepEqual(usageResult(JSON.stringify(contradictory)),{sample:null,issue});
  }
});
test('Windows 查额调用受阻时区分提前断开、连接重置和明确的超时',()=>{
  const {usageResult}=require('./quota.cjs');
  const prefix='Error: failed to get quota: Post "https://invalid.example/loadCodeAssist": ';
  for(const [message,issue] of [['EOF','network-eof'],
    ['read tcp: wsarecv: An existing connection was forcibly closed by the remote host.','network-error'],
    ['connectex: No connection could be made because the target machine actively refused it.','network-error'],
    ['context deadline exceeded','request-timeout'],['503 Service Unavailable','service-unavailable'],
    ['private error 503 seconds','cli-failed']]){
    assert.deepEqual(usageResult('',{code:1},prefix+message),{sample:null,issue});
  }
  assert.deepEqual(usageResult(prefix+'EOF',{code:1}),{sample:null,issue:'network-eof'});
});
test('查额行的 HTTP 与 RPC 错误可识别，输入或缓存文件截断不猜为网络故障',()=>{
  const {usageResult}=require('./quota.cjs');
  for(const [message,issue] of [['HTTP 401 Unauthorized','auth-required'],['403 Forbidden','access-denied'],
    ['429 Too Many Requests','rate-limited'],['HTTP 504 Gateway Timeout','request-timeout'],
    ['rpc error: code = DeadlineExceeded desc = time limit','request-timeout'],
    ['read tcp 127.0.0.1:30000->127.0.0.1:1234: EOF','network-eof'],
    ['read tcp [::1]:30000->[::1]:1234: unexpected EOF','network-eof'],
    ['failed to read local cache: EOF','cli-failed'],['read stdin: unexpected EOF','cli-failed']]){
    assert.deepEqual(usageResult('',{code:1},'failed to get quota: '+message),{sample:null,issue});
  }
});
test('明确的上游错误各自归类，未确认的错误不猜测服务离线或余额',async()=>{
  const {query}=require('./quota.cjs');
  for(const [error,issue] of [
    [{code:'DEADLINE_EXCEEDED'},'request-timeout'],[{code:503},'service-unavailable'],
    [{message:'Post "https://invalid.example": unexpected EOF'},'network-eof'],
    [{message:'parse local config: unexpected EOF'},'invalid-response'],
    [{message:'dial tcp: connection refused'},'network-error'],[{code:401},'auth-required'],
    [{code:403},'access-denied'],[{code:429},'rate-limited'],[{message:'private 503 seconds'},'invalid-response']
  ]){
    const notes=[];
    assert.equal(await query(async()=>JSON.stringify({status:'error',error}),x=>notes.push(x)),null);
    assert.deepEqual(notes,[issue]);
  }
});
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
