'use strict';
const {createHash}=require('node:crypto');
const fs=require('node:fs');

// An offline consistency check for the official release, not a signature.
// It cannot protect against a rewrite of this client or an opaque upstream.
const expectedPolicy='YBWTQjtvsMSuqC+WsEf7sikOOh6F7gmSpaYWiojOZ1M=';
let loadedPolicy;
function loadPolicy(){
  const code='policy-integrity';
  const message='AgentLink 使用限制文件缺失、内容改变或版本不匹配。请核对官方发行包。'
    +' / Policy missing, modified or mismatched. Verify the original release package.';
  function stop(){throw Object.assign(Error(code),{code,agentlink:code});}
  function verify(bytes){
    if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>131072)stop();
    const source=bytes.toString('utf8');
    if(!Buffer.from(source).equals(bytes))stop();
    const normalized=source.replaceAll('\r\n','\n');
    if(createHash('sha256').update(normalized).digest('base64')!==expectedPolicy)stop();
    return normalized;
  }
  try{
    const file=require('node:path').join(__dirname,'use-policy.cjs');
    const st=fs.lstatSync(file);
    if(!st.isFile()||st.size>131072)stop();
    // Use the exact verified source. A second require by path could read
    // an intervening edit or a cached module from another release.
    const source=verify(fs.readFileSync(file)),target={exports:{}};
    const init=require('node:vm').compileFunction(source,['module','__dirname'],{filename:'use-policy.cjs'});
    init(target,__dirname);
    return Object.freeze({...target.exports,verify});
  }catch{
    // Keep cancellation and disabling available. Never expose paths or inputs.
    return Object.freeze({host:stop,route:stop,verify:stop,code,message,notice:message});
  }
}

function realPath(file){
  try{return fs.realpathSync.native(file);}
  catch(e){
    // The Windows Codex environment can allow lstat/readlink for each
    // component but deny a native handle to an entire project directory.
    if(e.code!=='EPERM'&&e.code!=='EACCES')throw e;
    return fs.realpathSync(file);
  }
}

function check(ok,code){if(!ok)throw Object.assign(Error(code),{code});}
const uuid=x=>typeof x==='string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(x);
const active="('pending','sending','sent','held')";
const routeKey=(project,source,revision=0)=>createHash('sha256').update(JSON.stringify([project,source,revision])).digest('hex').slice(0,24);
const validLabel=s=>typeof s==='string'&&s.trim().length>0&&s.length<=120&&!/[\x00-\x1f\u007f\u202a-\u202e\u2066-\u2069]/.test(s);
const crop=(s,n)=>s.slice(0,n).replace(/[\ud800-\udbff]$/,'').trim();
// Only titles get the compatibility decoder. Questions and paths always keep
// the caller's contents. Never modify the historical requestedTitle column.
function labelText(raw,history=false){
  check(typeof raw==='string'&&raw.length<=6144,'invalid-title');
  let value=raw,status='recorded';
  const encoded=/%(?:25)*(?:[c-f][0-9a-f])/i;
  for(let n=0;n<2&&encoded.test(value);n++){
    try{
      value=decodeURIComponent(value);
      if(status==='recorded')status='decoded';
      continue;
    }catch{}
    value=value.replace(/(?:%[0-9a-f]{2})+(?:%[0-9a-f]?(?![0-9a-f]))?/gi,(part,offset,whole)=>{
      if(!encoded.test(part)&&!/^%(?:20|25|27)$/i.test(part))return part;
      try{
        const text=decodeURIComponent(part);
        if(status==='recorded')status='decoded';
        return text;
      }catch{
        // Old clients cropped encoded names at 49 UTF-16 code units.
        if(history&&offset+part.length===whole.length){
          for(let end=part.length-1;end>=Math.max(1,part.length-12);end--){
            try{
              const prefix=decodeURIComponent(part.slice(0,end));
              status='truncated';return prefix+'…';
            }catch{}
          }
        }
        check(false,'invalid-title');
      }
    });
  }
  check(!encoded.test(value)&&validLabel(value),'invalid-title');
  return {displayTitle:value.trim(),titleStatus:status};
}
function titleInfo(row){
  if(!row?.requestedTitle)return {displayTitle:null,titleStatus:'unnamed'};
  try{return labelText(row.requestedTitle,true);}
  catch{return {displayTitle:null,titleStatus:'unreadable'};}
}
function titleFor(here,source,name,existing){
  if(name!=null)name=labelText(name).displayTitle;
  const code=routeKey(here.key,source);
  const project=crop(here.label.replace(/[\u202a-\u202e\u2066-\u2069]/g,''),64)||'项目';
  const title=project+' · '+(name?crop(name,49):code.slice(0,6));
  const used=new Set(existing.filter(Boolean).map(s=>(titleInfo({requestedTitle:s}).displayTitle||s).toLowerCase()));
  if(!used.has(title.toLowerCase()))return title;
  for(let n=6;n<=code.length;n+=2){
    const next=crop(title,117-n)+' · '+code.slice(0,n);
    if(!used.has(next.toLowerCase()))return next;
  }
  check(false,'ambiguous-title');
}

