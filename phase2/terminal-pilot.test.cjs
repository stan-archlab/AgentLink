'use strict';
// Offline feasibility check only. No AgentLink client, real delivery, runner,
// database, pipe, credentials or existing conversation files are used.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path'),os=require('node:os'),fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const {readReply}=require('./receipt.cjs');
const target='66666666-6666-6666-6666-666666666666';
const other='77777777-7777-7777-7777-777777777777';
const job='aabb1122ccdd3344';
function checkReply(body){
  const lines=body.trim().replace(/\r/g,'').split('\n');
  if(lines.shift()!=='TERMINAL '+job)throw Error('wrong-job');
  const keys=['exit','tests','suites','pass','fail','cancelled','skipped','todo'];
  if(lines.length!==keys.length)throw Error('missing-counters');
  const counts={};
  for(const key of keys){
    const m=lines.shift().match(/^# (\w+) (0|[1-9]\d{0,8})$/);
    if(!m||m[1]!==key)throw Error('invalid-counter');
    counts[key]=Number(m[2]);
  }
  const {exit,tests,pass,fail,cancelled,skipped,todo}=counts;
  if(tests!==pass+fail+cancelled+skipped+todo)throw Error('inconsistent-counters');
  // Even a perfect transcription is a peer report, not independent evidence.
  return {evidence:'reported',independentlyVerified:false,counts,
    matchesExpected:exit===0&&tests===8&&pass===8&&counts.suites===0};
}
function receive(t,body,from=target){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'agentlink-report-'));
  t.after(()=>fs.rmSync(root,{force:true,recursive:true}));
  const file=path.join(root,job+'.txt');
  fs.writeFileSync(file,from+'\n'+body,{flag:'wx'});
  return checkReply(readReply(file,target));
}
test('本机试验：用只读 Node 执行额度样例，原有文本回信可承载终端数字，不能冒充独立证明',t=>{
  const entry=path.join(__dirname,'quota.test.cjs'),dependency=path.join(__dirname,'quota.cjs');
  const args=['--no-warnings','--permission','--allow-fs-read='+entry,'--allow-fs-read='+dependency,
    '--test-reporter=tap','--test-timeout=30000','--require','node:test',entry];
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(SystemRoot|WINDIR)$/i.test(k)));
  const stdout=execFileSync(process.execPath,args,{env,windowsHide:true,cwd:__dirname,timeout:35000,encoding:'utf8'});
  const tail=stdout.trimEnd().replace(/\r/g,'').split('\n').slice(-8,-1).join('\n');
  const sample='TERMINAL '+job+'\n# exit 0\n'+tail;
  const report=receive(t,sample);
  assert.equal(report.matchesExpected,true);
  assert.equal(report.counts.pass,8);
  assert.equal(report.evidence,'reported');assert.equal(report.independentlyVerified,false);
  assert.throws(()=>receive(t,sample,other),/wrong-thread/);
  assert.throws(()=>receive(t,sample.replace(job,'ffffffffffffffff')),/wrong-job/);
  assert.throws(()=>receive(t,sample.replace('# pass 8','# pass 7')),/inconsistent-counters/);
  assert.throws(()=>receive(t,sample.replace('\n# skipped 0','')),/missing-counters/);
  assert.throws(()=>receive(t,'全部通过'),/wrong-job/);
  assert.equal(receive(t,sample.replace('# exit 0','# exit 1')).matchesExpected,false);
  assert.equal(receive(t,sample.replace('# pass 8','# pass 7').replace('# skipped 0','# skipped 1')).matchesExpected,false);
});
