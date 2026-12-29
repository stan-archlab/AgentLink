'use strict';
// macOS-specific discovery. No login, shell startup scripts, app launches,
// downloads, shell interpolation or changes to Gatekeeper.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFile}=require('node:child_process');
const {check}=require('./routing.cjs');
const stat=file=>fs.lstatSync(file,{throwIfNoEntry:false});
const applications=home=>[path.join(home,'Applications'),'/Applications'];
function locations(home=os.homedir()){
  const skill=path.join(home,'.agents','skills','agentlink');
  return {root:path.join(home,'Library','Application Support','AgentLink'),skill,
    client:path.join(skill,'scripts','client.cjs'),alternate:path.join(home,'.codex','skills','agentlink')};
}
function cleanEnv(env=process.env){
  const allowed=/^(?:HOME|USER|LOGNAME|SHELL|TMPDIR|PATH|LANG|LC_[A-Z_]+|TZ|HTTPS?_PROXY|ALL_PROXY|NO_PROXY)$/i;
  return Object.fromEntries(Object.entries(env).filter(([k])=>allowed.test(k)));
}
function executable(file){
  try{
    const st=stat(file);
    if(!st?.isFile()||!st.size||typeof process.getuid==='function'&&(st.mode&0o002))return false;
    fs.accessSync(file,fs.constants.X_OK);
    return true;
  }catch{return false;}
}
function codexPath(home,explicit){
  const dirs=applications(home);
  const file=explicit??dirs.flatMap(dir=>['ChatGPT.app','Codex.app'].flatMap(bundle=>{
    const resources=path.join(dir,bundle,'Contents','Resources');
    return [path.join(resources,'codex-cli','CodexCLI.app','Contents','MacOS','codex'),path.join(resources,'codex')];
  })).find(executable);
  check(typeof file==='string'&&path.isAbsolute(file)&&!/[\x00-\x1f\x7f]/.test(file)&&!file.includes('\0')&&
    path.basename(file)==='codex'&&executable(file),'invalid-codex');
  return fs.realpathSync.native(file);
}
// SHA-512 of the unpacked Google Antigravity CLI 1.6.4 and 1.6.5 Mach-O
// executables, after verifying the matching official archive manifests.
const trustedCli=Object.freeze({
  314652944:'5ZfBZZ8r/aLYBrPT4Lfx4xrAStivx1PQKNlzLwmPO9WQb9tJ0mpWY12GxxR4borkTgNoQwHASxbuTMUKzC1nbQ==',
  330301808:'25OA8A2Kfy8gDDMRxdXa/lr6vGM5mRx5aBAyowaXbFW1ZU8mcUTQUbFVvpbGFou26lSJYEO967GpXZSlA3lOAw==',
  315470000:'+G/bAItgS78EaWzcW3gHQWVCXsbbSXfKOqGudB22pcjllZsfcn/Cf+W0Cdm7LSzoaOGLt2L1H1m4jwG7wrybrA==',
  331032816:'kbajkB6ANEIaKk0SRB/pNK3v4eiunWeXWw9mUOVz5GWNNFvLOzxi1fOCAfbjtNHfQ9nWm5Qs3qaz73LCMvFtCQ=='
});
function cliPath(project,home=os.homedir()){
  const local=path.join(project,'work','agentlink-tools','agy');
  return stat(local)?local:path.join(home,'.local','bin','agy');
}
function antigravity(home=os.homedir()){
  return applications(home).map(dir=>path.join(dir,'Antigravity.app','Contents','Resources','bin','language_server'))
    .find(executable);
}
function harness(home=os.homedir()){
  for(const dir of applications(home)){
    const app=path.join(dir,'DeepSeek Harness.app','Contents');
    const exe=path.join(app,'MacOS','DeepSeek Harness');
    const asar=path.join(app,'Resources','app.asar');
    if(!executable(exe)||!stat(asar)?.isFile())continue;
    if([exe,asar].some(f=>fs.realpathSync.native(f)!==f))continue;
    return {exe,asar,cli:path.join(asar,'dsh','node_modules','@deepseek-ai','dsh-desktop-host','lib','cli.js')};
  }
  return null;
}
function desktopOnline(exe,run=execFile,uid=process.getuid?.()){
  // SDK workers also use this executable. Only the exact command of a
  // desktop owned by this account counts as an already-running window.
  if(!Number.isSafeInteger(uid)||uid<0||!path.isAbsolute(exe))return Promise.resolve(false);
  const escaped=exe.replace(/[.*+?^$()|[\]\\]/g,'\\$&');
  return new Promise(resolve=>run('/usr/bin/pgrep',['-u',String(uid),'-f','-x',escaped],
    {shell:false,timeout:4000,env:{PATH:'/usr/bin:/bin'},maxBuffer:1024},
    (err,stdout)=>resolve(!err&&/^\d+$/m.test(stdout))));
}
function notify(title,body,run=execFile){
  // Supply data in argv. Neither a title nor notification text is code.
  const script='on run argv\n display notification (item 2 of argv) with title (item 1 of argv)\nend run';
  return run('/usr/bin/osascript',['-e',script,title,body],{env:cleanEnv(),shell:false,timeout:9000},
    error=>{if(error)console.error('AgentLink: local notification unavailable');});
}
function quote(value){
  check(typeof value==='string'&&!/[\x00-\x1f\x7f]/.test(value),'invalid-test-path');
  return "'"+value.replaceAll("'","'\\''")+"'";
}
module.exports={locations,cleanEnv,executable,codexPath,cliPath,trustedCli,antigravity,harness,desktopOnline,notify,quote};
