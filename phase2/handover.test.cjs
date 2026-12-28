'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {openStore}=require('./store.cjs');
// Reviewed state transitions from an independent test design. All identities,
// leases and database directories below are created just for one test case.
const cases=[
{"name":"跨项目同名对象隔离","steps":[[0,"甲","A","claim","x","","ok"],[5,"乙","B","claim","x","","ok"],[10,"甲","B","claim","x","","deny"],[15,"乙","A","claim","x","","deny"],[20,"甲","A","done","x","","ok"],[25,"乙","B","done","x","","ok"]]},
{"name":"同项目不同对象与成员互斥","steps":[[0,"甲","A","claim","x","","ok"],[5,"甲","A","claim","y","","ok"],[10,"甲","B","claim","x","","deny"],[15,"甲","B","claim","y","","deny"],[20,"甲","A","release","x","","ok"],[25,"甲","B","claim","x","","ok"],[30,"甲","B","claim","y","","deny"],[35,"甲","A","done","y","","ok"]]},
{"name":"刻意独立复查与主领并存","steps":[[0,"甲","A","claim","x","","ok"],[5,"甲","B","review","x","","ok"],[10,"甲","C","review","x","","ok"],[12,"甲","A","review","x","","deny"],[14,"甲","B","review","x","","deny"],[16,"甲","B","claim","x","","deny"],[18,"甲","B","handoff","x","C","deny"],[20,"甲","B","done","x","","ok"],[22,"甲","B","done","x","","deny"],[25,"甲","A","done","x","","ok"]]},
{"name":"交接期间保主领与拒绝冒领","steps":[[0,"甲","A","claim","x","","ok"],[10,"甲","B","handoff","x","C","deny"],[12,"甲","A","handoff","x","A","deny"],[15,"甲","A","handoff","x","B","ok"],[20,"甲","C","claim","x","","deny"],[22,"甲","C","accept","x","","deny"],[25,"甲","A","accept","x","","deny"],[30,"甲","B","accept","x","","ok"],[35,"甲","B","accept","x","","deny"]]},
{"name":"接手后旧主领迟到全部失效","steps":[[0,"乙","A","claim","y","","ok"],[10,"乙","A","handoff","y","B","ok"],[20,"乙","B","accept","y","","ok"],[25,"乙","A","done","y","","deny"],[26,"乙","A","release","y","","deny"],[27,"乙","A","handoff","y","C","deny"],[30,"乙","C","claim","y","","deny"],[35,"乙","B","done","y","","ok"]]},
{"name":"主领六十秒边界与超时重领","steps":[[10,"甲","A","claim","x","","ok"],[69,"甲","B","claim","x","","deny"],[70,"甲","A","done","x","","deny"],[70,"甲","A","release","x","","deny"],[70,"甲","B","claim","x","","ok"],[129,"甲","B","done","x","","ok"]]},
{"name":"接手刷新六十秒有效期与边界","steps":[[0,"甲","A","claim","x","","ok"],[40,"甲","A","handoff","x","B","ok"],[50,"甲","B","accept","x","","ok"],[65,"甲","C","claim","x","","deny"],[109,"甲","C","claim","x","","deny"],[110,"甲","B","done","x","","deny"],[110,"甲","C","claim","x","","ok"]]},
{"name":"交接未确认前原主领超时失效","steps":[[0,"乙","A","claim","x","","ok"],[50,"乙","A","handoff","x","B","ok"],[59,"乙","C","claim","x","","deny"],[60,"乙","B","accept","x","","deny"],[60,"乙","A","done","x","","deny"],[61,"乙","C","claim","x","","ok"]]},
{"name":"复查六十秒过期与旧复查迟到","steps":[[0,"甲","A","claim","y","","ok"],[10,"甲","B","review","y","","ok"],[60,"甲","C","claim","y","","ok"],[69,"甲","B","review","y","","deny"],[70,"甲","B","done","y","","deny"],[70,"甲","B","release","y","","deny"],[75,"甲","B","review","y","","ok"]]},
{"name":"释放后旧主领迟到与连续交接","steps":[[0,"乙","A","claim","x","","ok"],[5,"乙","A","release","x","","ok"],[6,"乙","A","done","x","","deny"],[7,"乙","A","release","x","","deny"],[10,"乙","B","claim","x","","ok"],[20,"乙","B","handoff","x","C","ok"],[30,"乙","C","accept","x","","ok"],[35,"乙","B","handoff","x","A","deny"],[40,"乙","C","handoff","x","A","ok"],[50,"乙","A","accept","x","","ok"],[55,"乙","C","done","x","","deny"],[109,"乙","A","done","x","","ok"]]}
];
for(const {name,steps} of cases)test('领取与交接 · '+name,t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'handover-'));
  const members={A:randomUUID(),B:randomUUID(),C:randomUUID()};
  const base=Date.now(),stores={},last={};
  let now=base;
  t.after(()=>{for(const s of Object.values(stores))s.close();fs.rmSync(root,{recursive:true,force:true});});
  for(const [time,project,who,op,object,to,expected] of steps){
    now=base+time*1000;
    const dir=path.join(root,project);
    if(!stores[project]){fs.mkdirSync(dir);stores[project]=openStore({root,project:root,format:2},()=>now,dir);}
    const s=stores[project],actor=members[who];
    const board=s.work(actor,'list');
    const current=board.active.find(row=>row.object===object&&(op==='accept'?row.role==='primary':row.owner===board.me))
      ||last[project+object+who]||board.active.find(row=>row.object===object)
      ||board.recent.find(row=>row.object===object&&row.role==='primary');
    const input=['claim','review'].includes(op)?{object,ttl:60}:
      {id:current?.id,rev:current?.rev,...(to?{to:s.work(members[to],'list').me}:{})};
    let ok=false;
    try{
      const v=s.work(actor,op,input);ok=v.ok;
      if(ok)last[project+object+who]=v;
    }catch(e){
      if(!['work-owner','work-offer','work-stale','work-closed','work-role','work-conflict'].includes(e.code))throw e;
    }
    assert.equal(ok,expected==='ok',[time,who,op,object].join(' '));
  }
});
