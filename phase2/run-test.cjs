'use strict';
// Only invoked from the selected Antigravity conversation's terminal. The
// relay itself never executes a test or interprets an incoming shell command.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFile}=require('node:child_process');
const {hash,snapshot,fingerprint}=require('./assignment.cjs');
const {connect,validated}=require('./test-link.cjs');
const {check}=require('./routing.cjs');

function parseResult(stdout,stderr,exitCode){
  const text=stdout.trimEnd().replace(/\r\n/g,'\n');
  const match=text.match(/(?:^|\n)# tests (\d+)\n# suites \d+\n# pass (\d+)\n# fail (\d+)\n# cancelled (\d+)\n# skipped (\d+)\n# todo (\d+)\n# duration_ms [\d.]+$/);
  // An empty script has no TAP summary. A syntax error can exit before
  // registering a test. Neither is a successful run, even with status zero.
  const [tests,passed,failed,cancelled,skipped,todo]=match?match.slice(1).map(Number):[0,0,0,0,0,0];
  check([tests,passed,failed,cancelled,skipped,todo].every(Number.isSafeInteger)&&tests===passed+failed+cancelled+skipped+todo,'invalid-test-report');
  // Node omits skipped suites from its test-level skipped counter.
  const directives=[...text.matchAll(/^ *(?:not )?ok \d+[^\n]* # (SKIP|TODO)\b[^\n]*\n +---\n +duration_ms: [\d.]+\n +type: 'suite'$/gm)];
  const skippedSuites=directives.filter(m=>m[1]==='SKIP').length;
  const todoSuites=directives.length-skippedSuites;
  return validated({exitCode,tests,passed,failed,cancelled,skipped,todo,skippedSuites,todoSuites,outputDigest:hash(JSON.stringify([exitCode,stdout,stderr]))});
}
function execute(parts,active,deadline,signal){
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'agentlink-node-'));
  return (async()=>{
    try{
      for(const item of parts){
        const dest=path.join(temp,item.name);
        fs.mkdirSync(path.dirname(dest),{recursive:true});
        fs.writeFileSync(dest,item.data,{flag:'wx'});
      }
      check(active(),'test-stopped');
      const timeout=Math.min(30000,deadline-Date.now());
      check(timeout>0,'test-stopped');
      // Run the entry directly. The Node CLI's --test file fallback counts an
      // empty file as one successful test even when it registered no cases.
      const args=['--no-warnings','--permission','--allow-fs-read='+temp,
        '--test-reporter=tap','--test-timeout='+timeout,'--require','node:test',parts[0].name];
      const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(SystemRoot|WINDIR)$/i.test(k)));
      return await new Promise((resolve,reject)=>{
        let stopped=false;
        const child=execFile(process.execPath,args,{cwd:temp,env,windowsHide:true,shell:false,timeout,maxBuffer:512*1024},(error,stdout,stderr)=>{
          clearInterval(timer);
          signal.removeEventListener('abort',terminate);
          try{
            check(!stopped&&active(),'test-stopped');
            check(!error||!error.killed&&!error.signal&&Number.isInteger(error.code),'test-runner-error');
            resolve(parseResult(stdout,stderr,error?.code??0));
          }catch(e){reject(e);}
        });
        function terminate(){
          stopped=true;
          if(child.exitCode===null&&!child.killed)child.kill();
        }
        signal.addEventListener('abort',terminate,{once:true});
        const timer=setInterval(()=>{if(!active())terminate();},200);
      });
    }finally{
      fs.rmSync(temp,{force:true,recursive:true,maxRetries:3});
    }
  })();
}

async function run(args){
  return connect(args,row=>{
    let parts;
    try{parts=snapshot(row.project,row.files);}
    catch(e){throw Object.assign(Error('test-input'),{code:['EACCES','EPERM'].includes(e.code)?'test-input-denied':'test-input-unavailable'});}
    check(fingerprint(row,parts)===row.digest,'test-changed');
    return parts;
  },execute);
}
if(require.main===module){
  (async()=>{
    const home=os.homedir();
    const dir=path.join(home,'.gemini','config','sidecars','agentlink');
    const apple=process.platform==='darwin';
    const expected=apple?JSON.parse(fs.readFileSync(path.join(dir,'sidecar.json'),'utf8')).command:path.join(home,'.cache','codex-runtimes','codex-primary-runtime','dependencies','node','bin','node.exe');
    check(!process.env.CODEX_THREAD_ID&&__dirname===dir&&(apple?
      process.execPath===expected:process.execPath.toLowerCase()===expected.toLowerCase()),'wrong-runner');
    return run(process.argv.slice(2));
  })().then(text=>console.log(text)).catch(e=>{
    console.error('AgentLink test stopped:',/^[a-zA-Z0-9_-]{1,48}$/.test(e.code||'')?e.code:'test-execution-error');
    process.exitCode=1;
  });
}
module.exports={run};
