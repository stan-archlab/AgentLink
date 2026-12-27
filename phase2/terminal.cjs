'use strict';
// Host side. Only the already running receiver handles SQLite. The paired
// native terminal reads a short-lived snapshot and returns one stdout line.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createHash,createHmac,timingSafeEqual,randomBytes}=require('node:crypto');
const {hash,snapshot,fingerprint}=require('./assignment.cjs');
const {check,realPath}=require('./routing.cjs');
const apple=process.platform==='darwin'?require('./mac.cjs'):null;
// The Mac runner receives a single ticket via a FIFO, never in argv.
// Only the host can publish. A missing reader returns immediately.
function takeFifo(ticket){
  let fd;
  try{
    fd=fs.openSync(ticket,fs.constants.O_WRONLY|fs.constants.O_NONBLOCK|fs.constants.O_NOFOLLOW);
  }catch(e){if(e.code==='ENXIO')return null;throw e;}
  try{
    const st=fs.fstatSync(fd),named=fs.lstatSync(ticket);
    check(st.isFIFO()&&st.nlink===1&&st.ino===named.ino&&st.dev===named.dev&&
      st.uid===process.getuid()&&(st.mode&0o777)===0o600,'test-data-unavailable');
    fs.unlinkSync(ticket);
    return fd;
  }catch(e){fs.closeSync(fd);throw e;}
}
function macCommand(j,dir,inputs=[]){
  check(/^[0-9a-f]{16}$/.test(j.id)&&require('./routing.cjs').uuid(j.target),'invalid-target');
  check([dir,...inputs].every(p=>path.isAbsolute(p)&&!/[?*]/.test(p)),'invalid-test-path');
  return [process.execPath,'--no-warnings','--permission',...[dir,...inputs].map(p=>'--allow-fs-read='+p),
    path.join(dir,'terminal-runner.cjs'),dir,j.id,j.target].map(apple.quote).join(' ');
}

// Accept only the installation's own Sidecar data directory. A project,
// message, database row or arbitrary environment path cannot name a root.
function dataRoot(ctx){
  const error='test-data-unavailable';
  const normalized=f=>process.platform==='win32'?path.resolve(f).toLowerCase():path.resolve(f);
  try{
    check(ctx&&path.isAbsolute(ctx.home),error);
    let current=ctx.home;
    for(const part of ['.gemini','antigravity','sidecar_data','agentlink','data']){
      current=path.join(current,part);
      const st=fs.lstatSync(current);
      check(st.isDirectory()&&!st.isSymbolicLink(),error);
    }
    check(normalized(realPath(current))===normalized(current),error);
    if(ctx.data!=null)check(path.isAbsolute(ctx.data)&&normalized(ctx.data)===normalized(current),error);
    return current;
  }catch{check(false,error);}
}

