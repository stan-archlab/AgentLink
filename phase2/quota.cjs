'use strict';
const fs=require('node:fs'), path=require('node:path'), {createHash}=require('node:crypto');
const {execFile}=require('node:child_process');
const windows=['5h','weekly'], groups=['gemini','3p'];
// Only subscription windows with a known denominator participate. An
// absolute wallet balance is never a percentage of a subscription.
const pausePct=2,sampleTtl=90000;
const defaultPolicy=Object.freeze({
  group:'gemini',notice5h:10,noticeWeek:10,warn5h:5,warnWeek:5,critical5h:2,criticalWeek:2,
  codexNoticePct:null,codexBelowPct:null,googleReservePct:20,
  lowAction:'ask',criticalAction:'codex',codex5h:'auto',codexWeekly:true,desktopAlert:true,xMonitor:false,pollSeconds:45,maxRounds:null,autoDelegate:false,timeoutMinutes:10,budgetPct:0
});
function policy(overrides={}){
  const invalid=()=>{throw Object.assign(Error('invalid-policy'),{code:'invalid-policy'});};
  if(!overrides||Array.isArray(overrides)||typeof overrides!=='object')invalid();
  if(Object.keys(overrides).some(k=>!Object.hasOwn(defaultPolicy,k)))invalid();
  const p={...defaultPolicy,...overrides};
  if(!groups.includes(p.group)||!['ask','codex'].includes(p.lowAction)||!['ask','codex'].includes(p.criticalAction))invalid();
  for(const k of ['notice5h','noticeWeek','warn5h','warnWeek','critical5h','criticalWeek','budgetPct','googleReservePct']){
    if(!Number.isFinite(p[k])||p[k]<0||p[k]>100)invalid();
  }
  if(p.critical5h>p.warn5h||p.criticalWeek>p.warnWeek||p.warn5h>p.notice5h||p.warnWeek>p.noticeWeek)invalid();
  if(p.codexNoticePct!==null&&(!Number.isFinite(p.codexNoticePct)||p.codexNoticePct<Math.max(p.warn5h,p.warnWeek)||p.codexNoticePct>100))invalid();
  if(p.codexBelowPct!==null&&(!Number.isFinite(p.codexBelowPct)||p.codexBelowPct<=0||p.codexBelowPct>100))invalid();
  if(!['auto',true,false].includes(p.codex5h)||typeof p.codexWeekly!=='boolean'||typeof p.desktopAlert!=='boolean'||typeof p.xMonitor!=='boolean')invalid();
  if(!Number.isInteger(p.pollSeconds)||p.pollSeconds<30||p.pollSeconds>300)invalid();
  if((p.maxRounds!==null&&(!Number.isSafeInteger(p.maxRounds)||p.maxRounds<1))||typeof p.autoDelegate!=='boolean'||
     !Number.isInteger(p.timeoutMinutes)||p.timeoutMinutes<1||p.timeoutMinutes>120)invalid();
  return p;
}
function failedPart(x){
  return x?.is_error===true||x?.success===false||x?.ok===false||!!x?.error||!!serviceIssue(x);
}
function parse(raw,at=Date.now()){
  if(raw?.command?.name!=='usage'||raw.num_turns!==0||!Array.isArray(raw.command.data?.groups))return null;
  // Explicit failure takes precedence over any stale buckets in the envelope.
  if([raw,raw.command,raw.command.data].some(failedPart))return null;
  const r={at,gemini:{},'3p':{}};
  const seen=new Set();
  for(const g of raw.command.data.groups){
    if(!Array.isArray(g?.buckets))continue;
    const failedGroup=failedPart(g);
    for(const b of g.buckets){
      const group=groups.find(key=>b?.id===key+'-'+b?.window);
      if(!group||!windows.includes(b.window))continue;
      if(seen.has(b.id))return null;
      seen.add(b.id);
      // Preserve independent windows so a real low reading can still pause.
      if(failedGroup||failedPart(b))continue;
      const f=b.remaining_fraction;
      if(!Number.isFinite(f)||f<0||f>1)continue;
      const reset=b.reset_time==null?null:Date.parse(b.reset_time);
      if(reset!==null&&!Number.isFinite(reset))continue;
      r[group][b.window]={fraction:f,reset};
    }
  }
  return seen.size?r:null;
}
// Never forward exception text, request URLs, CLI output or arbitrary codes.
const googleIssues=new Set(['timeout','cli-timeout','request-timeout','network-eof','network-error',
  'service-unavailable','auth-required','access-denied','rate-limited','cli-missing','cli-unverified',
  'cli-permission','cli-failed','empty-response','invalid-response']);
