'use strict';
// This advisory input has no authority over a quota, dispatch or billing.
// Only a fixed, public read; account, project and conversation data never leave.
const https=require('node:https');
const endpoint='https://tibo.cc/api/v1/status';
const provider='https://codex-resets.com';
const prefix='https://x.com/thsottiaux/status/';
const minute=60000,hour=60*minute,day=24*hour;
const local=t=>new Date(t).toLocaleString('zh-CN',{hour12:false});
function request(get=https.get,timeout=5500){
  return new Promise(resolve=>{
    let req,done=false;
    const finish=value=>{
      if(done)return;
      done=true;clearTimeout(timer);resolve(value);
      if(value===null)req?.destroy();
    };
    const timer=setTimeout(()=>finish(null),timeout);
    try{
      req=get(endpoint,{agent:false,method:'GET',headers:{Accept:'application/json','User-Agent':'AgentLink/4.2'}},res=>{
        res.on('error',()=>finish(null));res.on('aborted',()=>finish(null));
        if(res.statusCode!==200||!/^application\/json(?:\s*;|$)/i.test(res.headers['content-type']||''))return finish(null);
        let size=0;const chunks=[];
        res.on('data',b=>{
          if(done)return;
          size+=b.length;if(size>262144)return finish(null);chunks.push(b);
        });
        res.on('end',()=>{try{finish(JSON.parse(Buffer.concat(chunks).toString('utf8')));}catch{finish(null);}});
      });
      req.once('error',()=>finish(null));
    }catch{finish(null);}
  });
}
const iso=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/.test(s)?Date.parse(s):NaN;
// If the post names a Pacific day and time, independently verify that the
// archive's UTC conversion means that exact time. Never anchor it to "now".
function corroborate(text,posted,by){
  if(typeof text!=='string'||text.length>4096||!/\breset(?:s|ting)?\b/i.test(text)||
    /\b(?:banked|credits?|cancelled|canceled|no reset|not resetting|delayed|postponed|rumor|maybe)\b/i.test(text))return false;
  const matches=[...text.matchAll(/\b(today|tomorrow)\s+(?:(?:by|before|at|around)\s+)?(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*(am|pm)\s+(PST|PDT|PT)\b/ig)];
  if(!matches.length)return 'archive';
  for(const [,when,h,m,ampm,zone] of matches){
    const offset=zone.toLowerCase()==='pst'?8:zone.toLowerCase()==='pdt'?7:null;
    const localWall=t=>offset!==null?t-offset*hour:Date.parse(new Intl.DateTimeFormat('sv-SE',
      {timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(t).replace(' ','T')+'Z');
    const date=Math.floor(localWall(posted)/day)+(when.toLowerCase()==='tomorrow'?1:0);
    const expected=date*day+(Number(h)%12+(ampm.toLowerCase()==='pm'?12:0))*hour+Number(m||0)*minute;
    if(localWall(by)===expected)return 'post';
  }
  return false;
}
function parse(raw,now){
  if(!raw||raw.source_url!==provider||raw.stale!==false||!raw.data||!Object.hasOwn(raw.data,'scheduled_reset'))return null;
  const fetched=iso(raw.fetched_at);
  if(!Number.isFinite(fetched)||fetched>now+minute||now-fetched>30*minute)return null;
  const r=raw.data.scheduled_reset;
  if(r===null)return {fetched,item:null};
  if(r?.status!=='scheduled'||r.reset_type!=='regular'||typeof r.id!=='string'||!/^\d{18,20}$/.test(r.id)||
    r.source?.type!=='x_post'||r.source.author!=='thsottiaux'||r.source.url!==prefix+r.id)return null;
  const posted=iso(r.announced_at),by=iso(r.scheduled_for);
  const idTime=Number((BigInt(r.id)>>22n)+1288834974657n);
  if(!Number.isFinite(posted)||!Number.isFinite(by)||Math.abs(posted-idTime)>1000||posted>fetched+minute||
     by<=posted||by>posted+14*day)return null;
  const basis=corroborate(r.text,posted,by);
  if(!basis)return null;
  return {fetched,item:{id:r.id,posted,by,basis}};
}
function view(cache,enabled,at){
  if(!enabled)return {state:'disabled'};
  const c=cache||{},fresh=!!c.good&&c.fetched<=at+minute&&at-c.fetched<=30*minute;
  const common={fresh,attempt:c.attempt||null,checked:c.fetched||null,provider,feed:endpoint};
  const e=c.event;
  if(!e)return {...common,state:fresh?'none':'unavailable'};
  const info={...common,post:prefix+e.id,by:e.by,posted:e.posted,basis:e.basis,resetLocal:local(e.by)};
  if(e.observed&&at-e.observed.at<=day)return {...info,state:'observed',...e.observed};
  if(at>e.by+day)return {...common,state:fresh?'none':'unavailable'};
  return {...info,state:at>=e.by?'awaiting':e.withdrawn?'unlisted':fresh?'scheduled':'cached'};
}
function due(cache,enabled,at){
  if(!enabled)return false;
  return !cache?.attempt||at<cache.attempt||at-cache.attempt>=10*minute||
    (cache.event?.by<=at&&cache.attempt<cache.event.by&&at-cache.attempt>=minute);
}
function update(prev,raw,codex,at){
  let c=prev||{},notify=false;
  if(raw!==undefined){
    let sample;try{sample=parse(raw,at);}catch{}
    c={...c,attempt:at,good:false};
    if(sample&&(!c.fetched||sample.fetched>=c.fetched)){
      c.good=true;c.fetched=sample.fetched;
      const e=sample.item;
      if(e&&(!c.event||e.posted>=c.event.posted)){
        if(e.id!==c.event?.id||e.by!==c.event?.by){
          c.event=e;notify=e.by>at;
        }else c.event.withdrawn=false;
      }else if(!e&&c.event&&at<c.event.by)c.event.withdrawn=true;
    }
  }
  const e=c.event,b=codex?.codex?.weekly;
  if(e&&!e.observed&&at<=e.by+day&&b&&Number.isFinite(b.fraction)&&b.fraction>=0&&b.fraction<=1&&
      typeof codex.plan==='string'&&codex.plan!=='unknown'&&Number.isFinite(codex.at)&&codex.at>=e.posted&&
      codex.at<=at&&at-codex.at<=2*minute&&Number.isFinite(b.reset)&&b.reset>at){
    const prev=e.baseline;
    const v={plan:codex.plan,at:codex.at,pct:Math.round(b.fraction*10000)/100,reset:b.reset};
    if(prev&&prev.plan===v.plan&&v.at>prev.at&&v.at<prev.reset&&v.pct>prev.pct&&Math.abs(v.reset-prev.reset)>minute){
      e.observed={from:prev.pct,to:v.pct,at:v.at};notify=true;
    }
    if(!prev||v.at>=prev.at)e.baseline=v;
  }
  const event=notify?view(c,true,at):null;
  return {cache:c,event};
}
module.exports={request,parse,due,view,update};
