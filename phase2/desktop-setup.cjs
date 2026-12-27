'use strict';
// Optional Desktop profile patch. Keep private configuration in the original
// user's profile, never copy it into the shareable package or logs.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {randomBytes,createHash}=require('node:crypto');
const {pathToFileURL}=require('node:url');
const {check,realPath}=require('./routing.cjs');
const {state}=require('./harness-host.cjs');
const mac=process.platform==='darwin'?require('./mac.cjs'):null;
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const stat=f=>fs.lstatSync(f,{throwIfNoEntry:false});
function ordinary(f,dir=false){
  const s=stat(f);
  check((dir?s?.isDirectory():s?.isFile()&&s.nlink===1)&&same(realPath(f),f),'unsafe-profile');
}
function patch(body,plugin,action){
  const first='# AgentLink desktop begin v1 ',last='# AgentLink desktop end v1';
  const nl=body.includes('\r\n')?'\r\n':'\n';
  const item=['- insert:','    - id: agentlink-desktop','      name: '+JSON.stringify(pathToFileURL(plugin).href)].join(nl);
  const start=body.indexOf(first);
  let changed=body;
  if(start>=0){
    const end=body.indexOf(last,start+first.length);
    check((!start||body[start-1]==='\n')&&end>start&&body.indexOf(first,start+1)<0,'profile-conflict');
    const code=body.slice(start+first.length,body.indexOf(nl,start));
    check(/^(plain|join|blank-[\w-]{1,128})$/.test(code)&&body.slice(start,end+last.length)===first+code+nl+item+nl+last,'profile-conflict');
    if(action==='--disable'){
      const suffix=body.slice(end+last.length);
      check(!suffix||suffix.startsWith(nl),'profile-conflict');
      const tail=suffix.slice(nl.length);
      let earlier=body.slice(0,start);
      if(code==='join'&&!tail)earlier=earlier.slice(0,-nl.length);
      if(code.startsWith('blank-')&&!earlier&&!tail){
        const value=Buffer.from(code.slice(6),'base64url').toString();
        check(/^\s*\[\s*\]\s*$/.test(value),'profile-conflict');
        earlier=value;
      }
      changed=earlier+tail;
    }
  }else{
    check(!body.includes(last)&&!/agentlink-desktop|harness-desktop\.mjs/i.test(body),'profile-conflict');
    if(action!=='--disable'){
      let code='plain',prefix=body;
      const trimmed=body.replace(/^\uFEFF/,'').replace(/^\s*#[^\r\n]*/gm,'').trim();
      if(trimmed==='[]'&&/^\s*\[\s*\]\s*$/.test(body)){
        check(Buffer.byteLength(body)<96,'unsupported-profile');
        code='blank-'+Buffer.from(body).toString('base64url');prefix='';
      }else{
        check((!trimmed||/^-\s/.test(trimmed))&&!/^(?:\.\.\.|---)\s*$/m.test(body),'unsupported-profile');
        if(body&&!body.endsWith('\n')){code='join';prefix+=nl;}
      }
      if(action==='--enable')changed=prefix+first+code+nl+item+nl+last+nl;
    }
  }
  return {changed,found:start>=0};
}
function manage(home,action){
  check(['--check','--enable','--disable'].includes(action),'usage');
  if(action!=='--disable')require('./routing.cjs').policy.host();
  const root=mac?mac.locations(home).root:path.join(home,'Documents','Codex','AgentLink'),folder=path.join(root,'ds-desktop');
  const scripts=mac?path.dirname(mac.locations(home).client):path.join(home,'.codex','skills','agentlink','scripts');
  const profile=path.join(home,'.dsh','profiles','desktop'),file=path.join(profile,'cordis.patch.yml');
  ordinary(profile,true);ordinary(root,true);
  const parts=action==='--disable'?[]:['harness-host.cjs','harness-desktop.mjs','harness.cjs','harness-runtime.mjs',
    'routing.cjs','discussion.cjs','use-policy.cjs',...(mac?['mac.cjs']:[])];
  const payload=parts.map(name=>[name,fs.readFileSync(path.join(__dirname,name))]);
  const hash=createHash('sha256');
  for(const [name,data] of payload){
    if(name==='use-policy.cjs')require('./routing.cjs').policy.verify(data);
    hash.update(name).update(data);
    if(action!=='--disable'){
      const dst=path.join(scripts,name);ordinary(dst);
      check(fs.readFileSync(dst).equals(data),'installer-mismatch');
    }
  }
  const build='plugin-'+hash.digest('hex').slice(0,24);
  if(stat(folder))ordinary(folder,true);
  const marker=path.join(folder,'enabled');
  const oldMarker=!!stat(marker);
  if(oldMarker)ordinary(marker);
  if(stat(file)){ordinary(file);check(stat(file).size<=2*1024*1024,'unsupported-profile');}
  const old=stat(file)?fs.readFileSync(file):null,body=old?.toString('utf8')||'';
  check(!old||Buffer.from(body).equals(old),'unsupported-profile');
  let savedBuild=oldMarker?fs.readFileSync(marker,'utf8'):build;
  if(action==='--disable'&&!oldMarker){
    // A prior stop may have cleared the marker before replacing the profile.
    // Use only the version token. patch() then compares the *entire* block
    // against a path rebuilt from the known local root, never the supplied URL.
    const start=body.indexOf('# AgentLink desktop begin v1 ');
    if(start>=0){
      const line=body.slice(start).split(/\r?\n/,4)[3]||'';
      const candidate=/\/(plugin-[a-f0-9]{24})\/harness-desktop\.mjs"$/.exec(line);
      check(candidate,'profile-conflict');
      savedBuild=candidate[1];
    }
  }
  check(/^plugin-[a-f0-9]{24}$/.test(savedBuild),'profile-conflict');
  check(action==='--disable'||savedBuild===build,'disable-before-upgrade');
  const dest=path.join(folder,savedBuild);
  if(action!=='--disable'&&(oldMarker||stat(dest))){
    ordinary(dest,true);
    for(const [name,data] of payload){
      const f=path.join(dest,name);ordinary(f);
      check(fs.readFileSync(f).equals(data),'installer-mismatch');
    }
  }
  const plan=patch(body,path.join(dest,'harness-desktop.mjs'),action);
  const info=(changed,configured)=>({changed,configured,desktopPlugin:state(root)});
  if(action==='--check')return info(false,oldMarker&&plan.found);
  const on=action==='--enable';
  if(plan.changed===body&&on===oldMarker)return info(false,on);
  const random=randomBytes(8).toString('hex'),tmp=file+'.agentlink-'+random;
  if(old)fs.writeFileSync(file+'.before-agentlink-'+random+'.bak',old,{flag:'wx',mode:0o600});
  let markerChanged=false;
  try{
    if(!stat(folder))fs.mkdirSync(folder,{mode:0o700});
    if(on&&!stat(dest)){
      const partial=path.join(folder,'build-'+random);
      fs.mkdirSync(partial,{mode:0o700});
      for(const [name,data] of payload){
        const f=path.join(partial,name);
        fs.writeFileSync(f,data,{flag:'wx',mode:0o600});
        check(fs.readFileSync(f).equals(data),'installer-mismatch');
      }
      fs.renameSync(partial,dest);
    }
    if(body!==plan.changed)fs.writeFileSync(tmp,plan.changed,{flag:'wx',mode:0o600});
    if(oldMarker!==on){
      if(on)fs.writeFileSync(marker,build,{flag:'wx',mode:0o600});
      else fs.unlinkSync(marker);
      markerChanged=true;
    }
    if(body!==plan.changed){
      check(old?fs.readFileSync(file).equals(old):!stat(file),'profile-changed');
      fs.renameSync(tmp,file);
    }
  }catch(e){
    if(markerChanged){
      if(on)fs.unlinkSync(marker);
      else fs.writeFileSync(marker,savedBuild,{flag:'wx',mode:0o600});
    }
    throw e;
  }finally{if(stat(tmp))fs.unlinkSync(tmp);}
  return info(true,on);
}
if(require.main===module){
  try{
    if(process.argv[2]!=='--disable'){
      const policy=require('./routing.cjs').policy;
      console.error(policy.notice);
      policy.host();
    }
    check((mac||process.platform==='win32')&&process.argv.length===3,'usage');
    const home=os.homedir();
    check(!process.env.DSH_HOME||same(path.resolve(process.env.DSH_HOME),path.join(home,'.dsh')),'custom-harness-home');
    console.log(JSON.stringify(manage(home,process.argv[2])));
  }catch(e){
    console.error(JSON.stringify({error:/^[\w-]{1,55}$/.test(e.code||'')?e.code:'setup-failed'}));process.exitCode=1;
  }
}
module.exports={manage,patch};
