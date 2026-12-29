'use strict';
// A missing Store path may move only inside the same signed package family.
// The original pairing remains unchanged. Never search PATH or application folders.
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const {createHash}=require('node:crypto');
const storePath=/^[a-z]:\\(?:Program Files\\)?WindowsApps\\OpenAI\.Codex_(\d{1,5}(?:\.\d{1,5}){3})_(x64|arm64)__2p2nqsd0c76g0\\app\\resources\\codex\.exe$/i;
const resolved=new Map();
const codexProbe=[
  "$p=@(Appx\\Get-AppxPackage -Name OpenAI.Codex);",
  "if($p.Count -ne 1){exit 1};$p=$p[0];",
  "if($p.PackageFamilyName -cne 'OpenAI.Codex_2p2nqsd0c76g0' -or $p.SignatureKind -ne 'Store' -or $p.Status -ne 'Ok'){exit 1};",
  "$f=[IO.Path]::Combine($p.InstallLocation,'app','resources','codex.exe');",
  "$s=Microsoft.PowerShell.Security\\Get-AuthenticodeSignature -LiteralPath $f;",
  "if($s.Status -ne 'Valid' -or $s.SignerCertificate.GetNameInfo('SimpleName',$false) -cne 'OpenAI OpCo, LLC'){exit 1};",
  '[Console]::Write($f)'
].join('');
const googleProbe=[
  "$s=Microsoft.PowerShell.Security\\Get-AuthenticodeSignature -LiteralPath $env:AGENTLINK_CLI_FILE;",
  "if($s.Status -ne 'Valid' -or $s.SignerCertificate.GetNameInfo('SimpleName',$false) -cne 'Google LLC'){exit 1};",
  "[Console]::Write('verified')"
].join('');
function probe(program,file){
  const root=process.env.SystemRoot;
  if(!/^[a-z]:\\Windows$/i.test(root||''))throw Error('unsupported-system');
  const dir=path.win32.join(root,'System32');
  const system=/^(SystemRoot|WINDIR|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMDATA|PROGRAMFILES|PROGRAMFILES\(X86\)|SystemDrive|OS|PROCESSOR_ARCHITECTURE)$/i;
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>system.test(k)));
  const ps=path.win32.join(dir,'WindowsPowerShell','v1.0');
  env.PSModulePath=path.win32.join(ps,'Modules');env.Path=dir;
  if(file)env.AGENTLINK_CLI_FILE=file;
  return cp.execFileSync(path.win32.join(ps,'powershell.exe'),
    ['-NoLogo','-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop';"+program],
    {env,cwd:dir,windowsHide:true,shell:false,timeout:5000,maxBuffer:4096,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
}
function newer(a,b){
  for(let i=0;i<b.length;i++)if(+a[i]!==+b[i])return +a[i]>+b[i];
  return false;
}
function installed(file){
  const info=fs.lstatSync(file,{throwIfNoEntry:false,bigint:true});
  if(!info)return false;
  if(!info.isFile()||info.isSymbolicLink()||!info.size||
    fs.realpathSync.native(file).toLowerCase()!==file.toLowerCase())throw Error('invalid-executable');
  return [info.dev,info.ino,info.size,info.mtimeNs,info.ctimeNs].join(':');
}
function codexExecutable(original){
  if(process.platform!=='win32'||typeof original!=='string')return original;
  const old=storePath.exec(original);
  if(!old)return original;
  try{
    if(installed(original))return original;
    const cached=resolved.get(original);
    if(cached&&installed(cached.path)===cached.key)return cached.path;
    const next=probe(codexProbe),candidate=storePath.exec(next);
    if(candidate&&candidate[2].toLowerCase()===old[2].toLowerCase()&&
      newer(candidate[1].split('.'),old[1].split('.'))){
      const key=installed(next);
      if(key){resolved.set(original,{path:next,key});return next;}
    }
  }catch{}
  resolved.delete(original);
  throw Object.assign(Error('codex-store-unverified'),{code:'codex-store-unverified'});
}

const knownWindows=Object.freeze({
  335365632:'I6Y6yB6sU7VbYvQWOLaEo4yAqWGodZmecaFCeebjOFgiZKJwwfoJhxAGUig5w6+N0eIqmA8U5uZyjJD87RS7LA==',
  334714944:'TRGepEeqiklpPHMSbfYeOzO9mbVcBTX3RYGPUOnpVuo+LZ4vcw6RlMJaeIkkAXFbqC08Ur8TsT+aCjQfxn5+sw=='
});
const artifacts=Object.freeze({
  windows_amd64:'windows-x64/cli_windows_x64.exe',
  darwin_amd64:'darwin-x64/cli_mac_x64.tar.gz',
  darwin_arm64:'darwin-arm/cli_mac_arm64.tar.gz'
});
const endpoint='https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/';
const bucket='https://storage.googleapis.com/antigravity-public/antigravity-cli/';
function requireValid(ok){if(!ok)throw Error('invalid-cli');}
function releaseDigest(m,platform){
  requireValid(Object.hasOwn(artifacts,platform)&&m&&typeof m.version==='string'&&
    /^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(m.version)&&newer(m.version.split('.'),[1,6,5])&&
    typeof m.sha512==='string'&&/^[\da-f]{128}$/i.test(m.sha512)&&typeof m.url==='string');
  const prefix=bucket+m.version+'-',suffix='/'+artifacts[platform];
  requireValid(m.url.startsWith(prefix)&&m.url.endsWith(suffix)&&/^\d{1,24}$/.test(m.url.slice(prefix.length,-suffix.length)));
  return m.sha512.toLowerCase();
}
function latest(platform){
  // Anonymous metadata only. No request data, redirects or URLs from a manifest.
  requireValid(Object.hasOwn(artifacts,platform));
  return new Promise((resolve,reject)=>{
    let request,done=false;
    const timer=setTimeout(fail,4500);
    function fail(){
      if(done)return;
      done=true;clearTimeout(timer);request?.destroy();
      reject(Object.assign(Error('invalid-cli'),{issue:'cli-manifest-unavailable'}));
    }
    try{
      request=require('node:https').get(endpoint+platform+'.json',
        {agent:false,rejectUnauthorized:true,headers:{accept:'application/json'}},res=>{
          if(res.statusCode!==200){res.destroy();fail();return;}
          let bytes=0;const chunks=[];
          res.on('data',b=>{bytes+=b.length;if(bytes>4096)fail();else chunks.push(b);});
          res.once('aborted',fail);res.once('error',fail);
          res.once('end',()=>{
            if(done)return;
            if(!res.complete)return fail();
            try{const m=JSON.parse(Buffer.concat(chunks).toString('utf8'));done=true;clearTimeout(timer);resolve(m);}
            catch{fail();}
          });
        });
      request.once('error',fail);
    }catch{fail();}
  });
}
function stamp(file){
  const s=fs.lstatSync(file,{bigint:true});
  requireValid(s.isFile()&&s.nlink===1n&&s.size>0n&&s.size<805306368n);
  const resolved=fs.realpathSync.native(file);
  requireValid(process.platform==='win32'?resolved.toLowerCase()===file.toLowerCase():resolved===file);
  return {bytes:Number(s.size),key:[s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs].join(':')};
}
async function hashFile(file,info){
  const h=createHash('sha512');let size=0;
  for await(const b of fs.createReadStream(file)){
    size+=b.length;requireValid(size<=info.bytes);h.update(b);
  }
  requireValid(size===info.bytes&&stamp(file).key===info.key);
  return h.digest();
}
// Google's macOS manifest hashes the original compressed download. Verify
// that archive before comparing its single regular file with the installed CLI.
// Never extract a path from the archive or install a downloaded executable.
async function verifyArchive(archive,expected,bytes,hash){
  const entry=stamp(archive);
  requireValid((await hashFile(archive,entry)).toString('hex')===expected);
  const {createGunzip}=require('node:zlib'),{pipeline}=require('node:stream/promises');
  const head=Buffer.alloc(512),binary=createHash('sha512'),compressed=createHash('sha512');
  let count=0;
  await pipeline(fs.createReadStream(archive),async function*(stream){
    for await(const chunk of stream){compressed.update(chunk);yield chunk;}
  },createGunzip(),async stream=>{
    for await(const b of stream){
      const n=count;count+=b.length;
      requireValid(count<=bytes+1048576);
      if(n<512)b.copy(head,n,0,512-n);
      if(count>512&&n<512+bytes)binary.update(b.subarray(Math.max(0,512-n),512+bytes-n));
      if(count>512+bytes)requireValid(!b.subarray(Math.max(0,512+bytes-n)).some(v=>v!==0));
    }
  });
  requireValid(count>=bytes+1536&&head.subarray(0,12).equals(Buffer.from('antigravity\0'))&&
    head[156]===48&&Number.parseInt(head.toString('ascii',124,136),8)===bytes&&
    stamp(archive).key===entry.key&&compressed.digest('hex')===expected&&binary.digest('hex')===hash);
}
async function verifyRelease(file,info,hash,mac){
  const platform=(mac?'darwin':'windows')+'_'+({x64:'amd64',arm64:'arm64'}[process.arch]||'');
  requireValid(Object.hasOwn(artifacts,platform));
  let archive;
  if(mac){
    archive=path.join(path.dirname(file),path.basename(artifacts[platform]));
    if(!fs.existsSync(archive))throw Object.assign(Error('invalid-cli'),{issue:'cli-archive-required'});
  }else{
    let valid=false;
    try{valid=process.platform==='win32'&&probe(googleProbe,file)==='verified';}catch{}
    requireValid(valid);
  }
  const expected=releaseDigest(await latest(platform),platform);
  if(!mac)requireValid(hash===expected);
  else try{await verifyArchive(archive,expected,info.bytes,hash);}
  catch{throw Error('invalid-cli');}
}
// Both the quota reader and the dispatcher verify the same configured path.
// Share one in-flight check and its successful result in memory, never a failure.
let recent;
async function checkContents(file,info,mac){
  const hash=await hashFile(file,info);
  const pin=(mac?mac.trustedCli:knownWindows)[info.bytes];
  if(!pin||hash.toString('base64')!==pin){
    await verifyRelease(file,info,hash.toString('hex'),mac);
  }
}
function agyVerifier(file,mac){
  return async()=>{
    const info=stamp(file);
    requireValid(info.bytes>=8388608&&(!mac||mac.executable(file)));
    const key=process.platform+':'+process.arch+':'+info.key;
    if(recent?.file!==file||recent.mac!==mac||recent.key!==key){
      recent={file,key,mac,ready:checkContents(file,info,mac)};
    }
    const entry=recent;
    try{
      await entry.ready;
      requireValid(stamp(file).key===info.key&&(!mac||mac.executable(file)));
    }catch(e){
      if(recent===entry)recent=undefined;
      throw e;
    }
  };
}
module.exports={codexExecutable,agyVerifier,releaseDigest,verifyArchive};
