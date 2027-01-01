'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createHash}=require('node:crypto'),cp=require('node:child_process');
const {DatabaseSync}=require('node:sqlite');
const scratch=t=>{
  const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'checked tool ')));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:4}));
  return dir;
};
const windows=(t)=>{
  const env=process.env.SystemRoot,arch=Object.getOwnPropertyDescriptor(process,'arch');
  if(!env)process.env.SystemRoot='C:'+path.win32.sep+'Windows';
  Object.defineProperty(process,'arch',{value:'x64',configurable:true});
  t.after(()=>{if(!env)delete process.env.SystemRoot;Object.defineProperty(process,'arch',arch);});
  const canonical=fs.realpathSync.native;
  t.mock.method(fs.realpathSync,'native',(p,...rest)=>typeof p==='string'&&p.includes('WindowsApps')?p:canonical(p,...rest));
  const platform=Object.getOwnPropertyDescriptor(process,'platform');
  Object.defineProperty(process,'platform',{value:'win32',configurable:true});
  t.after(()=>Object.defineProperty(process,'platform',platform));
};
const store=(version,arch='x64')=>path.win32.join('C:','Program Files','WindowsApps','OpenAI.Codex_'+version+'_'+arch+'__2p2nqsd0c76g0','app','resources','codex.exe');
const trust=()=>require('./executables.cjs');
test('缺失的商店版只认同系列的已验证新安装。自定义路径不探测、不改写',t=>{
  windows(t);
  const old=store('1.2.3.4'),next=store('1.3.0.0');
  const seen=[];
  t.mock.method(cp,'execFileSync',(bin,args,options)=>{
    seen.push(bin);assert.ok(options.windowsHide&&options.shell===false);
    assert.match(args.at(-1),/Get-AppxPackage/);assert.match(args.at(-1),/Get-AuthenticodeSignature/);
    assert.ok(!args.join(' ').includes(old));return next+'\r\n';
  });
  const original=fs.lstatSync;
  t.mock.method(fs,'lstatSync',(f,...rest)=>f===old?undefined:f===next?{isFile:()=>true,isSymbolicLink:()=>false,size:42}:original(f,...rest));
  const {codexExecutable}=trust();
  for(const f of [store('1.2.3.4').replace('OpenAI.Codex','Other.App'),store('1.2.3.4').replace('2p2nqsd0c76g0','otherid'),path.join('other','codex.exe')])assert.equal(codexExecutable(f),f);
  assert.equal(seen.length,0);
  assert.equal(codexExecutable(old),next);assert.equal(codexExecutable(old),next);assert.equal(seen.length,1);
});
test('商店迁移拒绝降级、异构、任意返回路径、查询异常以及链接替换',t=>{
  windows(t);const old=store('3.2.1.0'),next=store('3.2.2.0');
  let response;
  t.mock.method(cp,'execFileSync',()=>{if(!response)throw Error('private');return response;});
  const original=fs.lstatSync;
  t.mock.method(fs,'lstatSync',(f,...rest)=>f===old?undefined:f===next?{size:42,isFile:()=>false,isSymbolicLink:()=>true}:original(f,...rest));
  for(response of [store('1.0.0.1'),store('5.1.1.1','arm64'),'other/codex.exe',next+'\n'+next,next,null]){
    assert.throws(()=>trust().codexExecutable(old),{message:'codex-store-unverified'});
  }
});
test('已登记的商店替代文件消失后刷新，原位置可用时无需探测',t=>{
  windows(t);const old=store('4.0.0.1'),first=store('4.0.0.2'),second=store('4.0.0.3');
  let installed=old,calls=0,revision=1;
  t.mock.method(cp,'execFileSync',()=>{calls++;return installed;});
  const lstat=fs.lstatSync;
  t.mock.method(fs,'lstatSync',(f,...rest)=>[old,first,second].includes(f)?
    (f===installed?{size:4,ino:revision,isFile:()=>true,isSymbolicLink:()=>false}:undefined):lstat(f,...rest));
  for(installed of [old,first,first,second])assert.equal(trust().codexExecutable(old),installed);
  assert.equal(calls,2);revision++;assert.equal(trust().codexExecutable(old),second);assert.equal(calls,3);
});
test('Codex 查额和异步通知在旧地址失效时都使用同一替代地址，不会改配对',async t=>{
  windows(t);
  const exe=store('1.0.0.1'),replacement=store('2.0.0.1'),project=path.win32.join('C:','Tools','example');
  if(path.sep==='/'){
    const absolute=path.isAbsolute,base=path.basename;
    t.mock.method(path,'isAbsolute',p=>p===exe||absolute(p));
    t.mock.method(path,'basename',(p,...rest)=>p===exe?'codex.exe':base(p,...rest));
  }
  const binding={format:2,project,exe};
  const state=trust();t.mock.method(state,'codexExecutable',f=>{assert.equal(f,exe);return replacement});
  const {EventEmitter}=require('node:events'),{PassThrough}=require('node:stream');
  const launches=[];
  t.mock.method(cp,'spawn',(file,args)=>{
    launches.push([file,args[0]]);
    const p=new EventEmitter();p.stdout=new PassThrough();p.stdin=new PassThrough();p.exitCode=0;
    process.nextTick(()=>p.emit('close',0));return p;
  });
  for(const name of ['./readers.cjs','./transport.cjs'])delete require.cache[require.resolve(name)];
  await require('./readers.cjs').readCodex(binding);
  const tr=require('./transport.cjs').createTransport(binding,async(f,a)=>{launches.push([f,a[0]]);return {}});
  await tr.notifyCodex('11111111-1111-1111-1111-111111111111','1111111111111111');
  assert.deepEqual(launches,[[replacement,'app-server'],[replacement,'queue']]);assert.equal(binding.exe,exe);
});
test('额度记录区分商店版本失效和网络超时，只传播受控原因，恢复后清除',t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  const {meter}=require('./monitor.cjs');let now=12000;const m=meter(db,()=>now);
  for(const label of ['codex-store-unverified','codex-missing','timeout','private']){
    m.recordCodex(null,0,label);const v=m.view().codex;
    assert.equal(v.reason,label==='private'?'unknown':label);assert.ok(!JSON.stringify(v).includes('private'));
    assert.equal(v.reading,label==='timeout'?'timeout':'unavailable');now++;
  }
  m.recordCodex({plan:'plus',at:now,codex:{'5h':{fraction:.8},weekly:{fraction:.2}}});
  assert.equal(m.view().codex.reason,null);assert.equal(m.view().codex.reading,'ok');
});
const hash=s=>createHash('sha512').update(s).digest('hex');
function manifest(arch='windows_amd64',bytes='data',version='1.7.0'){
  const dest={windows_amd64:'windows-x64/cli_windows_x64.exe',darwin_arm64:'darwin-arm/cli_mac_arm64.tar.gz',darwin_amd64:'darwin-x64/cli_mac_x64.tar.gz'}[arch];
  return {version,sha512:hash(bytes),url:'https://storage.googleapis.com/antigravity-public/antigravity-cli/'+version+'-12345678/'+dest};
}
test('新版本必须来自对应系统及处理器的官方清单，拒绝旧版、变形地址和摘要错配',()=>{
  const v=manifest();assert.equal(trust().releaseDigest(v,'windows_amd64'),hash('data'));
  for(const bad of [null,{},[],manifest('darwin_amd64'),manifest('windows_amd64','data','1.6.5'),
    {...v,sha512:'a'.repeat(127)},{...v,sha512:[]},{...v,version:'1.7.1'},{...v,version:'1.7.x'},
    {...v,url:v.url+'?next=x'},{...v,url:v.url.replace('googleapis.com','googleapis.com.invalid.example')},
    {...v,url:v.url.replace('windows-x64','darwin-arm')},{...v,url:v.url.replace('https:','http:')}]){
    assert.throws(()=>trust().releaseDigest(bad,'windows_amd64'),/invalid-cli/);
  }
});
test('未核实的微型文件、符号链接、硬链接都不能启动或查询网络',async t=>{
  const root=scratch(t),dir=path.join(root,'work','agentlink-tools');fs.mkdirSync(dir,{recursive:true});
  const f=path.join(dir,process.platform==='darwin'?'agy':'agy.exe'),g=path.join(dir,'alt');
  const {cliExecutable}=require('./quota.cjs');
  const read=cliExecutable(root,root);
  t.mock.method(require('node:https'),'get',()=>assert.fail('unexpected connection'));
  fs.writeFileSync(f,'fake',{mode:0o700});await assert.rejects(read(),/invalid-cli/);
  fs.linkSync(f,g);await assert.rejects(read(),/invalid-cli/);
  fs.unlinkSync(f);fs.mkdirSync(f);await assert.rejects(read(),/invalid-cli/);
});

