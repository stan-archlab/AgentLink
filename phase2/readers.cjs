'use strict';
const path=require('node:path');
const {spawn}=require('node:child_process');
const {createInterface}=require('node:readline');
const {query,officialReader,parseCodex}=require('./quota.cjs');
const policy=require('./routing.cjs').policy;
function originInfo(id,thread){
  if(!thread||thread.id!==id)return;
  try{policy.route(thread);}catch(e){
    if(e.code===policy.code)return {id,restricted:true};
    throw e;
  }
  if(thread.reasoningEffort==='persistent'&&Array.isArray(thread.turns)&&!thread.turns.length)
    return {id,cwd:thread.cwd,reasoningEffort:'persistent',turns:[]};
}
// One temporary stdio app-server per sample. Read only the originating
// threads' metadata alongside usage. No resume, turns, prompts or changes.
async function readCodex(config,sources=[],includeUsage=true,getProxy){
  const keys=[...new Set(sources.filter(require('./routing.cjs').uuid))];
  const origins=new Map();
  const keep=/^(SystemRoot|WINDIR|TEMP|TMP|Path|PATHEXT|ComSpec|USERPROFILE|USERNAME|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|PROGRAMDATA|PROGRAMFILES|PROGRAMFILES\(X86\)|SystemDrive|OS|PROCESSOR_ARCHITECTURE|HTTPS?_PROXY|NO_PROXY|ALL_PROXY)$/i;
  const mac=process.platform==='darwin';
  const env=mac?require('./mac.cjs').cleanEnv():Object.fromEntries(Object.entries(process.env).filter(([k])=>keep.test(k)));
  if(typeof config.exe!=='string'||!path.isAbsolute(config.exe)||(mac?path.basename(config.exe)!=='codex':path.basename(config.exe).toLowerCase()!=='codex.exe'))return null;
  // The opt-in applies only to this child. System route selection can
  // otherwise take precedence over HTTPS_PROXY for a standalone app-server.
  const args=['app-server'];
  try{
    const port=getProxy===undefined?null:getProxy();
    if(port!==null){
      if(!Number.isInteger(port)||port<1||port>65535)throw Error('invalid-proxy-port');
      for(const key of Object.keys(env))if(/^(?:HTTPS?|ALL|NO)_PROXY$/i.test(key))delete env[key];
      env.NO_PROXY='localhost,127.0.0.1,::1';
      env.HTTPS_PROXY='http://127.0.0.1:'+port;
      args.push('--disable','respect_system_proxy');
    }
  }catch{return {codex:null,origins,issue:'codex-proxy-invalid'};}
  args.push('--listen','stdio://');
  let executable;
  try{executable=require('./executables.cjs').codexExecutable(config.exe);}
  catch(e){return {codex:null,origins,issue:e.message==='codex-store-unverified'?e.message:'codex-unavailable'};}
  return new Promise(resolve=>{
    const p=spawn(executable,args,{cwd:config.project,windowsHide:true,env,stdio:['pipe','pipe','ignore']});
    const rl=createInterface({input:p.stdout});
    let quota,awaiting=Number(includeUsage)+keys.length;
    let initialized=false,usageIssue;
    const t=setTimeout(()=>finish(initialized?'codex-usage-timeout':'codex-init-timeout'),17000);
    let done=false;
    function finish(issue){
      if(done)return;
      done=true;clearTimeout(t);rl.close();p.stdin.end();
      if(p.exitCode===null)setTimeout(()=>{if(p.exitCode===null&&!p.killed)p.kill();},1800).unref();
      resolve({codex:quota??null,origins,issue:quota?undefined:usageIssue||issue||'codex-unavailable'});
    }
    const emit=o=>p.stdin.write(JSON.stringify(o)+'\n');
    p.once('error',e=>finish(e.code==='ENOENT'?'codex-missing':'codex-unavailable'));p.once('close',()=>finish(null));p.stdin.on('error',()=>finish(null));
    rl.on('line',s=>{
      if(done||s.length>524288)return;
      try{
        const data=JSON.parse(s);
        if(!Number.isInteger(data.id))return;
        if(data.id===1&&data.result){
          initialized=true;
          emit({method:'initialized',params:{}});
          if(includeUsage)emit({id:2,method:'account/rateLimits/read'});
          keys.forEach((threadId,i)=>emit({id:i+3,method:'thread/read',params:{threadId,includeTurns:false}}));
        }else if(data.id===1)finish();
        else if(data.id>=2&&data.id<3+keys.length){
          if(data.id===2){
            quota=data.result?parseCodex(data.result):null;
            if(!quota)usageIssue=/error sending request/i.test(String(data.error?.message||''))?'codex-network-error':'codex-unavailable';
          }
          else{
            const id=keys[data.id-3],v=originInfo(id,data.result?.thread);
            if(v)origins.set(id,v);
          }
          if(--awaiting===0)finish();
        }
      }catch{finish(null);}
    });
    emit({id:1,method:'initialize',params:{clientInfo:{name:'agentlink_usage',title:'AgentLink usage',version:'4.5.4'}}});
  }).catch(()=>null);
}
function readers(config){
  const source=officialReader(config.project);
  return async(sources=[],getProxy)=>{
    const issues={},start=performance.now();
    let googleDurationMs;
    const usage=query(source,x=>{issues.google=x;}).finally(()=>{googleDurationMs=Math.round(performance.now()-start);});
    const [google,data]=await Promise.all([usage,readCodex(config,sources,true,getProxy)]);
    if(data?.issue)issues.codex=data.issue;
    return {google,googleDurationMs,codex:data?.codex??null,origins:data?.origins,issues};
  };
}
async function assertSource(config,source,onUsage,getProxy){
  if(!require('./routing.cjs').uuid(source))return;
  const data=await readCodex(config,[source],!!onUsage,getProxy);
  onUsage?.(data?.codex??null,data?.issue);
  const v=data?.origins?.get(source);
  if(!v||v.id!==source)return;
  if(v.restricted)throw Object.assign(Error(policy.code),{code:policy.code});
  return v;
}
async function persistent(config,source,folder,onUsage,getProxy){
  const v=await assertSource(config,source,onUsage,getProxy);
  if(!v)return false;
  const {area}=require('./store.cjs');
  return area(v.cwd).key===area(folder).key;
}
module.exports={readCodex,readers,persistent,originInfo,assertSource};
