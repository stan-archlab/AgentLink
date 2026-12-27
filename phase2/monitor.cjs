'use strict';
const {policy,assess,codexView}=require('./quota.cjs');
const news=require('./x-news.cjs');
const ranks=['normal','notice','low','critical','empty'];
function meter(db,now=Date.now){
  db.exec("CREATE TABLE IF NOT EXISTS meter(id INTEGER PRIMARY KEY,options TEXT NOT NULL DEFAULT '{}',payload TEXT,checked INTEGER,lastPlan TEXT,planChange TEXT,want INTEGER DEFAULT 0,done INTEGER DEFAULT 0);"+
    "INSERT OR IGNORE INTO meter(id) VALUES (1);"+
    "CREATE TABLE IF NOT EXISTS meter_event(kind TEXT PRIMARY KEY,detail TEXT);"+
    "CREATE TABLE IF NOT EXISTS alert_states(bucket TEXT PRIMARY KEY,epoch INTEGER,severity INTEGER,recorded INTEGER);");
  const xCache=()=>JSON.parse(db.prepare("SELECT detail FROM meter_event WHERE kind='x-news'").get()?.detail||'null');
  const xDue=()=>news.due(xCache(),cfg(get()).xMonitor,now());
  const get=()=>db.prepare("SELECT * FROM meter WHERE id=1").get();
  const option=key=>db.prepare("SELECT detail FROM meter_event WHERE kind=?").get(key)?.detail;
  const generation=()=>Number(option('delegation-epoch')||0);
  const cfg=r=>{
    const stored=JSON.parse(r.options);
    const extended=option('max-rounds');
    if(!Object.hasOwn(stored,'maxRounds')&&extended!=null)stored.maxRounds=Number(extended);
    const allocation=JSON.parse(option('workload-options')??'{}');
    for(const key of ['codexNoticePct','codexBelowPct','googleReservePct'])
      if(Object.hasOwn(allocation,key))stored[key]=allocation[key];
    // A 4.3 rollback can raise the shared low thresholds without knowing
    // about this override. Inherit its alert lines until the next edit.
    if(Number.isFinite(stored.codexNoticePct)&&stored.codexNoticePct<Math.max(stored.warn5h,stored.warnWeek))
      stored.codexNoticePct=null;
    return policy({...stored,xMonitor:option('x-enabled')==='true',autoDelegate:option('auto-delegate')==='true'});
  };
  function configure(patch){
    if(!patch||typeof patch!=='object'||Array.isArray(patch))throw Error('invalid-policy');
    db.exec('BEGIN IMMEDIATE');
    try{
      const prev=cfg(get()),next=policy({...prev,...patch});
      // Keep 3.6's strict, shared options schema readable across a rollback.
      const {xMonitor,autoDelegate,maxRounds,codexNoticePct,codexBelowPct,googleReservePct,...legacy}=next;
      db.prepare("INSERT OR REPLACE INTO meter_event VALUES('workload-options',?)")
        .run(JSON.stringify({codexNoticePct,codexBelowPct,googleReservePct}));
      // Old clients only accept 1..20. Omission rolls them back to their own
      // safe default. Modern clients read a larger explicit value separately.
      if(maxRounds!=null&&maxRounds<=20)legacy.maxRounds=maxRounds;
      db.exec("DELETE FROM meter_event WHERE kind='max-rounds'");
      if(maxRounds>20)db.prepare("INSERT INTO meter_event VALUES('max-rounds',?)").run(String(maxRounds));
      if(prev.autoDelegate!==autoDelegate){
        db.prepare("INSERT OR REPLACE INTO meter_event VALUES('auto-delegate',?)").run(String(autoDelegate));
        db.prepare("INSERT OR REPLACE INTO meter_event VALUES('delegation-epoch',?)").run(String(generation()+1));
      }
      db.prepare('UPDATE meter SET options=? WHERE id=1').run(JSON.stringify(legacy));
      db.prepare("INSERT OR REPLACE INTO meter_event(kind,detail) VALUES('x-enabled',?)").run(String(xMonitor));
      if(prev.xMonitor!==next.xMonitor)db.exec("DELETE FROM meter_event WHERE kind='x-news'");
      if(prev.codex5h!==next.codex5h)db.exec("DELETE FROM alert_states WHERE bucket='codex/5h'");
      if(prev.codexWeekly!==next.codexWeekly)db.exec("DELETE FROM alert_states WHERE bucket='codex/weekly'");
      if(prev.codexNoticePct!==codexNoticePct)db.exec("DELETE FROM alert_states WHERE bucket LIKE 'codex/%'");
      db.exec('COMMIT');
      return next;
    }catch(e){db.exec('ROLLBACK');throw e;}
  }
  function view(){
    const r=get(),p=cfg(r),s=JSON.parse(r.payload)||{};
    const c=codexView(s.codex,p,now(),r.lastPlan);
    return {policy:p,x:news.view(xCache(),p.xMonitor,now()),checked:r.checked,done:r.done,google:assess(s.google,p,now()),codex:c,
      lastPlan:r.lastPlan,lastPlanChange:JSON.parse(r.planChange),googleOther:s.google?assess(s.google,{...p,group:p.group==='gemini'?'3p':'gemini'},now()):null};
  }
  function takePlanChange(){
    const event=db.prepare("DELETE FROM meter_event WHERE kind='plan' RETURNING detail").get();
    return event?JSON.parse(event.detail):null;
  }
  function writeNews(raw,codex,at){
    const x=news.update(xCache(),raw,codex,at);
    db.prepare("INSERT OR REPLACE INTO meter_event VALUES ('x-news',?)").run(JSON.stringify(x.cache));
    return x.event;
  }
  function recordNews(raw){
    db.exec('BEGIN IMMEDIATE');
    try{
      const r=get(),p=cfg(r);
      const xEvent=p.xMonitor?writeNews(raw,JSON.parse(r.payload)?.codex,now()):null;
      db.exec('COMMIT');
      return {desktop:p.desktopAlert,xEvent,alerts:[]};
    }catch(e){db.exec('ROLLBACK');throw e;}
  }
  function record(snapshot,token=0){
    const {google=null,codex=null}=snapshot;
    const alerts=[];
    db.exec('BEGIN IMMEDIATE');
    try{
      const r=get(),opts=cfg(r),at=now();
      const plan=codex?.plan&&codex.plan!=='unknown'?codex.plan:r.lastPlan;
      const planChange=plan&&r.lastPlan&&plan!==r.lastPlan?{from:r.lastPlan,to:plan,at}:null;
      if(planChange){
        db.prepare("INSERT OR REPLACE INTO meter_event VALUES ('plan',?)").run(JSON.stringify(planChange));
        db.exec("DELETE FROM alert_states WHERE bucket LIKE 'codex/%'");
      }
      db.prepare('UPDATE meter SET payload=?,checked=?,lastPlan=?,planChange=?,done=max(done,?) WHERE id=1')
        .run(JSON.stringify({google,codex}),at,plan,planChange?JSON.stringify(planChange):r.planChange,token);
      for(const v of [assess(google,opts,at),codexView(codex,opts,at,plan)]){
        for(const w of v.enabled||['5h','weekly']){
          const b=v.windows[w],rank=ranks.indexOf(b.level);
          if(rank<0)continue;
          const key=v.group+'/'+w;
          const last=db.prepare('SELECT * FROM alert_states WHERE bucket=?').get(key);
          // Omitted reset times should not create another alert in a live window.
          // The quota view still reports unknown when a sample omits the time.
          const epoch=b.reset??(last?.epoch>at?last.epoch:null);
          const same=last&&(epoch&&last.epoch?Math.abs(epoch-last.epoch)<60000:last.epoch===epoch);
          if(rank>0&&(!same||last.severity<rank))alerts.push({group:v.group,window:w,...b});
          if(!same||rank>last.severity||(rank===0&&last.severity>0&&!b.reset)){
            db.prepare('INSERT OR REPLACE INTO alert_states VALUES(?,?,?,?)').run(key,epoch,rank,at);
          }
        }
      }
      const xEvent=opts.xMonitor?writeNews(snapshot.xFeed,codex,at):null;
      db.exec('COMMIT');
      return {alerts,planChange,desktop:opts.desktopAlert,xEvent};
    }catch(e){db.exec('ROLLBACK');throw e;}
  }
  function request(){
    return db.prepare('UPDATE meter SET want=want+1 WHERE id=1 RETURNING want').get().want;
  }
  function due(active){
    const r=get();
    return r.want>r.done||!!(active&&(!r.checked||now()-r.checked>=cfg(r).pollSeconds*1000));
  }
  return {request,generation,xDue,recordNews,due,view,configure,record,takePlanChange,wanted:()=>get().want,settings:()=>cfg(get()),current:()=>JSON.parse(get().payload)||{}};
}
module.exports={meter};
