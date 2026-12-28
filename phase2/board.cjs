'use strict';
// A project-scoped ledger of declared work. It grants no access to a directory.
const {createHash,randomBytes}=require('node:crypto');
const {check}=require('./routing.cjs');
const {checkSanitized}=require('./discussion.cjs');
const hash=b=>createHash('sha256').update(b).digest('hex');
const participant=(project,source,agent='codex')=>hash(JSON.stringify([project,agent,source])).slice(0,16);
function fields(input,keys){
  check(input&&typeof input==='object'&&!Array.isArray(input)&&Object.keys(input).every(k=>keys.includes(k)),'invalid-work');
}
function privateRecord(value){
  // Recognize quoted chat and timestamped logs after indentation, common
  // comment leaders, and the leading diff marker. Do not edit source bytes.
  return /^[ \t]*(?:(?:[-+*>#]|\/\/+|\/\*)[ \t]*){0,3}(?:(?:user|assistant|system|tool|用户|助手)[ \t]*:(?!:)|(?:\[[\dT: .-]{8,}\]|(?:19|20)\d\d-\d\d-\d\d[ T]\d{2}:\d{2}:\d{2})[ \t]*(?:\w+[ \t]+)?(?:TRACE|DEBUG|INFO|WARNING|WARN|ERROR|FATAL)\b)/im.test(value);
}
function safeNote(value,max=160){
  check(typeof value==='string'&&value.trim()&&value.length<=max&&value.isWellFormed(),'invalid-work');
  checkSanitized({question:value});
  check(!privateRecord(value.normalize('NFKC')),'auto-sensitive');
  check(!/[\x7f-\x9f\p{Default_Ignorable_Code_Point}]|[\\/]|(?:gh[pousr]_|github_pat_|AKIA|AIza|eyJ)[a-z0-9_.-]{10,}|(?:^|\s)[^\s]+@[^\s]+|(?:凭据|密钥|密码|口令|身份证|手机号|住址|私钥|密文|cookie|password|secret|api[-_ ]?key)\s*[:=：]|(?:\d{7,})/iu.test(value.normalize('NFKC')),'auto-sensitive');
  return value.trim();
}
function label(value){
  check(typeof value==='string','invalid-work');
  const name=value.normalize('NFKC').trim().toLowerCase();
  check(name.length<=64&&/^[\p{Script=Han}a-z][\p{Script=Han}a-z0-9_-]*(?:\.[\p{Script=Han}a-z0-9_-]+)*$/u.test(name),'invalid-work');
  return safeNote(name,64);
}
function schema(db){
  db.exec("CREATE TABLE IF NOT EXISTS shared_work(id TEXT PRIMARY KEY,project TEXT NOT NULL,state TEXT NOT NULL,expires INTEGER NOT NULL,data TEXT NOT NULL);"+
    "CREATE INDEX IF NOT EXISTS shared_active ON shared_work(project,state,expires);"+
    "CREATE TABLE IF NOT EXISTS work_members(project TEXT,member TEXT,PRIMARY KEY(project,member));"+
    "CREATE TABLE IF NOT EXISTS work_withdrawals(project TEXT,id TEXT,owner TEXT,rev INTEGER,PRIMARY KEY(project,id,owner));"+
    "CREATE TABLE IF NOT EXISTS work_history(project TEXT NOT NULL,id TEXT NOT NULL,rev INTEGER NOT NULL,data TEXT NOT NULL,PRIMARY KEY(project,id,rev));");
}
function conflicts(a,b){
  const left=[a.object,...a.touch],right=[b.object,...b.touch];
  return left.some(l=>right.some(r=>l===r||l.startsWith(r+'.')||r.startsWith(l+'.')));
}
function recentPeerActivity(root,project,now,since){
  const fs=require('node:fs'),path=require('node:path');
  const file=path.join(root,'partners.sqlite');
  let db;
  try{
    const st=fs.lstatSync(file,{throwIfNoEntry:false});
    if(!st)return {active:[],available:true};
    check(st.isFile()&&st.nlink===1&&!st.isSymbolicLink(),'unverified-partner-store');
    db=new (require('node:sqlite').DatabaseSync)(file,{readOnly:true,allowExtension:false,timeout:80});
    db.exec('PRAGMA trusted_schema=OFF;PRAGMA query_only=ON');
    check(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='ds_jobs'").get(),'unverified-partner-store');
    const rows=db.prepare("SELECT source,session,status,deadline FROM ds_jobs WHERE project=? AND "+
      "status IN ('running','received','expired','failed') AND created>=? AND (created>=? OR (status='running' AND deadline>?)) "+
      "ORDER BY status='running' DESC,rowid DESC LIMIT 16").all(project,since,now-86400000,now);
    return {available:true,active:rows.map(r=>({agent:'deepseek',owner:participant(project,r.session,'deepseek'),
      lead:participant(project,r.source),role:'discussion',stage:r.status==='running'&&r.deadline<=now?'expired':r.status}))};
  }catch{return {available:false,active:[]};}
  finally{db?.close();}
}
function ledger(sql,now,root){
  const {all,q,change}=sql;
  const decode=row=>JSON.parse(row.data);
  const get=(project,id)=>{
    check(typeof id==='string'&&/^[a-f0-9]{16}$/.test(id),'unknown-work');
    const row=q('SELECT data FROM shared_work WHERE project=? AND id=?',project,id);
    check(row,'unknown-work');return decode(row);
  };
  const active=project=>all("SELECT data FROM shared_work WHERE project=? AND state='active' ORDER BY rowid",project).map(decode);
  function save(project,old,values,action){
    check(sql.db.isTransaction,'transaction-required');
    const row={...old,...values,updated:now(),rev:(old?.rev||0)+1,action};
    if(values.share===true)row.shareEpoch=q('SELECT epoch FROM reading_grants WHERE project=? AND digest IS NOT NULL',project)?.epoch??null;
    const data=JSON.stringify(row);
    if(old)check(change('UPDATE shared_work SET state=?,expires=?,data=? WHERE id=? AND project=?',row.state,row.expires,data,row.id,project),'unknown-work');
    else change('INSERT INTO shared_work VALUES(?,?,?,?,?)',row.id,project,row.state,row.expires,data);
    change('INSERT INTO work_history VALUES(?,?,?,?)',project,row.id,row.rev,data);
    return {ok:true,...row};
  }
  function expire(project){
    for(const row of all("SELECT data FROM shared_work WHERE project=? AND state='active' AND expires<=?",project,now())){
      save(project,decode(row),{state:'expired',offer:null},'expire');
    }
  }
  const stageNames=['claimed','investigating','designing','implementing','testing','blocked','verifying','awaiting-review'];
  function details(input){
    const d={};
    for(const name of ['note','approach'])if(Object.hasOwn(input,name))d[name]=safeNote(input[name]);
    if('evidence' in input)d.evidence=label(input.evidence);
    if('result' in input){
      check(['tried','failed','passed','partial','unknown','rejected','adopted'].includes(input.result),'invalid-work');
      d.result=input.result;
    }
    if('stage' in input){check(stageNames.includes(input.stage),'invalid-work');d.stage=input.stage;}
    if('share' in input){check(typeof input.share==='boolean','invalid-work');d.share=input.share;}
    return d;
  }
  const meta=['stage','note','approach','evidence','result','share'];
  function take(project,owner,agent,op,input,job,deadline,preview=false){
    fields(input,['object','touch','ttl',...meta]);
    const object=label(input.object),touch=input.touch===undefined?[]:input.touch;
    check(Array.isArray(touch)&&touch.length<=12,'invalid-work');
    const ttl=input.ttl??1800,role=op==='review'?'review':'primary';
    check(Number.isSafeInteger(ttl)&&ttl>=60&&ttl<=14400,'invalid-work');
    const row={owner,agent,object,touch:[...new Set(touch.map(label))].filter(v=>v!==object),role,stage:'claimed',...details(input)};
    const rows=active(project);
    const conflict=rows.find(other=>conflicts(row,other)&&(other.owner===owner||role==='primary'&&other.role==='primary'));
    if(conflict)return {ok:false,error:'work-conflict',conflict};
    check(rows.length<128,'board-full');
    if(preview)return {ok:true,role,owner};
    const at=now();
    return save(project,null,{...row,id:randomBytes(8).toString('hex'),job:job??null,offer:null,created:at,
      state:'active',ttl,expires:deadline??at+ttl*1000},op);
  }
  function activity(project,exclude='',since=0){
    const at=now(),other=recentPeerActivity(root,project,at,since);
    const rows=all("SELECT j.source,j.target,j.status,j.action,j.deadline,d.kind,d.verdict,d.digest FROM jobs j LEFT JOIN deliveries d ON d.job=j.id "+
      "WHERE j.project=? AND j.chain<>? AND j.created>=? AND j.action IN ('test','deliver','ask') AND "+
      "(j.created>=? OR (j.deadline>? AND j.status IN ('pending','sent','sending','held'))) "+
      "AND NOT EXISTS(SELECT 1 FROM studies s WHERE s.id=j.chain AND s.head<>j.id) "+
      "ORDER BY (j.status IN ('pending','sent','sending','held')) DESC,j.rowid DESC LIMIT 16",project,exclude,since,at-86400000,at);
    return {partnerMetadata:other.available,activity:[...rows.map(r=>({
      agent:'antigravity',owner:participant(project,r.target,'antigravity'),lead:participant(project,r.source),
      role:r.action==='ask'?'discussion':r.action==='test'?'execution':'delivery',
      stage:r.verdict||(r.digest?'staged':r.status)
    })),...other.active]};
  }
  function list(project,owner){
    const recent=all("SELECT data FROM shared_work WHERE project=? AND state<>'active' ORDER BY json_extract(data,'$.updated') DESC,rowid DESC LIMIT 24",project).map(decode);
    return {me:owner,active:active(project),recent,...activity(project)};
  }
  function run(project,source,op,input={}){
    const owner=participant(project,source);
    expire(project);
    if(op==='list'){
      fields(input,[]);
      change('INSERT OR IGNORE INTO work_members VALUES(?,?)',project,owner);
      return list(project,owner);
    }
    if(op==='history'){
      fields(input,['id']);get(project,input.id);
      return {events:all('SELECT data FROM work_history WHERE project=? AND id=? ORDER BY rev',project,input.id).map(decode)};
    }
    if(op==='claim'||op==='review'){
      change('INSERT OR IGNORE INTO work_members VALUES(?,?)',project,owner);
      return take(project,owner,'codex',op,input);
    }
    if(op==='unshare'){
      fields(input,['id','rev']);
      const old=get(project,input.id);
      check(input.rev===old.rev,'work-stale');
      check(q("SELECT 1 FROM work_history WHERE project=? AND id=? AND json_extract(data,'$.owner')=?",project,input.id,owner),'work-owner');
      change('INSERT OR REPLACE INTO work_withdrawals VALUES(?,?,?,?)',project,old.id,owner,old.rev);
      return {ok:true,withdrawn:true,id:old.id,through:old.rev};
    }
    check(['update','handoff','accept','done','release'].includes(op),'invalid-work');
    fields(input,['id','rev',...(op==='handoff'?['to']:op==='accept'?[]:meta)]);
    const old=get(project,input.id);
    check(old.state==='active','work-closed');
    check(input.rev===old.rev,'work-stale');
    check(!old.job,'work-owner');
    if(op==='accept'){
      check(old.offer===owner,'work-offer');
      check(!active(project).some(r=>r.owner===owner&&conflicts(r,old)),'work-conflict');
      return save(project,old,{owner,share:false,offer:null,expires:now()+old.ttl*1000},op);
    }
    check(old.owner===owner,'work-owner');
    if(op==='handoff'){
      check(old.role==='primary','work-role');
      check(typeof input.to==='string'&&/^[0-9a-f]{16}$/.test(input.to)&&input.to!==owner&&
        q('SELECT 1 FROM work_members WHERE project=? AND member=?',project,input.to),'work-offer');
      return save(project,old,{offer:input.to},op);
    }
    // Sharing applies only to a deliberate update. A private amendment must
    // never inherit permission to forward a previous public status.
    if(input.share===false)change('INSERT OR REPLACE INTO work_withdrawals VALUES(?,?,?,?)',project,old.id,owner,old.rev);
    const done=op!=='update';
    const patch={...details(input),share:input.share===true};
    for(const key of ['note','approach','evidence','result'])if(!(key in patch))patch[key]=null;
    return save(project,old,{...patch,...(done?{state:op==='done'?'done':'released',offer:null}:{expires:now()+old.ttl*1000})},op);
  }
  function advance(project,id,job,patch){
    const old=get(project,id);
    check(old.job===job&&old.agent==='antigravity','work-owner');
    if(old.state!=='active')return false;
    return save(project,old,patch,'receipt');
  }
  function assertLive(s,at=now()){
    const row=get(s.project,s.work);
    check(row.state==='active'&&row.expires>at&&row.job===s.id&&row.agent==='antigravity'&&
      row.owner===participant(s.project,s.target,'antigravity'),'work-closed');
    if(s.state==='staged')check(row.stage==='awaiting-review'&&row.expires===(s.reviewDeadline??s.deadline),'work-closed');
  }
  function transfer(project,source,peer,input,job,deadline){
    const {id,rev}=input.takeover;
    const old=get(project,id);
    check(old.rev===rev&&old.state==='active'&&old.expires>now(),'work-stale');
    check(old.owner===participant(project,source)&&!old.job,'work-owner');
    check(old.role==='primary'&&input.role==='primary'&&old.object===input.object&&
      JSON.stringify(old.touch)===JSON.stringify(input.touch)&&!old.offer&&!active(project).some(r=>r.owner===peer&&conflicts(old,r)),'work-conflict');
    return save(project,old,{owner:peer,agent:'antigravity',job,expires:deadline,stage:'investigating',
      share:true,approach:null,result:null,note:null,evidence:null},'delegate');
  }
  function feed(s,full){
    const project=s.project;
    const hidden=new Map(all('SELECT id,owner,rev FROM work_withdrawals WHERE project=?',project).map(r=>[r.id+r.owner,r.rev]));
    const visible=row=>row.job!==s.id&&row.share&&row.shareEpoch===s.epoch&&row.rev>(hidden.get(row.id+row.owner)||0);
    const rows=active(project).filter(row=>visible(row)&&row.expires>now());
    rows.sort((a,b)=>Number(conflicts(s,b))-Number(conflicts(s,a))||b.updated-a.updated);
    const roster=[],attempts=[];
    let remaining=full?5700:4000;
    const put=(where,item)=>{
      const n=JSON.stringify(item).length+1;
      if(n>remaining)return false;
      remaining-=n;where.push(item);return true;
    };
    let limited=false;
    for(const r of rows){
      if(full&&!conflicts(s,r))continue;
      if(!put(roster,{owner:r.owner,agent:r.agent,role:r.role,object:r.object,touch:r.touch,stage:r.stage})){limited=true;break;}
    }
    if(full){
      const candidates=all("SELECT data FROM work_history WHERE project=? AND json_extract(data,'$.shareEpoch')=? "+
        "AND json_extract(data,'$.share')=1 AND json_extract(data,'$.action') IN ('claim','review','update','done','release') "+
        "ORDER BY rowid DESC",project,s.epoch).map(decode);
      for(const r of candidates){
        if(!visible(r)||!conflicts(s,r)||!(r.note||r.approach||r.evidence||r.result))continue;
        if(!put(attempts,{object:r.object,owner:r.owner,agent:r.agent,stage:r.stage,at:r.updated,note:r.note,approach:r.approach,
          result:r.result,evidence:r.evidence})){limited=true;break;}
      }
    }
    const peers=activity(project,s.id,s.since);
    // Forward coarse activity only. No DS conversation, prompt, result or
    // private destination is queried. Merged status counts keep the frame small.
    const counts={};
    for(const a of peers.activity){
      if(!/^[a-z-]{1,24}$/.test(a.stage))continue;
      const key=[a.agent,a.role,a.stage].join('.');
      counts[key]=(counts[key]||0)+1;
    }
    return {roster,attempts,limited,activity:counts,partnerMetadata:peers.partnerMetadata};
  }
  return {run,take,list,expire,get,advance,assertLive,transfer,feed};
}
module.exports={schema,ledger,participant,fields,label,safeNote,privateRecord,conflicts};
