'use strict';
const {policy,assess,codexView,pausePct,sampleTtl,googleIssue}=require('./quota.cjs');
const news=require('./x-news.cjs');
const codexIssue=issue=>['timeout','codex-init-timeout','codex-usage-timeout','codex-proxy-invalid','codex-network-error','codex-store-unverified','codex-missing','codex-unavailable'].includes(issue)?issue:'unknown';
const ranks=['normal','notice','low','critical','empty'];
const duration=ms=>Number.isSafeInteger(ms)&&ms>=0&&ms<=3600000?ms:null;
function lastFailure(event){
  if(!Number.isSafeInteger(event?.at)||event.at<0)return null;
  return {at:event.at,reason:googleIssue(event.reason),durationMs:duration(event.durationMs)};
}
// Missing, expired or out-of-order observations cannot lift a stop. Keep
// only the last stop for each window, not account or conversation data.
function advanceHold(previous,v){
  const windows={...previous?.windows};
  let epoch=previous?.epoch||0;
  for(const [w,b] of Object.entries(v.windows)){
    if(b.level==='unknown')continue;
    if(v.pausedWindows[w]){
      if(!windows[w])epoch++;
      windows[w]=v.pausedWindows[w];
    }else delete windows[w];
  }
  return {windows,epoch};
}
function withHold(v,hold){
  v.pauseEpoch=hold?.epoch||0;
  v.pausedWindows={...hold?.windows,...v.pausedWindows};
  v.paused=Object.keys(v.pausedWindows).length>0;
  if(v.paused)v.action='block';
  return v;
}
function meter(db,now=Date.now,onPause=()=>{}){
  db.exec("CREATE TABLE IF NOT EXISTS meter(id INTEGER PRIMARY KEY,options TEXT NOT NULL DEFAULT '{}',payload TEXT,checked INTEGER,lastPlan TEXT,planChange TEXT,want INTEGER DEFAULT 0,done INTEGER DEFAULT 0);"+
    "INSERT OR IGNORE INTO meter(id) VALUES (1);"+
    "CREATE TABLE IF NOT EXISTS meter_event(kind TEXT PRIMARY KEY,detail TEXT);"+
    "CREATE TABLE IF NOT EXISTS alert_states(bucket TEXT PRIMARY KEY,epoch INTEGER,severity INTEGER,recorded INTEGER);");
  const xCache=()=>JSON.parse(db.prepare("SELECT detail FROM meter_event WHERE kind='x-news'").get()?.detail||'null');
  const xDue=()=>news.due(xCache(),cfg(get()).xMonitor,now());
  const get=()=>db.prepare("SELECT *, (SELECT detail FROM meter_event WHERE kind='subscription-holds') AS holds FROM meter WHERE id=1").get();
  const option=key=>db.prepare("SELECT detail FROM meter_event WHERE kind=?").get(key)?.detail;
  // A separate local setting survives process restarts and is ignored on rollback.
  // No host, credentials or URL may come from a job, a pairing or a project.
  function checkedPort(value){
    if(typeof value!=='string'||!/^[1-9][0-9]{0,4}$/.test(value)||Number(value)>65535)
      throw Object.assign(Error('invalid-proxy-port'),{code:'invalid-proxy-port'});
    return Number(value);
  }
  function codexProxy(){
    const raw=option('codex-usage-port');
    return raw===undefined?null:checkedPort(raw);
  }
  function setCodexProxy(value,approval){
    if(approval!=='--approved')throw Object.assign(Error('approval-required'),{code:'approval-required'});
    if(value==='off'){
      db.prepare("DELETE FROM meter_event WHERE kind='codex-usage-port'").run();
      return null;
    }
    const port=checkedPort(value);
    db.prepare("INSERT OR REPLACE INTO meter_event VALUES('codex-usage-port',?)").run(value);
    return port;
  }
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
  function holds(r,s,p,at){
    if(r.holds)return JSON.parse(r.holds);
    // On upgrade honor even a previously known low reading whose cache
    // expired while the client was stopped. Its reset time is not proof.
    const seed={};
    for(const group of ['codex','gemini','3p']){
      const sample=group==='codex'?s.codex:s.google;
      if(!Number.isFinite(sample?.at)||sample.at>at)continue;
      seed[group]=advanceHold(null,assess(sample,{...p,group},sample.at));
      seed[group==='codex'?'codexAt':'googleAt']=sample.at;
    }
    return seed;
  }
  function view(){
    const r=get(),p=cfg(r),s=JSON.parse(r.payload)||{},at=now(),h=holds(r,s,p,at);
    // Only diagnostic labels are exposed. Holds and authorization use the
    // actual observations and remain independent of these labels.
    function describe(v,key){
      const data=s[key];
      if(key==='google'){
        v.reason=!data&&r.checked!=null?googleIssue(s.issues?.google):null;
        v.durationMs=duration(s.googleDurationMs);
        v.lastFailure=lastFailure(s.lastGoogleFailure);
      }else v.reason=!data&&s.issues?.codex?codexIssue(s.issues.codex):null;
      if(!data)v.reading=['timeout','codex-init-timeout','codex-usage-timeout','cli-timeout','request-timeout'].includes(s.issues?.[key])?'timeout':'unavailable';
      else if(at-data.at>sampleTtl||v.missing.some(w=>data[v.group]?.[w]?.reset!=null&&data[v.group][w].reset<=at))v.reading='expired';
      else v.reading=v.missing.length||!Object.values(v.windows).some(b=>b.pct!==null)?'incomplete':'ok';
      return withHold(v,h[v.group]);
    }
    const c=describe(codexView(s.codex,p,at,r.lastPlan),'codex');
    const other=p.group==='gemini'?'3p':'gemini';
    const g=group=>describe(assess(s.google,{...p,group},at),'google');
    const alt=g(other);
    return {policy:p,pausePct,x:news.view(xCache(),p.xMonitor,at),checked:r.checked,done:r.done,google:g(p.group),codex:c,
      lastPlan:r.lastPlan,lastPlanChange:JSON.parse(r.planChange),googleOther:s.google||alt.paused?alt:null};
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
  function record(snapshot,token=0,onlyCodex=false,hostToken=0,fromReceiver=false){
    const alerts=[];
    db.exec('BEGIN IMMEDIATE');
    try{
      const r=get(),opts=cfg(r),at=now();
      const previous=JSON.parse(r.payload)||{},h=holds(r,previous,opts,at);
      let keepGoogle=onlyCodex;
      function accept(key){
        // A null reply clears the display cache, never the time at which
        // either group last hit its limit (including upgraded databases).
        const groups=key==='codex'?['codex']:['gemini','3p'];
        const stamps=groups.flatMap(g=>Object.values(h[g]?.windows||{}).map(w=>w.at));
        const last=Math.max(-Infinity,...[h[key+'At'],previous[key]?.at,...stamps].filter(Number.isFinite));
        const s=snapshot[key];
        if(!Number.isFinite(s?.at)||s.at>at)return null;
        // A rejected older observation is not another failed command. Keep
        // diagnostics even if the discarded observation is itself expired.
        if(key==='google'&&s.at<=last)keepGoogle=true;
        if(at-s.at>sampleTtl)return null;
        if(s.at<=last)return previous[key]??null;
        h[key+'At']=s.at;
        return s;
      }
      const google=onlyCodex?(previous.google??null):accept('google'),codex=accept('codex');
      if(fromReceiver){
        // Include callers who joined an active background read. The host
        // watermark covers only requests made by the time Codex answered.
        // A failed read ends the wait, never schedules a retry.
        if(!onlyCodex)token=r.want;
        const pending=codexPending();
        const covered=codex&&Number.isFinite(snapshot.codex?.at)?snapshot.codex.at:pending;
        hostToken=Math.max(hostToken,Math.min(pending,covered));
      }
      const issues={};
      const googleSource=keepGoogle?previous:snapshot;
      const googleDurationMs=keepGoogle&&!google&&previous.google?null:duration(googleSource.googleDurationMs);
      if(!google)issues.google=googleIssue(googleSource.issues?.google);
      // One bounded, redacted event survives a successful read. A Codex-only
      // read never renews the Google timestamp or overwrites this history.
      const lastGoogleFailure=!keepGoogle&&!google?{at,reason:issues.google,durationMs:googleDurationMs}:
        lastFailure(previous.lastGoogleFailure);
      if(!codex&&snapshot.issues?.codex)issues.codex=codexIssue(snapshot.issues.codex);
      const plan=codex?.plan&&codex.plan!=='unknown'?codex.plan:r.lastPlan;
      const planChange=plan&&r.lastPlan&&plan!==r.lastPlan?{from:r.lastPlan,to:plan,at}:null;
      if(planChange){
        db.prepare("INSERT OR REPLACE INTO meter_event VALUES ('plan',?)").run(JSON.stringify(planChange));
        db.exec("DELETE FROM alert_states WHERE bucket LIKE 'codex/%'");
      }
      db.prepare('UPDATE meter SET payload=?,checked=?,lastPlan=?,planChange=?,done=max(done,?) WHERE id=1')
        .run(JSON.stringify({google,codex,issues,googleDurationMs,lastGoogleFailure}),onlyCodex?r.checked:at,plan,planChange?JSON.stringify(planChange):r.planChange,token);
      const other=opts.group==='gemini'?'3p':'gemini';
      const views=[codexView(codex,opts,at,plan),assess(google,opts,at),assess(google,{...opts,group:other},at)];
      for(const v of views){
        if(onlyCodex&&v.group!=='codex')continue;
        const old=h[v.group];
        h[v.group]=advanceHold(old,v);
        if(v.group===other)continue;
        for(const w of Object.keys(v.windows)){
          const paused=!!v.pausedWindows[w];
          if(v.enabled&&!v.enabled.includes(w)&&!paused)continue;
          const b=v.windows[w],rank=ranks.indexOf(b.level);
          if(rank<0)continue;
          const key=v.group+'/'+w;
          const last=db.prepare('SELECT * FROM alert_states WHERE bucket=?').get(key);
          // Omitted reset times should not create another alert in a live window.
          // The quota view still reports unknown when a sample omits the time.
          const epoch=b.reset??(last?.epoch>at?last.epoch:null);
          const same=last&&(epoch&&last.epoch?Math.abs(epoch-last.epoch)<60000:last.epoch===epoch);
          if(rank>0&&(!same||last.severity<rank||paused&&!old?.windows[w]))alerts.push({group:v.group,window:w,...b,paused});
          if(!same||rank>last.severity||(rank===0&&last.severity>0&&!b.reset)){
            db.prepare('INSERT OR REPLACE INTO alert_states VALUES(?,?,?,?)').run(key,epoch,rank,at);
          }
        }
      }
      db.prepare("INSERT OR REPLACE INTO meter_event VALUES ('subscription-holds',?)").run(JSON.stringify(h));
      if(hostToken>codexDone())db.prepare("INSERT OR REPLACE INTO meter_event VALUES ('host-done',?)").run(String(hostToken));
      if(Object.keys(h.codex.windows).length)onPause('codex-paused');
      else if(!onlyCodex&&Object.keys(h[opts.group].windows).length)onPause('antigravity-paused');
      const xEvent=!onlyCodex&&opts.xMonitor?writeNews(snapshot.xFeed,codex,at):null;
      db.exec('COMMIT');
      return {alerts,planChange,desktop:opts.desktopAlert,xEvent};
    }catch(e){db.exec('ROLLBACK');throw e;}
  }
  function request(){
    // One outstanding sample per channel, even across separate clients.
    // Atomically join an in-flight read, never a completed one.
    return db.prepare('UPDATE meter SET want=max(want,done+1) WHERE id=1 RETURNING want').get().want;
  }
  // A sandboxed client may not be able to initialize the app-server's
  // SQLite state. Ask the running receiver for usage only, never a prompt.
  const codexDone=()=>Number(option('host-done')||0);
  function requestCodex(){
    // A later caller may arrive after Codex answered but before Google did.
    // Retain its request time even when sharing the same receiver cycle.
    return db.prepare("INSERT INTO meter_event(kind,detail) VALUES('host-want',"+
      "max(?,1+coalesce((SELECT CAST(detail AS INTEGER) FROM meter_event WHERE kind='host-done'),0))) "+
      "ON CONFLICT(kind) DO UPDATE SET detail=max(CAST(detail AS INTEGER),CAST(excluded.detail AS INTEGER)) "+
      "RETURNING CAST(detail AS INTEGER) AS n").get(now()).n;
  }
  function codexPending(){
    const want=Number(option('host-want')||0);
    return want>0&&want>codexDone()?want:0;
  }
  function due(active){
    const r=get();
    return r.want>r.done||!!(active&&(!r.checked||now()-r.checked>=cfg(r).pollSeconds*1000));
  }
  return {codexProxy,setCodexProxy,request,requestCodex,codexDone,codexPending,generation,xDue,recordNews,due,view,configure,record,
    recordWorker:(snapshot,hostToken,onlyCodex=false)=>record(snapshot,0,onlyCodex,hostToken,true),
    recordCodex:(codex,hostToken,issue)=>record({codex,issues:{codex:issue}},0,true,hostToken),takePlanChange,wanted:()=>get().want,settings:()=>cfg(get()),current:()=>JSON.parse(get().payload)||{}};
}
module.exports={meter};
