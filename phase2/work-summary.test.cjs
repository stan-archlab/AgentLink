'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const zero={total:0,consulted:0,staged:0,adopted:0,rejected:0,testsPassed:0,testsFailed:0,testsIncomplete:0,pending:0,unverified:0};
const summarize=input=>require('./work-summary.cjs').summarizeWork(input);
test('空数据没有任何完成量，统计结构固定',()=>assert.deepEqual(summarize([]),zero));
test('缺少数据或输入并非列表时返回新对象和全零',()=>{
  for(const v of [null,undefined,99,'x',{length:3}]){
    const a=summarize(v);assert.deepEqual(a,zero);assert.notEqual(a,summarize(v));
  }
});
test('忽略继承得来的状态、采纳和通过结论',()=>{
  const items=[Object.create({action:'ask',status:'received'}),
    Object.assign(Object.create({verdict:'adopted'}),{action:'deliver',status:'received'}),
    Object.assign(Object.create({outcome:'passed'}),{action:'test',status:'received'})];
  assert.deepEqual(summarize(items),{...zero,total:3,unverified:3});
});
test('已收建议和候选不能代替通过审核的交稿或执行证明',()=>{
  const rows=[{action:'ask',status:'received',outcome:'passed',secret:'不可回显'},
    ...['staged','adopted','rejected',null].map(verdict=>({action:'deliver',status:'received',verdict}))];
  assert.deepEqual(summarize(rows),{...zero,total:5,consulted:1,staged:1,adopted:1,rejected:1,unverified:1});
});
test('只把有执行证明的回传按实际结果计为测试，不用文字承诺补数',()=>{
  const rows=['passed','failed','incomplete','pending',null].map(outcome=>({action:'test',status:'received',outcome}));
  rows.push({action:'test',status:'failed',outcome:'passed'});
  assert.deepEqual(summarize(rows),{...zero,total:6,testsPassed:1,testsFailed:1,testsIncomplete:1,unverified:3});
});
test('未完成、异常和未知输入只能进入对应类别，不能按结果字段提前报功',()=>{
  const rows=['pending','sending','sent','held','expired','invalid','blocked','superseded','cancelled'].map(
    status=>Object.freeze({action:'deliver',status,verdict:'adopted'}));
  rows.push(null,[],{},'other',{action:'bad',status:'received'});
  assert.deepEqual(summarize(Object.freeze(rows)),{...zero,total:14,pending:4,unverified:10});
});
test('不会跨调用积累或把外来字段变成返回键',()=>{
  const rows=[{action:'deliver',status:'received',verdict:'__proto__'},{action:'test',status:'received',outcome:'constructor'}];
  assert.deepEqual(summarize(rows),{...zero,total:2,unverified:2});assert.deepEqual(summarize([]),zero);
});
function matrix(){
  const rows=[];
  for(const status of ['pending','sending','sent','held','received','expired','invalid','blocked','superseded','cancelled','failed'])
    for(const action of ['ask','deliver','test','unknown'])
      for(const verdict of ['staged','adopted','rejected',null])
        for(const outcome of ['passed','failed','incomplete',null])
          rows.push({action,status,verdict,outcome});
  return rows;
}
test('704 种组合逐次只进一类，失败与未确认不得计作已完成',()=>{
  // Each of 11 states has 64 rows. Of 64 received, 16 are consultations,
  // 12 are deliveries and 12 are test results. 6 other terminal states fail.
  const rows=matrix(),summary=summarize(rows);
  assert.deepEqual(summary,{total:704,consulted:16,staged:4,adopted:4,rejected:4,testsPassed:4,testsFailed:4,
    testsIncomplete:4,pending:256,unverified:408});
  for(const row of rows){
    const {total,...counts}=summarize([row]);
    assert.equal(total,1);assert.equal(Object.values(counts).reduce((sum,n)=>sum+n,0),1);
  }
});
test('分块累加和调换排列不影响统计',()=>{
  const rows=matrix(),whole=summarize(rows);
  const parts=[rows.slice(0,231),rows.slice(231,303),rows.slice(303)].map(summarize);
  for(const key of Object.keys(zero))assert.equal(parts.reduce((sum,p)=>sum+p[key],0),whole[key]);
  assert.deepEqual(summarize(rows.reverse()),whole);
});
test('空槽、无法取值的行、读取异常的结论均保留在总数内，后续项照常计数',()=>{
  const rows=new Array(4);
  Object.defineProperty(rows,1,{get(){throw Error('unreadable');}});
  rows[2]={status:'received',action:'deliver',get verdict(){throw Error('unreadable');}};
  rows[3]={status:'received',action:'test',outcome:'passed'};
  assert.deepEqual(summarize(rows),{...zero,total:4,testsPassed:1,unverified:3});
});
test('调用方已按任务去重，相同的冻结对象按出现次数计数',()=>{
  const row=Object.freeze({status:'received',action:'deliver',verdict:'adopted'});
  const rows=Object.freeze([row,row,row]);
  assert.deepEqual(summarize(rows),{...zero,total:3,adopted:3});assert.equal(rows[0],row);
});
