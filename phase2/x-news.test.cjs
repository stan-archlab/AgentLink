'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{DatabaseSync}=require('node:sqlite');
const {meter}=require('./monitor.cjs');
const {format}=require('./alert.cjs');
// Synthetic test dates and matching example post identifier.
const post=String((BigInt(Date.parse('2030-12-25T12:00:00Z'))-1288834974657n)<<22n),url='https://x.com/thsottiaux/status/'+post;
const by=Date.parse('2030-12-27T00:00:00Z'),at=Date.parse('2030-12-26T09:00:00Z'),normal=Date.parse('2031-01-02T03:00:00Z');
const item={id:post,status:'scheduled',reset_type:'regular',announced_at:'2030-12-25T12:00:00Z',scheduled_for:'2030-12-27T00:00:00Z',
  text:'A test reset is planned for tomorrow by 4pm PST.',source:{type:'x_post',author:'thsottiaux',url}};
const payload=(d=at,x=item)=>({source_url:'https://codex-resets.com',stale:false,fetched_at:new Date(d).toISOString(),
  data:{scheduled_reset:x,latest_reset:item,active_watch:{predicted:1}}});
function init(t){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  let date=at;
  const m=meter(db,()=>date);m.configure({xMonitor:true});
  const record=(pct,reset=normal,feed=undefined,plan='promax')=>m.record({codex:pct==null?null:{at:date,plan,codex:{weekly:{fraction:pct/100,reset}}},
    google:{at:date,gemini:{'5h':{fraction:.6,reset:date+400000},weekly:{fraction:.01,reset:normal}}},xFeed:feed});
  return {db,m,record,now:()=>date,move:x=>{date=x;}};
}
test('同一条 X 可同时报告此前重置和预告下一次，周余额、常规日期和谷歌拦截不变',t=>{
  const f=init(t);
  const e=f.record(62,normal,payload()),v=f.m.view();
  assert.equal(v.x.state,'scheduled');assert.equal(v.x.post,url);assert.equal(v.x.by,by);
  assert.equal(v.x.resetLocal,new Date(by).toLocaleString('zh-CN',{hour12:false}));
  assert.equal(v.codex.windows.weekly.pct,62);assert.equal(v.codex.windows.weekly.reset,normal);
  assert.equal(v.google.action,'block');assert.equal(e.xEvent.state,'scheduled');
  assert.match(format(e,at).body,/X.*预告/);
  assert.ok(!JSON.stringify(v).includes('tomorrow'));
  assert.equal(f.record(60,normal,payload()).xEvent,null);
  const other=meter(f.db,f.now);
  assert.equal(other.view().x.by,by);assert.equal(other.xDue(),false);
});
test('跨过预告时间不能推断到账。只有同一套餐、余量增加且常规刷新点改变才显示观测到恢复',t=>{
  const f=init(t);f.record(60,normal,payload());f.move(by+5000);
  assert.ok(f.m.xDue());assert.equal(f.m.view().x.state,'awaiting');
  f.record(null,normal,null);
  assert.equal(f.m.view().codex.level,'unknown');
  assert.equal(f.m.view().x.state,'awaiting');
  const e=f.record(99,normal+86400000,payload(f.now(),null));
  assert.equal(e.xEvent.state,'observed');assert.equal(e.xEvent.from,60);assert.equal(e.xEvent.to,99);
  assert.equal(f.m.view().x.state,'observed');assert.equal(f.record(98,normal+86400000).xEvent,null);
  assert.doesNotMatch(format(e,by).body,/Tibo.*已到账/);
});
test('套餐升级、常规到期、单独的刷新日期变化、余量上调、过期样本都不证明特殊重置',t=>{
  for(const how of ['upgrade','normal','reset','gain','late']){
    const f=init(t);f.record(60,normal,payload());
    f.move(how==='normal'?normal+1:how==='late'?by+86400001:at+650000);
    f.record(how==='reset'?60:95,how==='gain'?normal:normal+86400000,payload(f.now(),null),how==='upgrade'?'plus':'promax');
    assert.notEqual(f.m.view().x.state,'observed');
  }
});
test('只接收固定作者的明确预告，拒收假链接、预存卡、预测、时间冲突或失效数据',t=>{
  for(const changed of [{stale:true},{fetched_at:'yesterday'},{fetched_at:new Date(at-7200000).toISOString()},
    {data:{scheduled_reset:null,active_watch:item}},{source_url:'https://example.org'},...[
      {source:{...item.source,author:'other'}},{source:{...item.source,url:url+'?id=2'}},{status:'complete'},
      {reset_type:'banked'},{announced_at:'2030-12-23T12:00:00Z'},{scheduled_for:'2030-12-27T01:00:00Z'},
      {scheduled_for:null},{id:'12'}, {text:'Will this happen?'}
    ].map(over=>({data:{scheduled_reset:{...item,...over}}}))]){
    const f=init(t),e=f.record(60,normal,{...payload(),...changed});
    assert.notEqual(f.m.view().x?.state,'scheduled');assert.ok(!e.xEvent);
    assert.equal(f.m.view().codex.windows.weekly.pct,60);
  }
});
test('关闭后不再请求、缓存、提示。恢复后可独立刷新，接口失败时提示缓存，保持额度拦截',t=>{
  const f=init(t);assert.equal(f.m.xDue(),true);
  f.record(60,normal,payload());f.move(at+650000);
  assert.equal(f.m.xDue(),true);f.record(58,normal,null);
  assert.equal(f.m.view().x.fresh,false);assert.equal(f.m.view().google.action,'block');
  f.m.configure({xMonitor:false});assert.equal(f.m.xDue(),false);
  assert.equal(f.record(65,normal+86400000,payload(f.now())).xEvent,null);
  assert.equal(f.m.view().x.state,'disabled');assert.equal(f.m.view().x.post,undefined);
  assert.throws(()=>f.m.configure({xMonitor:1}),/invalid-policy/);
  f.m.configure({xMonitor:true});assert.equal(f.m.xDue(),true);
});
test('X 提醒选项不会写入老版本严格解析的配置，过期或失败不会被当成新公告',t=>{
  const f=init(t);
  const old=JSON.parse(f.db.prepare('SELECT options FROM meter').get().options);
  assert.equal(Object.hasOwn(old,'xMonitor'),false);
  f.record(62,normal,payload());f.move(at+32*60000);
  assert.equal(f.m.view().x.state,'cached');
  const stale=payload(f.now());stale.stale=true;
  assert.equal(f.record(60,normal,stale).xEvent,null);assert.equal(f.m.view().x.fresh,false);
});
test('固定 HTTPS GET 不发私有字段，不跟随跳转，失败、非 JSON、超限和超时均返回空值',async()=>{
  const {request}=require('./x-news.cjs'),{EventEmitter}=require('node:events'),{Readable}=require('node:stream');
  for(const mode of ['valid','redirect','content','limit','hang','bad','throws']){
    const calls=[];
    const conf=await request((url,opts,cb)=>{
      calls.push({url,opts});
      if(mode==='throws')throw Error('no');
      const req=new EventEmitter();req.destroy=()=>{};
      if(mode!=='hang')setImmediate(()=>{
        const r=Readable.from([Buffer.from(mode==='bad'?'{':mode==='limit'?' '.repeat(270000):'{"ok":true}')]);
        r.statusCode=mode==='redirect'?302:200;
        r.headers={'content-type':mode==='content'?'text/html':'application/json; charset=utf-8'};
        cb(r);
      });
      return req;
    },mode==='hang'?15:1500);
    assert.equal(calls.length,1);
    assert.equal(calls[0].url,'https://tibo.cc/api/v1/status');assert.equal(calls[0].opts.method,'GET');
    assert.deepEqual(Object.keys(calls[0].opts.headers).sort(),['Accept','User-Agent']);
    assert.deepEqual(conf,mode==='valid'?{ok:true}:null);
  }
});
test('X 请求挂起也不会挡住本地额度检查和派单，返回后独立保存、空闲不轮询',async t=>{
  const {tick}=require('./worker.cjs'),f=init(t);
  let release,queried=0,delivered=0,official=0;
  const pending=new Promise(r=>{release=r;}),work=new Set();
  const api={quota:async()=>{official++;return {google:{at:at,gemini:{'5h':{fraction:.8},weekly:{fraction:.9}}}};},
    xNews:async()=>{queried++;return pending;},sendAg:async()=>{delivered++;}};
  const store={meter:f.m,postReady:()=>[],waiting:()=>[],nextCheck:()=>null,pulse:()=>{},pending:()=>[{id:'id'}],
    claim:()=>({action:'ask',question:'ok',id:'abababababababab',deadline:at+60000,target:'99999999-9999-9999-9999-999999999999'}),
    beforeSend:()=>true,notSent:()=>{delivered++;},sent:()=>{},root:'',brain:''};
  const tick1=tick(store,api,0,work);
  await new Promise(r=>setImmediate(r));
  const first=delivered;
  release(payload());await tick1;await Promise.all(work);
  assert.equal(first,1);assert.equal(official,1);assert.equal(queried,1);assert.equal(f.m.view().x.state,'scheduled');
  assert.equal(f.m.view().google.action,'allow');
  f.move(at+12*60000);store.pending=()=>[];await tick(store,api);
  assert.equal(official,1);assert.equal(queried,1);
});
