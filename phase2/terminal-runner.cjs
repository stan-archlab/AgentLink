'use strict';
// The terminal gets a permission-limited Node entry point and one read-only
// packet. No DB, child processes, socket, write permissions, or local project
// modules are needed. Only reviewed, trusted node:test files are admissible.
const fs=require('node:fs'),path=require('node:path');
const {createHmac,createHash}=require('node:crypto');
const {run}=require('node:test');
const sha=data=>createHash('sha256').update(data).digest('hex');
const stop=reason=>{throw Object.assign(Error(reason),{code:reason});};
function readFifo(dir){
  const until=Date.now()+5000,pause=new Int32Array(new SharedArrayBuffer(4));
  const name=path.join(dir,'start.once'),buf=Buffer.alloc(64);
  const st=fs.lstatSync(dir);
  if(!st.isDirectory()||st.uid!==process.getuid()||(st.mode&0o777)!==0o700)stop('test-data-unavailable');
  const fd=fs.openSync(name,fs.constants.O_RDONLY|fs.constants.O_NONBLOCK|fs.constants.O_NOFOLLOW);
  try{
    const pipe=fs.fstatSync(fd);
    if(!pipe.isFIFO()||pipe.uid!==process.getuid()||(pipe.mode&0o777)!==0o600)stop('test-data-unavailable');
    while(Date.now()<until){
      let size=0;
      try{size=fs.readSync(fd,buf,0,buf.length,null);}catch(e){if(e.code!=='EAGAIN')throw e;}
      if(size===buf.length)return buf.toString('utf8');
      if(size||!fs.existsSync(dir))stop('test-stopped');
      Atomics.wait(pause,0,0,25);
    }
    stop('test-stopped');
  }finally{fs.closeSync(fd);buf.fill(0);}
}
function manifest(dir,job,target){
  if(!path.isAbsolute(dir)||!/^[0-9a-f]{16}$/.test(job)||!/^[0-9a-f-]{36}$/.test(target))stop('invalid-request');
  // The terminal holds a read-only, exclusive handle until this program
  // finishes. The receiver moves the ticket before allowing the test to run.
  const ticket=process.platform==='darwin'?readFifo(dir):fs.readFileSync(0,'utf8').trim();
  if(!/^[a-f0-9]{64}$/.test(ticket))stop('test-stopped');
  const key=Buffer.from(ticket,'hex');
  const file=path.join(dir,'lease.json'),until=Date.now()+5000;
  const pause=new Int32Array(new SharedArrayBuffer(4));
  while(!fs.existsSync(file)){
    if(Date.now()>until||!fs.existsSync(dir))stop('test-stopped');
    Atomics.wait(pause,0,0,30);
  }
  const raw=fs.readFileSync(file);
  const {lease:m,mac}=JSON.parse(raw);
  const direct=path.basename(dir).startsWith('proof-'),canon=p=>process.platform==='win32'?p.toLowerCase():p;
  if(!m||createHmac('sha256',key).update(JSON.stringify(m)).digest('hex')!==mac)stop('invalid-packet');
  if(m.job!==job||m.target!==target||m.version!==(direct?3:2)||typeof m.deadline!=='number'||
      !/^[0-9a-f]{64}$/.test(m.digest)||
      !Array.isArray(m.files)||!m.files.length||m.files.length>12)stop('invalid-packet');
  if(path.dirname(__filename)!==dir||sha(fs.readFileSync(__filename))!==m.runner)stop('test-changed');
  const root=canon(process.cwd());
  if(direct&&(root!==m.project||process.permission.has('fs.read',root)))stop('wrong-project');
  const paths=m.files.map(([name,digest],i)=>{
    if(!/^[\p{L}\p{N}_][\p{L}\p{N}_ /.-]*\.cjs$/u.test(name)||(!i&&!name.endsWith('.test.cjs'))||
      !name.split('/').every(p=>/^[\p{L}\p{N}_]/u.test(p)&&!/[ .]$/.test(p)))stop('invalid-input');
    const f=direct?path.join(root,name):path.join(dir,'src',name);
    const st=fs.lstatSync(f);
    // On Windows a restricted process can read f but realpathSync.native
    // can fail with EPERM. Keep the path comparison and the content check.
    if(!st.isFile()||st.nlink!==1||st.size>1048576||canon(fs.realpathSync(f))!==canon(f)||sha(fs.readFileSync(f))!==digest)stop('test-changed');
    return f;
  });
  if(direct){
    const wanted=['--no-warnings','--permission','--allow-fs-read='+dir,...paths.map(p=>'--allow-fs-read='+p)];
    if(wanted.length!==process.execArgv.length||wanted.some((p,i)=>canon(p)!==canon(process.execArgv[i])))stop('unexpected-flags');
  }
  const active=()=>{
    try{return Date.now()<m.deadline&&fs.readFileSync(file).equals(raw);}
    catch{return false;}
  };
  if(!active())stop('test-stopped');
  const verify=()=>paths.every((p,i)=>sha(fs.readFileSync(p))===m.files[i][1]);
  return {m,key,entry:paths[0],active,verify:direct?verify:null};
}

