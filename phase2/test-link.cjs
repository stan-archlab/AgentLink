'use strict';
// One local socket or Windows named pipe per approved test while it is outstanding. The
// desktop terminal exchanges only a manifest and structured counts. There
// is no TCP endpoint, command evaluator, general database API or file server.
const net=require('node:net'),os=require('node:os'),path=require('node:path');
const {createHmac}=require('node:crypto');
const {check,uuid}=require('./routing.cjs');
const {id,hash}=require('./assignment.cjs');
const fail=code=>Object.assign(Error(code),{code});
const reason=e=>/^[a-zA-Z0-9_-]{1,48}$/.test(e?.code||'')?e.code:'test-runner-error';
function address(job,grant,target){
  const name='agentlink-test-'+hash([job,grant,target].join(':')).slice(0,40);
  return process.platform==='win32'?'\\\\.\\pipe\\'+name:path.join(process.platform==='darwin'?'/tmp':os.tmpdir(),name+'.sock');
}
function wire(socket,grant,role,onMessage,onError){
  const mac=(sender,text)=>createHmac('sha256',grant).update(sender+'\n'+text).digest('hex');
  const peer=role==='host'?'runner':'host';
  let buffer='';
  socket.setEncoding('utf8');
  socket.on('error',onError);
  socket.on('data',chunk=>{
    try{
      buffer+=chunk;
      check(buffer.length<=16384,'invalid-test-frame');
      let n;
      while((n=buffer.indexOf('\n'))!==-1){
        const line=buffer.slice(0,n);buffer=buffer.slice(n+1);
        const text=line.slice(64);
        check(text&&line.slice(0,64)===mac(peer,text),'invalid-grant');
        const packet=JSON.parse(text);
        check(Array.isArray(packet)&&packet.length===2,'invalid-test-frame');
        onMessage(...packet);
      }
    }catch(e){onError(e);}
  });
  return (type,body=null)=>{
    const text=JSON.stringify([type,body]);
    check(text.length<=15000&&!socket.destroyed,'test-stopped');
    socket.write(mac(role,text)+text+'\n');
  };
}
function validated(result){
  const fields=['tests','passed','failed','cancelled','skipped','todo','skippedSuites','todoSuites','exitCode'];
  check(result&&fields.every(k=>Number.isSafeInteger(result[k])&&result[k]>=0)&&
    typeof result.outputDigest==='string'&&/^[0-9a-f]{64}$/.test(result.outputDigest),'invalid-test-report');
  const {exitCode,tests,passed,failed,cancelled,skipped,todo,skippedSuites,todoSuites}=result;
  check(tests===passed+failed+cancelled+skipped+todo,'invalid-test-report');
  const outcome=exitCode!==0||failed?'failed':!tests||cancelled||skipped||todo||skippedSuites||todoSuites?'incomplete':'passed';
  return {outcome,exitCode,tests,passed,failed,cancelled,skipped,todo,skippedSuites,todoSuites,outputDigest:result.outputDigest};
}

