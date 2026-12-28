'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {openStore}=require('./store.cjs');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {randomUUID}=require('node:crypto'),{spawn}=require('node:child_process');
function lab(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'collab-board-'));
  const cfg={root,project:root,format:2};
  const base=Date.now(),clock={at:base},ids={A:randomUUID(),B:randomUUID(),C:randomUUID()};
  const stores=[];
  function make(p){
    const dir=path.join(root,p);fs.mkdirSync(dir,{recursive:true});
    const s=openStore(cfg,()=>clock.at,dir);stores.push(s);
    const call=(name,op='list',input={})=>s.work(ids[name],op,input);
    return {s,dir,call};
  }
  t.after(()=>{for(const s of stores)s.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:4});});
  return {make,base,clock,ids,cfg};
}
test('同项目互斥、按线程区分，进度只在本项目可见，独立复查可并存',t=>{
  const {make}=lab(t),a=make('one'),b=make('one'),c=make('two');
  const first=a.call('A','claim',{object:'Parser',touch:['input.rules']});
  assert.equal(first.role,'primary');
  assert.equal(b.call('B').active[0].owner,first.owner);
  const conflict=b.call('B','claim',{object:'other',touch:['Input']});
  assert.equal(conflict.ok,false);
  assert.equal(conflict.conflict.owner,first.owner);
  assert.equal(b.call('B','claim',{object:'parser'}).ok,false);
  assert.equal(c.call('C').active.length,0);
  assert.equal(c.call('C','claim',{object:'parser'}).ok,true);
  const r=b.call('B','review',{object:'parser'});
  assert.equal(r.role,'review');
  assert.equal(r.ok,true);
  const edit={id:first.id,rev:first.rev,stage:'testing',note:'边界样例失败',result:'failed',evidence:'trial'};
  assert.throws(()=>b.call('B','update',edit),/work-owner/);
  assert.throws(()=>c.call('A','update',edit),/unknown-work/);
  const latest=a.call('A','update',edit);
  assert.throws(()=>a.call('A','done',edit),/work-stale/);
  const item=b.call('B','history',{id:first.id}).events.at(-1);
  assert.equal(item.result,'failed');assert.equal(item.note,'边界样例失败');
  assert.equal(a.call('A','done',{id:first.id,rev:latest.rev}).state,'done');
  assert.equal(a.call('A').active.length,1);
  assert.equal(b.call('B','release',{id:r.id,rev:r.rev}).state,'released');
});
test('过期的旧票不能结束新单，交接后旧持有人和旧版本不能更新',t=>{
  const {make,clock}=lab(t),{call}=make('one');
  const a=call('A','claim',{object:'slot',ttl:60});
  const ref=o=>({id:o.id,rev:o.rev});
  const offer=call('A','handoff',{...ref(a),to:call('B').me});
  assert.equal(call('C','claim',{object:'slot'}).ok,false);
  assert.throws(()=>call('C','accept',ref(offer)),/work-offer/);
  const b=call('B','accept',ref(offer));
  assert.throws(()=>call('A','release',ref(b)),/work-owner/);
  clock.at+=60000;
  assert.equal(call('C','claim',{object:'slot'}).ok,true);
  assert.throws(()=>call('B','done',ref(b)),/work-closed/);
  assert.equal(call('A','history',{id:a.id}).events.at(-1).state,'expired');
});
test('拒绝把身份、聊天、密钥或路径写入进度，忽略伪造的权限是不够的',t=>{
  const {make}=lab(t),{call}=make('one');
  for(const input of [{owner:'other'},{agent:'antigravity'},{project:'elsewhere'},{object:'../app'},{object:' '},
    {note:'name@example.invalid'},{note:'api_key'+'='+'not-real'},{note:'a\nb'},{note:'C:\\private\\not-real'},{note:'file:///local'},{note:'来自家长的资料',raw:'no'}]){
    assert.throws(()=>call('A','claim',{object:'x',...input}));
  }
  assert.equal(call('A').active.length,0);
});
test('两个独立 Node 进程争领同一对象，只出现一个主领',async t=>{
  const {make,ids,cfg}=lab(t),{dir,call}=make('one');
  const code="const [file,cfg,id]=process.argv.slice(1);const s=require(file).openStore(JSON.parse(cfg),Date.now,process.cwd());process.stdout.write('ready\\n');process.stdin.once('data',()=>{console.log(JSON.stringify(s.work(id,'claim',{object:'unit'})));s.close()})";
  const agents=[ids.A,ids.B].map(id=>{
    const child=spawn(process.execPath,['--no-warnings','-e',code,require.resolve('./store.cjs'),JSON.stringify(cfg),id],{cwd:dir,windowsHide:true});
    t.after(()=>{if(child.exitCode===null)child.kill();});
    let data='',err='';
    const ready=new Promise((ok,fail)=>{child.once('error',fail);child.once('exit',()=>fail(Error(err)));child.stdout.on('data',v=>{data+=v;if(data.includes('ready'))ok();});});
    child.stderr.on('data',v=>err+=v);
    const result=new Promise((ok,fail)=>child.once('close',n=>n?fail(Error(err)):ok(data.trim().split('\n').at(-1))));
    return {child,ready,result};
  });
  await Promise.all(agents.map(a=>a.ready));
  agents.forEach(a=>a.child.stdin.end('go'));
  const rows=(await Promise.all(agents.map(a=>a.result))).map(s=>JSON.parse(s));
  assert.deepEqual(rows.map(r=>r.ok).sort(),[false,true]);
  assert.equal(rows.find(r=>!r.ok).conflict.owner,rows.find(r=>r.ok).owner);
  assert.equal(call('C').active.length,1);
});