// All calls below are intercepted. Fixtures never run a downloaded executable.
function fakeNetwork(t,reply){
  const {EventEmitter}=require('node:events'),{PassThrough}=require('node:stream');
  const calls=[];
  t.mock.method(require('node:https'),'get',(url,opts,receive)=>{
    const req=new EventEmitter(),res=new PassThrough();
    calls.push({url,opts});
    req.destroy=()=>res.destroy();
    process.nextTick(()=>{
      const {body,code=200,complete=true,error=false}=reply();
      if(error){req.emit('error',Error('internal'));return;}
      res.statusCode=code;res.complete=complete;
      receive(res);
      if(!res.destroyed)res.end(typeof body==='string'?body:JSON.stringify(body));
    });
    return req;
  });
  return calls;
}
function fixtureWin(t){
  windows(t);
  const file=path.join(scratch(t),'agy.exe'),contents=Buffer.alloc(8388608,37);
  fs.writeFileSync(file,contents);
  const signatures=[];
  let signed=true;
  t.mock.method(cp,'execFileSync',(exe,args,opts)=>{
    signatures.push({exe,args,opts});
    return signed?'verified':'unknown';
  });
  return {file,contents,signatures,sign:value=>signed=value};
}
test('查额与派发在同一进程合并验证，同文件无需第二次联网，失败不缓存',async t=>{
  const {file,contents,signatures}=fixtureWin(t);
  const body=manifest('windows_amd64',contents);
  let online=false;
  const calls=fakeNetwork(t,()=>online?{body}:{error:true});
  const read=trust().agyVerifier(file,null),dispatch=trust().agyVerifier(file,null);
  await assert.rejects(read(),{issue:'cli-manifest-unavailable'});
  online=true;
  await Promise.all([read(),dispatch(),read()]);
  online=false;await dispatch();await read();
  assert.equal(calls.length,2);assert.equal(signatures.length,2);
  const changed=file+'.new';
  fs.writeFileSync(changed,Buffer.alloc(contents.length,53));fs.renameSync(changed,file);
  await assert.rejects(dispatch(),{issue:'cli-manifest-unavailable'});
  assert.equal(calls.length,3);
});
test('新 Windows 文件只按签名和固定平台清单核验，原位换文件会失效',async t=>{
  const {file,contents,signatures,sign}=fixtureWin(t);
  const response=manifest('windows_amd64',contents);
  const calls=fakeNetwork(t,()=>({body:response}));
  const read=trust().agyVerifier(file,null);
  sign(false);await assert.rejects(read(),/invalid-cli/);assert.equal(calls.length,0);
  sign(true);await read();await read();
  assert.equal(signatures.length,2);assert.equal(calls.length,1);
  assert.equal(signatures[1].opts.env.AGENTLINK_CLI_FILE,file);
  assert.match(signatures[1].args.at(-1),/Google LLC/);
  assert.ok(!signatures[1].args.at(-1).includes(file));
  const req=calls[0];
  assert.match(req.url,/^https:\/\/antigravity-cli-auto-updater-\d+\.us-central1\.run\.app\/manifests\/windows_amd64\.json$/);
  assert.equal(req.opts.rejectUnauthorized,true);
  assert.deepEqual(req.opts.headers,{accept:'application/json'});
  const other=file+'.new';fs.writeFileSync(other,Buffer.alloc(contents.length,38));
  fs.renameSync(other,file);await assert.rejects(read(),/invalid-cli/);
  assert.equal(calls.length,2);
});
test('新版本清单的重定向、断流、超长、坏 JSON 和错误均拒绝，不重发不回显',async t=>{
  const {file,contents}=fixtureWin(t);
  const body=manifest('windows_amd64',contents);
  let mock;
  const calls=fakeNetwork(t,()=>mock),read=trust().agyVerifier(file,null);
  let count=0;
  const q=require('./quota.cjs');
  for(mock of [{code:302,body},{body,complete:false},{body:' '.repeat(4100)+JSON.stringify(body)},{body:'{'},{error:true}]){
    let issue;
    assert.equal(await q.query(read,x=>{issue=x}),null);
    assert.equal(issue,'cli-manifest-unavailable');assert.equal(calls.length,++count);
  }
  mock={body:{...body,sha512:'0'.repeat(128)}};
  let reason;await q.query(read,x=>{reason=x});assert.equal(reason,'cli-unverified');
  mock={body};await read();assert.equal(calls.length,count+2);
});
test('等待官方清单时程序被替换，即使先前的摘要匹配也不能通过',async t=>{
  const {file,contents}=fixtureWin(t),body=manifest('windows_amd64',contents);
  fakeNetwork(t,()=>{fs.writeFileSync(file,'replaced');return {body};});
  await assert.rejects(trust().agyVerifier(file,null)(),/invalid-cli/);
});
function tar(data,name='antigravity',type=48,tail=Buffer.alloc(1024)){
  const head=Buffer.alloc(512);
  head.write(name);head.write(data.length.toString(8).padStart(11,'0'),124);head[156]=type;
  return require('node:zlib').gzipSync(Buffer.concat([head,data,tail]));
}
test('Mac 先核原始压缩包再核单个可执行内容，拒绝错包、改名、链接和附加成员',async t=>{
  const payload=Buffer.alloc(131072,77),file=path.join(scratch(t),'test.tar.gz');
  const verify=(expected,hashValue=hash(payload))=>trust().verifyArchive(file,expected,payload.length,hashValue);
  const good=tar(payload);fs.writeFileSync(file,good);await verify(hash(good));
  await assert.rejects(verify(hash('bad')),/invalid-cli/);
  await assert.rejects(verify(hash(good),hash('different')),/invalid-cli/);
  for(const bad of [tar(payload,'other'),tar(payload,'antigravity',50),tar(payload,'antigravity',48,Buffer.alloc(1024,1))]){
    fs.writeFileSync(file,bad);await assert.rejects(verify(hash(bad)),/invalid-cli/);
  }
});
test('两种 Mac 架构都可以使用本地原包证明新版，缺包不联网、不代下载',async t=>{
  const file=path.join(scratch(t),'agy'),data=Buffer.alloc(8388608,78),archive=tar(data);
  fs.writeFileSync(file,data,{mode:0o700});
  let arch;
  const descriptor=Object.getOwnPropertyDescriptor(process,'arch');
  t.after(()=>Object.defineProperty(process,'arch',descriptor));
  const calls=fakeNetwork(t,()=>({body:manifest(arch,archive)}));
  const mac={executable:()=>true,trustedCli:{}};
  for(const [cpu,dest] of [['x64','x64'],['arm64','arm64']]){
    Object.defineProperty(process,'arch',{value:cpu,configurable:true});
    arch='darwin_'+(cpu==='x64'?'amd64':cpu);
    const next=trust().agyVerifier(file,mac),n=calls.length;
    await assert.rejects(next(),{issue:'cli-archive-required'});
    assert.equal(calls.length,n);
    const pkg=path.join(path.dirname(file),'cli_mac_'+dest+'.tar.gz');
    fs.writeFileSync(pkg,archive);
    await next();await next();assert.equal(calls.length,n+1);assert.ok(calls[n].url.endsWith('/'+arch+'.json'));
    assert.deepEqual(fs.readdirSync(path.dirname(file)).sort(),['agy',path.basename(pkg)]);
    fs.unlinkSync(pkg);
  }
});
test('Mac 内置摘要匹配时不依赖外网，执行权限丢失后立即停止',async t=>{
  const file=path.join(scratch(t),'agy'),data=Buffer.alloc(8388608,88);
  fs.writeFileSync(file,data,{mode:0o700});
  let access=true;
  const mac={executable:()=>access,trustedCli:{[data.length]:Buffer.from(hash(data),'hex').toString('base64')}};
  const read=trust().agyVerifier(file,mac);
  const calls=fakeNetwork(t,()=>({error:true}));
  await read();access=false;await assert.rejects(read(),/invalid-cli/);
  assert.equal(calls.length,0);
});
test('查额子进程仅按授权设置本机 HTTPS，异常配置不回退，默认行为不变',async t=>{
  const {EventEmitter}=require('node:events'),{PassThrough}=require('node:stream');
  const calls=[],prior=process.env.HTTPS_PROXY;
  process.env.HTTPS_PROXY='existing';
  for(const name of ['NO_PROXY','ALL_PROXY','HTTP_PROXY']){
    const saved=process.env[name];
    process.env[name]=name==='NO_PROXY'?'*':'old';
    t.after(()=>{if(saved===undefined)delete process.env[name];else process.env[name]=saved;});
  }
  t.after(()=>{if(prior===undefined)delete process.env.HTTPS_PROXY;else process.env.HTTPS_PROXY=prior;});
  const mock=async()=>null;
  t.mock.method(require('./quota.cjs'),'officialReader',()=>mock);
  let response='ok';
  t.mock.method(cp,'spawn',(exe,args,opts)=>{
    const messages=[];calls.push({exe,args,opts,messages});
    const p=new EventEmitter();p.stdout=new PassThrough();p.stdin=new PassThrough();p.exitCode=0;
    p.stdin.on('data',b=>{
      const req=JSON.parse(b);messages.push(req.method);
      const send=o=>p.stdout.write(JSON.stringify({id:req.id,...o})+'\n');
      if(req.id===1)send({result:{}});
      if(req.id===2){
        if(response==='ok')send({result:{rateLimits:{planType:'pro',primary:{usedPercent:32,windowDurationMins:10080}}}});
        else send({error:{code:-32603,message:'error sending request private-detail'}});
      }
    });
    return p;
  });
  delete require.cache[require.resolve('./readers.cjs')];
  t.after(()=>delete require.cache[require.resolve('./readers.cjs')]);
  const project=scratch(t),exe=path.join(project,process.platform==='darwin'?'codex':'codex.exe');
  const read=require('./readers.cjs').readers({exe,project});
  const normal=await read([]);
  assert.equal(normal.codex.codex.weekly.fraction,.68);
  assert.deepEqual(calls[0].args,['app-server','--listen','stdio://']);
  assert.equal(calls[0].opts.env.HTTPS_PROXY,'existing');
  assert.equal(calls[0].opts.env.NO_PROXY,'*');
  const sample=await read([],()=>32198);
  assert.equal(sample.codex.codex.weekly.fraction,.68);
  assert.deepEqual(calls[1].args,['app-server','--disable','respect_system_proxy','--listen','stdio://']);
  assert.deepEqual(calls[1].messages,['initialize','initialized','account/rateLimits/read']);
  const env=calls[1].opts.env;
  assert.equal(env.HTTPS_PROXY,'http://127.0.0.1:32198');
  assert.equal(Object.keys(env).filter(k=>/^https_proxy$/i.test(k)).length,1);
  assert.equal(process.env.HTTPS_PROXY,'existing');
  assert.equal(env.NO_PROXY,'localhost,127.0.0.1,::1');
  assert.ok(!Object.keys(env).some(k=>/^(http|all)_proxy$/i.test(k)));
  assert.equal(process.env.NO_PROXY,'*');
  assert.equal(calls[1].exe,exe);assert.equal(calls[1].opts.windowsHide,true);
  assert.equal(calls[1].opts.stdio[2],'ignore');
  for(const getPort of [()=>undefined,()=>-1,()=>23.1,()=>65536,()=>'32198',()=>{throw Error('private-detail');}]){
    const fail=await read([],getPort);
    assert.equal(fail.codex,null);assert.equal(fail.issues.codex,'codex-proxy-invalid');
  }
  assert.equal(calls.length,2);
  response='network';
  const failed=await read([],()=>32198);
  assert.equal(failed.codex,null);assert.equal(failed.issues.codex,'codex-network-error');
  assert.ok(!JSON.stringify(failed).includes('private-detail'));assert.equal(calls.length,3);
});
test('区分初始化和用量请求的超时，沿用同一次 17 秒截止，不重试',async t=>{
  const {EventEmitter}=require('node:events'),{PassThrough}=require('node:stream');
  let started=false,count=0;
  t.mock.timers.enable({apis:['setTimeout']});
  t.mock.method(require('./quota.cjs'),'officialReader',()=>async()=>null);
  t.mock.method(cp,'spawn',()=>{
    count++;
    const p=new EventEmitter();p.stdout=new PassThrough();p.stdin=new PassThrough();p.exitCode=0;
    p.stdin.on('data',b=>{if(started&&JSON.parse(b).id===1)p.stdout.write('{"id":1,"result":{}}\n');});
    return p;
  });
  delete require.cache[require.resolve('./readers.cjs')];
  t.after(()=>delete require.cache[require.resolve('./readers.cjs')]);
  const project=scratch(t),exe=path.join(project,process.platform==='darwin'?'codex':'codex.exe');
  const read=require('./readers.cjs').readers({exe,project});
  for(started of [false,true]){
    const pending=read([],()=>32198);
    t.mock.timers.tick(17000);
    const data=await pending;
    assert.equal(data.codex,null);
    assert.equal(data.issues.codex,started?'codex-usage-timeout':'codex-init-timeout');
  }
  assert.equal(count,2);
});