// The worker owns all database transitions, including cancellation. The
// runner authenticates both directions with the one-use delivery grant.
function serve({q,transaction,change},job,now,dispose){
  const {id:jobId,source,project,target,task:{grant}}=job;
  const addressName=address(jobId,grant,target);
  const sockets=new Set();
  let owner,send,interval,closed=false,phase='dispatched',until=job.deadline;
  function current(){
    const row=q("SELECT j.status,j.deadline,t.state,t.digest,t.files,t.permit FROM jobs j JOIN test_runs t ON t.job=j.id "+
      "JOIN thread_routes r ON j.source=r.source AND j.target=r.target AND j.box=r.box AND j.project=r.project "+
      "WHERE j.id=? AND j.source=? AND j.target=? AND j.project=? AND j.action='test' AND j.deadline>? "+
      "AND j.status IN ('sending','sent') AND r.state='bound'",jobId,source,target,project,now());
    if(!row||row.state!==phase||now()>=until)return;
    if(phase==='dispatched'&&row.permit!==hash(grant))return;
    return row;
  }
  function close(error){
    if(closed)return;
    closed=true;
    clearInterval(interval);
    if(server.listening)server.close();
    for(const s of sockets){
      if(!error&&s===owner)s.end();else s.destroy();
    }
    dispose(close);
    if(error&&phase!=='completed'){
      try{
        change("UPDATE test_runs SET finished=?,state='stopped',permit=NULL,issue=? WHERE job=? AND state IN ('preparing','running')",
          now(),reason(error),jobId);
      }catch{} // The worker may already be shutting down.
    }
  }
  function poll(){
    if(closed)return;
    try{
      const r=current();
      if(!r){close(fail('test-stopped'));return;}
      if(!owner||phase!=='dispatched'||r.status!=='sent')return;
      transaction(()=>{
        check(current()?.status==='sent','test-stopped');
        check(change("UPDATE test_runs SET state='preparing',permit=NULL WHERE job=? AND state='dispatched'",jobId),'invalid-grant');
      });
      phase='preparing';
      until=Math.min(until,now()+15000);
      send('manifest',{project,source,target,files:JSON.parse(r.files),digest:r.digest,deadline:r.deadline});
    }catch(e){close(e);}
  }
  const server=net.createServer(socket=>{
    if(closed||owner||sockets.size>=4){socket.destroy();return;}
    sockets.add(socket);
    function abort(e){
      socket.destroy();
      if(owner===socket)close(e);
    }
    socket.setTimeout(4000,()=>abort(fail('test-timeout')));
    socket.on('close',()=>{sockets.delete(socket);if(socket===owner&&!closed)close(fail('runner-disconnected'));});
    const write=wire(socket,grant,'host',(kind,data)=>{
      check(!closed,'test-stopped');
      if(kind==='hello'){
        check(!owner&&data===jobId,'invalid-grant');
        owner=socket;send=write;
        socket.setTimeout(0);
        for(const other of sockets)if(other!==socket)other.destroy();
        poll();
        return;
      }
      check(owner===socket,'invalid-grant');
      if(kind==='error'){close(fail(reason({code:data})));return;}
      if(kind==='ready'&&phase==='preparing'){
        const deadline=transaction(()=>{
          const r=current();
          check(r?.status==='sent'&&data===r.digest,'test-stopped');
          check(change("UPDATE test_runs SET state='running',started=? WHERE job=? AND state='preparing'",now(),jobId),'test-stopped');
          return r.deadline;
        });
        phase='running';until=Math.min(deadline,now()+35000);
        write('begin',deadline);return;
      }
      check(kind==='result'&&phase==='running','invalid-test-frame');
      const result=validated(data),receipt=id();
      transaction(()=>{
        check(current()?.status==='sent','test-stopped');
        check(change("UPDATE test_runs SET state='completed',finished=?,result=?,receipt=? WHERE job=? AND state='running'",
          now(),JSON.stringify(result),receipt,jobId),'test-stopped');
      });
      phase='completed';
      write('recorded',{result,receipt});close();
    },abort);
  });
  return new Promise((resolve,reject)=>{
    server.on('error',e=>{close(e);reject(fail('test-channel-unavailable'));});
    server.listen(addressName,()=>{
      server.unref();
      interval=setInterval(poll,120);interval.unref();
      resolve({stop:close,canSend:()=>!closed&&phase==='dispatched'&&current()?.status==='sending'});
    });
  });
}

function connect(args,prepare,execute){
  const [job,grant,target]=args;
  check(args.length===3&&/^[0-9a-f]{16}$/.test(job)&&/^[0-9a-f]{32}$/.test(grant)&&uuid(target),'invalid-request');
  return new Promise((resolve,reject)=>{
    const socket=net.connect(address(job,grant,target));
    let phase='hello',parts,deadline,settled=false,execution;
    const controller=new AbortController();
    function stop(e,notify=false){
      if(settled)return;
      settled=true;
      controller.abort();
      if(notify&&!socket.destroyed){
        try{send('error',reason(e));socket.end();}catch{socket.destroy();}
      }else socket.destroy();
      if(execution)execution.then(()=>reject(e),()=>reject(e));else reject(e);
    }
    socket.setTimeout(43000,()=>stop(fail('test-timeout'),true));
    socket.on('close',()=>stop(fail(phase==='hello'?'invalid-grant':'test-stopped')));
    const send=wire(socket,grant,'runner',(kind,data)=>{
      try{
        if(kind==='manifest'&&phase==='hello'){
          check(data.target===target&&data.deadline>Date.now(),'invalid-grant');
          parts=prepare(data);deadline=data.deadline;
          phase='ready';send('ready',data.digest);return;
        }
        if(kind==='begin'&&phase==='ready'){
          check(data===deadline&&deadline>Date.now(),'test-stopped');
          phase='running';
          execution=execute(parts,()=>!settled&&!socket.destroyed&&deadline>Date.now(),deadline,controller.signal);
          execution.then(
            result=>{if(!settled){phase='reported';send('result',result);}}
          ).catch(e=>stop(e,true));
          return;
        }
        check(kind==='recorded'&&phase==='reported'&&/^[a-f0-9]{32}$/.test(data.receipt),'invalid-test-frame');
        const result=validated(data.result);
        settled=true;socket.end();resolve('RESULT '+job+' '+data.receipt+'\n'+JSON.stringify(result));
      }catch(e){stop(e,true);}
    },e=>stop(fail(['ENOENT','ECONNREFUSED','ECONNRESET','EPIPE'].includes(e.code)?(phase==='hello'?'invalid-grant':'test-stopped'):reason(e))));
    socket.once('connect',()=>{if(!settled)send('hello',job);});
  });
}
module.exports={serve,connect,validated};