function workRoot(ctx){
  const error='test-data-unavailable';
  try{
    check(ctx?.base&&ctx.seed&&path.isAbsolute(ctx.base)&&path.resolve(ctx.base)===path.resolve(ctx.seed),error);
    const d=path.join(ctx.base,'work');
    for(const dir of [ctx.base,d]){
      const stat=fs.lstatSync(dir);
      check(stat.isDirectory()&&!stat.isSymbolicLink()&&path.relative(dir,realPath(dir))==='',error);
    }
    return d;
  }catch{check(false,error);}
}
// The Windows workspace can inherit broad permissions. Apply a protected
// DACL at creation of this one empty, randomly named directory only. Never
// change existing ACLs. Only read or create files after checking that DACL.
const privateSpace=String.raw`
$ErrorActionPreference='Stop'
$dir=$env:AGENTLINK_STAGING
$user=[System.Security.Principal.WindowsIdentity]::GetCurrent().User
$system=[System.Security.Principal.SecurityIdentifier]::new('S-1-5-18')
$flags=[System.Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit'
if($env:AGENTLINK_CREATE -eq 'yes'){
  if([IO.Directory]::Exists($dir) -or [IO.File]::Exists($dir)){ throw 'already-exists' }
  $acl=[System.Security.AccessControl.DirectorySecurity]::new()
  $acl.SetAccessRuleProtection($true,$false)
  $acl.SetOwner($user)
  foreach($sid in @($user,$system)){
    $rule=[System.Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl',$flags,'None','Allow')
    $acl.AddAccessRule($rule)
  }
  [void][IO.Directory]::CreateDirectory($dir,$acl)
}
$item=[IO.DirectoryInfo]::new($dir)
if(!$item.Exists -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'invalid-path'}
$actual=$item.GetAccessControl()
$rules=$actual.GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier])
if(!$actual.AreAccessRulesProtected -or $actual.GetOwner([System.Security.Principal.SecurityIdentifier]).Value -ne $user.Value -or $rules.Count -ne 2){throw 'not-private'}
foreach($sid in @($user,$system)){
  $matching=@($rules | Where-Object { $_.IdentityReference.Value -eq $sid.Value -and $_.AccessControlType -eq 'Allow' -and !$_.IsInherited -and $_.InheritanceFlags -eq $flags -and $_.PropagationFlags -eq 'None' -and $_.FileSystemRights -eq 'FullControl' })
  if($matching.Count -ne 1){throw 'incorrect-access'}
}
[Console]::WriteLine('private-ok')
`;
function checkPrivate(dir,create=false){
  if(apple){
    try{
      if(create)fs.mkdirSync(dir,{mode:0o700});
      const st=fs.lstatSync(dir);
      check(st.isDirectory()&&st.uid===process.getuid()&&(st.mode&0o777)===0o700&&
        path.relative(realPath(dir),dir)==='','test-data-unavailable');
      return;
    }catch{check(false,'test-data-unavailable');}
  }
  const {execFileSync}=require('node:child_process');
  const exe=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(SystemRoot|WINDIR|PATH|PATHEXT|ComSpec|USERPROFILE|TEMP|TMP|ProgramFiles)$/i.test(k)));
  env.AGENTLINK_STAGING=dir;env.AGENTLINK_CREATE=create?'yes':'no';
  try{
    const out=execFileSync(exe,['-NoProfile','-NonInteractive','-NoLogo','-Command',privateSpace],
      {windowsHide:true,env,shell:false,timeout:6500,encoding:'utf8',stdio:['ignore','pipe','pipe']});
    check(out.trim()==='private-ok','test-data-unavailable');
  }catch{check(false,'test-data-unavailable');}
}
function dirId(dir){
  const stat=fs.lstatSync(dir,{bigint:true});
  check(stat.isDirectory()&&!stat.isSymbolicLink()&&stat.ino!==0n&&path.relative(dir,realPath(dir))==='','invalid-packet-path');
  return stat.dev+'-'+stat.ino+'-'+stat.birthtimeNs;
}

// The direct channel places only the one-use lease and runner in a new
// private subdirectory of the approved workspace. Test inputs stay in place.
function proofRoot(ctx,project){
  check(ctx?.seed&&path.isAbsolute(project)&&fs.lstatSync(project).isDirectory()&&
    path.relative(realPath(project),project)==='','test-data-unavailable');
  return path.relative(ctx.seed,project)===''?workRoot(ctx):project;
}
function erase(root,slug,identity){
  check(/^(?:packet|bundle|trial|proof)-[0-9a-f]{16}-[0-9a-f]{24}$/.test(slug),'invalid-packet-name');
  const dir=path.join(root,slug);
  const st=fs.lstatSync(dir,{throwIfNoEntry:false});
  if(!st)return;
  check(st.isDirectory()&&!st.isSymbolicLink(),'invalid-packet-path');
  if(slug.startsWith('trial-')||slug.startsWith('proof-'))check(identity&&dirId(dir)===identity,'invalid-packet-path');
  // Only remove the randomly named directory that this receiver reserved.
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:3,retryDelay:40});
}
function cleanup({all,change},root,ctx){
  const stale=all("SELECT p.job,p.slug,p.identity,j.project FROM test_packets p LEFT JOIN jobs j ON j.id=p.job "+
    "WHERE j.id IS NULL OR j.status NOT IN ('sending','sent')");
  for(const p of stale){
    try{
      check(/^[0-9a-f]{16}$/.test(p.job)&&p.slug.split('-')[1]===p.job,'invalid-packet-name');
      const base=p.slug.startsWith('proof-')?proofRoot(ctx,p.project):p.slug.startsWith('trial-')?workRoot(ctx):p.slug.startsWith('bundle-')?dataRoot(ctx):root;
      erase(base,p.slug,p.identity);
      change('DELETE FROM test_packets WHERE job=? AND slug=?',p.job,p.slug);
    }catch{} // Leave the inventory row for a later cleanup attempt.
  }
}
function parse(line,j,digest,key,earliest,latest){
  if(typeof line!=='string'||line.length>250||line.length<60)return null;
  const split=line.lastIndexOf(' '),token=line.slice(split+1),payload=line.slice(0,split);
  if(!/^[0-9a-f]{32}$/.test(token))return null;
  const tag=(key===null?createHash('sha256'):createHmac('sha256',key)).update(
    JSON.stringify([key===null?'installed-stdout-v1':'node-stdout-v1',j.target,digest,payload])).digest().subarray(0,16);
  if(!timingSafeEqual(tag,Buffer.from(token,'hex')))return null;
  const fields=payload.split(' ');
  if(fields[0]!=='RESULT'||fields[1]!==j.id||!/^\d{13}\+\d{1,5}$/.test(fields[2])||
      !/^\d{1,3}$/.test(fields[3])||!/^\d{1,8}\/\d{1,8}$/.test(fields[4]))return null;
  const [started,elapsed]=fields[2].split('+').map(Number),finished=started+elapsed;
  if(started<earliest||finished>latest||elapsed>30000)return null;
  const [passed,tests]=fields[4].split('/').map(Number);
  const exitCode=Number(fields[3]);
  const extras={F:0,C:0,S:0,T:0,G:0,U:0};
  for(const item of fields.slice(5)){
    if(!/^[FCSTGU][1-9]\d{0,7}$/.test(item)||extras[item[0]])return null;
    extras[item[0]]=Number(item.slice(1));
  }
  const {F:failed,C:cancelled,S:skipped,T:todo,G:skippedSuites,U:todoSuites}=extras;
  if(passed+failed+cancelled+skipped+todo!==tests)return null;
  const outcome=exitCode||failed?'failed':!tests||cancelled||skipped||todo||skippedSuites||todoSuites?'incomplete':'passed';
  const result={outcome,exitCode,tests,passed,failed,cancelled,skipped,todo,skippedSuites,todoSuites,summaryDigest:hash(payload)};
  return {result,started,finished};
}