const googleIssue=value=>googleIssues.has(value)?value:'unknown';
function processIssue(e){
  if(e?.killed&&e.signal==='SIGTERM'&&e.code==null)return 'cli-timeout';
  if(e?.code==='ETIMEDOUT')return 'timeout';
  if(e?.code==='ENOENT')return 'cli-missing';
  if(e?.code==='EACCES'||e?.code==='EPERM')return 'cli-permission';
  if(e?.message==='invalid-cli')return 'cli-unverified';
}
function serviceIssue(value){
  let fallback;
  for(const raw of [value?.status,value?.code]){
    if(typeof raw!=='number'&&typeof raw!=='string')continue;
    const token=String(raw).trim().toUpperCase();
    const http=token.match(/^(?:HTTP(?:\/\d+(?:\.\d+)?)?\s+)?([45]\d\d)(?:\s|$)/);
    const code=http?.[1]??token.replace(/[_ -]/g,'');
    if(code==='503'||code==='UNAVAILABLE'||code==='SERVICEUNAVAILABLE')return 'service-unavailable';
    if(code==='504'||code==='408'||code==='DEADLINEEXCEEDED')return 'request-timeout';
    if(code==='401'||code==='UNAUTHENTICATED')return 'auth-required';
    if(code==='403'||code==='PERMISSIONDENIED')return 'access-denied';
    if(code==='429'||code==='RESOURCEEXHAUSTED')return 'rate-limited';
    if(/^(?:[45]\d\d|[1-9]|1[0-6])$/.test(code)||['ERROR','FAIL','FAILED','FAILURE','CANCELLED','CANCELED','UNKNOWN','INVALIDARGUMENT',
      'NOTFOUND','ALREADYEXISTS','FAILEDPRECONDITION','ABORTED','OUTOFRANGE','UNIMPLEMENTED','INTERNAL','DATALOSS'].includes(code))
      fallback='invalid-response';
  }
  return fallback;
}
function requestIssue(value){
  const issue=serviceIssue(value);
  if(issue&&issue!=='invalid-response')return issue;
  const text=typeof value==='string'?value:value?.message;
  if(typeof text!=='string'||/telemetry|shutdown/i.test(text))return issue;
  const rpc=text.match(/\bcode\s*=\s*([a-z_]+)\b/i);
  const http=text.match(/\b(401 Unauthorized|403 Forbidden|408 Request Timeout|429 Too Many Requests|503 Service Unavailable|504 Gateway Timeout)\b/i);
  const status=serviceIssue({status:rpc?.[1],code:http?.[1].slice(0,3)});
  if(status)return status;
  if(/\b(?:(?:Post|Get|Put|Patch) "[^"\r\n]+"|proxyconnect tcp|read tcp [\da-f.:\[\]]{2,48}:\d{1,5}->[\da-f.:\[\]]{2,48}:\d{1,5}):\s*(?:unexpected\s+)?EOF\s*$/i.test(text))return 'network-eof';
  if(/\b(?:context deadline exceeded|DEADLINE_EXCEEDED|i\/o timeout|request timed out|TLS handshake timeout)\b/i.test(text))return 'request-timeout';
  if(/\b(?:connection (?:refused|reset|aborted|was forcibly closed)|actively refused it|no such host|network is unreachable|ECONNRESET|ENOTFOUND)\b/i.test(text))return 'network-error';
  return issue;
}
function usageResult(out,err,stderr=''){
  const fail=issue=>({sample:null,issue});
  const local=processIssue(err);
  if(local)return fail(local);
  let raw,sample;
  try{raw=JSON.parse(out);if(!err)sample=parse(raw);}catch{}
  if(sample)return {sample};
  let fallback;
  for(const section of [raw,raw?.command,raw?.command?.data]){
    for(const value of [section?.error,section]){
      const explicit=requestIssue(value);
      if(explicit==='invalid-response')fallback=explicit;
      else if(explicit)return fail(explicit);
    }
  }
  // Only failures of this usage request are evidence. A CLI run can also
  // log unrelated plugin, updater and telemetry errors, even on success.
  for(const channel of [stderr,raw===undefined?out:null]){
    if(typeof channel!=='string')continue;
    for(const line of channel.split(/\r?\n/).reverse()){
      if(!/\b(?:loadCodeAssist(?:Response)?|retrieveUserQuota(?:Summary)?|fetchAvailableModels|failed to (?:get|fetch) quota)\b/i.test(line))continue;
      const reason=requestIssue(line);
      if(reason)return fail(reason);
    }
  }
  return fail(fallback||(err?'cli-failed':typeof out==='string'&&out.trim()?'invalid-response':'empty-response'));
}
async function query(read,onIssue){
  let out;
  try{out=await read();}catch(e){
    const issue=processIssue(e)||googleIssue(e?.issue);
    if(issue!=='unknown')onIssue?.(issue);
    return null;
  }
  const {sample,issue}=usageResult(out);
  if(issue)onIssue?.(issue);
  return sample;
}
const digest='23a63ac81eac53b55b62f41638b684a38c80a961a875999e71a14279e6e338582264a270c1fa09871006522839c3af8dd1e22a980f14e6e6728c90fced14bb2c';
function cliExecutable(project,home){
  const mac=process.platform==='darwin'?require('./mac.cjs'):null;
  const file=mac?mac.cliPath(project,home):path.join(project,'work','agentlink-tools','agy.exe');
  let fingerprint='';
  return async()=>{
    const st=fs.lstatSync(file);
    const pin=mac?mac.trustedCli[st.size]:st.size===335365632?digest:null;
    if(!st.isFile()||st.nlink!==1||!pin||(mac&&!mac.executable(file)))throw Error('invalid-cli');
    const mark=[st.dev,st.ino,st.size,st.mtimeMs,st.ctimeMs].join('-');
    if(mark!==fingerprint){
      const hash=createHash('sha512');
      for await(const bytes of fs.createReadStream(file))hash.update(bytes);
      if(hash.digest(mac?'base64':'hex')!==pin)throw Error('invalid-cli');
      fingerprint=mark;
    }
    if(mac)return {exe:file,env:mac.cleanEnv()};
    // Only the pinned Google binary receives its normal Windows profile.
    // Ignore model keys, parent agent identity and the Sidecar's credentials.
    const keep=/^(SystemRoot|WINDIR|TEMP|TMP|Path|PATHEXT|ComSpec|USERPROFILE|USERNAME|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|PROGRAMDATA|PROGRAMFILES|PROGRAMFILES\(X86\)|SystemDrive|OS|PROCESSOR_ARCHITECTURE|HTTPS?_PROXY|NO_PROXY|ALL_PROXY)$/i;
    const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>keep.test(k)));
    return {exe:file,env};
  };
}
function officialReader(project){
  const verified=cliExecutable(project);
  return async()=>{
    const {exe:file,env}=await verified();
    // Only this child process's output. Never read other CLI runs or keep a log.
    const {err,out,stderr}=await new Promise(resolve=>{
      const child=execFile(file,['usage','--json'],{env,cwd:path.dirname(file),shell:false,windowsHide:true,
        timeout:22000,maxBuffer:524288,encoding:'utf8'},(err,out,stderr)=>resolve({err,out,stderr}));
      child.stdin?.on('error',()=>{});child.stdin?.end();
    });
    if(err||stderr){
      const {issue}=usageResult(out,err,stderr);
      if(issue)throw Object.assign(Error('quota-unavailable'),{issue});
    }
    return out;
  };
}
function freshBucket(sample,b,now){
  return b&&Number.isFinite(sample?.at)&&sample.at<=now&&now-sample.at<=sampleTtl&&
    (b.reset==null||Number.isFinite(b.reset)&&b.reset>now)&&
    Number.isFinite(b.fraction)&&b.fraction>=0&&b.fraction<=1;
}
function assess(sample,p=defaultPolicy,now=Date.now(),enabled=windows){
  const view={group:p.group,checked:sample?.at??null,level:'normal',action:'allow',windows:{},pausedWindows:{}};
  const levels=['normal','notice','low','critical','empty'];
  view.missing=[];
  for(const w of windows){
    const b=sample?.[p.group]?.[w];
    const k=w==='5h'?'5h':'Week';
    if(!freshBucket(sample,b,now)){
      view.windows[w]={pct:null,reset:null,seconds:null,level:'unknown'};if(enabled.includes(w))view.missing.push(w);continue;
    }
    const pct=b.fraction*100;
    const paused=b.fraction<=pausePct/100;
    const level=pct===0?'empty':paused||b.fraction<=p['critical'+k]/100?'critical':pct<=p['warn'+k]+0.00001?'low':pct<=p['notice'+k]+0.00001?'notice':'normal';
    const rounded=Math.round(pct*100)/100;
    view.windows[w]={pct:rounded===pausePct&&!paused?pct:rounded,reset:b.reset??null,seconds:b.reset==null?null:Math.ceil((b.reset-now)/1000),level};
    if(paused)view.pausedWindows[w]={at:sample.at,pct:view.windows[w].pct,reset:b.reset??null};
    if((paused||enabled.includes(w))&&levels.indexOf(level)>levels.indexOf(view.level))view.level=level;
  }
  if(view.missing.length&&view.level==='normal')view.level='unknown';
  view.paused=Object.keys(view.pausedWindows).length>0;
  view.limits=windows.filter(w=>(enabled.includes(w)||view.pausedWindows[w])&&view.windows[w].level===view.level&&view.level!=='normal');
  view.action={notice:'allow',empty:'block',critical:p.criticalAction,low:p.lowAction,normal:'allow',unknown:'check'}[view.level];
  if(view.missing.length&&view.action==='allow')view.action='check';
  if(view.paused)view.action='block';
  return view;
}
// These are account-level changes during a consultation, not per-call billing.
function delta(before,after,group){
  const d={};
  if(!before||!after||after.at<before.at)return null;
  for(const w of windows){
    const a=before[group]?.[w],b=after[group]?.[w];
    if(!a||!b||!a.reset||a.reset!==b.reset||after.at>=a.reset||a.fraction<b.fraction)return null;
    d[w]=a.fraction-b.fraction;
  }
  return d;
}
function estimate(items,current,p,kind,now=Date.now()){
  if(!current)return null;
  const view=assess(current,p,now);
  if(view.paused||view.missing.length)return null;
  const costs=items.filter(x=>x.kind===kind&&x.after?.at<=current.at&&current.at-x.after.at<7*86400000)
    .map(x=>delta(x.before,x.after,p.group))
    .filter(d=>d&&windows.every(w=>d[w]>0)).slice(0,20);
  if(costs.length<3)return null;
  const counts=costs.map(d=>Math.floor(Math.min(...windows.map(w=>current[p.group][w].fraction/d[w]))+1e-7));
  return {kind,samples:counts.length,min:Math.min(...counts),max:Math.max(...counts),basis:'account-window-observation'};
}
function parseCodex(raw,at=Date.now()){
  const all=raw?.rateLimitsByLimitId;
  const data=all&&Object.keys(all).length?all.codex:raw?.rateLimits;
  if(!data)return null;
  const plan=typeof data.planType==='string'&&/^[a-zA-Z0-9_-]{1,32}$/.test(data.planType)?data.planType.toLowerCase():null;
  const r={at,plan,codex:{}};
  for(const b of [data.primary,data.secondary]){
    const key=({300:'5h',10080:'weekly'})[b?.windowDurationMins];
    if(!key||!windows.includes(key)||!Number.isFinite(b.usedPercent)||b.usedPercent<0||b.usedPercent>100)continue;
    const reset=b.resetsAt==null?null:b.resetsAt*1000;
    if(reset!==null&&!Number.isFinite(reset))continue;
    r.codex[key]={fraction:(100-b.usedPercent)/100,reset};
  }
  return r;
}
function codexView(sample,p=defaultPolicy,now=Date.now(),lastPlan=null){
  const plan=sample?.plan||'unknown';
  const rulePlan=plan==='unknown'?lastPlan:plan;
  const isPro=/^pro(?:max|lite|plus|[-_].*)?$/.test(rulePlan||'');
  const five=p.codex5h==='auto'?!isPro:p.codex5h;
  const enabled=windows.filter(w=>w==='5h'?five:p.codexWeekly);
  const v=assess(sample,{...p,group:'codex',notice5h:p.codexNoticePct??p.notice5h,
    noticeWeek:p.codexNoticePct??p.noticeWeek},now,enabled);
  return {...v,plan,rulePlan,enabled,action:v.paused?'block':'inform'};
}
module.exports={cliExecutable,parseCodex,codexView,defaultPolicy,policy,parse,query,officialReader,assess,estimate,delta,pausePct,sampleTtl,usageResult,googleIssue};
