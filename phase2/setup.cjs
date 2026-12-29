'use strict';
// First-time setup. A fresh installation has no identity or conversation
// pairs. Neither the installer nor a dry run starts a remote agent.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {check}=require('./routing.cjs');
const policy=require('./routing.cjs').policy;
const mac=process.platform==='darwin'?require('./mac.cjs'):null;
const shared=['executables.cjs','mac.cjs','use-policy.cjs','store.cjs','board.cjs','library.cjs','study.cjs','delivery.cjs','routing.cjs','assignment.cjs','receipt.cjs','discussion.cjs','project.cjs',
  'quota.cjs','x-news.cjs','monitor.cjs','ag-cli.cjs','readers.cjs','worker.cjs','transport.cjs','alert.cjs'];
const files={
  client:[...shared,'client.cjs','work-summary.cjs','standby.cjs','harness.cjs','harness-runtime.mjs','harness-host.cjs','harness-desktop.mjs'],
  worker:[...shared,'test-link.cjs','run-test.cjs','terminal.cjs','terminal-runner.cjs','quota.test.cjs']
};
const stat=p=>fs.lstatSync(p,{throwIfNoEntry:false});
function plain(file){
  const s=stat(file);
  check(s?.isFile()&&s.size>0,'invalid-file');
}
function ensurePath(p,create,dirs){
  const parent=path.dirname(p);
  if(parent!==p)ensurePath(parent,create,dirs);
  const s=stat(p);
  if(s)check(s.isDirectory()&&!s.isSymbolicLink(),'unsafe-directory');
  else if(create){fs.mkdirSync(p,{mode:0o700});dirs.push(p);}
}
function setup({home,project,node,exe,google=false,approved=false}){
  policy.host();
  if(mac)exe=mac.codexPath(home,exe);
  check([home,project,node,exe].every(p=>typeof p==='string'&&path.isAbsolute(p)),'absolute-paths-required');
  check(mac?path.basename(exe)==='codex':path.basename(exe).toLowerCase()==='codex.exe','invalid-codex');
  check(typeof google==='boolean'&&typeof approved==='boolean','invalid-option');
  plain(exe);plain(node);
  const src=path.join(project,'phase2');
  const {root,skill,alternate}=mac?mac.locations(home):{root:path.join(home,'Documents','Codex','AgentLink'),
    skill:path.join(home,'.codex','skills','agentlink'),alternate:path.join(home,'.agents','skills','agentlink')};
  const scripts=path.join(skill,'scripts');
  const gemini=path.join(home,'.gemini','config'),sidecar=google?path.join(gemini,'sidecars','agentlink'):null;
  const destinations=[root,skill,...(google?[sidecar]:[])];
  ensurePath(src,false);
  for(const d of destinations){ensurePath(path.dirname(d),false);check(!stat(d),'destination-exists');}
  check(!stat(alternate),'skill-conflict');
  if(google){
    if(!mac)plain(path.join(home,'AppData','Local','Programs','antigravity','resources','bin','language_server.exe'));
    const config=path.join(gemini,'config.json');
    if(stat(config)){
      plain(config);
      const doc=JSON.parse(fs.readFileSync(config,'utf8').replace(/^\uFEFF/,''));
      const entries=doc?.sidecars??{};
      check(typeof entries==='object'&&!Array.isArray(entries)&&
        !Object.keys(entries).some(k=>k.toLowerCase()==='agentlink'),'sidecar-conflict');
    }
  }
  const pair={format:2,root,project,exe};
  const payloads=[];
  const add=(dir,name,obj)=>{
    const f=path.join(src,name);if(!obj)plain(f);
    const bytes=obj?Buffer.from(JSON.stringify(obj,null,2)+'\n'):fs.readFileSync(f);
    if(name==='use-policy.cjs')policy.verify(bytes);
    if(name==='routing.cjs')check(fs.readFileSync(path.join(__dirname,name)).equals(bytes),'policy-integrity');
    payloads.push([path.join(dir,name),bytes]);
  };
  add(skill,'SKILL.md');
  for(const file of files.client)add(scripts,file);
  add(scripts,'pair.json',pair);
  if(google){
    for(const file of files.worker)add(sidecar,file);
    add(sidecar,'pair.json',pair);
    add(sidecar,'sidecar.json',{display_name:'AgentLink · 反重力收发',description:'每条 Codex 聊天独立配对，按项目选择位置，回执只交给发起线程。查询额度并在达到阈值时提醒。',
      command:node,args:['--no-warnings',path.join(sidecar,'worker.cjs')],restart_policy:'never'});
  }
  const result={installed:approved,skill,sidecar,root,count:payloads.length};
  if(!approved)return result;
  const dirs=[],created=[];
  try{
    for(const folder of destinations){
      ensurePath(path.dirname(folder),true,dirs);
      fs.mkdirSync(folder,{mode:0o700});dirs.push(folder);
    }
    for(const folder of [scripts,path.join(root,'replies'),...(google?[path.join(project,'work')]:[])])ensurePath(folder,true,dirs);
    for(const [file,data] of payloads){
      const fd=fs.openSync(file,'wx',0o600);
      created.push(file);
      try{fs.writeFileSync(fd,data);}finally{fs.closeSync(fd);}
      check(fs.readFileSync(file).equals(data),'copy-failed');
    }
    return result;
  }catch(error){
    // Never recursively remove a user folder, including on partial failure.
    for(const f of created.reverse()){try{fs.unlinkSync(f);}catch{}}
    for(const dir of dirs.reverse()){try{fs.rmdirSync(dir);}catch{}}
    throw error;
  }
}
async function capabilities({home,project,google=false}){
  // File presence is not a login, a successful handshake or runtime compatibility.
  const present=f=>{try{plain(f);return true;}catch{return false;}};
  const base=path.join(home,'AppData','Local','Programs','DeepSeek Harness');
  const harness=mac?(mac.harness(home)?'present':'missing'):present(path.join(base,'DeepSeek Harness.exe'))&&present(path.join(base,'resources','app.asar'))?'present':'missing';
  let googleCliIssue,googleCli='not-selected',testNode='not-selected';
  if(google){
    testNode=mac?(mac.executable(process.execPath)?'present':'missing'):present(path.join(home,'.cache','codex-runtimes','codex-primary-runtime','dependencies','node','bin','node.exe'))?'present':'missing';
    googleCli='missing';
    if(present(mac?mac.cliPath(project,home):path.join(project,'work','agentlink-tools','agy.exe'))){
      try{await require('./quota.cjs').cliExecutable(project,home)();googleCli='verified';}
      catch(e){
        googleCli='unverified';
        if(['cli-manifest-unavailable','cli-archive-required'].includes(e.issue))googleCliIssue=e.issue;
      }
    }
  }
  return {googleCli,...(googleCliIssue?{googleCliIssue}:{}),testNode,harness,...(mac?{antigravityApp:!google?'not-selected':mac.antigravity(home)?'present':'missing'}:{})};
}
async function main(){
  console.error(policy.notice);
  try{
    policy.host();
    const [action,...args]=process.argv.slice(2);
    if(action==='--install')check(args.shift()==='--acknowledge-notice','notice-required');
    if(mac&&(!args.length||args[0]==='--with-antigravity'))args.unshift('--codex',mac.codexPath(os.homedir()));
    const [flag,exe,extra,...rest]=args;
    check((mac||process.platform==='win32')&&Number(process.versions.node.split('.')[0])>=24,'requires-windows-or-macos-node24');
    check(['--check','--install'].includes(action)&&flag==='--codex'&&exe&&
      (extra===undefined||extra==='--with-antigravity')&&!rest.length,'usage');
    const options={home:os.homedir(),node:process.execPath,project:path.dirname(__dirname),exe,google:!!extra};
    const tools=await capabilities(options);
    const result=setup({...options,approved:action==='--install'});
    console.log(JSON.stringify({installed:result.installed,files:result.count,antigravity:!!extra,initialPairs:0,autoDelegate:false,wake:false,tools}));
  }catch(e){
    console.error(JSON.stringify({error:/^[\w-]+$/.test(e.code||'')?e.code:'setup-failed',
      usage:'node phase2/setup.cjs (--check | --install --acknowledge-notice) [--codex <absolute executable>] [--with-antigravity]'}));
    process.exitCode=1;
  }
}
if(require.main===module)main();
module.exports={setup,files,capabilities};
