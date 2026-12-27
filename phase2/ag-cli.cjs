'use strict';
// Existing, user-approved local CLI conversation only. No model key, inherited
// agent identity or Sidecar credentials; no fallback to continue/new-project.
const {spawn}=require('node:child_process'),{createInterface}=require('node:readline');
const {check,uuid}=require('./routing.cjs');
const {checkProject,same}=require('./project.cjs');
const {cliExecutable}=require('./quota.cjs');
const policy=require('./routing.cjs').policy;
const error=code=>Object.assign(Error(code),{code});
function flags(j){
  check(uuid(j.target)&&uuid(j.nativeId)&&j.target!==j.nativeId,'invalid-target');
  return ['--no-server','--sandbox','--disable-slash-commands','--project='+j.nativeId,'--conversation='+j.target,
    '--input-format','stream-json','--output-format','stream-json','--print-timeout','180s'];
}
function sameCommand(actual,expected){
  if(typeof actual!=='string'||typeof expected!=='string'||/[\r\n\0]/.test(actual))return false;
  if(actual.trim()===expected)return true;
  const m=/^& '(\.\\(?:work\\)?proof-[0-9a-f]{16}-[0-9a-f]{24}\\run\.cmd)'$/.exec(expected);
  if(!m)return false;
  const rel=m[1];
  return [rel,'& '+rel,"& '"+rel+"'",'& "'+rel+'"'].includes(actual.trim().replaceAll('/','\\'));
}
function exchange(child,j,text,begin,alive,verify){
  return new Promise((resolve,reject)=>{
    const rl=createInterface({input:child.stdout,crlfDelay:Infinity});
    const trace=j.trace||{};
    trace.steps=[];
    let total=0,opened=false,settled=false,answer=null;
    let commandIndex=null,ran=false,reportedExit=null,terminalResult=null;
    const test=j.action==='test',expected=text.split('\n').find(l=>l.startsWith('& ')||l.startsWith('/bin/sh '));
    const delivery=j.action==='deliver',reason=tag=>delivery?tag:'cli-failed';
    const passive=new Set(['user_input','agent_response','checkpoint','system_message','system_notification','planner_response','thinking','conversation_summary','task_boundary','finish','ephemeral_message','model_response','tool_call_proposal','status_update']);
    const timeout=setTimeout(()=>fail('cli-timeout'),Math.max(1,Math.min(j.deadline-Date.now(),205000)));
    const pulse=setInterval(()=>{try{if(!alive())fail('test-stopped');}catch{fail('cli-failed');}},400);
    function finish(err){
      if(settled)return;
      settled=true;clearTimeout(timeout);clearInterval(pulse);rl.close();
      if(err){
        try{child.stdin.end();if(!child.killed&&child.exitCode==null)child.kill();}catch{}
        reject(err);
      }else resolve({body:answer,ran});
    }
    function fail(code){finish(error(code));}
    child.once('error',()=>fail('cli-unavailable'));
    child.stdin.on('error',()=>fail(reason('cli-stream')));
    rl.on('error',()=>fail(reason('cli-stream')));
    child.stdout.on('error',()=>fail(reason('cli-stream')));
    child.stdout.on('data',b=>{total+=b.length;if(total>2097152)fail('cli-protocol');});
    child.once('close',code=>{
      if(settled)return;
      try{
        check(code===0,reason('cli-exit'));
        check(opened&&answer,reason('cli-missing-result'));
        check(alive(),'test-stopped');verify();finish();
      }catch(e){fail(e.code||'cli-failed');}
    });
    rl.on('line',line=>{
      if(settled||!line.trim())return;
      try{
        const event=JSON.parse(line);
        check(!answer&&event&&typeof event==='object','cli-protocol');
        policy.route(event);
        if(!opened){
          check(event.event==='init'&&event.conversation_id===j.target,'wrong-thread');
          const a=event.init;
          check(a?.permission_mode==='request-review','cli-permission');
          check(typeof a.cwd==='string'&&require('node:path').isAbsolute(a.cwd)&&same(a.cwd,j.project),'project-mismatch');
          if(a.project_id!=null)check(a.project_id===j.nativeId,'project-mismatch');
          verify();trace.init=true;
          check(alive()&&begin(),'test-stopped');
          opened=true;
          child.stdin.end(JSON.stringify({event:'user',message:{content:text}})+'\n');
          return;
        }
        if(event.event==='step_update'){
          const s=event.step_update;
          check(s?.conversation_id===j.target,'wrong-thread');
          const kind=String(s.step_type).toLowerCase();
          const label=/^[a-z_]{1,40}$/.test(kind)?kind:'other';
          const state=/^[A-Z_]{1,24}$/.test(s.state)?s.state:'other';
          const stamp=label+':'+state;
          if(trace.steps.length<25&&trace.steps.at(-1)!==stamp)trace.steps.push(stamp);
          if(kind==='tool'||kind==='run_command'){
            const wrapped=kind==='tool',info=s.tool_info;
            if(wrapped){
              trace.commandTool=s.tool_name==='run_command'&&(!info?.name||info.name==='run_command');
              check(trace.commandTool&&info&&typeof info==='object','cli-tool');
              if(info.error){
                const denied=/permission|denied|sandbox|approval|approv|unauthori|拒绝|权限/i.test(String(info.error.message||''));
                trace.toolFailure=denied?'permission':'error';
                fail(denied?'cli-permission':'cli-tool');return;
              }
              check(typeof info.parameters?.CommandLine==='string'&&typeof expected==='string','cli-tool');
              trace.commandMatched=sameCommand(info.parameters.CommandLine,expected);
              check(trace.commandMatched,'cli-command-mismatch');
              if(s.state==='DONE'&&typeof info.output==='string'){
                const rows=info.output.split(/\r?\n/).map(l=>l.trim()).filter(l=>l.startsWith('RESULT '));
                check(rows.length<=1,'cli-protocol');
                if(rows.length)terminalResult=rows[0];
              }
            }
            check(test&&Number.isSafeInteger(s.step_index)&&s.step_index>=0&&!ran,'cli-tool');
            commandIndex??=s.step_index;
            check(commandIndex===s.step_index&&['ACTIVE','PENDING','RUNNING','DONE'].includes(s.state),'cli-tool');
            for(const item of [s,info,info?.parameters,s.run_command,s.input,s.arguments,s.tool_input,s.tool_call?.arguments].filter(Boolean)){
              for(const line of [item.command_line,item.command,item.CommandLine]){
                if(line!=null)check(sameCommand(line,expected),'cli-tool');
              }
              for(const cwd of [item.cwd,item.Cwd,item.working_directory]){
                if(cwd!=null&&cwd!=='')check(typeof cwd==='string'&&(cwd==='.'||require('node:path').isAbsolute(cwd)&&same(cwd,j.project)),'project-mismatch');
              }
              if(item.exit_code!=null)reportedExit=Number(item.exit_code);
              if(typeof item.stdout==='string'&&item.stdout.trim())terminalResult=item.stdout.trim();
              if(item.BypassSandbox||item.bypass_sandbox)check(false,'cli-permission');
            }
            ran=s.state==='DONE';trace.terminalDone=ran;
          }else if(!passive.has(kind)||s.tool_name||s.tool_info)fail(kind==='ask_permission'?'cli-permission':'cli-tool');
          return;
        }
        check(event.event==='result'&&event.result?.conversation_id===j.target,'wrong-thread');
        const r=event.result;
        check(r.status==='SUCCESS',reason('cli-result-error'));
        check(typeof r.response==='string'&&r.response.trim(),reason('cli-empty'));
        check(delivery?r.response.replaceAll('\r\n','\n').length<=require('./delivery.cjs').wireLimit:
          r.response.length<=3500,reason('cli-oversize'));
        check(!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(r.response),reason('cli-invalid-body'));
        answer=r.response.trim();trace.returned=true;
        if(test&&answer.startsWith('RESULT ')){
          trace.exitReported=reportedExit!==null;
          trace.stdoutReported=terminalResult!==null;
          if(reportedExit!==null)check(reportedExit===Number(answer.split(' ')[3]),'cli-protocol');
          if(terminalResult!==null)check(terminalResult===answer,'cli-protocol');
          if(j.task?.method==='project')check(trace.commandMatched===true,'cli-command-mismatch');
        }
      }catch(e){fail(e.code||'cli-protocol');}
    });
  });
}
function transport(config){
  const verified=cliExecutable(config.project);
  return async function cli(j,text,begin,alive){
    policy.host();
    check(j.channel==='cli'&&j.place==='cli'&&['test','ask','deliver'].includes(j.action)&&typeof text==='string'&&text.length<24000,'cli-protocol');
    let exe,env;
    try{({exe,env}=await verified());}catch{throw error('cli-unavailable');}
    const verify=()=>checkProject(j.project,j.nativeId,j.target);
    const {dir}=verify();
    check(alive(),'test-stopped');
    const child=spawn(exe,flags(j),{cwd:dir,env,windowsHide:true,shell:false,stdio:['pipe','pipe','ignore']});
    return exchange(child,j,text,begin,alive,verify);
  };
}
module.exports={flags,exchange,transport,sameCommand};