// Run inside the same BEGIN IMMEDIATE as the legacy schema upgrade. The 2.x
// project table and job rows remain historical evidence, never a fallback route.
function migrate({db,all,q,change},config,seed){
  db.exec("CREATE TABLE IF NOT EXISTS routing_meta(id INTEGER PRIMARY KEY,version INTEGER NOT NULL);"+
    "CREATE TABLE IF NOT EXISTS route_checks(project TEXT,source TEXT,target TEXT,token TEXT UNIQUE,deadline INTEGER,state TEXT,hasProject INTEGER,PRIMARY KEY(project,source));"+
    "CREATE TABLE IF NOT EXISTS project_places(project TEXT PRIMARY KEY,label TEXT NOT NULL,mode TEXT NOT NULL,name TEXT,nativeId TEXT UNIQUE,revision INTEGER NOT NULL DEFAULT 0);"+
    "CREATE TABLE IF NOT EXISTS thread_routes(project TEXT NOT NULL,source TEXT NOT NULL,label TEXT NOT NULL,box TEXT NOT NULL,target TEXT UNIQUE,state TEXT NOT NULL,created INTEGER NOT NULL,requestedTitle TEXT,channel TEXT NOT NULL,place TEXT NOT NULL,nativeName TEXT,nativeId TEXT,recovering INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(project,source));"+
    "CREATE TABLE IF NOT EXISTS route_history(project TEXT NOT NULL,label TEXT NOT NULL,box TEXT NOT NULL,target TEXT UNIQUE,requestedTitle TEXT,created INTEGER NOT NULL,reason TEXT NOT NULL);");
  db.exec("CREATE TABLE IF NOT EXISTS route_aliases(project TEXT NOT NULL,source TEXT NOT NULL,target TEXT NOT NULL PRIMARY KEY,title TEXT NOT NULL)");
  const stamp=q('SELECT version FROM routing_meta WHERE id=1');
  if(stamp){check(stamp.version===3,'unsupported-migration');return;}
  for(const p of all('SELECT * FROM projects')){
    const sources=all("SELECT DISTINCT source FROM jobs WHERE project=? AND target IS ?",p.project,p.target).map(x=>x.source);
    if(p.project===seed.key&&p.target===config.ag&&!sources.includes(config.codex))sources.push(config.codex);
    const unknownCreation=p.target==null&&['opening','unconfirmed'].includes(p.state);
    if(sources.length===1&&uuid(sources[0])&&(uuid(p.target)||unknownCreation)&&sources[0]!==p.target){
      const state=p.state==='bound'?'bound':'unconfirmed';
      change("INSERT INTO thread_routes(project,source,label,box,target,state,created,requestedTitle,channel,place) VALUES(?,?,?,?,?,?,?,?,?,'existing')",
        p.project,sources[0],p.label,p.box,p.target,state,p.created,p.requestedTitle,p.channel||'inbox');
    }else{
      change("INSERT INTO route_history VALUES(?,?,?,?,?,?,?)",p.project,p.label,p.box,p.target,p.requestedTitle,p.created,sources.length>1?'shared':'unassigned');
    }
  }
  db.exec("DROP INDEX IF EXISTS one_job_per_project;"+
    "CREATE UNIQUE INDEX IF NOT EXISTS one_active_per_thread ON jobs(project,source) WHERE status IN "+active+";"+
    "INSERT INTO routing_meta VALUES (1,3);");
}

