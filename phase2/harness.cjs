'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const {DatabaseSync}=require('node:sqlite');
const {spawn,execFile}=require('node:child_process');
const {randomBytes,randomUUID}=require('node:crypto');
const {check,uuid,routeKey,realPath}=require('./routing.cjs');
const discussion=require('./discussion.cjs');
const policy=require('./routing.cjs').policy;
const jobKey=()=>randomBytes(8).toString('hex');
const keyOK=s=>typeof s==='string'&&/^[0-9a-f]{16}$/.test(s);
const sessionOK=s=>typeof s==='string'&&s.startsWith('session-')&&uuid(s.slice(8));
function runtimeRequest(d){
  check(d&&keyOK(d.key)&&sessionOK(d.session)&&['pair','check','ask','present'].includes(d.op),'invalid-request');
  const fields=['key','session','workspace','op'];
  if(d.op==='pair'){
    check(typeof d.title==='string'&&d.title.trim()&&d.title.length<=120&&!/[\x00-\x1f]/.test(d.title),'invalid-title');
    discussion.checkSanitized({topic:d.title});
    fields.push('title');
  }else if(d.op!=='check')check(uuid(d.workspace),'invalid-workspace');
  if(d.workspace!=null)check(uuid(d.workspace),'invalid-workspace');
  if(d.op==='ask'){
    const data=discussion.prepare({position:'核对问题',question:d.question},false);
    discussion.checkSanitized(data);
    fields.push('question','deadline');
    check(Number.isSafeInteger(d.deadline)&&d.deadline>0,'invalid-deadline');
  }
  check(Object.keys(d).every(k=>fields.includes(k)),'invalid-request');
  return d;
}
function installed(){
  if(process.platform==='darwin'){
    const app=require('./mac.cjs').harness();
    check(app,'harness-not-installed');return app;
  }
  const base=path.join(os.homedir(),'AppData','Local','Programs','DeepSeek Harness');
  const exe=path.join(base,'DeepSeek Harness.exe');
  const cli=path.join(base,'resources','app.asar','dsh','node_modules','@deepseek-ai','dsh-desktop-host','lib','cli.js');
  for(const f of [exe,path.join(base,'resources','app.asar')]){
    check(fs.lstatSync(f,{throwIfNoEntry:false})?.isFile()&&realPath(f).toLowerCase()===f.toLowerCase(),'harness-not-installed');
  }
  return {exe,cli};
}
function desktopOnline(){
  const {exe}=installed();
  if(process.platform==='darwin')return require('./mac.cjs').desktopOnline(exe);
  const shell=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  return new Promise(resolve=>execFile(shell,['-NoLogo','-NoProfile','-NonInteractive','-Command',
    "if(Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue | Where-Object {$_.Path -eq $env:AGENTLINK_DSH_APP -and $_.MainWindowHandle.ToInt64() -ne 0}){Write-Output 'online'}"],
    {windowsHide:true,timeout:6500,env:{SystemRoot:process.env.SystemRoot,AGENTLINK_DSH_APP:exe}},
    (err,out)=>resolve(!err&&out.trim()==='online')));
}
function overlay(){
  const disabled=['sdk-app-startup','sdk-jsonrpc-server','schedule','tool-schedule','agent-instructions','session-title-llm',
    'tool-plugin-manager','tool-ask-user','tool-working-directory','tool-bash','tool-pwsh','tool-jobs','tool-fs','tool-fs-search',
    'tool-skill','tool-subagent-control','tool-subagent','tool-agent-team','tool-subagent-fork','tool-workflow','tool-todo',
    'tool-goal','tool-web','tool-office','present','workspace-dependencies','skill-office','agent-team','goal-round-driver','session-telemetry-otel'];
  const moduleURL=pathToFileURL(path.join(__dirname,'harness-runtime.mjs')).href;
  return disabled.map(id=>'- id: '+id+'\n  disabled: true\n').join('')+
    '- id: sandbox-policy\n  config:\n    mode: read-only\n    workspaceRoot: !!js process.cwd()\n'+
    '- insert:\n    - id: agentlink-harness\n      name: '+JSON.stringify(moduleURL)+'\n';
}
async function invoke(input,cwd){
  policy.host();
  runtimeRequest(input);
  const {exe,cli}=installed();
  const keep=/^(SystemRoot|WINDIR|TEMP|TMP|Path|PATHEXT|ComSpec|USERPROFILE|USERNAME|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|PROGRAMDATA|PROGRAMFILES|PROGRAMFILES\(X86\)|SystemDrive|OS|PROCESSOR_ARCHITECTURE|HTTPS?_PROXY|NO_PROXY|ALL_PROXY)$/i;
  const env=process.platform==='darwin'?require('./mac.cjs').cleanEnv():Object.fromEntries(Object.entries(process.env).filter(([k])=>keep.test(k)));
  env.ELECTRON_RUN_AS_NODE='1';
  let dir,file,started=false;
  try{
    dir=fs.mkdtempSync(path.join(os.tmpdir(),'agentlink-dsh-'));file=path.join(dir,'overlay.yml');
    fs.writeFileSync(file,overlay(),{flag:'wx',mode:0o600});
    const limit=input.op==='ask'?Math.min(180000,input.deadline-Date.now()):40000;
    check(limit>0,'expired');
    return await new Promise((resolve,reject)=>{
      const p=spawn(exe,['--expose-internals',cli,'--profile','sdk','--patch',file],
        {cwd,windowsHide:true,shell:false,env,stdio:['pipe','pipe','ignore']});
      started=!!p.pid;
      let output='',error;
      const stop=code=>{error??=code;if(p.exitCode==null&&!p.killed)p.kill();};
      const timer=setTimeout(()=>stop('harness-timeout'),limit);
      p.on('error',()=>stop('harness-launch'));
      p.stdin.on('error',()=>stop('harness-input'));
      p.stdout.setEncoding('utf8');
      p.stdout.on('data',d=>{if(output.length+d.length>65536)stop('harness-output');else output+=d;});
      p.once('close',code=>{
        clearTimeout(timer);
        try{
          check(!error,error||'harness-error');
          const lines=output.split(/\r?\n/).filter(s=>s.startsWith('AGENTLINK_DSH '));
          check(lines.length===1,'harness-protocol');
          const value=JSON.parse(lines[0].slice('AGENTLINK_DSH '.length));
          if(value.error&&value.notStarted===true)started=false;
          check(!value.error,typeof value.error==='string'&&/^[\w./-]{1,60}$/.test(value.error)?value.error:'harness-error');
          check(code===0,'harness-exit');
          resolve(value);
        }catch(e){reject(e);}
      });
      p.stdin.end(JSON.stringify(input));
    });
  }catch(e){
    if(!started)e.notStarted=true;
    throw e;
  }finally{
    if(file)fs.rmSync(file,{force:true});if(dir)fs.rmdirSync(dir);
  }
}
// Independent of Google and of the Google worker's heartbeat. This ledger
// never contains credentials, questions, responses, profile files or aliases
// from other agents. Native Harness owns the actual conversation.
function link(config,folder,source,options={}){
  const {runtime=invoke,online=desktopOnline,now=Date.now,settings=()=>({maxRounds:null,timeoutMinutes:10}),persistent=async()=>false}=options;
  const {key:project,label}=require('./store.cjs').area(folder);
  const threadKey=uuid(source)?routeKey(project,source,'deepseek'):null;
  const requireSource=()=>check(threadKey,'wrong-thread');
  async function checkOrigin(ask=false){
    policy.host();
    // The legacy time-mode callback is only meaningful for a turn. The
    // installed client also checks source eligibility before a new pairing.
    try{return await (options.origin??(ask?persistent:null))?.();}
    catch(e){if(e.code===policy.code)throw e;return false;}
  }
  const dbFile=path.join(config.root,'partners.sqlite');
  const st=fs.lstatSync(dbFile,{throwIfNoEntry:false});
  check(!st||st.isFile()&&st.nlink===1,'invalid-install');
  const db=new DatabaseSync(dbFile,{timeout:4000,allowExtension:false});
  db.exec('PRAGMA trusted_schema=OFF;PRAGMA busy_timeout=4000;'+
    'CREATE TABLE IF NOT EXISTS wake(agent TEXT PRIMARY KEY,enabled INTEGER NOT NULL);'+
    'CREATE TABLE IF NOT EXISTS wake_epoch(agent TEXT PRIMARY KEY,epoch TEXT NOT NULL);'+
    'CREATE TABLE IF NOT EXISTS ds_routes(project TEXT,source TEXT,workspace TEXT,session TEXT UNIQUE,title TEXT,state TEXT,stamp INTEGER,PRIMARY KEY(project,source));'+
    'CREATE TABLE IF NOT EXISTS ds_tickets(id TEXT PRIMARY KEY,digest TEXT NOT NULL,expires INTEGER NOT NULL);'+
    'CREATE TABLE IF NOT EXISTS ds_receipts(job TEXT PRIMARY KEY,proof TEXT NOT NULL,transport TEXT NOT NULL);'+
    'CREATE TABLE IF NOT EXISTS ds_jobs(id TEXT PRIMARY KEY,project TEXT,source TEXT,session TEXT,chain TEXT,round INTEGER,created INTEGER,deadline INTEGER,initial INTEGER,persistent INTEGER,cap INTEGER,status TEXT,ended INTEGER,UNIQUE(chain,round));'+
    "CREATE UNIQUE INDEX IF NOT EXISTS ds_single ON ds_jobs(session) WHERE status='running'");
  const q=(sql,...a)=>db.prepare(sql).get(...a),change=(sql,...a)=>db.prepare(sql).run(...a).changes;
  function atomic(fn){
    db.exec('BEGIN IMMEDIATE');
    try{const v=fn();db.exec('COMMIT');return v;}
    catch(e){db.exec('ROLLBACK');throw e;}
  }
  function wake(agent,value){
    if(value!==false)policy.host();
    check(['deepseek','antigravity'].includes(agent),'invalid-agent');
    if(value!==undefined){
      check(typeof value==='boolean','invalid-arguments');
      atomic(()=>{
        change('INSERT OR REPLACE INTO wake VALUES(?,?)',agent,+value);
        if(!value)change('INSERT OR REPLACE INTO wake_epoch VALUES(?,?)',agent,jobKey());
      });
    }
    return {agent,enabled:q('SELECT enabled FROM wake WHERE agent=?',agent)?.enabled===1,scope:'local-user'};
  }
  const route=()=>q('SELECT * FROM ds_routes WHERE project=? AND source=?',project,source);
  const desktop=require('./harness-host.cjs');
  const visibility=(v={})=>v?.transport==='harness-desktop'?'host-confirmed':'unverified';
  function status(){
    requireSource();
    const r=route();
    return {agent:'deepseek',project:label,desktopPlugin:desktop.state(config.root),desktopVisibility:'unverified',threadKey,binding:r?.state??'unbound',workspace:r?.workspace??null,
      title:r?.title??null,session:r?.session??null,wake:wake('deepseek').enabled,
      latest:q('SELECT id,status,round,created,ended FROM ds_jobs WHERE project=? AND source=? ORDER BY rowid DESC LIMIT 1',project,source)??null};
  }
  // An interrupted grant never revives on the next toggle. A one-off
  // permission belongs solely to this call and is never saved.
  function wakeGrant(agent,once){
    check(['deepseek','antigravity'].includes(agent),'invalid-agent');
    if(once===true)return ()=>true;
    const current=()=>q('SELECT enabled,epoch FROM wake LEFT JOIN wake_epoch USING(agent) WHERE agent=?',agent);
    const start=current();
    return ()=>{
      const latest=current();
      return start?.enabled===1&&latest?.enabled===1&&start.epoch===latest.epoch;
    };
  }
  // A loaded desktop plugin is an existing receiver, including in the tray.
  // A client restricted from inspecting its PID can try only the signed pipe.
  // Pin that choice across all waits. Never convert a failed desktop request
  // into an independent SDK launch.
  const resident=()=>['ready','probe-required'].includes(desktop.state(config.root));
  async function access(once){
    const grant=wakeGrant('deepseek',once);
    grant.resident=resident();
    grant.desktopMode=desktop.state(config.root);
    if(!grant.resident&&!grant())check(await online(),'wake-required');
    return grant;
  }
  async function dispatch(input,grant,canSend=()=>true){
    if(runtime!==invoke)return runtime(input,folder);
    const refused=code=>{throw Object.assign(Error(code),{code,notStarted:true});};
    if(grant.resident){
      if(!resident())refused('desktop-plugin-offline');
      return desktop.request(config.root,input,folder,()=>resident()&&canSend());
    }
    if(options.desktopOnly||grant.desktopMode!==desktop.state(config.root))refused('desktop-plugin-offline');
    if(grant.desktopMode==='not-loaded'){
      if(!grant()||await online())refused('desktop-plugin-offline');
      if(!grant())refused('wake-required');
    }else if(!grant()&&!await online())refused('wake-required');
    if(grant.desktopMode!==desktop.state(config.root))refused('desktop-plugin-offline');
    if(!canSend())refused('harness-request-closed');
    return invoke(input,folder);
  }
  function pairLock(){
    // All projects share one native workspace registry. The OS releases
    // this independent lock on a crash. No lock spans a model request.
    const file=path.join(config.root,'ds-pair-lock.sqlite');
    const st=fs.lstatSync(file,{throwIfNoEntry:false});
    check(!st||st.isFile()&&st.nlink===1,'invalid-install');
    const lock=new DatabaseSync(file,{timeout:0,allowExtension:false});
    try{lock.exec('BEGIN EXCLUSIVE');return lock;}
    catch(e){lock.close();if(e.errcode===5)check(false,'pairing-busy');throw e;}
  }
  function confirm(r,v,key){
    check(match(v,r,key)&&v.sessionTitle===r.title,'harness-unverified');
    atomic(()=>{
      check(!q('SELECT 1 FROM ds_routes WHERE project=? AND workspace<>?',project,v.workspace),'workspace-mismatch');
      check(change("UPDATE ds_routes SET state='ready',workspace=? WHERE project=? AND source=? AND session=? AND state='unconfirmed'",
        v.workspace,project,source,r.session),'harness-unverified');
    });
  }
  const match=(v,r,key)=>v?.key===key&&v.member===true&&v.session===r.session&&uuid(v.workspace)&&(!r.workspace||r.workspace===v.workspace);
  async function pair(approved,key,name,once=false){
    requireSource();check(approved===true&&key===threadKey,'thread-approval-required');
    check(!route(),'already-bound');
    const title=label+' · '+(name||source.slice(-8));
    discussion.checkSanitized({topic:title});
    await checkOrigin();
    const grant=await access(once);
    if(runtime===invoke&&!options.desktopOnly&&!grant.resident)installed();
    const lock=pairLock();
    try{
      const data=atomic(()=>{
        check(!route(),'already-bound');
        const prior=q("SELECT workspace FROM ds_routes WHERE project=? AND workspace IS NOT NULL LIMIT 1",project);
        const req=runtimeRequest({op:'pair',key:jobKey(),session:'session-'+randomUUID(),workspace:prior?.workspace??null,title});
        change("INSERT INTO ds_routes VALUES(?,?,?,?,?,'unconfirmed',?)",project,source,req.workspace,req.session,req.title,now());
        return req;
      });
      let v;
      try{v=await dispatch(data,grant);}
      catch(error){
        if(error.notStarted===true)change("DELETE FROM ds_routes WHERE session=? AND state='unconfirmed'",data.session);
        throw error;
      }
      policy.route(v);
      confirm(data,v,data.key);
      return {...status(),transport:v.transport||'harness-sdk',desktopVisibility:visibility(v)};
    }finally{lock.close();}
  }
  async function inspect(key,once=false){
    requireSource();check(key===threadKey,'thread-approval-required');
    await checkOrigin();
    const r=route();check(r,'project-unbound');const grant=await access(once);
    const data=runtimeRequest({key:jobKey(),op:'check',session:r.session,workspace:r.workspace});
    const lock=r.state==='unconfirmed'?pairLock():null;
    try{
      const v=await dispatch(data,grant);
      policy.route(v);
      check(match(v,r,data.key),'harness-unverified');
      if(r.state==='unconfirmed')confirm(r,v,data.key);
      const info=status();
      const receipt=info.latest?.status==='received'&&q('SELECT proof FROM ds_receipts WHERE job=?',info.latest.id);
      return {...info,member:true,transport:v.transport||'harness-sdk',desktopVisibility:visibility(v),
        persistence:receipt&&receipt.proof===v.replyProof?'verified':'unverified'};
    }finally{lock?.close();}
  }
  async function present(key){
    requireSource();check(key===threadKey,'thread-approval-required');
    await checkOrigin();
    const r=route();check(r&&['ready','bound'].includes(r.state),'project-unbound');
    check(resident(),'desktop-plugin-offline');
    check(!q("SELECT 1 FROM ds_jobs WHERE session=? AND status='running' AND deadline>?",r.session,now()),'busy');
    const req=runtimeRequest({key:jobKey(),op:'present',session:r.session,workspace:r.workspace});
    const v=await desktop.request(config.root,req,folder);
    policy.route(v);
    check(match(v,r,req.key)&&v.activated===true,'harness-unverified');
    return {...status(),member:true,activated:true,transport:v.transport,desktopVisibility:visibility(v)};
  }
  async function ask(key,question,prior,once=false){
    requireSource();check(threadKey===key,'thread-approval-required');
    const r=route();check(r&&['ready','bound'].includes(r.state),'project-unbound');
    const id=jobKey(),p=settings(),start=now();
    const request=runtimeRequest({op:'ask',session:r.session,workspace:r.workspace,key:id,question,deadline:start+p.timeoutMinutes*60000});
    const grant=await access(once);
    const keep=await checkOrigin(true);
    if(!grant.resident&&!grant())check(await online(),'wake-required');
    const latest=settings();
    request.deadline=Math.min(request.deadline,start+latest.timeoutMinutes*60000);
    const job=atomic(()=>{
      change("UPDATE ds_jobs SET status='expired',ended=? WHERE session=? AND status='running' AND deadline<=?",now(),r.session,now());
      check(!q("SELECT 1 FROM ds_jobs WHERE session=? AND status='running'",r.session),'busy');
      let chain=id,round=1,initial=request.deadline,continuous=keep===true,cap=p.maxRounds;
      if(latest.maxRounds!=null)cap=cap==null?latest.maxRounds:Math.min(cap,latest.maxRounds);
      if(prior!==undefined){
        check(keyOK(prior),'unknown-job');
        const old=q('SELECT * FROM ds_jobs WHERE id=? AND project=? AND source=? AND session=?',prior,project,source,r.session);
        check(old&&old.status==='received','unknown-job');
        check(q('SELECT id FROM ds_jobs WHERE session=? ORDER BY rowid DESC LIMIT 1',r.session)?.id===old.id,'not-latest');
        chain=old.chain;round=old.round+1;initial=old.initial;continuous=continuous&&old.persistent===1;
        if(old.cap!=null)cap=cap==null?old.cap:Math.min(cap,old.cap);
        check(cap==null||round<=cap,'round-limit');
        if(!continuous)request.deadline=Math.min(request.deadline,initial);
      }
      check(request.deadline>now(),'discussion-timeout');
      change("INSERT INTO ds_jobs VALUES(?,?,?,?,?,?,?,?,?,?,?,'running',NULL)",id,project,source,r.session,chain,round,start,request.deadline,initial,+continuous,cap??null);
      return {id,chain,round,session:r.session,workspace:r.workspace,deadline:request.deadline,timeMode:continuous?'persistent':'standard'};
    });
    try{
      const v=await dispatch(request,grant,()=>{
        const limits=settings(),row=q("SELECT 1 FROM ds_jobs WHERE id=? AND status='running'",id);
        return !!row&&now()<Math.min(request.deadline,start+limits.timeoutMinutes*60000)&&(limits.maxRounds==null||job.round<=limits.maxRounds);
      });
      policy.route(v);
      check(match(v,r,id)&&v.completed===true&&typeof v.body==='string'&&v.body.trim()&&v.body.length<=6000,'harness-unverified');
      const returned=now();
      check(returned<request.deadline,'expired');
      await checkOrigin();
      atomic(()=>{
        check(change("UPDATE ds_jobs SET status='received',ended=? WHERE id=? AND status='running'",returned,id),'harness-unverified');
        if(typeof v.replyProof==='string'&&/^[a-f0-9]{64}$/.test(v.replyProof))change('INSERT INTO ds_receipts VALUES(?,?,?)',id,v.replyProof,v.transport||'harness-sdk');
        change("UPDATE ds_routes SET state='bound' WHERE session=? AND state='ready'",r.session);
      });
      return {...job,status:'received',body:v.body,model:v.model,durationMs:returned-start,
        transport:v.transport||'harness-sdk',desktopVisibility:visibility(v),persistence:'unverified'};
    }catch(e){
      change("UPDATE ds_jobs SET status=?,ended=? WHERE id=? AND status='running'",now()>=request.deadline?'expired':'failed',now(),id);
      throw e;
    }
  }
  function projects(){
    requireSource();
    return db.prepare('SELECT project,source,workspace,session,title,state FROM ds_routes ORDER BY project,stamp').all()
      .map(({project:dir,...v})=>({...v,project:path.basename(dir),sameProject:dir===project,current:dir===project&&v.source===source}));
  }
  return {status,pair,inspect,present,ask,wake,wakeGrant,projects,close:()=>db.close()};
}
module.exports={link,invoke,overlay,runtimeRequest,desktopOnline};