// The built-in diagnostic never consumes a cross-workspace packet. Its
// checksum binds public inputs to one response, not to a person's identity.
function selfcheck(sql,j,now,dispose,seed){
  const {q,change}=sql;
  const permit=hash(j.task.grant);
  const current=()=>q("SELECT t.files,t.digest,j.status,j.sent FROM jobs j JOIN test_runs t ON t.job=j.id "+
    "JOIN thread_routes r ON r.project=j.project AND r.source=j.source AND r.target=j.target AND r.box=j.box "+
    "WHERE j.id=? AND j.project=? AND j.source=? AND j.target=? AND j.deadline>? AND j.action='test' "+
    "AND j.status IN ('sending','sent') AND r.state='bound' AND t.method='selfcheck' AND t.state='dispatched' AND t.permit=?",
    j.id,seed,j.source,j.target,now(),permit);
  const row=current();
  const files=require('./assignment.cjs').builtinFiles;
  check(j.project===seed&&row?.status==='sending'&&row.files===JSON.stringify(files),'invalid-test');
  const inputs=snapshot(seed,files);
  check(fingerprint(j,inputs)===row.digest,'test-changed');
  const installed=snapshot(realPath(__dirname),['quota.test.cjs','quota.cjs','terminal-runner.cjs']);
  check(inputs.every((part,i)=>installed[i].digest===part.digest),'test-changed');
  const digest=hash(JSON.stringify(['installed-quota-v1',j.id,j.target,j.deadline,installed.map(p=>p.digest)]));
  let closed=false,issued=false,sendingAt=null;
  const timer=setInterval(()=>{try{if(!current())stop();}catch{stop();}},300);
  timer.unref();
  function stop(){if(!closed){closed=true;clearInterval(timer);dispose(stop);}}
  function publish(){issued=!closed&&current()?.status==='sent';if(!issued)stop();}
  function prepare(line){
    const job=current();if(closed||!issued||job?.status!=='sent'||!job.sent)return false;
    if(sendingAt==null)return false;
    const proof=parse(line,j,digest,null,sendingAt,now());
    if(!proof||proof.result.tests!==8)return false;
    proof.result.evidence='installed-input-checksum';
    return ()=>!!change("UPDATE test_runs SET state='completed',started=?,finished=?,result=?,permit=NULL WHERE job=? AND state='dispatched' AND permit=?",
      proof.started,proof.finished,JSON.stringify(proof.result),j.id,permit);
  }
  function accept(line){const save=prepare(line);return !!save&&save();}
  function canSend(){
    if(closed||current()?.status!=='sending'||sendingAt!=null)return false;
    sendingAt=now();return true;
  }
  return {stop,publish,accept,prepare,canSend};
}
function selfInstructions(j){
  const exe=path.join(os.homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node','bin','node.exe');
  const paths=['quota.test.cjs','quota.cjs','terminal-runner.cjs'].map(f=>path.join(__dirname,f));
  const args=[apple?process.execPath:exe,'--no-warnings','--permission',...paths.map(p=>'--allow-fs-read='+p),paths[2],
    'agentlink-quota',j.id,j.target,String(j.deadline)];
  const line=args.map(s=>"'"+s.replace(/'/g,"''")+"'").join(' ');
  const command=apple?args.map(apple.quote).join(' '):"& { $v = & "+line+"; $rc = $LASTEXITCODE; if ($v) { if (($v -split ' ')[3] -ne [string]$rc) { throw 'exit-mismatch' }; $v }; if ($rc -ne 0) { throw 'test-failed' } }";
  return [
    '【AgentLink '+j.id+' · 已授权的内置额度自检】本次仅运行 AgentLink 已安装的 8 项离线单测。只读它自带的三个程序文件，无启动文件，不读外部项目，不读配对库，不联网，不写入测试数据。',
    '请先核对自身会话 UUID 为 '+j.target+'。仅在原有沙箱允许时用自己的终端执行以下一行 '+(apple?'shell':'PowerShell')+' 一次。禁止更改命令、重试、查看额外文件、放宽权限或脱离沙箱。',
    command,
    '只将实际输出的 RESULT 行原样回传到指定回信。没有 RESULT 就按 BLOCKED 回报，并另起一行给出真实错误代号，区分终端拒绝命令、Node 无法启动、文件不可读、运行器报错。不能猜测通过数。'
  ];
}

function serve(sql,ctx,j,now,dispose){
  const direct=j.task.method==='project';
  if(direct)check(j.channel==='cli'&&j.place==='cli','project-unverified');
  const rootCheck=()=>direct?proofRoot(ctx,j.project):workRoot(ctx);
  const root=rootCheck();
  const {q,change}=sql;
  const created=now(),permit=hash(j.task.grant);
  const current=()=>direct?q("SELECT t.files,t.digest,j.status FROM jobs j JOIN test_runs t ON t.job=j.id "+
    "WHERE j.id=? AND j.project=? AND j.source=? AND j.target=? AND j.channel='cli' AND j.deadline>? AND j.action='test' "+
    "AND j.status IN ('sending','sent') AND t.method='project' AND t.state='dispatched' AND t.permit=?",
    j.id,j.project,j.source,j.target,now(),permit):q("SELECT t.files,t.digest,j.status FROM jobs j JOIN test_runs t ON t.job=j.id "+
    "JOIN thread_routes r ON r.project=j.project AND r.source=j.source AND r.target=j.target AND r.box=j.box "+
    "WHERE j.id=? AND j.project=? AND j.source=? AND j.target=? AND j.deadline>? AND j.action='test' "+
    "AND j.status IN ('sending','sent') AND r.state='bound' AND t.method='terminal' AND t.state='dispatched' AND t.permit=?",
    j.id,j.project,j.source,j.target,now(),permit);
  const row=current();check(row?.status==='sending','test-stopped');
  const parts=snapshot(j.project,JSON.parse(row.files));
  check(fingerprint(j,parts)===row.digest,'test-changed');
  let launchFiles=[];
  function intact(){
    try{return launchFiles.every(([file,bytes])=>fs.lstatSync(file).isFile()&&fs.readFileSync(file).equals(bytes));}
    catch{return false;}
  }
  function unchanged(){
    if(!direct)return true;
    try{return intact()&&row.digest===fingerprint(j,snapshot(j.project,parts.map(p=>p.name)));}catch{return false;}
  }
  const slug=(direct?'proof-':'trial-')+j.id+'-'+randomBytes(12).toString('hex');
  const dir=path.join(root,slug),key=randomBytes(32);
  const ticket=path.join(dir,'start.once');
  // Windows PowerShell 5.1 uses the legacy path length for File.Open.
  check(process.platform!=='win32'||ticket.length<260,'test-data-unavailable');
  let closed=false,timer,identity=null,published=false,claimed=false,claimedAt;
  const runner=fs.readFileSync(path.join(__dirname,'terminal-runner.cjs'));
  function publish(){
    if(closed||published||current()?.status!=='sent')return stop();
    try{
      check(rootCheck()===root&&dirId(dir)===identity,'test-data-unavailable');
      if(apple){
        checkPrivate(dir);
        require('node:child_process').execFileSync('/usr/bin/mkfifo',['-m','600',ticket],
          {env:{PATH:'/usr/bin:/bin'},shell:false,timeout:3000,stdio:'ignore'});
      }else fs.writeFileSync(ticket,key.toString('hex'),{flag:'wx',mode:0o600});
      published=true;
    }catch{
      change("UPDATE jobs SET status='failed',issue='test-stopped' WHERE id=? AND status='sent'",j.id);
      stop();
    }
  }
  function observe(){
    let fifo=null;
    try{
      if(!current()||dirId(dir)!==identity)return stop();
      if(!published||claimed)return;
      // On Windows the native terminal holds an exclusive read handle, sharing
      // only rename/removal. Consume the name BEFORE releasing the test. A
      // duplicate cannot open the same ticket concurrently or after release.
      if(apple){
        checkPrivate(dir);
        fifo=takeFifo(ticket);
        if(fifo===null)return;
      }else{
        try{fs.closeSync(fs.openSync(ticket,'r'));return;}
        catch(e){if(e.code!=='EBUSY')throw e;}
        const used=path.join(dir,'claimed');
        fs.renameSync(ticket,used);
        fs.unlinkSync(used);
      }
      if(!unchanged()||current()?.status!=='sent'||!change("UPDATE test_runs SET ticketClaimed=? WHERE job=? AND permit=? "+
          "AND ticketClaimed IS NULL AND state='dispatched' AND EXISTS(SELECT 1 FROM jobs WHERE id=? AND status='sent' AND deadline>?)",
          now(),j.id,permit,j.id,now()))return stop();
      claimedAt=q('SELECT ticketClaimed FROM test_runs WHERE job=?',j.id).ticketClaimed;
      const lease={version:direct?3:2,...(direct?{project:j.project}:{}),runner:hash(runner),job:j.id,target:j.target,deadline:j.deadline,
        files:parts.map(p=>[p.name,p.digest]),digest:row.digest};
      const mac=createHmac('sha256',key).update(JSON.stringify(lease)).digest('hex');
      const staged=path.join(dir,'pending.json');
      fs.writeFileSync(staged,JSON.stringify({lease,mac}),{flag:'wx',mode:0o600});
      fs.renameSync(staged,path.join(dir,'lease.json'));
      if(fifo!==null)check(fs.writeSync(fifo,key.toString('hex'))===64,'test-stopped');
      claimed=true;
    }catch{stop();}
    finally{if(fifo!==null)fs.closeSync(fifo);}
  }
  function stop(){
    if(closed)return;
    closed=true;clearInterval(timer);dispose(stop);key.fill(0);
    try{
      // The creator might have timed out after mkdir but before the identity
      // check. Retain that entry for inspection rather than deleting by name.
      if(!identity&&fs.lstatSync(dir,{throwIfNoEntry:false}))return;
      if(identity)erase(rootCheck(),slug,identity);
      change('DELETE FROM test_packets WHERE job=? AND slug=?',j.id,slug);
    }catch{} // The database retains failed cleanup records across restarts.
  }
  try{
    check(!fs.lstatSync(dir,{throwIfNoEntry:false}),'invalid-packet-path');
    change('INSERT INTO test_packets(job,slug) VALUES(?,?)',j.id,slug);
    checkPrivate(dir,true);
    identity=dirId(dir);
    change('UPDATE test_packets SET identity=? WHERE job=? AND slug=?',identity,j.id,slug);
    fs.writeFileSync(path.join(dir,'terminal-runner.cjs'),runner,{flag:'wx',mode:0o600});
    if(direct){
      const inputs=parts.map(p=>path.join(j.project,p.name));
      check([dir,...inputs].every(p=>!/[\0-\x1f*?]/.test(p)),'invalid-test-path');
      launchFiles=[
        [path.join(dir,'terminal-runner.cjs'),runner],
        [path.join(dir,'inputs.json'),Buffer.from(JSON.stringify(inputs))],
        apple?[path.join(dir,'run.sh'),Buffer.from('#!/bin/sh\nexec '+macCommand(j,dir,inputs)+'\n')]:
          [path.join(dir,'run.cmd'),Buffer.from(projectLauncher(j),'ascii')]
      ];
      for(const [file,bytes] of launchFiles.slice(1))fs.writeFileSync(file,bytes,{flag:'wx',mode:0o600});
    }
    else for(const part of parts){
      const dest=path.join(dir,'src',part.name);
      fs.mkdirSync(path.dirname(dest),{recursive:true});
      fs.writeFileSync(dest,part.data,{flag:'wx',mode:0o600});
    }
    j.task.dir=dir;
    timer=setInterval(observe,100);
    timer.unref();
  }catch(e){stop();throw e;}
  function prepare(line){
    if(closed||!claimed||current()?.status!=='sent'||!unchanged())return false;
    const proof=parse(line,j,row.digest,key,Math.max(created,claimedAt),now());
    if(!proof)return false;
    if(direct){
      proof.result.evidence='cli-project-lease';
      if(j.expected&&proof.result.tests!==j.expected&&proof.result.outcome==='passed')proof.result.outcome='incomplete';
    }
    return ()=>!!change("UPDATE test_runs SET state='completed',started=?,finished=?,result=?,permit=NULL WHERE job=? AND state='dispatched' AND permit=?",
      proof.started,proof.finished,JSON.stringify(proof.result),j.id,permit);
  }
  function accept(line){const save=prepare(line);return !!save&&save();}
  return {stop,publish,accept,prepare,canSend:()=>!closed&&current()?.status==='sending'&&unchanged()};
}
// Keep long paths and all file names out of the text the agent must copy.
// The ASCII launcher is local, generated from fixed code and validated IDs.
// PowerShell passes a string array to Node, never evaluates the input list.
function projectLauncher(j){
  check(/^[0-9a-f]{16}$/.test(j.id)&&require('./routing.cjs').uuid(j.target),'invalid-target');
  const line=[
    "$ErrorActionPreference='Stop'",
    "$d=[IO.Path]::GetFullPath($env:AGL_LOCAL_DIR)",
    "$node=Join-Path $env:USERPROFILE '.cache\\codex-runtimes\\codex-primary-runtime\\dependencies\\node\\bin\\node.exe'",
    "$inputs=ConvertFrom-Json -InputObject ([IO.File]::ReadAllText((Join-Path $d 'inputs.json')))",
    "$params=@('--no-warnings','--permission',('--allow-fs-read='+$d))",
    "foreach($p in $inputs){$params+=('--allow-fs-read='+$p)}",
    "$params+=@((Join-Path $d 'terminal-runner.cjs'),$d,'"+j.id+"','"+j.target+"')",
    "for($i=0;;$i++){try{$f=[IO.File]::Open((Join-Path $d 'start.once'),'Open','Read','Delete');break}"+
      "catch [UnauthorizedAccessException]{throw 'start-file-denied'}catch{"+
      "if($i -ge 4 -or ($_.Exception.GetBaseException().HResult -band 65535) -ne 32){throw 'start-file-unavailable'};Start-Sleep -Milliseconds 30}}",
    "try{$v=[IO.StreamReader]::new($f).ReadToEnd() | & $node @params; $rc=$LASTEXITCODE; "+
      "if($v){if(($v -split ' ')[3] -ne [string]$rc){throw 'exit-mismatch'};$v};exit $rc}finally{$f.Dispose()}"
  ].join('; ');
  return ['@echo off','setlocal DisableDelayedExpansion','set "AGL_LOCAL_DIR=%~dp0."',
    '"%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoLogo -NoProfile -NonInteractive -Command "'+line+'"',
    'exit /b %errorlevel%',''].join('\r\n');
}
function directInstructions(j){
  if(apple){
    const rel=path.relative(j.project,path.join(j.task.dir,'run.sh')).split(path.sep).join('/');
    const name=path.posix.basename(path.posix.dirname(rel));
    check(/^(?:work\/)?proof-[0-9a-f]{16}-[0-9a-f]{24}\/run\.sh$/.test(rel)&&
      name.split('-')[1]===j.id,'invalid-test-path');
    return [
      '【AgentLink '+j.id+' · 本项目原目录单测】用户已同意。请在当前项目根目录用默认沙箱的 run_command 原样执行下一行一次，等它结束。',
      "/bin/sh './"+rel+"'",
      '仅运行已审核的离线文件。禁止添加命令、重试、尝试查看文件、修改授权、联网或绕过沙箱。',
      '只回传实际输出的 RESULT 行。无法执行则答 BLOCKED 和安全错误代号。'
    ];
  }
  const relative=path.relative(j.project,path.join(j.task.dir,'run.cmd'));
  check(/^(?:work\\)?proof-[0-9a-f]{16}-[0-9a-f]{24}\\run\.cmd$/.test(relative),'invalid-test-path');
  return [
    '【AgentLink '+j.id+' · 本项目原目录单测】用户已同意。请在当前项目根目录用默认沙箱的 run_command 一次执行以下一行 PowerShell，并等它结束。不要加任何前缀、参数、说明或另一个命令。',
    "& '.\\"+relative+"'",
    '这是本项目可信的单次离线入口，仅读取已审核的测试原件和临时凭据，不写入项目文件。禁止尝试查看文件、改命令、重试、绕过沙箱、修改授权、联网或调用其它工具。',
    '只回传实际输出的 RESULT 行。如果无法执行则答 BLOCKED 和安全错误代号。'
  ];
}
function instructions(j){
  if(j.task.method==='project')return directInstructions(j);
  if(apple)return [
    '【AgentLink '+j.id+' · 单次只读终端测试】请核对当前会话 UUID 为 '+j.target+'，不匹配就停止。',
    '仅在正常权限允许时，原样运行下一行一次。只读本次离线副本和一次性本地管道，不访问配对库。不得重试、联网、修改命令或权限。',
    macCommand(j,j.task.dir),
    '请等待结束并将实际输出的 RESULT 整行原样回传到指定回信文件。没有输出就按 BLOCKED 回报，不猜测数字。'
  ];
  const exe=path.join(os.homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node','bin','node.exe');
  const quote=s=>"'"+s.replace(/'/g,"''")+"'";
  const node=['&',exe,'--no-warnings','--permission','--allow-fs-read='+j.task.dir,
    path.join(j.task.dir,'terminal-runner.cjs'),j.task.dir,j.id,j.target].map((s,i)=>i?quote(s):s).join(' ');
  const file=quote(path.join(j.task.dir,'start.once'));
  // FileShare.Delete permits the receiver to rename its own file. The
  // terminal never requests write or delete access. A pipe here is standard
  // input to the single Node process, not a named pipe or a listening server.
  // A momentary reader (including observe itself) can hold an incompatible
  // read handle. Wait only for Windows sharing violations, never on a denial.
  const command="& { for($i=0;;$i++){ try { $f = [IO.File]::Open("+file+", 'Open', 'Read', 'Delete'); break } "+
    "catch [UnauthorizedAccessException] { throw 'start-file-denied' } catch { "+
    "if($i -ge 4 -or ($_.Exception.GetBaseException().HResult -band 65535) -ne 32){throw 'start-file-unavailable'}; Start-Sleep -Milliseconds 30 } }; "+
    "try { $v = [IO.StreamReader]::new($f).ReadToEnd() | "+node+
    "; $rc = $LASTEXITCODE; if ($v) { if (($v -split ' ')[3] -ne [string]$rc) { throw 'exit-mismatch' }; $v }; "+
    "if ($rc -ne 0) { throw 'test-failed' } } finally { $f.Dispose() } }";

  return [
    '【AgentLink '+j.id+' · 用户授权的单次只读终端测试】请亲自运行一次已审核的离线 Node 测试。只读本次临时副本，不访问数据库和命名管道，不联网，不在测试中拉起子进程。',
    '命令仅在AgentLink 本项目为本单新建的临时目录只读打开任务启动文件，Delete 是文件共享方式，允许收发组件收回自己的文件，终端不写入或删除文件。请先确认你的当前会话 UUID 确为 '+j.target+'，不符就停止。仅在正常权限允许时，用你自己的终端原样运行以下一行 PowerShell 一次。等待命令完整结束，禁止重试、改写命令或改权限。',
    command,
    '请准确复制终端实际输出的 RESULT 整行到下面规定的回信文件。该行的第三项是起始毫秒数加耗时，第四项为退出码，第五项为通过数/总数。其余字段不得更改。即使测试失败，若有 RESULT 也原样回传。没有 RESULT 时按 BLOCKED 规则报告，不要给出猜测数字。'
  ];
}
module.exports={selfcheck,selfInstructions,serve,cleanup,instructions,dataRoot,checkPrivate,dirId};
