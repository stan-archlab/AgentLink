'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const {createTransport} = require('./transport.cjs');

const config = {
  ag:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  exe:'C:\\Program Files\\Codex\\codex.exe',
  project:'D:\\Example Project'
};
const codex = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const job = '01abcdef23456789';

test('指定原聊天收题，Codex 只收到固定的取件通知', async () => {
  const calls = [];
  const env = {SystemRoot:'C:\\Windows', Path:'C:\\Tools', ANTIGRAVITY_TEST:'private',
    OPENAI_API_KEY:'private', NODE_OPTIONS:'private', CODEX_THREAD_ID:'unexpected'};
  const transport = createTransport(config, async (...args) => {
    calls.push(args);
    return {stdout:'private', stderr:'private'};
  }, env);
  const text = '【任务】中英文 "hello" & %PATH% | $(echo) \n--as-user';
  assert.equal(await transport.sendAg(text), undefined);
  assert.equal(await transport.notifyCodex(codex, job), undefined);
  assert.equal(calls.length, 2);
  const [[agExe, agArgs, agOpts], [exe, args, opts]] = calls;
  assert.equal(agExe, path.join(os.homedir(),'AppData','Local','Programs','antigravity',
    'resources','bin','language_server.exe'));
  assert.deepEqual(agArgs, ['agentapi','send-message',config.ag,text]);
  assert.equal(agOpts.env.ANTIGRAVITY_TEST, env.ANTIGRAVITY_TEST);
  assert.equal(exe, config.exe);
  assert.equal(opts.cwd, config.project);
  assert.deepEqual(opts.env, {SystemRoot:env.SystemRoot, Path:env.Path});
  assert.equal(args.length, 5);
  assert.deepEqual(args.slice(0,4), ['queue','--thread',codex,'--message']);
  assert.ok(args[4].startsWith('【AgentLink 回执 '+job+'】'));
  const client = path.join(os.homedir(),'.codex','skills','agentlink','scripts','client.cjs');
  assert.ok(args[4].includes('node "' + client + '" collect ' + job));
  assert.ok(!args[4].includes(text) && !args[4].includes('private'));
  for (const {shell, windowsHide, timeout, maxBuffer} of [agOpts,opts]) {
    assert.equal(shell,false);
    assert.equal(windowsHide,true);
    assert.ok(timeout>0 && timeout<=30000);
    assert.ok(maxBuffer>0 && maxBuffer<=65536);
  }
});

test('拒绝错误配置、标题、任意取件文本和直接传给命令的选项', async () => {
  let calls = 0;
  const mock = async () => { calls++; };
  for (const overrides of [{ag:'project'}, {exe:'codex.exe'}, {exe:'E:\\x\\other.exe'},{project:'relative'}]) {
    assert.throws(()=>createTransport({...config,...overrides},mock),{code:'invalid-config'});
  }
  const {sendAg,notifyCodex} = createTransport(config,mock);
  for (const text of ['',null,{},'  ','--as-user','-h','prefix\u0000other']) {
    await assert.rejects(sendAg(text), {code:'invalid-message'});
  }
  for (const target of ['title','--resume',codex+' ',config.ag,[codex]]) {
    await assert.rejects(notifyCodex(target,job), {code:'invalid-thread'});
  }
  for (const id of [job.slice(1),job.toUpperCase(),job+' extra',false,[job]]) {
    await assert.rejects(notifyCodex(codex,id), {code:'invalid-job'});
  }
  assert.equal(calls,0);
});

test('投递异常和超时均停止，不重试或暴露命令、环境及输出内容', async () => {
  for (const [fields,code] of [
    [{killed:true}, 'delivery-uncertain'],
    [{code:'ETIMEDOUT'}, 'delivery-uncertain'],
    [{code:'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'}, 'delivery-uncertain'],
    [{code:'ENOENT'}, 'missing-executable'],
    [{code:'EPERM'}, 'denied'],
    [{code:1,stderr:'permission denied private'}, 'denied'],
    [{code:'private'}, 'command-failed']
  ]) {
    let count = 0;
    const mock = async () => {
      count++;
      throw Object.assign(new Error('private'), {cmd:'private',stdout:'private',stderr:'private'}, fields);
    };
    const {sendAg,notifyCodex} = createTransport(config,mock);
    const safe = e => {
      assert.equal(e.message,code);
      assert.equal(e.code,code);
      assert.ok(!JSON.stringify(e).includes('private') && !e.stack.includes('private'));
      assert.equal(e.cause,undefined);
      return true;
    };
    await assert.rejects(sendAg('private'),safe);
    await assert.rejects(notifyCodex(codex,job),safe);
    assert.equal(count,2);
  }
});

test('独立目标按精确 ID 投递，创建只采用单一官方会话号，拒绝混淆',async()=>{
  const calls=[];
  const created='cccccccc-cccc-cccc-cccc-cccccccccccc';
  const t=createTransport(config,async (...args)=>{calls.push(args);return {stdout:'Created conversation: '+created};});
  await t.sendAg('新项目',created);
  assert.deepEqual(calls[0][1],['agentapi','send-message',created,'新项目']);
  assert.equal(await t.newAg('测试说明','示例会话'),created);
  assert.equal(calls[1][1][1],'new-conversation');assert.equal(calls[1][1][2],'--title=示例会话');
  await assert.rejects(t.sendAg('不发','项目名'));
  assert.equal(calls.length,2);
  const ambiguous=createTransport(config,async()=>({stdout:config.ag+' '+created}));
  await assert.rejects(ambiguous.newAg('创建','标题'));
});

test('只为精确会话查询项目元数据，忽略其他字段，不读取聊天正文，冲突或无权时拒绝',async()=>{
  const calls=[];
  const t=createTransport(config,async(...args)=>{
    calls.push(args);
    return {stdout:JSON.stringify({conversationId:config.ag,project:{id:'project_1',name:'项目甲'},secrets:'sensitive',lastMessage:'not-for-cli'})};
  });
  assert.deepEqual(await t.metadata(config.ag),{conversationId:config.ag,projectId:'project_1',projectName:'项目甲'});
  assert.deepEqual(calls[0][1],['agentapi','get-conversation-metadata',config.ag]);
  await assert.rejects(t.metadata('invalid'),{code:'invalid-target'});
  const bad=createTransport(config,async()=>({stdout:JSON.stringify({projectId:'a',project_id:'b'})}));
  await assert.rejects(bad.metadata(config.ag),{code:'project-unverified'});
  const unavailable=createTransport(config,async()=>({stdout:'{"title":"no project info"}'}));
  assert.equal(await unavailable.metadata(config.ag),null);
  const denied=createTransport(config,async()=>{throw {stderr:'permission denied'};});
  await assert.rejects(denied.metadata(config.ag),{code:'denied'});
});
