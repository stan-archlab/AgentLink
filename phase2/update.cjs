'use strict';
// Offline update from unmodified public 4.4.1, 4.5.0, 4.5.1, 4.5.2 and 4.5.3 distributions.
// Keep the user's data, installed paths, original tools and opt-ins intact.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {check,realPath,policy}=require('./routing.cjs');
const {files}=require('./setup.cjs');
const legacy={"client":"9cxYa+s+047k9ve9pfEPH5A1eLgZgAcAKV2iWiPzG/8=","worker":"v3EOaLhpz1R5dg45AaO84TIYo66eJGntKXy2H5WjKhQ="};
const old={"client":"q39b1gM8BfVHdKZu0IkWUHMt5BuGjmLuO+4/eMV5foE=","worker":"+ogm7fXQKrNfNQ75P6y0sfgsCAQEZU8hZqWglNJfEq8="};
const previous451={"client":"CdR+0yCJ9sqNbQWrPIWnJc/wIHF4b8Z2qQL7S6TeMgQ=","worker":"YppHoi9pgOmbs3u22uLqjdb9BQSS+pUmwhn/b/FknIk="};
const previous452={"client":"ydQK9raSRF0wgGlvUO39TMmSJkLlrT6v9ZIhyI2QAX8=","worker":"s0zbth6XNL/gKOjZI5J9y2a400m/GI24ue9FBErgCJo="};
const previous453={"client":"S5/NgBj9RdNxv7XYzJiW1EFvrQ9Rm/rBtwrQi3M4EX0=","worker":"XgwPS36AjMEGzU1RXHg+9MouM5Jenudj4icXJ0qCC18="};
const current={"client":"fMZQY9iO7xLuY1W+WBF5Sf5PGAXsKAaNouMYVX41sxY=","worker":"eqvN2f7GhV30YI1ttKLWKUE4Eq2eOOpx4gvBCv16278="};
const baselines=new Map([['4.4.1',legacy],['4.5.0',old],['4.5.1',previous451],['4.5.2',previous452],['4.5.3',previous453]]);
const additions=new Set(['board.cjs','library.cjs','study.cjs']);
const stat=f=>fs.lstatSync(f,{throwIfNoEntry:false});
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
function ordinary(file,dir=false){
  const s=stat(file);
  check((dir?s?.isDirectory():s?.isFile()&&s.nlink===1)&&!s.isSymbolicLink()&&same(realPath(file),file),'unsafe-update-path');
}
function read(file){
  ordinary(file);
  check(stat(file).size<=1024*1024,'unrecognized-install');
  return fs.readFileSync(file);
}
const hash=b=>createHash('sha256').update(b).digest();
function fingerprint(items){
  const h=createHash('sha256');
  for(const [name,data] of items)h.update(name).update('\0').update(hash(data));
  return h.digest('base64');
}
function inspect(){
  policy.host();
  check(['win32','darwin'].includes(process.platform)&&Number(process.versions.node.split('.')[0])>=24,'requires-windows-or-macos-node24');
  const mac=process.platform==='darwin',home=os.homedir();
  const {root,skill,alternate}=mac?require('./mac.cjs').locations(home):{root:path.join(home,'Documents','Codex','AgentLink'),
    skill:path.join(home,'.codex','skills','agentlink'),alternate:path.join(home,'.agents','skills','agentlink')};
  const client=path.join(skill,'scripts'),worker=path.join(home,'.gemini','config','sidecars','agentlink');
  const google=!!stat(worker);
  check(!stat(alternate),'skill-conflict');
  for(const d of [home,root,skill,client,...google?[worker]:[]])ordinary(d,true);
  const roles={client, ...google?{worker}:{}},plan=[],versions=new Set();
  for(const version of ['4.5.0','4.5.1','4.5.2','4.5.3'])check(!stat(path.join(root,'update-'+version+'.pending')),'finish-previous-update');
  const pending=path.join(root,'update-4.5.4.pending');
  const recovery=stat(pending)?read(pending).toString('utf8'):null;
  check(recovery===null||/^backup-4\.(?:4\.1|5\.[0123])-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(recovery),'recovery-changed');
  const backup=recovery&&path.join(root,recovery),images=[];
  if(backup)ordinary(backup,true);
  let config;
  for(const [role,dir]of Object.entries(roles)){
    const profile=read(path.join(dir,'pair.json'));
    const cfg=JSON.parse(profile.toString('utf8'));
    check(cfg?.format===2&&cfg.root===root&&typeof cfg.project==='string'&&path.isAbsolute(cfg.project)&&
      typeof cfg.exe==='string'&&path.isAbsolute(cfg.exe)&&Object.keys(cfg).sort().join(',')==='exe,format,project,root'&&
      (!config||config.equals(profile)),'unrecognized-install');
    check(!/^\\\\/.test(cfg.project)&&!/^\\\\/.test(cfg.exe)&&stat(cfg.project)?.isDirectory()&&
      fs.statSync(require('./executables.cjs').codexExecutable(cfg.exe),{throwIfNoEntry:false})?.isFile(),'missing-original');
    config=profile;
    if(backup)ordinary(path.join(backup,role),true);
    if(role==='worker'){
      const descriptor=JSON.parse(read(path.join(dir,'sidecar.json')).toString('utf8'));
      check(descriptor.restart_policy==='never'&&JSON.stringify(descriptor.args)===JSON.stringify(['--no-warnings',path.join(worker,'worker.cjs')]),'unrecognized-install');
    }
    const names=[...files[role],...role==='client'?['SKILL.md']:[]].sort();
    const before=[],after=[];
    for(const name of names){
      const dst=path.join(name==='SKILL.md'?skill:dir,name);
      const bytes=read(path.join(__dirname,name));
      if(name==='use-policy.cjs')policy.verify(bytes);
      after.push([name,bytes]);
      const previous=stat(dst)?read(dst):null;
      const initial=backup?(!recovery.startsWith('backup-4.5.3-')&&name==='executables.cjs'||recovery.startsWith('backup-4.4.1-')&&additions.has(name)?null:read(path.join(backup,role,name))):previous;
      if(backup)check(previous?.equals(bytes)||(!initial?!previous:initial.equals(previous)),'recovery-changed');
      images.push({role,name,initial,bytes});
      if(initial)before.push([name,initial]);
      else check(name==='executables.cjs'||additions.has(name),'unrecognized-install');
      if(!previous?.equals(bytes))plan.push({role,name,dst,bytes,previous});
    }
    check(fingerprint(after)===current[role],'release-mismatch');
    const prior=fingerprint(before);
    const match=[...baselines].find(([,digest])=>digest[role]===prior);
    check(match||(!backup&&prior===current[role]),'unrecognized-install');
    versions.add(match?match[0]:'4.5.4');
  }
  check(versions.size===1,'unrecognized-install');
  const [from]=versions;
  if(backup)check(recovery.startsWith('backup-'+from+'-'),'recovery-changed');
  const manifest=JSON.stringify({from,to:'4.5.4',google,entries:images.map(({role,name,initial,bytes})=>({
    role,name,old:initial?hash(initial).toString('base64'):null,next:hash(bytes).toString('base64')}))});
  if(backup)check(read(path.join(backup,'update-plan.json')).toString('utf8')===manifest,'recovery-changed');
  if(plan.length||backup){
    const config=path.join(home,'.gemini','config','config.json');
    if(google&&stat(config)){
      const doc=JSON.parse(read(config).toString('utf8').replace(/^\uFEFF/,''));
      const entries=doc?.sidecars??{};
      check(typeof entries==='object'&&!Array.isArray(entries)&&
        Object.keys(entries).every(k=>k.toLowerCase()!=='agentlink'||(k==='agentlink'&&entries[k]?.enabled===false)),'receiver-enabled');
    }
    const patch=path.join(home,'.dsh','profiles','desktop','cordis.patch.yml');
    if(stat(patch))check(!read(patch).includes('# AgentLink desktop begin v1'),'desktop-plugin');
  }
  return {root,google,plan,from,pending,backup,images,manifest};
}
function idle(root,apply,handles){
  for(const file of ['maintenance-lock.sqlite','worker-lock.sqlite','ds-pair-lock.sqlite','agentlink.sqlite','partners.sqlite']){
    const f=path.join(root,file),lock=file.endsWith('-lock.sqlite');
    if(!stat(f)){
      if(!apply||!lock)continue;
      fs.closeSync(fs.openSync(f,'wx',0o600));
    }
    ordinary(f);
    const db=new DatabaseSync(f,{timeout:0,readOnly:!apply,allowExtension:false});handles.push(db);
    db.exec('PRAGMA trusted_schema=OFF');
    if(apply)db.exec(lock?'BEGIN EXCLUSIVE':'BEGIN IMMEDIATE');
    db.prepare('PRAGMA schema_version').get();
    if(lock)continue;
    const found=(name,where)=>db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name)&&
      db.prepare('SELECT 1 FROM '+name+' WHERE '+where+' LIMIT 1').get();
    const live=' AND (deadline IS NULL OR deadline>'+Date.now()+')';
    if(file==='partners.sqlite')check(!found('ds_jobs',"status='running'"+live),'update-busy');
    else{
      const now=Date.now();
      const has=table=>!!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table);
      const observing=has('jobs')&&db.prepare('PRAGMA table_info(jobs)').all().some(c=>c.name==='observed');
      const checking=observing?" OR (status='sent' AND observed<deadline AND observed>"+(now-35000)+")":"";
      check(!found('jobs',"((status IN ('pending','held','sending','sent') OR notify='sending' OR postState='waiting')"+live+")"+checking)&&
        !found('route_checks',"state IN ('pending','checking')"+live),'update-busy');
      // Ordinary unreviewed deliveries still block the update. Only a study
      // provably past its own review time may be left for later rejection.
      let outstanding='digest IS NOT NULL AND verdict IS NULL';
      if(has('studies')){
        const until="CASE WHEN state='staged' THEN coalesce(json_extract(data,'$.reviewDeadline'),json_extract(data,'$.deadline')) ELSE json_extract(data,'$.deadline') END";
        check(!found('studies',"state IN ('active','ready','staged') AND (typeof("+until+")<>'integer' OR "+until+">"+now+")"),'update-busy');
        outstanding+=" AND NOT EXISTS (SELECT 1 FROM studies s WHERE s.head=deliveries.job AND s.state='staged')";
      }
      check(!found('deliveries',outstanding),'update-busy');
    }
  }
}
function unchanged(file,previous){
  return previous?stat(file)&&read(file).equals(previous):!stat(file);
}
function replace(file,bytes,previous){
  const tmp=path.join(path.dirname(file),'.agentlink-update-'+randomUUID()+'.tmp');
  const fd=fs.openSync(tmp,'wx',0o600);
  let owned=true;
  try{
    try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
    check(read(tmp).equals(bytes)&&unchanged(file,previous),'update-changed');
    fs.renameSync(tmp,file);owned=false;
  }finally{if(owned&&stat(tmp)?.isFile())fs.unlinkSync(tmp);}
}
function install(snapshot){
  const {plan,root}=snapshot;
  const folder=snapshot.backup||path.join(root,'backup-'+snapshot.from+'-'+randomUUID());
  if(!snapshot.backup)fs.mkdirSync(folder,{mode:0o700});
  if(!snapshot.backup)for(const role of new Set(snapshot.images.map(r=>r.role)))fs.mkdirSync(path.join(folder,role),{mode:0o700});
  const written=[];
  try{
    if(!snapshot.backup)for(const r of snapshot.images)if(r.initial){
      const f=path.join(folder,r.role,r.name);
      fs.writeFileSync(f,r.initial,{flag:'wx',mode:0o600});
      check(read(f).equals(r.initial),'backup-failed');
    }
    if(!snapshot.backup){
      const planFile=path.join(folder,'update-plan.json');
      fs.writeFileSync(planFile,snapshot.manifest,{flag:'wx',mode:0o600});
      check(read(planFile).toString('utf8')===snapshot.manifest,'backup-failed');
      const fd=fs.openSync(snapshot.pending,'wx',0o600);
      try{fs.writeFileSync(fd,path.basename(folder));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
    }
    for(const r of plan){
      replace(r.dst,r.bytes,r.previous);written.push(r);
      check(read(r.dst).equals(r.bytes),'copy-failed');
    }
    const after=inspect();
    check(after.google===snapshot.google&&after.plan.length===0&&after.backup===folder,'update-changed');
    fs.unlinkSync(snapshot.pending);
  }catch(error){
    let failed=false;
    for(const r of written.reverse()){
      try{
        check(unchanged(r.dst,r.bytes),'update-changed');
        if(r.previous)replace(r.dst,r.previous,r.bytes);
        else fs.unlinkSync(r.dst);
      }catch{failed=true;}
    }
    check(!failed,'manual-restore-required');
    throw error;
  }
}
function main(args){
  const handles=[];
  let drain=false;
  console.error(policy.notice);
  try{
    const apply=args[0]==='--apply';
    if(apply)check(args.length===2&&args[1]==='--acknowledge-notice','notice-required');
    else check(args.length===1&&args[0]==='--check','usage');
    const s=inspect();
    if(s.plan.length||s.backup){
      idle(s.root,apply,handles);
      if(apply){
        const fresh=inspect();
        check(fresh.google===s.google&&fresh.from===s.from&&fresh.backup===s.backup,'update-changed');
        drain=s.google;
        install(fresh);
      }
    }
    console.log(JSON.stringify({from:s.from,to:'4.5.4',status:(s.plan.length||s.backup)?(apply?'updated':'ready'):'current',
      antigravity:s.google,recovering:!!s.backup,files:s.plan.length}));
  }catch(e){
    const code=[5,6].includes(e.errcode)?'update-busy':/^[a-zA-Z0-9_-]{1,55}$/.test(e.code||'')?e.code:'update-failed';
    console.error(JSON.stringify({error:code}));process.exitCode=1;
  }finally{
    // Release data before startup locks. An old client waiting on the
    // database should observe maintenance while the receiver is still off.
    for(const [i,db] of handles.entries())if(i>=3&&drain)db.close();
    if(drain)Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,800);
    for(const db of (drain?handles.slice(0,3):handles).reverse())db.close();
  }
}
if(require.main===module)main(process.argv.slice(2));
module.exports={main};
