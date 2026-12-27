'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {PassThrough}=require('node:stream');
const path=require('node:path');
const j={id:'1111111111111111',target:'11111111-1111-1111-1111-111111111111',nativeId:'22222222-2222-2222-2222-222222222222',project:process.cwd(),action:'test',deadline:Date.now()+300000};
function fixture(){
  const child=new EventEmitter();
  child.stdout=new PassThrough();child.stdin=new PassThrough();child.kill=()=>child.killed=true;
  let sent='',opened=0,alive=true;
  child.stdin.on('data',d=>sent+=d.toString());
  const push=e=>child.stdout.write(JSON.stringify(e)+'\n');
  const init=(over={})=>push({event:'init',conversation_id:j.target,init:{cwd:j.project,permission_mode:'request-review',tools:['run_command']},...over});
  const step=(step_type,index=1)=>push({event:'step_update',step_update:{conversation_id:j.target,step_type,step_index:index,state:'DONE'}});
  const result=(over={})=>push({event:'result',result:{status:'SUCCESS',conversation_id:j.target,response:'RESULT ...\n',...over}});
  const close=()=>{child.stdout.end();child.emit('close',0);};
  const turn=(job=j)=>require('./ag-cli.cjs').exchange(child,job,'one\nrequest',()=>{opened++;return alive;},()=>alive,()=>{});
  return {turn,init,step,result,close,child,sent:()=>sent,opened:()=>opened,cancel:()=>alive=false};
}
test('CLI 先验证 init，再发送单条 JSON，只接受原会话 RESULT 和一次终端事件',async()=>{
  const f=fixture(),done=f.turn();
  assert.equal(f.sent(),'');f.init();assert.equal(f.opened(),1);
  assert.deepEqual(JSON.parse(f.sent()),{event:'user',message:{content:'one\nrequest'}});
  f.step('user_input');f.step('run_command',2);f.step('agent_response',3);f.result();f.close();
  const r=await done;assert.equal(r.body,'RESULT ...');assert.equal(r.ran,true);
});
test('CLI 初始化声明受限模型时不交题，交题后才显露的受限路由不接收答案',async()=>{
  for(const atInit of [true,false]){
    const f=fixture(),p=f.turn({...j,action:'deliver'});
    if(atInit)f.init({init:{cwd:j.project,permission_mode:'request-review',model:'anthropic/claude-4'}});
    else{f.init();f.result({model_provider:'anthropic'});}
    f.close();await assert.rejects(p,{code:'anthropic-restricted'});
    assert.equal(f.opened(),atInit?0:1);
    if(atInit)assert.equal(f.sent(),'');
  }
});
test('CLI 主模型正常但回退链有受限路由时不交题，正文只提名称时正常',async()=>{
  const f=fixture(),p=f.turn({...j,action:'deliver'});
  f.init({init:{cwd:j.project,permission_mode:'request-review',model:'gemini',
    routingConfig:{fallbackChain:[{provider:'google'},{modelAlias:'opusplan'}]}}});
  f.close();await assert.rejects(p,{code:'anthropic-restricted'});assert.equal(f.sent(),'');
  const g=fixture(),q=g.turn({...j,action:'deliver'});
  g.init({init:{cwd:j.project,permission_mode:'request-review',model:'gemini',availableModels:['Claude']}});
  g.result({response:'只提到 Claude，没有选用该模型'});g.close();
  assert.equal(g.opened(),1);assert.equal((await q).body,'只提到 Claude，没有选用该模型');
});
test('错误会话、目录、跳过许可或在 init 前取消，任何一个都不发提示词',async()=>{
  for(const change of [{conversation_id:j.nativeId},{init:{cwd:j.project,permission_mode:'always-proceed'}},{init:{cwd:path.dirname(j.project),permission_mode:'request-review'}},null]){
    const f=fixture(),p=f.turn();if(change===null)f.cancel();
    f.init(change||{});f.close();await assert.rejects(p);assert.equal(f.sent(),'');
  }
});
test('CLI 拒收虚构命令结果、多次调用、串会话、额外工具和异常退出',async()=>{
  for(const kind of ['extra','mixed','twice','file','error','empty','asked','cancel']){
    const f=fixture(),p=f.turn();f.init();
    if(kind!=='empty')f.step('run_command');
    if(kind==='twice')f.step('run_command',2);
    if(kind==='file')f.step('write_to_file',2);
    if(kind==='asked')f.step('ask_permission',2);
    if(kind==='cancel')f.cancel();
    f.result(kind==='mixed'?{conversation_id:j.nativeId}:kind==='error'?{status:'ERROR'}:{});
    if(kind==='extra')f.result();
    f.close();
    if(kind==='empty')assert.equal((await p).ran,false);else await assert.rejects(p);
  }
});
test('只读咨询不接受任何终端动作，答复必须有内容且无控制字符',async()=>{
  for(const body of ['', 'ok\u0000bad','ok']){
    const f=fixture(),p=f.turn({...j,action:'ask'});f.init();if(body==='ok')f.step('run_command');
    f.result({response:body});f.close();await assert.rejects(p);
  }
});
test('交付允许完整代码文本，仍拒绝终端和文件动作，咨询的长度限制不受影响',async()=>{
  for(const [action,tool,n,ok] of [['deliver',null,7000,true],['deliver','run_command',10,false],
    ['deliver','write_to_file',10,false],['deliver',null,24070,true],['deliver',null,25001,false],['ask',null,4000,false]]){
    const f=fixture(),p=f.turn({...j,action});f.init();if(tool)f.step(tool);
    f.result({response:'x'.repeat(n)});f.close();
    if(ok)assert.equal((await p).body.length,n);else await assert.rejects(p);
  }
});
test('交付通道区分上游失败、长度、空白、控制字符、无回执退出与流中断，错误不带回复',async()=>{
  for(const [mode,err] of [['model','cli-result-error'],['empty','cli-empty'],['long','cli-oversize'],
    ['control','cli-invalid-body'],['missing','cli-missing-result'],['stream','cli-stream'],['exit','cli-exit']]){
    const f=fixture(),p=f.turn({...j,action:'deliver'});f.init();
    if(mode==='model')f.result({status:'ERROR',response:'private text'});
    if(mode==='empty')f.result({response:' '});
    if(mode==='long')f.result({response:'x'.repeat(25001)});
    if(mode==='control')f.result({response:'private text\0'});
    if(mode==='stream')f.child.stdout.emit('error',Error('private text'));
    if(mode==='exit')f.child.emit('close',7);
    f.close();
    await assert.rejects(p,e=>e.code===err&&e.message===err);
  }
});
test('生成的 AG 命令按 project 和 conversation 双锁定，使用沙箱，禁止跳过许可和继续最近会话',()=>{
  const argv=require('./ag-cli.cjs').flags(j);
  for(const flag of ['--sandbox','--project='+j.nativeId,'--conversation='+j.target,'--disable-slash-commands','--no-server'])assert.ok(argv.includes(flag));
  assert.ok(!argv.some(a=>/continue|skip-permission|settings|--new-project/.test(a)));
});
test('未知工具、重复完成、不同命令、异常状态、未完成的第二个命令，都不接受回执',async()=>{
  for(const frame of [
    {step_type:'mystery_tool',state:'DONE',step_index:2},
    {step_type:'run_command',state:'DONE',step_index:1},
    {step_type:'run_command',state:'ACTIVE',step_index:2},
    {step_type:'run_command',state:'ERROR',step_index:1},
    {step_type:'run_command',state:'DONE',step_index:1,command_line:'not the expected command'},
    {step_type:'run_command',state:'DONE',step_index:1,cwd:path.dirname(j.project)}
  ]){
    const f=fixture(),done=f.turn();f.init();
    if(frame.step_index!==1||Object.keys(frame).length===3)f.step('run_command');
    f.child.stdout.write(JSON.stringify({event:'step_update',step_update:{...frame,conversation_id:j.target}})+'\n');
    f.result();f.close();await assert.rejects(done);
  }
});
test('丢失 JSON 流按失败返回，无未处理的 readline error',async()=>{
  const f=fixture(),p=f.turn();f.init();f.child.stdout.emit('error',Error('stream'));f.close();await assert.rejects(p,/cli-failed/);
});
test('CLI 诊断只记录步骤名、状态和大小，不保留提示、命令、输出或任意文本',async()=>{
  const f=fixture(),trace={},p=f.turn({...j,trace});
  f.init();f.step('user_input');f.step('run_command',2);f.step('agent_response',3);f.result();f.close();
  await p;assert.ok(trace.init);assert.ok(trace.terminalDone);assert.equal(trace.returned,true);
  assert.doesNotMatch(JSON.stringify(trace),/request|RESULT|\.\.\./);
});
test('实机 stream-json 的 tool 封装必须核对工具名、真实命令、目录、退出状态及可用输出',async()=>{
  const expected="& 'node' 'test'",out='RESULT ...';
  for(const scenario of ['valid','second','name','line','cwd','missing','bypass','unsuccessful','exit','stdout','unknown','noresult']){
    const f=fixture(),trace={};
    const p=require('./ag-cli.cjs').exchange(f.child,{...j,trace},'任务\n'+expected,()=>true,()=>true,()=>{});
    f.init();f.step('user_input');f.step('system_message',2);
    for(const state of ['ACTIVE','DONE']){
      const parameters={CommandLine:scenario==='line'?'echo false':expected,Cwd:scenario==='cwd'?path.dirname(j.project):j.project};
      if(scenario==='missing')delete parameters.CommandLine;
      if(scenario==='bypass')parameters.BypassSandbox=true;
      const info={name:scenario==='name'?'write_to_file':'run_command',parameters};
      if(scenario==='unsuccessful')info.error={type:'TOOL_ERROR'};
      if(scenario==='exit')info.exit_code=1;
      if(state==='DONE')info.output=scenario==='stdout'?'RESULT wrong':out;
      f.child.stdout.write(JSON.stringify({event:'step_update',step_update:{conversation_id:j.target,step_type:'tool',
        tool_name:scenario==='unknown'?'external':'run_command',tool_info:info,step_index:3,state}})+'\n');
    }
    if(scenario==='second')f.step('run_command',4);
    if(scenario!=='noresult')f.result();f.close();
    if(scenario==='valid'){
      assert.equal((await p).ran,true);assert.equal(trace.commandMatched,true);
    }else await assert.rejects(p,undefined,scenario);
  }
});
test('短命令仅允许同一文件的 PowerShell 等价拼写，禁止路径跳转、包装、参数或第二条命令',()=>{
  const cmp=require('./ag-cli.cjs').sameCommand;
  const rel='.\\work\\proof-0123456789abcdef-0123456789abcdef01234567\\run.cmd';
  const expected="& '"+rel+"'";
  for(const ok of [rel,expected,'& "'+rel+'"',rel.replaceAll('\\','/')])assert.equal(cmp(ok,expected),true);
  for(const no of ['& '+rel+'; echo a',rel+' x',rel.replace('work','other'),'.\\..\\'+rel,rel+'\nwhoami',rel+'.ps1','cmd /c '+rel])assert.equal(cmp(no,expected),false);
});
