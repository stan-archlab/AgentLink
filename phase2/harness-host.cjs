'use strict';
// On-demand desktop transport. The Codex side owns an ephemeral local pipe.
// The desktop watches an opt-in folder for a random, empty signal. Neither
// the folder nor the ticket ledger stores questions, replies or credentials.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),net=require('node:net');
const {createHash,createHmac,randomBytes,timingSafeEqual}=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {realPath,check}=require('./routing.cjs');
const folder=root=>path.join(root,'ds-desktop');
const fail=(code,notStarted=false)=>Object.assign(Error(code),{code,notStarted});
const codeOf=e=>/^[a-zA-Z0-9_-]{1,55}$/.test(e?.code??'')?e.code:'harness-plugin-error';
const sha=s=>createHash('sha256').update(s).digest('hex');
const ticket=()=>randomBytes(32).toString('hex');
const stat=f=>fs.lstatSync(f,{throwIfNoEntry:false});
const validFile=f=>{const s=stat(f);return !!(s?.isFile()&&s.nlink===1&&s.size<=1024);};
const normalize=f=>process.platform==='win32'?f.toLowerCase():f;
function enabled(root){
  const d=folder(root),flag=path.join(d,'enabled');
  if(!stat(d)?.isDirectory()||normalize(realPath(d))!==normalize(d)||!validFile(flag))return false;
  const build=fs.readFileSync(flag,'utf8').trim();
  return build==='1'||/^plugin-[a-f0-9]{24}$/.test(build)&&(!path.basename(__dirname).startsWith('plugin-')||path.basename(__dirname)===build);
}
function live(root){
  const f=path.join(folder(root),'ready.json');
  if(!validFile(f))return null;
  try{
    const v=JSON.parse(fs.readFileSync(f,'utf8'));
    if(v.ver!==2||!Number.isSafeInteger(v.pid)||v.pid<1||!/^[a-f0-9]{64}$/.test(v.tag))return null;
    try{process.kill(v.pid,0);}
    catch(e){
      // Codex's Windows sandbox may not have permission to inspect another
      // app. Only a live plugin can complete the one-use authenticated pipe.
      if(e?.code!=='EPERM')return null;
      v.unconfirmed=true;
    }
    return v;
  }catch{return null;}
}
function state(root){
  if(!enabled(root))return 'off';
  const current=live(root);
  return !current?'not-loaded':current.unconfirmed?'probe-required':'ready';
}
function location(secret){
  const name='agentlink-ds-'+sha('ds-v1:'+secret).slice(0,40);
  return process.platform==='win32'?'\\\\.\\pipe\\'+name:path.join(process.platform==='darwin'?'/tmp':os.tmpdir(),name+'.sock');
}
function ledger(root,fn){
  const file=path.join(root,'partners.sqlite'),s=stat(file);
  check(s?.isFile()&&s.nlink===1,'harness-unapproved');
  const db=new DatabaseSync(file,{timeout:2500,allowExtension:false});
  try{db.exec('PRAGMA trusted_schema=OFF;PRAGMA busy_timeout=2500');return fn(db);}
  finally{db.close();}
}
function authorized(db,data,cwd){
  require('./harness.cjs').runtimeRequest(data);
  const project=normalize(realPath(cwd));
  const route=db.prepare('SELECT * FROM ds_routes WHERE project=? AND session=?').get(project,data.session);
  check(route&&route.workspace===data.workspace,'harness-unapproved');
  if(data.op==='pair')check(route.state==='unconfirmed'&&data.title===route.title,'harness-unapproved');
  if(data.op==='present')check(['bound','ready'].includes(route.state)&&!db.prepare("SELECT 1 FROM ds_jobs WHERE session=? AND status='running' AND deadline>?").get(data.session,Date.now()),'harness-unapproved');
  if(data.op==='ask'){
    check(['bound','ready'].includes(route.state),'harness-unapproved');
    const j=db.prepare("SELECT deadline FROM ds_jobs WHERE id=? AND project=? AND source=? AND session=? AND status='running'").get(data.key,project,route.source,data.session);
    check(j&&j.deadline===data.deadline&&j.deadline>Date.now(),'harness-unapproved');
  }
}
function wire(socket,secret,role,receive,bad){
  let buf='';
  const peer=role==='client'?'plugin':'client';
  const mac=(id,s)=>createHmac('sha256',secret).update(id+'\n'+s).digest();
  socket.setEncoding('utf8');
  socket.on('error',bad);
  socket.on('data',bufPart=>{
    try{
      buf+=bufPart;
      check(buf.length<=65536,'harness-protocol');
      let at;
      while((at=buf.indexOf('\n'))!==-1){
        const frame=buf.slice(0,at);buf=buf.slice(at+1);
        const body=frame.slice(64);
        check(body&&/^[a-f0-9]{64}$/.test(frame.slice(0,64))&&timingSafeEqual(Buffer.from(frame.slice(0,64),'hex'),mac(peer,body)),'harness-protocol');
        const msg=JSON.parse(body);
        check(Array.isArray(msg)&&msg.length===2,'harness-protocol');
        receive(...msg);
      }
    }catch(e){bad(e);}
  });
  return (op,data)=>{
    const body=JSON.stringify([op,data]);
    check(!socket.destroyed&&body.length<=65000,'harness-protocol');
    socket.write(mac(role,body).toString('hex')+body+'\n');
  };
}
async function request(root,input,cwd,permitted=()=>true){
  const host=live(root);
  if(!enabled(root)||!host)throw fail('desktop-plugin-offline',true);
  const secret=ticket(),id=sha(secret),file=path.join(folder(root),'send-'+secret),address=location(secret);
  const until=Math.min(input.op==='ask'?input.deadline:Infinity,Date.now()+(input.op==='ask'?180000:40000));
  const payload={input,cwd,until,tag:host.tag};
  const fingerprint=sha(JSON.stringify(payload));
  try{
    ledger(root,db=>{
      authorized(db,input,cwd);
      db.prepare('DELETE FROM ds_tickets WHERE expires<=?').run(Date.now());
      db.prepare('INSERT INTO ds_tickets VALUES(?,?,?)').run(id,fingerprint,Math.min(until,Date.now()+10000));
    });
  }catch(e){e.notStarted=true;throw e;}
  try{
    return await new Promise((resolve,reject)=>{
      let closed=false,delivered=false,owner,timer;
      const server=net.createServer(),sockets=new Set();
      function finish(issue,value){
        if(closed)return;closed=true;clearTimeout(timer);
        for(const s of sockets)s.destroy();
        server.close();
        if(issue)reject(fail(issue,!delivered));else resolve({...value,transport:'harness-desktop'});
      }
      server.on('error',()=>finish('harness-plugin-pipe'));
      server.on('connection',socket=>{
        if(closed||owner||sockets.size>=4){socket.destroy();return;}
        sockets.add(socket);
        const bad=()=>{socket.destroy();if(owner===socket)finish('harness-plugin-disconnected');};
        socket.once('close',()=>{sockets.delete(socket);if(owner===socket)finish('harness-plugin-disconnected');});
        const send=wire(socket,secret,'client',(op,value)=>{
          if(!owner&&op==='ready'&&value===host.tag){
            owner=socket;
            if(!permitted()||!enabled(root)||live(root)?.tag!==host.tag)return finish('desktop-plugin-disabled');
            if(Date.now()>=until)return finish('expired');
            clearTimeout(timer);timer=setTimeout(()=>finish('harness-timeout'),until-Date.now());
            delivered=true;send('request',payload);
          }else if(owner===socket&&op==='reply'&&delivered){
            if(value?.error){
              if(value.notStarted===true)delivered=false;
              finish(codeOf({code:value.error}));
            }else finish(null,value);
          }else bad();
        },bad);
      });
      timer=setTimeout(()=>finish('desktop-plugin-offline'),Math.max(1,Math.min(9000,until-Date.now())));
      server.listen(address,()=>{
        if(closed)return;
        try{fs.writeFileSync(file,'',{flag:'wx',mode:0o600});}
        catch{finish('harness-plugin-signal');}
      });
    });
  }finally{
    try{fs.unlinkSync(file);}catch{}
    try{ledger(root,db=>db.prepare('DELETE FROM ds_tickets WHERE id=?').run(id));}catch{}
  }
}
function serve(root,run){
  check(enabled(root),'desktop-plugin-disabled');
  check(!live(root),'desktop-plugin-busy');
  const dir=folder(root),ready=path.join(dir,'ready.json'),tag=ticket();
  if(stat(ready)){check(validFile(ready),'desktop-plugin-conflict');fs.unlinkSync(ready);}
  const sockets=new Set(),seen=new Set();
  let closed=false;
  function accept(name){
    if(closed||typeof name!=='string'||!/^send-[a-f0-9]{64}$/.test(name)||sockets.size>=12||seen.has(name))return;
    const f=path.join(dir,name);
    try{
      if(!enabled(root)||live(root)?.tag!==tag||!validFile(f)||Date.now()-stat(f).mtimeMs>10000)return;
      const secret=name.slice(5),id=sha(secret);
      const row=ledger(root,db=>db.prepare('DELETE FROM ds_tickets WHERE id=? AND expires>? RETURNING *').get(id,Date.now()));
      if(!row)return;
      seen.add(name);fs.unlinkSync(f);
      const socket=net.createConnection(location(secret));
      sockets.add(socket);
      let handed=false,until=row.expires;
      const active=()=>!closed&&!socket.destroyed&&Date.now()<until&&enabled(root)&&live(root)?.tag===tag;
      socket.on('close',()=>{sockets.delete(socket);seen.delete(name);});
      const bad=()=>socket.destroy();
      socket.setTimeout(10000,bad);
      const send=wire(socket,secret,'plugin',(op,value)=>{
        check(!handed&&active()&&op==='request'&&value?.tag===tag&&sha(JSON.stringify(value))===row.digest,'harness-protocol');
        handed=true;
        const {input,cwd}=value;
        ledger(root,db=>authorized(db,input,cwd));
        until=value.until;
        socket.setTimeout(Math.max(1,until-Date.now()),bad);
        Promise.resolve().then(()=>run(input,cwd,active)).then(v=>{
          if(active())send('reply',v);
        },e=>{
          if(active())send('reply',{error:codeOf(e),notStarted:e?.notStarted===true});
        }).catch(bad).finally(()=>socket.end());
      },bad);
      socket.on('connect',()=>{try{send('ready',tag);}catch{bad();}});
    }catch{seen.delete(name);}
  }
  const watcher=fs.watch(dir,{persistent:false},(event,name)=>{
    try{
      if(name==='enabled'&&!enabled(root))close();
      else accept(name);
    }catch{close();}
  });
  function close(){
    if(closed)return;closed=true;watcher.close();
    for(const socket of sockets)socket.destroy();
    try{if(live(root)?.tag===tag)fs.unlinkSync(ready);}catch{}
  }
  watcher.on('error',close);
  try{fs.writeFileSync(ready,JSON.stringify({pid:process.pid,tag,ver:2}),{flag:'wx',mode:0o600});}
  catch(e){close();throw e;}
  return {close};
}
module.exports={request,serve,state};
