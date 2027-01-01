'use strict';
// A single, synchronous text consultation on the already verified Google CLI
// binding. Never start an Electron window or toggle the user's Sidecar.
const {check}=require('./routing.cjs');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
function enabled(){
  try{
    const file=path.join(os.homedir(),'.gemini','config','config.json');
    const st=fs.lstatSync(file);
    if(!st.isFile()||st.size>4194304)return false;
    const row=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')).sidecars?.agentlink;
    return row?.enabled===true&&typeof row.projectId==='string'&&!!row.projectId;
  }catch{return false;}
}
function resources(config,allowed){
  return {enabled,allowed,quota:require('./readers.cjs').readers(config),cli:require('./ag-cli.cjs').transport(config),
    alert:require('./alert.cjs').desktop};
}
async function fallback(s,source,key,input,prior,t){
  const status=s.status(source);
  check(!status.online,'receiver-online');
  check(status.threadKey===key,'thread-approval-required');
  check(status.binding==='bound'&&status.routePlace==='cli','desktop-required');
  if(prior)check(!s.read(source,prior).autoReason,'receiver-required');
  const allowed=()=>t.allowed()&&t.enabled();
  check(t.enabled(),'receiver-disabled');
  check(t.allowed(),'wake-required');
  function meter(v){
    const notices=s.meter.record(v);
    if(notices.desktop&&(notices.alerts.length||notices.planChange)){
      try{t.alert?.(notices);}catch{}
    }
  }
  const sample=await t.quota([source],s.meter.codexProxy);
  meter(sample);
  check(allowed(),'wake-required');
  const {job,id}=s.direct(source,key,input,prior,sample.origins?.get(source));
  if(job){
    await require('./worker.cjs').dispatchCli(s,t,job,allowed);
    if(s.read(source,id).postState==='waiting'){
      const after=await t.quota([],s.meter.codexProxy).catch(()=>null)||{};
      meter(after);s.saveAfter(id,after);
    }
  }
  return {...s.read(source,id),transport:'silent-cli'};
}
module.exports={fallback,resources,enabled};