// Public, fixed diagnostic shipped alongside the product. It has no project
// argument, file-writing option, network call, database or startup file.
function installed(job,target,until){
  if(!/^[0-9a-f]{16}$/.test(job)||!/^[0-9a-f-]{36}$/.test(target)||!/^\d{13}$/.test(until))stop('invalid-request');
  const deadline=Number(until);
  if(deadline<=Date.now()||deadline>Date.now()+7200000)stop('test-stopped');
  const paths=['quota.test.cjs','quota.cjs','terminal-runner.cjs'].map(f=>path.join(__dirname,f));
  const expected=['--no-warnings','--permission',...paths.map(f=>'--allow-fs-read='+f)];
  if(JSON.stringify(process.execArgv)!==JSON.stringify(expected)||process.permission.has('fs.read',__dirname))stop('unexpected-flags');
  const hashes=paths.map(f=>sha(fs.readFileSync(f)));
  const digest=sha(JSON.stringify(['installed-quota-v1',job,target,deadline,hashes]));
  const active=()=>Date.now()<deadline;
  return {m:{digest,deadline},key:null,entry:paths[0],active};
}
function main(args){
  const self=args[0]==='agentlink-quota';
  if(args.length!==(self?4:3)||process.env.CODEX_THREAD_ID||!process.permission||!process.execArgv.includes('--permission')||
     process.permission.has('child')||process.permission.has('fs.write'))stop('wrong-runner');
  const [dir,job,target]=args;
  const direct=!self&&path.basename(dir).startsWith('proof-');
  if(direct&&(!path.isAbsolute(dir)||process.execArgv.length<4||process.execArgv.length>15||
    process.execArgv[0]!=='--no-warnings'||process.execArgv[1]!=='--permission'||process.execArgv[2]!=='--allow-fs-read='+dir||
    process.execArgv.slice(3).some(a=>!a.startsWith('--allow-fs-read='))||process.permission.has('fs.read',path.dirname(dir))))stop('unexpected-flags');
  if(!self&&!direct&&(JSON.stringify(process.execArgv)!==JSON.stringify(['--no-warnings','--permission','--allow-fs-read='+dir])||
      process.permission.has('fs.read',path.dirname(dir))))stop('unexpected-flags');
  const {m,key,entry,active,verify}=self?installed(job,target,args[3]):manifest(dir,job,target);
  const started=Date.now(),budget=Math.min(30000,m.deadline-started);
  if(budget<=0)stop('test-stopped');
  for(const k of Object.keys(process.env))if(!/^(SystemRoot|WINDIR)$/i.test(k))delete process.env[k];
  // A test's console cannot supply the result line or leak its debug output.
  // An exit handler cannot wait for a buffered write to a terminal pipe.
  const out=text=>fs.writeSync(1,text),err=text=>fs.writeSync(2,text);
  const quiet=(_d,enc,cb)=>{const fn=typeof enc==='function'?enc:cb;if(typeof fn==='function')fn();return true;};
  process.stdout.write=quiet;process.stderr.write=quiet;
  let summary,skippedSuites=0,todoSuites=0,fileFallback=false,issue=null;
  const watchdog=setInterval(()=>{
    if(!active()||Date.now()-started>=budget){
      issue='test-stopped';process.exit(2);
    }
  },100);
  watchdog.unref();
  process.once('exit',code=>{
    const finished=Date.now();
    if(verify){try{if(!verify())issue='test-changed';}catch{issue='test-changed';}}
    if(!summary||issue||!active()||finished-started>budget){
      err('AgentLink test stopped: '+(issue||'no-live-summary')+'\n');process.exitCode=2;return;
    }
    const c=summary.counts;
    const fallback=fileFallback&&c.tests===1&&c.passed===1;
    const extras=[['F',c.failed],['C',c.cancelled],['S',c.skipped],['T',c.todo],['G',skippedSuites],['U',todoSuites]]
      .filter(([,n])=>n).map(([k,n])=>k+n);
    const line=['RESULT',job,started+'+'+(finished-started),code,
      (fallback?0:c.passed)+'/'+(fallback?0:c.tests),...extras].join(' ');
    const tag=(self?createHash('sha256'):createHmac('sha256',key)).update(
      JSON.stringify([self?'installed-stdout-v1':'node-stdout-v1',target,m.digest,line])).digest('hex').slice(0,32);
    out(line+' '+tag+'\n');
  });
  const stream=run({files:[entry],isolation:'none',timeout:budget});
  stream.on('error',()=>{issue='test-runner-error';process.exitCode=2;});
  stream.on('data',({type,data})=>{
    if(type==='test:summary'&&!data.file){
      summary=data;
      if(!data.success)process.exitCode=1;
    }else if(type==='test:pass'||type==='test:fail'){
      if(data.details?.type==='suite'){if(data.skip)skippedSuites++;if(data.todo)todoSuites++;}
      if(data.name===entry&&data.file===entry&&data.line===1&&data.column===1)fileFallback=true;
    }
  });
}
if(require.main===module){
  try{main(process.argv.slice(2));}
  catch(e){
    fs.writeSync(2,'AgentLink test stopped: '+(/^[a-zA-Z0-9_-]{1,48}$/.test(e.code||'')?e.code:'invalid-packet')+'\n');
    process.exitCode=2;
  }
}
