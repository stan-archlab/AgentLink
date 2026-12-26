'use strict';
// Small, read-only acceptance suite for a project terminal. No account access,
// pairing store, actual chat bodies, temporary directories or child processes.
const {test}=require('node:test'),assert=require('node:assert/strict');
const {titleFor,titleInfo}=require('./routing.cjs');
const {plan,markdown}=require('./discussion.cjs');
const {policy,assess,codexView}=require('./quota.cjs');
const now=1800000000000;
function preview({google5=.6,googleWeek=.7,codex5=.8,codexWeek=.9,tier='pro',depth='complex',maxRounds=null}={}){
  const p=policy({maxRounds});
  const windows=(five,week)=>({'5h':{fraction:five,reset:null},weekly:{fraction:week,reset:null}});
  return plan({policy:p,google:assess({at:now,gemini:windows(google5,googleWeek)},p,now),
    codex:codexView({at:now,plan:tier,codex:windows(codex5,codexWeek)},p,now)},depth);
}
test('中文和混合符号还原后命名，同名项目的不同聊天用短号区分',()=>{
  const h={key:'demo',label:'虚构排班'},label='轮班评审 C++ #2',name=encodeURIComponent(encodeURIComponent(label));
  const first=titleFor(h,'caller-a',name,[]);
  assert.equal(first,'虚构排班 · '+label);
  const other=titleFor(h,'caller-b',name,[first]);
  assert.ok(other.startsWith(first+' · '));assert.match(other,/ · [a-f0-9]{6}$/);
});
test('旧编码仅恢复完整字，不猜测被截断部分，不写入原记录',()=>{
  const row=Object.freeze({requestedTitle:'虚构排班 · '+encodeURIComponent('轮班审批与交接').slice(0,49)});
  assert.deepEqual(titleInfo(row),{displayTitle:'虚构排班 · 轮班审批与…',titleStatus:'truncated'});
});
test('额度正常时按需讨论，只有用户设定的轮数才算上限',()=>{
  assert.deepEqual(['quick','standard','complex'].map(depth=>preview({depth}).rounds),[null,null,null]);
  assert.equal(preview({maxRounds:1}).rounds,1);assert.equal(preview().role,'codex-lead');
});
test('反重力短时剩 60% 但周剩 1% 时停止外派，余额未知时保留确认',()=>{
  const low=preview({googleWeek:.01});assert.equal(low.rounds,0);
  assert.equal(low.gate,'codex');assert.deepEqual(low.google.limits,['weekly']);
  assert.equal(preview({googleWeek:undefined,google5:null}).gate,'check');
});
test('Codex 的窗口按套餐启用，高档与 Plus 使用相同样本得到不同分工',()=>{
  assert.equal(preview({codex5:.04}).role,'codex-lead');
  const plus=preview({codex5:.04,tier:'plus'});assert.equal(plus.role,'peer-draft');assert.equal(plus.rounds,1);
  assert.equal(preview({codexWeek:.04,googleWeek:.1}).role,'joint-brief');
});
test('已结束的摘要含双方观点、未决分歧与结论，未包括原始提问和回复',()=>{
  const d={topic:'轮班确认',state:'closed',reason:'decision',elapsedMs:1600,limit:2,rounds:[
    {sequence:1,status:'received',sent:100,received:1700,durationMs:1600,position:'甲乙交换',
      body:'不应附带的原始内容',question:'不应附带的原始问题',review:{outcome:'decision',
        peer:'周二有缺口',difference:'是否允许代班',conclusion:'暂缓安排'}}]};
  const text=markdown(d);
  for(const str of ['轮班确认','甲乙交换','周二有缺口','是否允许代班','暂缓安排','交用户决定'])assert.ok(text.includes(str));
  assert.doesNotMatch(text,/不应附带/);
});