function routing(sql,here,now,home){
  const {q,all,change,transaction}=sql;
  const binding=(source,project=here.key)=>q('SELECT * FROM thread_routes WHERE project=? AND source=?',project,source);
  const approvalKey=source=>{
    const r=binding(source);
    const v=q('SELECT revision FROM project_places WHERE project=?',here.key)?.revision||0;
    return routeKey(here.key,source,r?.place==='cli'?[v,r.target,r.nativeId]:v);
  };
  const liveTarget=target=>!!q("SELECT 1 FROM jobs WHERE target=? AND channel='cli' AND (sent IS NOT NULL OR status IN "+active+")",target);
  const taken=target=>liveTarget(target)||!!q('SELECT 1 FROM thread_routes WHERE target=? UNION ALL SELECT 1 FROM route_history WHERE target=?',target,target);
  function thread(source){check(uuid(source)&&!taken(source),'wrong-thread');}
  function placement(){
    const p=q('SELECT mode,name,nativeId FROM project_places WHERE project=?',here.key);
    return {mode:p?.mode||'undecided',name:p?.name||null,hasProjectId:!!p?.nativeId};
  }
  function location(source,mode,name,approved){
    thread(source);check(approved===true,'approval-required');
    if(mode==='native'&&name!=null){
      try{name=labelText(name).displayTitle;}catch{check(false,'invalid-location');}
    }
    check(mode==='agentlink'&&name==null||mode==='native'&&validLabel(name),'invalid-location');
    return transaction(()=>{
      const previous=placement();
      const label=name?.trim()||null;
      if(mode===previous.mode&&label===previous.name)return previous;
      check(!q('SELECT 1 FROM jobs WHERE project=? AND status IN '+active,here.key),'busy');
      // Existing conversation IDs are intentionally not moved by this preference.
      change('INSERT INTO project_places(project,label,mode,name,revision) VALUES(?,?,?,?,1) ON CONFLICT(project) DO UPDATE SET mode=excluded.mode,name=excluded.name,nativeId=NULL,revision=revision+1',here.key,here.label,mode,label);
      return placement();
    });
  }
  function titles(exclude=null){
    return all('SELECT requestedTitle FROM thread_routes WHERE target IS NOT ? OR target IS NULL UNION ALL SELECT requestedTitle FROM route_history UNION ALL SELECT title FROM route_aliases WHERE target IS NOT ?',exclude,exclude).map(r=>r.requestedTitle);
  }
  function display(row){
    const alias=row?.target&&q('SELECT title FROM route_aliases WHERE project=? AND source=? AND target=?',row.project,row.source,row.target);
    return alias?{displayTitle:alias.title,titleStatus:'alias'}:titleInfo(row);
  }
  function setAlias(source,target,name,approved,expectedKey){
    check(approved===true,'approval-required');
    return transaction(()=>{
      thread(source);
      check(expectedKey===approvalKey(source),'thread-approval-required');
      const b=binding(source);
      check(b?.state==='bound'&&b.target===target&&uuid(target),'wrong-thread');
      check(typeof name==='string','invalid-title');
      const title=titleFor(here,source,name,titles(target));
      change('INSERT OR REPLACE INTO route_aliases(project,source,target,title) VALUES(?,?,?,?)',here.key,source,target,title);
      return display(b);
    });
  }
  const proposed=(source,name)=>titleFor(here,source,name,titles());
  function pairPlan(source,purpose,name){
    thread(source);
    check(['discuss','test'].includes(purpose),'invalid-purpose');
    const b=binding(source),p=placement(),direct=b?.place==='cli';
    const current=b?.state==='bound'&&(purpose==='discuss'||direct);
    // A CLI trial is intentionally separate from the active route until it
    // passes. Never suggest making a second conversation after a failed try.
    if(!current&&(!b||b.state==='bound')){
      const candidates=all("SELECT j.id,j.target,t.projectId,a.title FROM jobs j JOIN project_trials t ON t.job=j.id "+
        "LEFT JOIN project_trial_aliases a ON a.job=j.id WHERE j.source=? AND j.project=? AND t.previous IS ? "+
        "AND NOT EXISTS (SELECT 1 FROM thread_routes WHERE target=j.target) "+
        "AND NOT EXISTS (SELECT 1 FROM route_history WHERE target=j.target) ORDER BY j.created DESC,j.rowid DESC",
        source,here.key,b?.target||null);
      if(candidates.length){
        const c=candidates[0],single=candidates.every(r=>r.target===c.target&&r.projectId===c.projectId);
        const base={purpose,project:here.label,threadKey:approvalKey(source),confirmationRequired:true,
          keepsExisting:!!b,target:b?.target||null,place:b?.place||null,location:p.mode};
        if(!single)return {...base,action:'check-project'};
        return {...base,action:'check-candidate',candidateTarget:c.target,projectId:c.projectId,candidateJob:c.id,title:c.title||null};
      }
    }
    const title=current?display(b).displayTitle:proposed(source,name);
    let action='use-current',projectId=null;
    if(b&&b.state!=='bound')action='check-pending';
    else if(!current||direct){
      const related=direct?[b]:all("SELECT nativeId,target FROM thread_routes WHERE project=? AND state='bound' AND place='cli'",here.key);
      if(related.length){
        try{
          check(new Set(related.map(r=>r.nativeId)).size===1,'project-ambiguous');
          for(const r of related)require('./project.cjs').checkProject(here.key,r.nativeId,r.target,home);
          projectId=related[0].nativeId;
        }catch{action='check-project';}
      }
      if(!current&&action!=='check-project'){
        action=purpose==='test'?(projectId?'new-cli-chat':'create-project-and-chat')
          :p.mode==='agentlink'?'new-agentlink-chat':p.mode==='native'?'select-native-chat':'choose-location';
      }
    }
    return {action,purpose,project:here.label,projectId,title,threadKey:approvalKey(source),
      confirmationRequired:action!=='use-current',keepsExisting:!!b&&!current,
      target:b?.target||null,place:b?.place||null,location:p.mode};
  }
  function list(source){
    thread(source);
    const items=all("SELECT project,label,source,requestedTitle,state,target,created,place,nativeName,nativeId FROM thread_routes "+
      "UNION ALL SELECT project,label,NULL,requestedTitle,CASE WHEN reason='unassigned' THEN 'needs-confirmation' ELSE 'history' END,target,created,'history',NULL,NULL FROM route_history ORDER BY label,created");
    return items.map(({nativeId,...r})=>({...r,...display(r),hasProjectId:!!nativeId,sameProject:r.project===here.key,current:r.project===here.key&&r.source===source}));
  }
  function describe(source){
    const row=binding(source);
    return {threadKey:approvalKey(source),placement:placement(),routePlace:row?.place||null,nativeName:row?.nativeName||null,
      projectCheck:row?.place==='cli'?'local-project':row?.place==='native'?(row.state!=='bound'?'pending':row.nativeId?'metadata':'user-confirmed'):null,
      unassigned:!!q("SELECT 1 FROM route_history WHERE project=? AND reason='unassigned'",here.key),
      sharedHistory:!!q("SELECT 1 FROM route_history WHERE project=? AND reason='shared'",here.key),
      ...display(row),requestedTitle:row?.requestedTitle||null,target:row?.target||null,binding:row?.state||'unbound'};
  }
  function begin(source,action,{target,name,expectedKey}){
    if(expectedKey!==undefined)check(expectedKey===approvalKey(source),'location-changed');
    const b=binding(source);
    if(action==='ask'||action==='test'){
      check(b?.state==='bound'&&uuid(b.target),'project-unbound');
      return b;
    }
    if(action==='verify'){
      check(b?.state==='unconfirmed'&&uuid(target)&&b.target===target&&
        q("SELECT 1 FROM jobs WHERE action IN ('new','bind') AND project=? AND source=? AND target=? AND sent IS NOT NULL",here.key,source,target),'invalid-candidate');
      change("UPDATE thread_routes SET state='verifying' WHERE project=? AND source=?",here.key,source);
      return binding(source);
    }
    check(action==='new'||action==='bind','invalid-action');
    const repair=action==='bind'&&b?.state==='unconfirmed'&&!b.target;
    check(!b||repair,b?.state==='unconfirmed'?'creation-unconfirmed':'already-bound');
    const p=placement();
    let place,title,state,nativeName=null;
    if(action==='new'){
      check(p.mode!=='native','native-project-required');
      place='agentlink';state='opening';target=null;
      title=titleFor(here,source,name,titles());
      if(p.mode==='undecided')change("INSERT INTO project_places(project,label,mode) VALUES(?,?,'agentlink')",here.key,here.label);
    }else{
      check(uuid(target)&&target!==source,'invalid-target');
      check(!liveTarget(target),'target-in-use');
      check(!q("SELECT 1 FROM thread_routes WHERE target=? UNION ALL SELECT 1 FROM route_history WHERE target=? AND (project<>? OR reason<>'unassigned')",target,target,here.key),'target-in-use');
      check(!q('SELECT 1 FROM thread_routes WHERE source=?',target),'invalid-target');
      place=p.mode==='native'?'native':'existing';nativeName=p.name;
      state='verifying';title=null;
    }
    if(repair){
      change("UPDATE thread_routes SET state='verifying',target=?,channel='scratch',place=?,nativeName=?,recovering=1 WHERE project=? AND source=?",target,place,nativeName,here.key,source);
      return binding(source);
    }
    change("INSERT INTO thread_routes(project,source,label,box,target,state,created,requestedTitle,channel,place,nativeName) VALUES(?,?,?,?,?,?,?,?,'scratch',?,?)",
      here.key,source,here.label,routeKey(here.key,source),target,state,now(),title,place,nativeName);
    return binding(source);
  }
  function releaseUnsent(id,failedBeforeDispatch=false){
    const job=q("SELECT * FROM jobs WHERE id=? AND action IN ('new','bind')",id);
    if(!job||!(['held','pending'].includes(job.status)||(failedBeforeDispatch&&job.sent==null&&['failed','blocked'].includes(job.status))))return;
    const r=binding(job.source,job.project);
    if(!r||!['opening','verifying'].includes(r.state)||r.target!==job.target)return;
    if(r.recovering)change("UPDATE thread_routes SET state='unconfirmed',target=NULL,nativeId=NULL,recovering=0 WHERE project=? AND source=?",job.project,job.source);
    else change("DELETE FROM thread_routes WHERE project=? AND source=?",job.project,job.source);
  }
  function expireReservations(){
    change("UPDATE thread_routes SET state='unconfirmed' WHERE state IN ('opening','verifying') AND NOT EXISTS "+
      "(SELECT 1 FROM jobs j WHERE j.project=thread_routes.project AND j.source=thread_routes.source AND j.status IN "+active+")");
  }
  function candidate(j,target,issue){
    if(!issue&&(!uuid(target)||target===j.source||taken(target)||q("SELECT 1 FROM thread_routes WHERE source=?",target)))issue='creation-unconfirmed';
    const live=q("SELECT 1 FROM jobs WHERE id=? AND status='sending' AND deadline>?",j.id,now());
    if(!issue){
      change("UPDATE thread_routes SET target=?,state=? WHERE project=? AND source=? AND state IN ('opening','unconfirmed') AND target IS NULL",target,live?'verifying':'unconfirmed',j.project,j.source);
      change("UPDATE jobs SET target=? WHERE id=? AND source=? AND project=?",target,j.id,j.source,j.project);
    }else change("UPDATE thread_routes SET state='unconfirmed' WHERE project=? AND source=? AND state='opening'",j.project,j.source);
    return issue;
  }
  function confirm(j){
    check(change("UPDATE thread_routes SET state='bound',channel=?,recovering=0 WHERE state='verifying' AND project=? AND source=? AND target=? AND box=?",j.channel,j.project,j.source,j.target,j.box),'invalid-route');
    change("DELETE FROM route_history WHERE reason='unassigned' AND project=? AND target=?",j.project,j.target);
    const route=binding(j.source,j.project);
    if(route.nativeId)change("UPDATE project_places SET nativeId=? WHERE project=? AND name=? AND mode='native'",route.nativeId,j.project,route.nativeName);
  }
  // The user chooses an actual desktop conversation. Pin the official project
  // ID when available. Never silently drop a previously verified constraint.
  function checkNative(j,meta){
    return transaction(()=>{
      if(!q("SELECT 1 FROM jobs WHERE id=? AND project=? AND source=? AND target=? AND status='sending' AND deadline>?",j.id,j.project,j.source,j.target,now()))return false;
      const r=binding(j.source,j.project);
      check(r?.place==='native'&&r.target===j.target&&r.nativeName===j.nativeName,'invalid-route');
      if(meta?.conversationId)check(meta.conversationId===j.target,'wrong-thread');
      const place=q("SELECT nativeId FROM project_places WHERE project=? AND name=? AND mode='native'",j.project,r.nativeName);
      const matched=q("SELECT nativeId FROM thread_routes WHERE project=? AND nativeName=? AND nativeId IS NOT NULL AND state IN ('bound','verifying') AND source<>?",j.project,r.nativeName,j.source);
      const ids=new Set([r.nativeId,place?.nativeId,matched?.nativeId].filter(Boolean));
      check(ids.size<=1,'project-mismatch');
      const pinned=[...ids][0];
      const actual=meta?.projectId;
      if(pinned){
        check(actual,'project-unverified');
        check(actual===pinned,'project-mismatch');
      }else if(meta?.projectName){
        check(meta.projectName.trim()===r.nativeName,'project-mismatch');
      }
      if(actual){
        check(!q("SELECT 1 FROM thread_routes WHERE nativeId=? AND project<>? AND state IN ('bound','verifying') UNION ALL SELECT 1 FROM project_places WHERE nativeId=? AND project<>?",actual,j.project,actual,j.project),'project-in-use');
        change('UPDATE thread_routes SET nativeId=? WHERE project=? AND source=?',actual,j.project,j.source);
        if(place&&r.state==='bound')change('UPDATE project_places SET nativeId=? WHERE project=?',actual,j.project);
      }
      return true;
    });
  }
  function notSent(j,reason){
    transaction(()=>{
      const failed=change("UPDATE jobs SET status='failed',issue=? WHERE id=? AND source=? AND project=? AND status='sending'",reason,j.id,j.source,j.project);
      if(failed){
        releaseUnsent(j.id,true);
        if(j.action==='test')change("UPDATE test_runs SET state='blocked',issue=?,permit=NULL WHERE job=? AND state='dispatched'",reason,j.id);
      }
    });
  }
  // An explicit, read-only capability check, restricted to the caller's
  // verified peer. It never carries a question, message, or user content.
  function inspect(source,token){
    thread(source);
    const row=binding(source);
    check(row?.state==='bound','project-unbound');
    change("INSERT OR REPLACE INTO route_checks VALUES(?,?,?,?,?,'pending',0)",here.key,source,row.target,token,now()+35000);
    return token;
  }
  function nextCheck(){
    const row=q("SELECT c.*,r.nativeId,r.nativeName FROM route_checks c JOIN thread_routes r ON c.project=r.project AND c.source=r.source AND c.target=r.target WHERE r.state='bound' AND c.state='pending' AND c.deadline>? LIMIT 1",now());
    if(row&&change("UPDATE route_checks SET state='checking' WHERE token=? AND state='pending'",row.token))return row;
  }
  function finishCheck(row,meta,err){
    const mismatch=row.nativeId&&meta?.projectId&&row.nativeId!==meta.projectId;
    const state=err||(meta?.conversationId&&meta.conversationId!==row.target?'wrong-thread':
      mismatch?'project-mismatch':meta?.projectId?'available':'not-reported');
    change("UPDATE route_checks SET state=?,hasProject=? WHERE token=? AND state='checking' AND deadline>?",state,meta?.projectId?1:0,row.token,now());
  }
  function inspection(source,token,target){
    thread(source);
    const result=q('SELECT state,hasProject,deadline,target FROM route_checks WHERE source=? AND project=? AND token=?',source,here.key,token);
    check(result,'unknown-check');
    if(target)check(result.target===target&&binding(source)?.target===target,'wrong-thread');
    return {state:now()>=result.deadline?'expired':result.state,projectIdAvailable:!!result.hasProject};
  }
  return {thread,binding,placement,location,proposed,pairPlan,setAlias,describe,list,begin,releaseUnsent,expireReservations,candidate,confirm,checkNative,notSent,inspect,nextCheck,finishCheck,inspection};
}
module.exports={migrate,routing,uuid,check,active,titleFor,labelText,titleInfo,routeKey,realPath,
  get policy(){return loadedPolicy??=loadPolicy();}};
