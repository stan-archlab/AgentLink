'use strict';
const fs=require('node:fs'),path=require('node:path');
const {randomBytes,createHash}=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {meter}=require('./monitor.cjs');
const discussion=require('./discussion.cjs');
const delivery=require('./delivery.cjs');
const study=require('./study.cjs');
const modelCheckMs=35000;
const {estimate,delta,sampleTtl,refreshWaitMs}=require('./quota.cjs');
const {inbox,readReply}=require('./receipt.cjs');
const {migrate,routing,uuid,check,active,realPath}=require('./routing.cjs');
const keyOk=x=>typeof x==='string' && /^[a-f0-9]{16}$/.test(x);
const validText=x=>typeof x==='string' && x.trim().length>0 && x.length<=4000 && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(x);
const token=()=>randomBytes(8).toString('hex');
const queued="('pending','sending','sent')";
function area(dir){
  check(path.isAbsolute(dir)&&fs.lstatSync(dir).isDirectory(),'invalid-project');
  const full=realPath(dir);
  const key=(process.platform==='win32'?full.toLowerCase():full);
  const box=createHash('sha256').update(key).digest('hex').slice(0,24);
  return {key,box,label:path.basename(full).replace(/[\u0000-\u001f]/g,' ')||'项目'};
}
function openStore(config,now=Date.now,folder=config.project||config.root){
  const {ag,root}=config;
  const brain=config.brain||path.join(require('node:os').homedir(),'.gemini','antigravity','brain');
  const clean=config.format===2&&config.codex===undefined&&config.ag===undefined;
  check((clean||uuid(ag))&&path.isAbsolute(root)&&fs.lstatSync(root).isDirectory(),'invalid-install');
  const seed=area(config.project||root), here=area(folder);
  const dbPath=path.join(root,'agentlink.sqlite');
  if(fs.existsSync(dbPath))check(fs.lstatSync(dbPath).isFile(),'invalid-database');
  const db=new DatabaseSync(dbPath,{timeout:4000,allowExtension:false});
  let workerLock,terminalContext;
  const q=(sql,...a)=>db.prepare(sql).get(...a);
  const all=(sql,...a)=>db.prepare(sql).all(...a);
  const change=(sql,...a)=>db.prepare(sql).run(...a).changes;
  function transaction(fn){
    db.exec('BEGIN IMMEDIATE');
    try{const result=fn();db.exec('COMMIT');return result;}
    catch(e){db.exec('ROLLBACK');throw e;}
  }
  const sql={db,q,all,change,transaction};
  const channels=new Map();
  async function serveTest(j){
    check(workerLock&&j.action==='test','worker-not-running');
    const dispose=()=>channels.delete(j.id);
    const channel=j.task.method==='selfcheck'?require('./terminal.cjs').selfcheck(sql,j,now,dispose,seed.key)
      :['terminal','project'].includes(j.task.method)?require('./terminal.cjs').serve(sql,terminalContext,j,now,dispose)
      :await require('./test-link.cjs').serve(sql,j,now,dispose);
    channels.set(j.id,channel);
    return channel;
  }
  db.exec("PRAGMA trusted_schema=OFF;PRAGMA busy_timeout=4000;");
  transaction(()=>{
    db.exec("CREATE TABLE IF NOT EXISTS pulse(k INTEGER PRIMARY KEY,seen INTEGER NOT NULL);"+
      "CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,source TEXT,target TEXT,status TEXT,created INTEGER,deadline INTEGER,question TEXT,body TEXT,notify TEXT,sent INTEGER,received INTEGER,issue TEXT);"+
      "CREATE TABLE IF NOT EXISTS projects(project TEXT PRIMARY KEY, label TEXT, box TEXT UNIQUE, target TEXT UNIQUE, state TEXT, created INTEGER);");
    const fields=new Set(all("PRAGMA table_info(jobs)").map(x=>x.name));
    const extra={project:'TEXT',box:'TEXT',kind:'TEXT',chain:'TEXT',prior:'TEXT',action:'TEXT',consent:'TEXT',pre:'TEXT',post:'TEXT',postState:'TEXT',supersededBy:'TEXT',channel:'TEXT',overlap:'INTEGER DEFAULT 0',directOwner:'INTEGER NOT NULL DEFAULT 0',observed:'INTEGER'};
    extra.extraWork='INTEGER NOT NULL DEFAULT 0';
    for(const [k,type] of Object.entries(extra))if(!fields.has(k))db.exec("ALTER TABLE jobs ADD COLUMN "+k+" "+type);
    const routing=new Set(all("PRAGMA table_info(projects)").map(x=>x.name));
    if(!routing.has('requestedTitle')){
      db.exec("ALTER TABLE projects ADD COLUMN requestedTitle TEXT");
      change("UPDATE projects SET requestedTitle='AgentLink · '||label WHERE EXISTS (SELECT 1 FROM jobs j WHERE j.project=projects.project AND j.target=projects.target AND j.action='new' AND j.sent IS NOT NULL)");
    }
    if(!routing.has('channel'))db.exec("ALTER TABLE projects ADD COLUMN channel TEXT NOT NULL DEFAULT 'inbox'");
    // Only the originally verified pair inherits the seed. Other legacy jobs stay
    // untouched and are never assigned to a project by guessing their origin.
    if(!clean)change("INSERT OR IGNORE INTO projects(project,label,box,target,state,created) VALUES(?,?,?,?,?,?)",seed.key,seed.label,'legacy',ag,'bound',now());
    if(!clean)change("UPDATE jobs SET project=?,box='legacy',kind='legacy',chain=id,action='ask' WHERE project IS NULL AND source=? AND target=?",seed.key,config.codex,ag);
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS unique_target ON jobs(target) WHERE status IN "+queued+";"+
      "CREATE INDEX IF NOT EXISTS by_thread ON jobs(project,source,created);");
    migrate(sql,config,seed);
    discussion.schema(db);
    delivery.schema(db);
    require('./board.cjs').schema(db);
    require('./library.cjs').schema(db);
    study.schema(db);
    require('./assignment.cjs').schema(db);
  });
  const m=meter(db,now,onPause);
  const drafts=delivery.deliveries(sql,m,now);
  const routes=routing(sql,here,now,config.home);
  const projectsApi=require('./project.cjs').projectRoutes(sql,here,now,config.home,routes.proposed);
  const {thread}=routes;
  const ledger=require('./board.cjs').ledger(sql,now,root);
  const catalog=require('./library.cjs').library(sql,here,now,routes);
  function work(source,op,input){
    thread(source);
    return transaction(()=>{
      check(routes.binding(source)||!q("SELECT 1 FROM thread_routes WHERE source=? AND project<>?",source,here.key),'project-mismatch');
      if(!['list','history','check','release','unshare'].includes(op))check(!m.view().codex.paused,'codex-paused');
      expire();research.reconcile(here.key);
      if(op==='check'){
        const b=routes.binding(source);
        check(b?.state==='bound','project-unbound');
        const {fields,participant}=require('./board.cjs');
        fields(input,['object','touch','role']);
        check(['primary','review'].includes(input.role),'invalid-work');
        return ledger.take(here.key,participant(here.key,b.target,'antigravity'),'antigravity',input.role,
          {object:input.object,touch:input.touch},null,null,true);
      }
      return ledger.run(here.key,source,op,input);
    });
  }
  const rounds=discussion.discussionStore(sql,here,now,m,owned,checkBudget);
  const research=study.studies(sql,here,now,{catalog,ledger,routes,m,drafts,rounds,owned,modelCheckMs});
  const cols='id,source,target,status,created,deadline,notify,sent,received,issue,kind,chain,prior,action,postState,supersededBy,channel';
  // Called in the same transaction as the balance update. Close every
  // unsent reservation, preserving receipts for work already dispatched.
  function onPause(reason){
    for(const row of all("SELECT id FROM jobs WHERE action IN ('new','bind') AND status IN ('pending','held')"))routes.releaseUnsent(row.id);
    change("UPDATE jobs SET status='blocked',issue=?,question=NULL,notify='suppressed' WHERE status IN ('pending','held')",reason);
    if(reason==='codex-paused')change("UPDATE jobs SET notify='suppressed' WHERE notify IN ('requested','sending')");
  }
  function pauseReason(v,job){
    if(v.codex.paused||job&&job.codexEpoch!==v.codex.pauseEpoch)return 'codex-paused';
    if(v.google.paused||job&&job.googleEpoch!==v.google.pauseEpoch)return 'antigravity-paused';
    return null;
  }
  function requireAvailable(){
    const reason=pauseReason(m.view());
    if(reason)check(false,reason);
  }
  function expire(){
    if(!db.isTransaction)return transaction(expire);
    const t=now();
    // A disable/re-enable cycle invalidates the old grant permanently.
    change("UPDATE jobs SET status='cancelled',issue='auto-revoked',question=NULL,notify='suppressed' WHERE status IN ('pending','held') AND chain IN (SELECT chain FROM delegations WHERE epoch<>?)",m.generation());
    // Before the first external call we can release the reservation. After that
    // even a timeout could mean a real chat exists, so never auto-create again.
    for(const row of all("SELECT id FROM jobs WHERE action IN ('new','bind') AND status IN ('pending','held') AND (deadline<=? OR (status='pending' AND created<=?))",t,t-45000))routes.releaseUnsent(row.id);
    research.expireChecks(t);
    // Only a reply actually observed before deadline may finish its model
    // check afterwards. This does not extend execution or notification rights.
    change("UPDATE jobs SET status='expired',question=NULL WHERE (deadline<=? AND status IN "+active+
      " AND (observed IS NULL OR observed<=?)) OR (status='pending' AND created<=?)",t,t-modelCheckMs,t-45000);
    change("UPDATE jobs SET notify='suppressed' WHERE notify='sending' AND deadline<=?",t);
    change("UPDATE jobs SET postState='missed' WHERE directOwner=1 AND postState='waiting' AND deadline<=?",t);
    routes.expireReservations();
  }
  function maintenance(){
    const file=path.join(root,'maintenance-lock.sqlite');
    const st=fs.lstatSync(file,{throwIfNoEntry:false});
    if(!st)return false;
    if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1)return true;
    let guard;
    try{
      guard=new DatabaseSync(file,{readOnly:true,allowExtension:false,timeout:0});
      guard.prepare('PRAGMA schema_version').get();
      return false;
    }catch{return true;}
    finally{guard?.close();}
  }
  function online(){
    if(maintenance())return false;
    const seen=q('SELECT seen FROM pulse WHERE k=454')?.seen;
    const legacy=q('SELECT seen FROM pulse WHERE k=1')?.seen;
    return seen!==undefined && now()>=seen && now()-seen<45000 && (legacy===undefined||now()-legacy>=15000);
  }
  function owned(source,id){
    thread(source);check(keyOk(id),'invalid-id');
    const j=q('SELECT * FROM jobs WHERE id=? AND source=? AND project=?',id,source,here.key);
    check(j,'unknown-job');return j;
  }
  function lateBody(j){
    if(j.action==='deliver'||j.channel==='cli'||j.status!=='expired'||!j.sent||!uuid(j.target)||j.supersededBy)return;
    try{return readReply(inbox(root,j,false,brain),j.target,750);}catch{return;}
  }
  function display(j){
    const info=Object.fromEntries(cols.split(',').map(k=>[k,j[k]]));
    info.extraWork=j.extraWork===1;
    info.autoReason=rounds.delegation(j.chain)?.reason??null;
    const brief=rounds.brief(j);if(brief)info.discussion=brief;
    if(j.action==='test')info.execution=require('./assignment.cjs').view(sql,j);
    if(j.action==='deliver'){
      info.delivery=drafts.view(j);
      const item=research.view(j);if(item)info.study=item;
    }
    if(j.status==='expired')info.late=!!lateBody(j);
    if(j.status==='sent'&&now()-j.sent>=60000)info.hint='check-permissions';
    return info;
  }
  function status(source){
    thread(source);expire();
    transaction(()=>research.reconcile(here.key));
    const jobs=all("SELECT * FROM jobs WHERE source=? AND project=? ORDER BY created DESC,rowid DESC LIMIT 8",source,here.key).map(display);
    const quota=m.view();
    const auth=catalog.scope(source);
    const coordination={scope:auth.enabled?{enabled:true,digest:auth.digest,files:auth.files.length,desktop:auth.desktop}:{enabled:false},
      active:q("SELECT count(*) AS n FROM shared_work WHERE project=? AND state='active' AND expires>?",here.key,now()).n,
      currentStudy:research.current(here.key,source)};
    return {version:'4.5.4',online:online(),source,project:here.label,projectKey:here.box,delivery:drafts.settings(),coordination,
      ...routes.describe(source),jobs,quota,workload:planWork(source,quota)};
  }
  function projects(source){expire();return routes.list(source);}
  function visibleBody(job,body){
    if(job.action==='deliver')return null;
    if(job.action!=='test'||!body)return body;
    const lines=body.split(/\r?\n/);
    const visible=lines.filter(line=>!/(?:\b(?:RESULT|BLOCKED)\s|(?:terminal-runner|run-test)\.cjs|start\.once|lease\.json|(?:packet|bundle|trial)-[0-9a-f]{16}-|--(?:permission|allow-fs-)|\b[0-9a-f]{32,}\b|[A-Z]:[\\/])/i.test(line)).join('\n').trim();
    if(!lines[0].startsWith('BLOCKED '))return visible;
    // The peer may mention a private path on the same line as the error.
    // In that case show only known error names, never echo shell input.
    const reason=lines.slice(1).filter(line=>!/(?:&\s*[{'"“‘]|--permission|\[IO\.|\bthrow\s+['"]|\$LASTEXITCODE|^\s*RESULT\s)/i.test(line)).join('\n');
    const errors=[...new Set(reason.match(/\b(?:UnauthorizedAccessException|ERR_SQLITE_ERROR|ERR_ACCESS_DENIED|EPERM|EACCES|ENOENT|EBUSY|test-stopped|test-changed|invalid-packet|wrong-runner|unexpected-flags|exit-mismatch|start-file-denied|start-file-unavailable|test-failed|no-live-summary|test-runner-error)\b/g)||[])].filter(code=>!visible.includes(code));
    return [visible,errors.join(', ')].filter(Boolean).join('\n');
  }
  function read(source,id){
    expire();const j=owned(source,id);
    const body=j.status==='received'||['test-not-run','test-unverified'].includes(j.issue)?visibleBody(j,j.body):null;
    return {...display(j),body,online:online(),fresh:j.deadline>now(),quota:m.view()};
  }
  function late(source,id,token){
    expire();const j=owned(source,id);check(j.status==='expired','not-expired');
    const body=lateBody(j);check(body,'no-late-reply');
    check(token&&uuid(j.target),'late-check-required');
    const {state}=routes.inspection(source,token,j.target);
    if(state===require('./routing.cjs').policy.code)issue(id,state);
    check(['available','not-reported'].includes(state),state);
    return {id,status:'late-reference',body:visibleBody(j,body)};
  }
  function collect(source,id){
    return transaction(()=>{
      const r=read(source,id);
      check(r.status==='received'&&r.fresh&&r.online&&['sending','queued'].includes(r.notify),'notification-suppressed');
      change("UPDATE jobs SET notify='collected' WHERE id=?",id);return r;
    });
  }
  function bind(source,target,approved,expectedKey){
    check(approved===true,'approval-required');
    return insert(source,'用户已指定本会话接收当前聊天的咨询。请只核对本会话并按规定格式回传本次就绪标记。',false,'bind',{target,expectedKey});
  }
  function checkPlan(source,files,method,move){
    thread(source);
    const r=move?projectsApi.preflight(source,move):routes.binding(source);
    if(!move)check(r?.state==='bound'&&uuid(r.target),'project-unbound');
    method??=r.place==='cli'?'project':'terminal';
    check(['terminal','channel','selfcheck','project'].includes(method),'invalid-test-method');
    if(move)check(method==='project','invalid-test-method');
    if(method==='project')check(r.place==='cli','project-unverified');
    if(r.place==='cli'){
      check(['selfcheck','project'].includes(method),'invalid-test-method');
      require('./project.cjs').checkProject(r.project,r.nativeId,r.target,config.home);
    }
    if(method==='selfcheck')check(here.key===seed.key&&JSON.stringify(files)===JSON.stringify(require('./assignment.cjs').builtinFiles),'invalid-test');
    const scope=method==='project'?{scope:'project-original',projectId:r.nativeId,previousTarget:r.previousTarget,expected:r.expected,alias:r.alias}:method==='selfcheck'?{scope:'installed-quota'}:{};
    return {...require('./assignment.cjs').preview(r,files),method,...scope,threadKey:routes.describe(source).threadKey};
  }
  function planTest(source,files,method,move){
    const plan=checkPlan(source,files,method,move);
    return require('./assignment.cjs').prepare(sql,{project:here.key,source,target:plan.target},plan,now());
  }
  function assignTest(source,files,expectedKey,planId,approved,method,move){
    check(approved===true,'approval-required');
    const plan=checkPlan(source,files,method,move);
    check(plan.threadKey===expectedKey,'thread-approval-required');
    check(typeof planId==='string'&&/^[a-f0-9]{32}$/.test(planId),'invalid-test-plan');
    return insert(source,'运行本次已核对的离线 Node 测试。',false,'test',{expectedKey,move,plan:{...plan,planId}});
  }
  // A preference never grants an action. Use the same preflight for help
  // displayed in status, quota refreshes and individual intent decisions.
  function reserved(project,source,ownId=''){
    return !!q("SELECT 1 FROM studies WHERE project=? AND source=? AND state IN ('active','ready') AND head<>?",project,source,ownId);
  }
  function holdFor(source,v,route,ownId=''){
    if(!v.policy.autoDelegate)return 'auto-disabled';
    if(route?.state!=='bound'||!uuid(route.target))return 'project-unbound';
    if(!online())return 'offline';
    if(reserved(route.project,source,ownId)||q('SELECT 1 FROM jobs WHERE project=? AND source=? AND id<>? AND status IN '+active,route.project,source,ownId))return 'busy';
    return discussion.autoQuota(v);
  }
  // Only account deltas, never prompts or answers. A test draft and an
  // actual test run have different cost profiles. Ignore overlapping jobs.
  function observedCost(source,route,group,reason,kind,at){
    const run=reason==='offline-test';
    if(!run&&!(reason==='deliver'&&kind))return null;
    const rows=all("SELECT j.pre,j.post FROM jobs j LEFT JOIN deliveries d ON d.job=j.id "+
      "WHERE j.project=? AND j.source=? AND j.target=? AND j.action=? AND (d.kind=? OR j.action='test') "+
      "AND j.status='received' AND j.postState='done' AND j.overlap=0 AND j.received>=? "+
      "ORDER BY j.received DESC,j.rowid DESC LIMIT 100",route.project,source,route.target,run?'test':'deliver',kind??null,at-7*86400000);
    const windows=['5h','weekly'],peak={'5h':0,weekly:0};
    let samples=0;
    for(const row of rows){
      let a,b;
      try{a=JSON.parse(row.pre);b=JSON.parse(row.post);}catch{continue;}
      if(!Number.isFinite(a?.at)||!Number.isFinite(b?.at)||a.at<at-7*86400000||b.at>at||b.at<a.at)continue;
      const valid=s=>windows.every(w=>{
        const bucket=s[group]?.[w];
        return Number.isFinite(bucket?.fraction)&&bucket.fraction>=0&&bucket.fraction<=1&&
          Number.isFinite(bucket.reset)&&bucket.reset>s.at;
      });
      if(!valid(a)||!valid(b))continue;
      const diff=delta(a,b,group);
      if(!diff||!windows.every(w=>diff[w]>0))continue;
      for(const w of windows)peak[w]=Math.max(peak[w],diff[w]);
      if(++samples===20)break;
    }
    return {samples,peak:samples>=3?peak:null};
  }
  function planWork(source,v,reason,kind,route=routes.binding(source),ownId){
    if(v.codex.paused)return {mode:'paused',reason:'codex-paused'};
    if(v.google.paused)return {mode:'local',reason:'antigravity-paused'};
    const hold=holdFor(source,v,route,ownId);
    if(hold)return {mode:'local',reason:hold};
    const {policy:p,codex:c,google:g}=v;
    const standard=reason=>({mode:'standard',reason});
    if(p.codexBelowPct===null)return standard('preference-off');
    if(q("SELECT 1 FROM jobs WHERE project=? AND source=? AND target=? AND postState='waiting' LIMIT 1",
      route.project,source,route.target))return standard('awaiting-quota');
    if(q("SELECT 1 FROM jobs j JOIN deliveries d ON d.job=j.id WHERE j.project=? AND j.source=? AND j.target=? "+
      "AND j.status='received' AND d.digest IS NOT NULL AND d.verdict IS NULL LIMIT 1",
      route.project,source,route.target))return standard('awaiting-review');
    if(!c.enabled.length)return standard('no-codex-window');
    const raw=m.current();
    if(raw.codex?.at!==c.checked||raw.google?.at!==g.checked)return {mode:'local',reason:'refresh-quota'};
    // Compare original fractions. The two-decimal display can round up to
    // the boundary, and balances from different providers are not fungible.
    const low=c.enabled.filter(w=>raw.codex.codex[w].fraction+Number.EPSILON<p.codexBelowPct/100);
    if(!low.length)return standard('codex-above-threshold');
    const windows=['5h','weekly'],group=raw.google[p.group];
    const limited=windows.filter(w=>group[w].fraction+Number.EPSILON<p.googleReservePct/100);
    if(limited.length)return {...standard('google-reserve'),limited};
    const cost=observedCost(source,route,p.group,reason,kind,g.checked);
    if(cost?.peak){
      const tight=windows.filter(w=>{
        const after=group[w].fraction-cost.peak[w];
        return after+1e-10<p.googleReservePct/100||after<=(w==='5h'?p.notice5h:p.noticeWeek)/100+1e-7;
      });
      if(tight.length)return {...standard('google-cost-reserve'),limited:tight,samples:cost.samples};
    }
    const delivery=drafts.settings().effective;
    return {mode:'prefer-antigravity',reason:'codex-below-threshold',low,
      prefer:delivery?['deliver','offline-test']:['offline-test'],batch:1,
      samples:cost?.samples??null,estimate:cost?.peak?'recent-peak':'unknown',
      recheckBy:expiresAt(v)};
  }
  function expiresAt({codex:c,google:g}){
    const times=[g.checked+sampleTtl,...Object.values(g.windows).map(b=>b.reset??Infinity)];
    if(c.enabled.length)times.push(c.checked+sampleTtl,...c.enabled.map(w=>c.windows[w].reset??Infinity));
    return Math.min(...times);
  }
  // Consult the receiver once, before there is any job to replay. The
  // caller waits without holding a SQLite lock. A concurrent sender can
  // share the reading, never the authorization or the queued job.
  const lastJob=src=>q('SELECT max(rowid) AS n FROM jobs WHERE project=? AND source=?',here.key,src).n;
  const deliveryEpoch=()=>q('SELECT epoch FROM delivery_grant WHERE k=1').epoch;
  function prepareRefresh(source,key,deliveryTarget,prior){
    thread(source);
    return transaction(()=>{
      const v=m.view(),r=routes.binding(source),at=now();
      if(key!==routes.describe(source).threadKey||pauseReason(v))return null;
      if(prior){
        const job=owned(source,prior),auto=rounds.delegation(job.chain);
        if(job.status!=='received'||!auto||rounds.revoked(auto)||job.target!==r?.target)return null;
      }
      if(deliveryTarget!=null&&(!drafts.settings().effective||deliveryTarget!==r?.target))return null;
      const hold=holdFor(source,v,r,prior);
      if(hold&&hold!=='refresh-quota')return null;
      const {google:g,codex:c}=v;
      if(!Number.isFinite(g.checked)||c.enabled.length&&!Number.isFinite(c.checked))return null;
      if(!['normal','unknown'].includes(g.level)||['critical','empty'].includes(c.level))return null;
      if(expiresAt(v)>at+15000&&hold!=='refresh-quota')return null;
      // A genuinely missing bucket in a recent sample is not an expired
      // success. Do not keep trying an unavailable source on each call.
      const raw=m.current();
      const expired=(sample,group,required)=>at-sample.at>=sampleTtl-15000||
        required.some(w=>Number.isFinite(sample[group]?.[w]?.reset)&&sample[group][w].reset<=at+15000);
      if(g.missing.length&&!expired(raw.google,g.group,g.missing)||
         c.missing.length&&!expired(raw.codex,'codex',c.missing))return null;
      const pending=m.wanted();
      return {token:pending>v.done?pending:m.request(),until:at+refreshWaitMs,source,target:r.target,
        last:lastJob(source),generation:m.generation(),group:g.group,googleAt:g.checked,codexAt:c.checked,
        deliver:deliveryTarget!=null?deliveryEpoch():null,codexEpoch:c.pauseEpoch,googleEpoch:g.pauseEpoch};
    });
  }
  function checkRefresh(source,ticket){
    const v=m.view(),r=routes.binding(source);
    const pause=pauseReason(v,ticket);
    if(pause)check(false,pause);
    check(ticket.source===source&&r?.state==='bound'&&r.target===ticket.target&&lastJob(source)===ticket.last,'dispatch-changed');
    check(v.policy.autoDelegate&&m.generation()===ticket.generation,'auto-revoked');
    if(ticket.deliver!=null)check(ticket.deliver===deliveryEpoch()&&drafts.settings().effective,'delivery-revoked');
    check(v.google.group===ticket.group,'quota-group-changed');
    check(v.done>=ticket.token&&now()<ticket.until&&Number.isFinite(v.google.checked)&&v.google.checked>ticket.googleAt&&
      (!v.codex.enabled.length||Number.isFinite(v.codex.checked)&&v.codex.checked>ticket.codexAt),'refresh-quota');
  }
  function extraAllowed(j,v){
    const route=routes.binding(j.source,j.project);
    if(route?.target!==j.target)return false;
    const reason=j.action==='test'?'offline-test':'deliver';
    const plan=planWork(j.source,v,reason,j.deliveryKind,route,j.id);
    return plan.mode==='prefer-antigravity'&&plan.prefer.includes(reason);
  }
  // Only the caller classifies a task. This decision is local and has no
  // message payload, route creation, test execution or quota refresh effects.
  function decide(source,reason,kind){
    thread(source);
    const actions={tradeoff:'discuss',blocked:'discuss',review:'review','offline-test':'test',deliver:'deliver',
      routine:'local',sensitive:'local',write:'local','local-only':'local'};
    check(Object.hasOwn(actions,reason),'invalid-intent');
    check(kind===undefined||reason==='deliver'&&['code','patch','doc','test'].includes(kind),'invalid-intent');
    const v=m.view();
    const local=why=>({action:'local',reason:why,...(v.policy.codexBelowPct===null?{}:{workload:{mode:'local',reason:why}})});
    if(v.codex.paused)return {action:'pause',reason:'codex-paused',workload:{mode:'paused',reason:'codex-paused'}};
    if(v.google.paused)return local('antigravity-paused');
    if(!v.policy.autoDelegate)return local('auto-disabled');
    if(reason==='deliver'&&!drafts.settings().enabled)return local('delivery-disabled');
    if(actions[reason]==='local')return local(reason);
    const route=routes.binding(source),workload=planWork(source,v,reason,kind,route);
    if(workload.mode==='local')return local(workload.reason);
    return {action:actions[reason],reason,threadKey:routes.describe(source).threadKey,...(reason==='deliver'?{target:route.target}:{}),
      ...(v.policy.codexBelowPct===null?{}:{workload})};
  }
  function autoDeliver(source,expectedKey,target,input,extraWork=false,refresh){
    const {kind,question}=delivery.prepare(input);
    check(expectedKey===routes.describe(source).threadKey,'thread-approval-required');
    return insert(source,question,false,'deliver',{expectedKey,target,kind,autoReason:'deliver',extraWork,refresh});
  }
  function studyStart(source,expectedKey,target,input,extraWork=false,refresh){
    const spec=study.prepare(input);
    check(expectedKey===routes.describe(source).threadKey,'thread-approval-required');
    return insert(source,'独立查阅用户已授权的本项目资料。',false,'deliver',
      {expectedKey,target,kind:spec.kind,autoReason:'deliver',extraWork,refresh,study:spec});
  }
  function studyNext(source,id,refresh){
    try{
      const j=owned(source,id);
      const prior=research.prior(source,id);
      return insert(source,'继续核对本次已批准的项目资料。',false,'deliver',
        {expectedKey:routes.describe(source).threadKey,target:j.target,kind:prior.kind,autoReason:'deliver',
          extraWork:prior.extra,refresh,studyPrior:id});
    }catch(e){
      if(!['study-stale','study-not-ready','study-closed','unknown-job','ERR_SQLITE_ERROR'].includes(e.code)){
        try{research.abort(source,id,study.known(e));}catch{}
      }
      throw e;
    }
  }
  function boundDelivery(source,id){
    const j=owned(source,id),r=routes.binding(source);
    check(r?.state==='bound'&&r.target===j.target&&r.box===j.box&&r.channel===j.channel,'wrong-thread');
    return j;
  }
  function candidate(source,id){
    return transaction(()=>{
      const job=boundDelivery(source,id),studyInfo=research.view(job);
      if(studyInfo)check(job.postState==='done','study-unverified');
      const result=drafts.candidate(job);
      if(studyInfo){
        result.artifact=JSON.parse(result.content).artifact;
        if(studyInfo.reviewDeadline!=null){
          result.reviewDeadline=studyInfo.reviewDeadline;
          result.reviewExpired=studyInfo.reviewExpired;
        }
      }
      return result;
    });
  }
  function resolveDelivery(source,id,hash,verdict,evidence){
    return transaction(()=>{
      const j=boundDelivery(source,id);
      const resolved=drafts.resolve(j,hash,verdict,evidence);
      research.resolve(j,verdict);
      return resolved;
    });
  }
  function workItems(source,hours){
    thread(source);
    check(Number.isSafeInteger(hours)&&hours>=1&&hours<=720,'invalid-hours');
    expire();
    const end=now();
    // Only this project's originating chat. Never read answers, task text,
    // file names or identifiers into the statistics module.
    return all("SELECT j.action,j.status,"+
      "CASE WHEN d.digest IS NOT NULL THEN coalesce(d.verdict,'staged') END AS verdict,"+
      "CASE WHEN t.state='completed' AND json_valid(t.result) THEN json_extract(t.result,'$.outcome') END AS outcome "+
      "FROM jobs j JOIN delegations a ON a.chain=j.chain "+
      "LEFT JOIN deliveries d ON d.job=j.id LEFT JOIN test_runs t ON t.job=j.id "+
      "WHERE j.project=? AND j.source=? AND j.created BETWEEN ? AND ? "+
      "AND NOT EXISTS(SELECT 1 FROM studies s WHERE s.id=j.chain AND s.head<>j.id)",
      here.key,source,end-hours*3600000,end).map(row=>({...row}));
  }
  function autoConsult(source,expectedKey,input,refresh){
    check(input?.sanitized===true,'not-sanitized');
    const {reason,sanitized,...summary}=input;
    check(['tradeoff','blocked','review'].includes(reason),'auto-scope');
    check(typeof expectedKey==='string'&&expectedKey===routes.describe(source).threadKey,'thread-approval-required');
    const data=discussion.prepare(summary,true);
    return insert(source,data.question,false,'ask',{expectedKey,discuss:data,autoReason:reason,refresh});
  }
  function autoTest(source,files,expectedKey,planId,digest,extraWork=false,refresh){
    check(m.settings().autoDelegate,'auto-disabled');
    check(typeof digest==='string'&&/^[a-f0-9]{64}$/.test(digest),'review-required');
    check(typeof planId==='string'&&/^[a-f0-9]{32}$/.test(planId),'invalid-test-plan');
    const plan=checkPlan(source,files);
    check(plan.threadKey===expectedKey,'thread-approval-required');
    check(plan.digest===digest,'test-changed');
    check(['project','terminal'].includes(plan.method),'auto-scope');
    return insert(source,'运行本次已核对的离线 Node 测试。',false,'test',
      {expectedKey,plan:{...plan,planId},autoReason:'offline-test',extraWork,refresh});
  }
  function insert(source,text,asyncMode,action,options={}){
    thread(source);check(validText(text),'invalid-text');
    const id=token(),t=now();
    return transaction(()=>{
      expire();
      requireAvailable();
      research.reconcile(here.key);
      check(!reserved(here.key,source,options.studyPrior),'busy');
      if(options.refresh)checkRefresh(source,options.refresh);
      const p=m.settings();
      let deadline=t+p.timeoutMinutes*60000,chain=id;
      const moving=action==='test'&&options.move;
      if(moving)check(options.expectedKey===routes.describe(source).threadKey,'location-changed');
      // Both read-only requests and deliveries require an existing bound route.
      const b=moving?projectsApi.preflight(source,options.move,options.plan.previousTarget):routes.begin(source,action==='deliver'?'ask':action,options);
      if(action==='deliver'){
        check(b.target===options.target,'wrong-thread');
        drafts.reserve(id,options.kind);
      }
      if(options.direct){
        check(action==='ask'&&options.discuss&&!asyncMode&&!options.replace&&b.place==='cli'&&b.channel==='cli'&&!maintenance(),'desktop-required');
        check(!online(),'receiver-online');
        check(m.view().google.action==='allow','quota');
      }else check(online(),'offline');
      check(!options.replace||!options.follow,'ambiguous-request');
      if(options.replace){
        const old=owned(source,options.replace);
        rounds.guard(old,false);
        check(['expired','failed','invalid','sent','pending','held'].includes(old.status)&&old.action==='ask','not-replaceable');
        change("UPDATE jobs SET status='superseded',supersededBy=?,question=NULL,notify='suppressed' WHERE id=?",id,old.id);
      }
      if(options.follow){
        const old=owned(source,options.follow);
        rounds.guard(old,!!options.discuss);
        check(old.status==='received'&&old.action==='ask'&&old.chain&&old.target===b.target,'not-received');
        chain=old.chain;
        check(!q("SELECT 1 FROM jobs WHERE chain=? AND consent IS NOT NULL",chain),'single-approval');
        const n=q("SELECT count(*) AS n,min(deadline) AS until FROM jobs WHERE chain=? AND source=? AND project=?",chain,source,here.key);
        check(p.maxRounds==null||n.n<p.maxRounds,'round-limit');
        if(!rounds.persistent(chain))deadline=Math.min(n.until,deadline);
        check(deadline>t,'discussion-timeout');
      }
      if(options.autoReason){
        check(!moving&&!options.follow&&!options.replace&&!asyncMode&&
          (action==='deliver'&&options.autoReason==='deliver'||action==='test'&&options.autoReason==='offline-test'||
            action==='ask'&&options.discuss&&['review','tradeoff','blocked'].includes(options.autoReason)),'auto-scope');
        check(p.autoDelegate,'auto-disabled');
        if(options.studyPrior){
          const session=research.link(id,source,options.studyPrior);
          chain=session.id;deadline=Math.min(deadline,session.deadline);
          check(chain!==id&&session.target===b.target,'wrong-thread');
        }else change('INSERT INTO delegations VALUES(?,?,?)',chain,options.autoReason,m.generation());
      }
      const auto=rounds.delegation(chain);
      if(auto){
        check(!options.direct,'receiver-required');
        check(!rounds.revoked(auto),'auto-revoked');
        const why=discussion.autoQuota(m.view());
        if(why)check(false,why);
        if(action==='ask')discussion.checkSanitized(options.discuss);
      }
      check(!q("SELECT 1 FROM jobs WHERE project=? AND source=? AND status IN "+active,here.key,source),'busy');
      if(options.extraWork){
        check(auto&&['test','deliver'].includes(action),'auto-scope');
        check(extraAllowed({id,source,action,project:here.key,target:b.target,deliveryKind:options.kind},m.view()),'workload-changed');
      }
      const inserted=change("INSERT OR IGNORE INTO jobs(id,source,target,status,created,deadline,question,notify,project,box,kind,chain,prior,action) VALUES (?,?,?,'pending',?,?,?,?,?,?,?,?,?,?)",id,source,b.target,t,deadline,text.trim(),asyncMode?'requested':'off',here.key,b.box,text.length<=400?'short':'long',chain,options.replace||options.follow||null,action);
      check(inserted,'busy');
      if(options.study)research.open(id,b,options.study,deadline,!!options.extraWork);
      if(options.discuss)rounds.reserve(id,chain,options.discuss);
      if(action==='test'){
        check(b.target===options.plan.target,'wrong-thread');
        require('./assignment.cjs').reserve(sql,id,options.plan,b,now());
        if(moving)projectsApi.reserve(id,b);
      }
      change("UPDATE jobs SET channel=?,extraWork=? WHERE id=?",action==='verify'?'scratch':b.channel,options.extraWork?1:0,id);
      if(options.direct){
        change('UPDATE jobs SET directOwner=1 WHERE id=?',id);
        const job=claim(id,options.direct.origin);
        return {id,job};
      }
      return read(source,id);
    });
  }
  // Off-line CLI handoff. Insert and claim in one transaction. It does not
  // announce a heartbeat, run migrations on behalf of another user, reset
  // jobs on startup or pick up requests from other sources.
  function direct(source,expectedKey,input,prior,origin){
    check(expectedKey===routes.describe(source).threadKey,'thread-approval-required');
    const data=discussion.prepare(input,!prior);
    return insert(source,data.question,false,'ask',{expectedKey,discuss:data,follow:prior,direct:{origin}});
  }
  function submit(source,text,asyncMode=false,options){return insert(source,text,asyncMode,'ask',options);}
  function consult(source,expectedKey,input){
    check(typeof expectedKey==='string'&&expectedKey===routes.describe(source).threadKey,'thread-approval-required');
    const data=discussion.prepare(input,true);
    return insert(source,data.question,false,'ask',{expectedKey,discuss:data});
  }
  function probe(source,id,input,refresh){
    const data=discussion.prepare(input,false);
    return insert(source,data.question,false,'ask',{follow:id,discuss:data,refresh});
  }
  function createProject(source,approved,name,expectedKey){
    if(approved!==true)return {confirmationRequired:true,project:here.label};
    return insert(source,'这是当前 Codex 聊天的独立配对。仅需确认会话就绪，在收到具体问题之前不要执行其他任务。',false,'new',{name,expectedKey});
  }
  function verify(source,target,approved,expectedKey){
    check(approved===true,'approval-required');
    return insert(source,'这是经用户同意的专属会话重新核验。请在本对话简短确认就绪，本次仅使用你自己的会话草稿，按指定的两行格式写入。不要访问上一次的外部文件。',false,'verify',{target,expectedKey});
  }
  function cancel(source,id){
    return transaction(()=>{
      expire();const j=owned(source,id);
      if(j.status==='cancelled')return read(source,id);
      check(['pending','sending','sent','held','expired'].includes(j.status)||
        (j.status==='received'&&['sending','queued'].includes(j.notify)),'already-closed');
      routes.releaseUnsent(id);
      change("UPDATE jobs SET status='cancelled',question=NULL,notify='suppressed',postState=NULL WHERE id=?",id);
      return read(source,id);
    });
  }
  function approve(source,id){
    return transaction(()=>{
      expire();const j=owned(source,id);
      check(j.status==='held'&&['ask','check'].includes(j.issue)&&online(),'blocked');
      requireAvailable();
      change("UPDATE jobs SET status='pending',consent=issue,created=?,issue=NULL WHERE id=?",now(),id);
      return read(source,id);
    });
  }
  function start(ctx){
    check(!workerLock,'worker-already-running');
    // A separate SQLite lock is owned by this process and released by the OS
    // even after a crash. It never locks the client/worker data database.
    const lockPath=path.join(root,'worker-lock.sqlite');
    if(fs.existsSync(lockPath))check(fs.lstatSync(lockPath).isFile(),'invalid-lock');
    const dbLock=new DatabaseSync(lockPath,{timeout:0,allowExtension:false});
    try{dbLock.exec('BEGIN EXCLUSIVE');}
    catch(e){dbLock.close();if(e.errcode===5)check(false,'worker-already-running');throw e;}
    workerLock=dbLock;
    terminalContext=ctx&&Object.freeze({home:ctx.home,data:ctx.data,base:ctx.base,seed:config.project});
    transaction(()=>{
      for(const row of all("SELECT id FROM jobs WHERE action IN ('new','bind') AND status IN ('pending','held')"))routes.releaseUnsent(row.id);
      change("UPDATE jobs SET status='cancelled',question=NULL,issue='worker-restarted',notify='suppressed' WHERE directOwner=0 AND status IN "+active);
      for(const {id} of all("UPDATE jobs SET postState='missed' WHERE directOwner=0 AND postState='waiting' RETURNING id"))research.postFailed(id);
      change("UPDATE jobs SET notify='suppressed' WHERE notify='sending'");
      expire();pulse();
    });
    if(q('SELECT 1 FROM test_packets LIMIT 1'))require('./terminal.cjs').cleanup(sql,root,terminalContext);
  }
  function close(){
    for(const channel of channels.values())channel.stop(Object.assign(Error('worker-closed'),{code:'worker-closed'}));
    try{if(workerLock)change("DELETE FROM pulse WHERE k=454");}
    finally{db.close();workerLock?.close();}
  }
  function pulse(){
    const t=now(),last=q('SELECT seen FROM pulse WHERE k=454')?.seen;
    if(last===undefined||t-last>=5000||last>t)change('INSERT OR REPLACE INTO pulse(k,seen) VALUES(454,?)',t);
  }
  function pending(){
    pulse();
    if(q("SELECT 1 FROM jobs WHERE status='pending' LIMIT 1"))expire();
    const batch=all("SELECT id,deadline,created,source,action FROM jobs WHERE status='pending' ORDER BY created,rowid");
    const fresh=batch.filter(j=>now()<j.deadline&&now()-j.created<45000);
    if(fresh.length!==batch.length)expire();
    return fresh;
  }
  function checkBudget(job,p){
    if(!p.budgetPct||job.chain===job.id)return true;
    const base=q("SELECT pre FROM jobs WHERE id=? AND source=? AND project=?",job.chain,job.source,job.project);
    const d=delta(JSON.parse(base?.pre||'null'),m.current()?.google,p.group);
    return d&&Math.max(d['5h'],d.weekly)*100+1e-8<p.budgetPct;
  }
  function trustedPersistent(j,v){
    if(v?.id!==j.source||v.reasoningEffort!=='persistent'||!Array.isArray(v.turns)||v.turns.length!==0)return false;
    try{return area(v.cwd).key===j.project;}catch{return false;}
  }
  function claim(id,origin){
    const take=()=>{
      expire();
      const j=q("SELECT * FROM jobs WHERE id=? AND status='pending'",id);
      if(!j)return;
      if(origin?.id===j.source&&origin.restricted===true){
        const issue=require('./routing.cjs').policy.code;
        routes.releaseUnsent(j.id);
        change("UPDATE jobs SET status='blocked',issue=?,question=NULL,notify='suppressed' WHERE id=?",issue,j.id);
        change("UPDATE test_runs SET state='blocked',issue=?,permit=NULL WHERE job=? AND state='planned'",issue,j.id);
        return;
      }
      let route;
      try{
        route=projectsApi.trial(j)||routes.binding(j.source,j.project);
        if(j.channel==='cli')require('./project.cjs').checkProject(j.project,route.nativeId,j.target,config.home);
      }catch{
        change("UPDATE jobs SET status='failed',question=NULL,issue='project-unverified' WHERE id=?",j.id);
        return;
      }
      const valid=j.action==='new'?route?.state==='opening'&&!j.target:
        ['verify','bind'].includes(j.action)?route?.state==='verifying'&&uuid(j.target)&&j.channel==='scratch':
        ['ask','test','deliver'].includes(j.action)&&route?.state==='bound'&&uuid(j.target)&&j.channel===route.channel;
      check(valid&&route.target===j.target&&route.box===j.box&&keyOk(j.id)&&uuid(j.source)&&j.source!==j.target&&validText(j.question),'invalid-route');
      const p=m.settings();
      const view=m.view();
      const pause=pauseReason(view);
      if(pause){onPause(pause);return;}
      j.codexEpoch=view.codex.pauseEpoch;
      j.googleEpoch=view.google.pauseEpoch;
      j.quotaGroup=view.google.group;
      const auto=rounds.delegation(j.chain);
      if(j.action==='deliver'){
        j.deliveryKind=drafts.current(j);
        if(!j.deliveryKind||auto?.reason!=='deliver'){
          change("UPDATE jobs SET status='blocked',issue='delivery-revoked',question=NULL WHERE id=?",j.id);
          return;
        }
      }
      if(auto&&(rounds.revoked(auto)||discussion.autoQuota(view))){
        change("UPDATE jobs SET status='blocked',issue=?,question=NULL WHERE id=?",rounds.revoked(auto)?'auto-revoked':discussion.autoQuota(view),j.id);
        return;
      }
      if(j.extraWork&&(!auto||!extraAllowed(j,view))){
        change("UPDATE jobs SET status='blocked',issue='workload-changed',question=NULL WHERE id=?",j.id);
        return;
      }
      let gate=checkBudget(j,p)?view.google.action:'budget';
      if(j.action==='ask'){
        if(!rounds.checkClock(j,trustedPersistent(j,origin))){
          change("UPDATE jobs SET status='blocked',issue='deadline',question=NULL WHERE id=?",j.id);
          return;
        }
        const brief=rounds.atDispatch(j,view,gate);
        gate=brief.gate;
        if(brief.question)j.question=brief.question;
      }
      if(gate!=='allow'&&(!['ask','check'].includes(gate)||j.consent!==gate)){
        const hold=['ask','check'].includes(gate);
        if(!hold)routes.releaseUnsent(j.id);
        change("UPDATE jobs SET status=?,issue=?,question=CASE WHEN ? THEN question ELSE NULL END WHERE id=?",hold?'held':'blocked',gate,hold?1:0,id);
        return;
      }
      if(j.action==='deliver'){
        try{const ctx=research.payload(j);if(ctx)j.study=ctx;}
        catch(e){change("UPDATE jobs SET status='blocked',issue=?,question=NULL WHERE id=?",study.known(e),j.id);return;}
      }
      const overlapping=change("UPDATE jobs SET overlap=1 WHERE status IN ('sending','sent') OR postState='waiting'");
      change("UPDATE jobs SET status='sending',question=NULL,pre=?,overlap=? WHERE id=?",JSON.stringify(m.current().google||null),overlapping?1:0,id);
      const task=j.action==='test'?require('./assignment.cjs').arm(sql,j):null;
      return {...j,task,label:route.requestedTitle||route.label,place:route.place,nativeName:route.nativeName,nativeId:route.nativeId,expected:route.expected};
    };
    return db.isTransaction?take():transaction(take);
  }
  // Recheck after any asynchronous setup, just before handing the message
  // to the external transport. Already delivered work may still report back.
  function beforeSend(j){
    return transaction(()=>{
      const pending=q("SELECT 1 FROM jobs WHERE id=? AND status='sending' AND deadline>?",j.id,now());
      if(!pending)return false;
      const auto=rounds.delegation(j.chain);
      const view=m.view(),gate=view.google.action;
      const reason=pauseReason(view,j)||(j.quotaGroup!==view.google.group?'quota-group-changed':null)||
        (rounds.revoked(auto)?'auto-revoked':
        j.action==='deliver'&&(auto?.reason!=='deliver'||!j.deliveryKind||drafts.current(j)!==j.deliveryKind)?'delivery-revoked':
        auto&&discussion.autoQuota(view)?discussion.autoQuota(view):
        j.extraWork&&(!auto||!extraAllowed(j,view))?'workload-changed':
        !checkBudget(j,view.policy)?'budget':
        gate!=='allow'&&!(j.consent===gate&&['ask','check'].includes(gate))?gate:
        j.action==='ask'?rounds.preSend(j,view):null);
      if(!reason){
        if(j.action!=='deliver')return true;
        try{
          const fresh=research.payload(j);
          check(study.samePayload(j.study,fresh),'study-stale');
          return true;
        }catch(e){
          change("UPDATE jobs SET status='blocked',issue=? WHERE id=?",study.known(e),j.id);
          return false;
        }
      }
      change("UPDATE jobs SET status='blocked',issue=? WHERE id=?",reason,j.id);
      routes.releaseUnsent(j.id,true);
      change("UPDATE test_runs SET state='blocked',issue=?,permit=NULL WHERE job=? AND state='dispatched'",reason,j.id);
      return false;
    });
  }
  function sent(j,issue=null,createdTarget=null){
    return transaction(()=>{
      if(j.action==='new')issue=routes.candidate(j,createdTarget,issue);
      const updated=change("UPDATE jobs SET status=?,sent=?,issue=? WHERE id=? AND status='sending'",issue?'failed':'sent',now(),issue,j.id);
      if(updated&&issue&&j.action==='test')change("UPDATE test_runs SET state='blocked',issue=?,permit=NULL WHERE job=? AND state='dispatched'",issue,j.id);
    });
  }
  function waiting(){
    if(!q("SELECT 1 FROM jobs WHERE status IN "+active))return [];
    expire();
    return all("SELECT jobs.* FROM jobs LEFT JOIN thread_routes p ON jobs.project=p.project AND jobs.source=p.source AND jobs.target=p.target AND jobs.box=p.box WHERE jobs.directOwner=0 AND jobs.status='sent' AND jobs.observed IS NULL AND (jobs.channel='cli' OR (jobs.action IN ('new','verify','bind') AND p.state='verifying') OR (jobs.action IN ('ask','test','deliver') AND p.state='bound'))");
  }
  function cliAlive(j){
    return !!q("SELECT 1 FROM jobs WHERE id=? AND source=? AND project=? AND target=? AND channel='cli' AND deadline>? AND status IN ('sending','sent')",j.id,j.source,j.project,j.target,now());
  }
  function cliFail(j,reason){
    transaction(()=>{
      if(!cliAlive(j))return;
      change("UPDATE jobs SET status='failed',issue=?,notify='suppressed' WHERE id=?",reason,j.id);
      change("UPDATE test_runs SET state='blocked',issue=?,permit=NULL WHERE job=? AND state='dispatched'",reason,j.id);
    });
    channels.get(j.id)?.stop();
  }
  function recordTrace(j){
    if(j.action==='test'&&j.channel==='cli'&&j.trace)change('INSERT OR IGNORE INTO cli_evidence(job,details) VALUES (?,?)',j.id,JSON.stringify(j.trace));
  }
  const postReady=()=>all("SELECT id,source FROM jobs WHERE directOwner=0 AND status='received' AND postState='waiting'");
  function reviewReceipt(j,body){
    const at=now();
    if(!transaction(()=>{
      if(!change("UPDATE jobs SET observed=? WHERE id=? AND source=? AND project=? AND target=? AND action=? AND status='sent' AND deadline>? AND observed IS NULL",at,j.id,j.source,j.project,j.target,j.action,at))return false;
      if(j.action==='deliver')research.observe(j,at);
      return true;
    }))return;
    // Validate terminal evidence while its one-use ticket is live. Commit
    // the verified numbers only after the model check and a final state check.
    const channel=channels.get(j.id);
    const proof=channel?.prepare?.(body.split(/\r?\n/,1)[0]);
    const terminal=channel?.prepare?{accept:()=>!!proof&&proof()}:channel;
    return ()=>commitReceipt(j,body,at,terminal);
  }
  function receive(j,body){return commitReceipt(j,body,null,channels.get(j.id));}
  function commitReceipt(j,body,observed,terminal){
    const received=transaction(()=>{
      const t=now(),at=observed??t;
      if(observed!==null&&observed>t)return 0;
      if(observed!==null&&t-observed>=modelCheckMs){
        if(j.action==='deliver')research.expireChecks(t,j.id);
        return 0;
      }
      if(!q("SELECT 1 FROM jobs WHERE id=? AND source=? AND project=? AND target=? AND action=? AND status='sent' AND deadline>? AND observed IS ?",j.id,j.source,j.project,j.target,j.action,at,observed))return 0;
      if(j.action==='deliver'){
        // Store candidates only in the local quarantine, never as a normal
        // response. Record the receipt and its digest in a single transaction.
        // A failed history/ledger write must not leave a staged draft or
        // extend its review deadline when recording the rejection.
        db.exec('SAVEPOINT delivery_receipt');
        try{
          if(research.accept(j,body,at)==='ordinary')check(drafts.stage(j,body),'invalid-delivery');
        }catch(e){
          db.exec('ROLLBACK TO delivery_receipt; RELEASE delivery_receipt');
          issue(j.id,study.known(e));return 0;
        }
        body=null;
      }
      if(j.action==='test'){
        if(!require('./assignment.cjs').attest(sql,j,body,terminal)){
          issue(j.id,'no-test-proof');
          return 0;
        }
      }
      if(['new','verify','bind'].includes(j.action)&&body!=='READY '+j.id){
        issue(j.id,'invalid-confirmation');
        expire();
        return 0;
      }
      // Verification can outlive a pause and recovery. Honor the current
      // notification state in the same transaction that saves this reply.
      const accepted=change("UPDATE jobs SET body=?,received=?,status='received',"+
        "notify=CASE notify WHEN 'requested' THEN 'sending' WHEN 'suppressed' THEN 'suppressed' ELSE 'off' END,postState='waiting' "+
        "WHERE id=? AND source=? AND target=? AND deadline>? AND status='sent'",body,at,j.id,j.source,j.target,at);
      if(j.action==='deliver'){
        if(!accepted){
          db.exec('ROLLBACK TO delivery_receipt');
          issue(j.id,'invalid-delivery');
        }
        db.exec('RELEASE delivery_receipt');
      }
      if(accepted&&j.channel==='cli'&&j.action==='test'&&require('./assignment.cjs').view(sql,j)?.result?.outcome==='passed')projectsApi.promote(j);
      if(accepted&&['new','verify','bind'].includes(j.action)){
        routes.confirm(j);
      }
      return accepted;
    });
    if(j.action==='test')channels.get(j.id)?.stop();
    return received;
  }
  function saveAfter(id,snapshot){
    return transaction(()=>{
      const won=change("UPDATE jobs SET post=?,postState=? WHERE id=? AND status='received' AND postState='waiting'",JSON.stringify(snapshot.google||null),snapshot.google?'done':'unknown',id);
      if(won){
        if(!snapshot.google)research.postFailed(id);
        rounds.after(id);
      }
      return !!won;
    });
  }
  function estimates(){
    const result={};
    const items=all("SELECT pre,post,kind FROM jobs WHERE project=? AND postState='done' AND coalesce(overlap,0)=0 AND action='ask' AND status='received' ORDER BY received DESC LIMIT 100",here.key)
      .map(row=>({before:JSON.parse(row.pre),after:JSON.parse(row.post),kind:row.kind}));
    for(const k of ['short','long'])result[k]=estimate(items,m.current().google,m.settings(),k,now());
    return result;
  }
  function issue(id,reason){
    if(!db.isTransaction)return transaction(()=>issue(id,reason));
    if(change("UPDATE jobs SET status='invalid',issue=?,notify='suppressed' WHERE id=? AND (status='sent' OR (status='expired' AND ?))",reason,id,+(reason===require('./routing.cjs').policy.code))){
      change("UPDATE test_runs SET state='blocked',issue=?,permit=NULL WHERE job=? AND state='dispatched'",reason,id);
      channels.get(id)?.stop();
    }
  }
  const suppress=(id,reason)=>change("UPDATE jobs SET notify='suppressed',issue=? WHERE id=? AND notify='sending' AND status='received'",reason,id);
  const canNotify=(id)=>!!q("SELECT 1 FROM jobs WHERE id=? AND notify='sending' AND status='received' AND deadline>?",id,now())&&!m.view().codex.paused;
  const notified=(id,ok)=>change("UPDATE jobs SET notify=? WHERE id=? AND notify='sending'",ok?'queued':'failed',id);
  function inspect(source){
    check(online(),'offline');
    const r=routes.binding(source);
    if(r?.place==='cli'){
      require('./project.cjs').checkProject(r.project,r.nativeId,r.target,config.home);
      const key=routes.inspect(source,token());
      change("UPDATE route_checks SET state='available',hasProject=1 WHERE token=? AND state='pending'",key);
      return key;
    }
    return routes.inspect(source,token());
  }
  return {root,brain,meter:m,cliAlive,postReady,suppress,cliFail,recordTrace,projects,pairPlan:routes.pairPlan,setAlias:routes.setAlias,location:routes.location,checkNative:routes.checkNative,notSent:routes.notSent,serveTest,
    inspect,inspection:routes.inspection,nextCheck:routes.nextCheck,finishCheck:routes.finishCheck,
    scope:catalog.scope,scopePlan:catalog.plan,scopeAllow:catalog.allow,scopeRevoke:catalog.revoke,scopeVerify:catalog.verify,
    studyStart,studyNext,studyReport:research.report,studyCheck:research.verify,studyStop:(source,id)=>research.abort(source,id),
    agenda:(source,depth,limit)=>{thread(source);return discussion.plan(m.view(),depth,limit);},
    decide,planWork,prepareRefresh,autoConsult,autoTest,autoDeliver,delivery:drafts.settings,candidate,resolveDelivery,workItems,work,
    beforeSend,direct,consult,probe,reviewReceipt,review:rounds.review,finish:rounds.finish,discussion:(source,id)=>transaction(()=>{expire();thread(source);return rounds.report(source,id);}),
    status,read,submit,planTest,assignTest,cancel,collect,late,bind,createProject,verify,approve,start,pulse,pending,claim,sent,waiting,receive,saveAfter,estimates,canNotify,notified,issue,online,close};
}
module.exports={openStore,area};
