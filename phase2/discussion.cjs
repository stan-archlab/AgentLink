'use strict';
const {check}=require('./routing.cjs');
const {createHash}=require('node:crypto');

// The host Codex chooses a depth based on the work, not the length of the
// message. The local policy can only lower the bounds. Never infer a grant
// from an announcement, a stale sample, or an account's plan name.
// Null denotes no round ceiling. Zero means blocked. Neither is a count
// suggested by the depth of a task.
function least(...values){
  const limits=values.filter(x=>x!=null);
  return limits.length?Math.min(...limits):null;
}
const full=(n,limit)=>limit!=null&&n>=limit;
function plan(v,depth,limit){
  check(['quick','standard','complex'].includes(depth),'invalid-depth');
  check(limit===undefined||Number.isSafeInteger(limit)&&limit>=1,'invalid-round-limit');
  const reasons=['depth-'+depth];
  let rounds=least(limit,v.policy.maxRounds);
  if(limit!=null)reasons.push('task-limit');
  if(v.policy.maxRounds!=null)reasons.push('policy-limit');
  const {google:g,codex:c}=v;
  const compact=x=>({level:x.level,limits:x.limits,missing:x.missing,
    remaining:Object.fromEntries((x.enabled||['5h','weekly']).map(k=>[k,x.windows[k].pct]))});
  const gate=c.paused||g.paused?'block':g.action;
  const gTight=g.level!=='normal'||g.missing.length>0;
  const cTight=c.enabled.length>0&&(c.level!=='normal'||c.missing.length>0);
  if(gTight)reasons.push('google-'+g.level);
  if(cTight)reasons.push('codex-'+c.level);
  let role='codex-lead';
  if(gTight||cTight)rounds=1;
  if(cTight&&gTight)role='joint-brief';
  else if(cTight&&!c.missing.length)role='peer-draft';
  if(gate==='block'||gate==='codex'){role='codex-only';rounds=0;}
  if(c.paused){role='paused';reasons.push('codex-paused');}
  if(g.paused)reasons.push('antigravity-paused');
  return {depth,rounds,role,gate,reasons,google:compact(g),codex:compact(c)};
}

// Only public summaries authored by the originating Codex are added to this
// log. Original questions stay in jobs' single-use queue, replies in jobs.body.
// A peer message can never make the next call or choose the number of rounds.
function schema(db){
  db.exec('CREATE TABLE IF NOT EXISTS delegations(chain TEXT PRIMARY KEY,reason TEXT NOT NULL,epoch INTEGER NOT NULL);'+
    'CREATE TABLE IF NOT EXISTS discussion_questions(chain TEXT,digest TEXT,PRIMARY KEY(chain,digest));'+
    'CREATE TABLE IF NOT EXISTS discussion_clocks(chain TEXT PRIMARY KEY,initial INTEGER NOT NULL,persistent INTEGER NOT NULL);'+
    'CREATE TABLE IF NOT EXISTS discussions(chain TEXT PRIMARY KEY,topic TEXT NOT NULL,depth TEXT NOT NULL,requested INTEGER,cap INTEGER,reason TEXT,closedAt INTEGER);'+
    'CREATE TABLE IF NOT EXISTS discussion_rounds(job TEXT PRIMARY KEY,chain TEXT NOT NULL,sequence INTEGER NOT NULL,position TEXT NOT NULL,plan TEXT,after TEXT,review TEXT,reviewed INTEGER,UNIQUE(chain,sequence))');
}
function fields(o,keys){
  check(o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>keys.includes(k)),'invalid-summary');
}
const sensitive=/(?:(?<![A-Za-z])[A-Z]:[\\/]|\\\\[^\s\\]+\\|(?:api[_-]?key|password|authorization|access[_-]?token)["'’”]?\s*[:=]|Bearer\s+[\w.-]+|sk-[a-z0-9_-]{12,}|(?:RESULT|BLOCKED)\s+[0-9a-f]{16}|\b[a-f0-9]{32,}\b)/i;
function summary(text,max=320){
  check(typeof text==='string'&&text.trim()&&text.length<=max&&
    !/[\x00-\x1f\x7f\u2028\u2029\u202a-\u202e\u2066-\u2069]/.test(text)&&
    !sensitive.test(text.normalize('NFKC')),'invalid-summary');
  return text.trim();
}
function prepare(input,first){
  fields(input,first?['depth','topic','position','question','limit']:['position','question']);
  check(typeof input.question==='string'&&input.question.trim()&&input.question.length<=2800&&!sensitive.test(input.question.normalize('NFKC')),'invalid-question');
  return {...input,position:summary(input.position),...(first?{topic:summary(input.topic,90)}:{})};
}
// Supplement (never replace) the initiating Codex's review. Keep automated
// exchanges to short summaries and reject common identifiers and raw dumps.
function checkSanitized(data){
  const privateText=/(?:[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?<!\d)1[3-9]\d{9}(?!\d)|(?<!\w)\d{17}[\dx](?!\w)|[a-z]+:\/\/|(?:^|\s)\/(?:[^/\s]+\/)+|[\\\/](?:Users|home|root|private|var|tmp|mnt|etc)[\\\/]|(?:token|cookie|secret|密钥|密码|口令|验证码)["'’”]?\s*[:：=]|-----BEGIN|[\x60]{3}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}|[\x00-\x1F\u2028\u2029\u202a-\u202e\u2066-\u2069])/i;
  for(const v of [data.topic,data.position,data.question]){
    if(v!=null)check(typeof v==='string'&&v.length<=1200&&!sensitive.test(v.normalize('NFKC'))&&!privateText.test(v.normalize('NFKC')),'auto-sensitive');
  }
}
function autoQuota(view){
  const g=view.google,c=view.codex;
  if(c.paused)return 'codex-paused';
  if(g.paused)return 'antigravity-paused';
  if(g.missing.length||c.missing.length)return 'refresh-quota';
  if(g.action!=='allow'||g.level!=='normal'||c.enabled.length&&['critical','empty','unknown'].includes(c.level))return 'auto-quota';
  return null;
}
const directions={
  'codex-lead':'Codex 主持。请独立找一个最能改变结论的反例或缺口，给出核验办法。有依据时直接同意，不必强找分歧。',
  'peer-draft':'请先提出一份简短可执行的初稿，标出关键假设和核验办法，由 Codex 复核。',
  'joint-brief':'本次只做一次短评。指出最重要的风险或同意理由，给一条建议即可。'
};
function discussionStore(sql,here,now,m,owned,checkBudget){
  const {q,all,change,transaction}=sql;
  const meta=id=>q('SELECT * FROM discussions WHERE chain=?',id);
  const row=id=>q('SELECT * FROM discussion_rounds WHERE job=?',id);
  const newest=chain=>q('SELECT job FROM discussion_rounds WHERE chain=? ORDER BY sequence DESC LIMIT 1',chain)?.job;
  const delegation=chain=>q('SELECT reason,epoch FROM delegations WHERE chain=?',chain);
  const revoked=entry=>!!entry&&(!m.settings().autoDelegate||entry.epoch!==m.generation());
  const clock=chain=>q('SELECT * FROM discussion_clocks WHERE chain=?',chain);
  const persistent=chain=>clock(chain)?.persistent===1;
  function timeInfo(j){
    const c=clock(j.chain);
    return {timeMode:c?.persistent?'persistent':'standard',totalDeadline:c?.persistent?null:c?.initial??j.deadline};
  }
  // Only an origin confirmed on the first dispatch may relax the total.
  // A missing or changed mode can only shorten the remaining time.
  function checkClock(j,verified){
    if(j.chain===j.id)change('INSERT OR IGNORE INTO discussion_clocks VALUES(?,?,?)',j.chain,j.deadline,verified?1:0);
    const c=clock(j.chain);
    if(c?.persistent&&!verified)change('UPDATE discussion_clocks SET persistent=0 WHERE chain=?',j.chain);
    if(c&&(!verified||!c.persistent)&&j.deadline>c.initial){
      j.deadline=c.initial;
      change('UPDATE jobs SET deadline=? WHERE id=?',j.deadline,j.id);
    }
    return j.deadline>now();
  }
  function sameTail(j){
    const d=meta(j.chain);
    check(d&&row(j.id),'not-discussion');
    check(newest(j.chain)===j.id,'not-latest');
    return d;
  }
  function tighten(chain,...values){
    const d=meta(chain);
    if(!d)return;
    const cap=least(d.cap,...values);
    if(cap!==d.cap)change('UPDATE discussions SET cap=? WHERE chain=?',cap,chain);
    return cap;
  }
  function reserve(id,chain,data){
    let sequence=1;
    if(id===chain){
      plan(m.view(),data.depth,data.limit);
      change('INSERT INTO discussions(chain,topic,depth,requested) VALUES(?,?,?,?)',id,data.topic,data.depth,data.limit??null);
    }else{
      const parent=row(newest(chain));
      sequence=parent.sequence+1;
    }
    tighten(chain,data.limit,m.settings().maxRounds);
    const digest=createHash('sha256').update(JSON.stringify([data.position,data.question].map(v=>v.normalize('NFKC').replace(/\s+/g,'').toLowerCase()))).digest('hex');
    check(change('INSERT OR IGNORE INTO discussion_questions VALUES(?,?)',chain,digest),'repeated-question');
    change('INSERT INTO discussion_rounds(job,chain,sequence,position) VALUES(?,?,?,?)',id,chain,sequence,data.position);
  }
  function guard(j,follow){
    if(!row(j.id)){check(!follow,'not-discussion');return;}
    check(follow,'managed-discussion');
    const d=sameTail(j);
    check(!d.reason,'discussion-closed');
    check(!revoked(delegation(j.chain)),'auto-revoked');
    const r=row(j.id);
    check(r.reviewed!=null,'review-required');
    check(!full(r.sequence,d.cap),'round-limit');
  }
  function atDispatch(j,view,gate){
    const r=row(j.id);
    if(!r)return {gate};
    const d=sameTail(j),p=plan(view,d.depth,d.requested??undefined);
    if(j.consent){
      p.rounds=least(p.rounds,1);
      p.reasons.push('single-approval');
    }
    const cap=least(d.cap,p.rounds);
    change('UPDATE discussion_rounds SET plan=? WHERE job=?',JSON.stringify(p),j.id);
    if(d.reason)return {gate:'discussion-closed'};
    if(r.sequence>1&&(full(r.sequence-1,cap)||p.gate!=='allow'))return {gate:gate==='budget'?gate:'round-quota'};
    if(gate!=='allow'&&!(j.consent===gate&&['ask','check'].includes(gate)))return {gate};
    change('UPDATE discussions SET cap=? WHERE chain=?',cap,j.chain);
    const scope={quick:'单点核对',standard:'比较方案',complex:'多条件核验'}[d.depth];
    const question=['第 '+r.sequence+' 轮，'+(cap==null?'按需讨论':'最多 '+cap+' 轮')+'。'+scope+'。'+directions[p.role],
      '讨论主题：'+d.topic,'Codex 的公开意见：'+r.position,'本轮问题：'+j.question,
      '只需返回可公开的结论、理由和可核对依据。不要发起下一轮。'].join('\n');
    return {gate,question};
  }
  function preSend(j,view){
    const r=row(j.id);
    if(!r)return;
    const d=sameTail(j),p=plan(view,d.depth,d.requested??undefined);
    const cap=tighten(j.chain,p.rounds);
    if(d.reason)return 'discussion-closed';
    if(full(r.sequence-1,cap))return 'round-quota';
    const initial=JSON.parse(r.plan);
    // A changed role/limit invalidates a prepared prompt; never ship the
    // superseded instructions or silently substitute a new task.
    if(initial&&initial.role!==p.role)return 'round-quota';
  }
  function after(id){
    const r=row(id);
    if(!r)return;
    const d=meta(r.chain);
    const p=plan(m.view(),d.depth,d.requested??undefined);
    tighten(r.chain,p.rounds);
    change('UPDATE discussion_rounds SET after=? WHERE job=?',JSON.stringify(p),id);
  }
  function close(chain,reason){
    check(change('UPDATE discussions SET reason=?,closedAt=? WHERE chain=? AND reason IS NULL',reason,now(),chain),'discussion-closed');
  }
  function brief(j){
    if(j.action!=='ask')return;
    const r=row(j.id);
    if(!r)return;
    const d=meta(j.chain);
    return {...timeInfo(j),round:r.sequence,limit:d.cap,role:JSON.parse(r.plan)?.role||null,reviewed:r.reviewed!=null,reason:d.reason};
  }
  function report(source,id){
    if(id===undefined){
      id=q('SELECT j.id FROM jobs j JOIN discussion_rounds r ON j.id=r.job WHERE j.project=? AND j.source=? ORDER BY j.created DESC,j.rowid DESC LIMIT 1',here.key,source)?.id;
      check(id,'no-discussion');
    }
    const j=owned(source,id),d=meta(j.chain);
    check(d&&row(j.id),'not-discussion');
    const rounds=all('SELECT r.job,r.sequence,r.position,r.plan,r.after,r.review,r.reviewed,j.created,j.sent,j.received,j.status,j.issue,j.deadline,j.postState '+
      'FROM discussion_rounds r JOIN jobs j ON j.id=r.job AND j.chain=r.chain WHERE r.chain=? AND j.project=? AND j.source=? AND j.target=? ORDER BY r.sequence',
      j.chain,here.key,source,j.target).map(r=>{
        const granted=JSON.parse(r.plan);
        return {...r,plan:granted,role:granted?.role??null,after:JSON.parse(r.after),review:JSON.parse(r.review),
          durationMs:r.received==null?null:r.received-r.created};
      });
    const last=rounds.at(-1),auto=delegation(j.chain);
    check(last&&last.job===newest(j.chain),'wrong-thread');
    let state='waiting',reason=null;
    if(d.reason){state='closed';reason=d.reason;}
    else if(last.status==='held'){state='held';reason=last.issue;}
    else if(!['pending','sending','sent','received'].includes(last.status)){state='closed';reason=last.status==='cancelled'?'cancelled':last.issue||last.status;}
    else if(last.status==='received'&&last.postState!=='waiting'){
      if(last.reviewed==null)state='review';
      else if(revoked(auto)){state='closed';reason='auto-revoked';}
      else if(!persistent(j.chain)&&last.deadline<=now()){state='closed';reason='deadline';}
      else {state='continue';reason=last.review.outcome;}
    }
    const end=last.received??d.closedAt??(state==='closed'?null:Math.min(now(),last.deadline));
    return {...timeInfo(j),autoReason:auto?.reason??null,chain:j.chain,topic:d.topic,depth:d.depth,limit:d.cap,state,reason,
      elapsedMs:end==null?null:Math.max(0,end-rounds[0].created),rounds};
  }
  function review(source,id,input){
    return transaction(()=>{
      const j=owned(source,id),d=sameTail(j),r=row(id);
      check(j.status==='received','not-received');
      check(j.postState!=='waiting','awaiting-quota');
      check(!r.review,'already-reviewed');check(!d.reason,'discussion-closed');
      fields(input,['outcome','peer','difference','conclusion']);
      const outcome=input.outcome;
      check(['agree','disagree','gap','decision','stop'].includes(outcome),'invalid-outcome');
      const difference=(['disagree','gap','decision'].includes(outcome)||input.difference!=null)?summary(input.difference):null;
      const review={outcome,peer:summary(input.peer),difference,conclusion:summary(input.conclusion)};
      const before=JSON.parse(r.plan),after=JSON.parse(r.after);
      const policy=m.settings();
      tighten(j.chain,policy.maxRounds,after?.rounds);
      let reason=null;
      if(['agree','decision','stop'].includes(outcome))reason=outcome;
      else if(revoked(delegation(j.chain)))reason='auto-revoked';
      else if(!persistent(j.chain)&&j.deadline<=now())reason='deadline';
      else if(!after||!before||j.postState!=='done')reason='quota-unavailable';
      else if(!checkBudget({...j,id:null},policy))reason='budget';
      else if([before,after].some(p=>p.gate!=='allow'||p.reasons.some(s=>/^(google|codex)-/.test(s))))reason='quota';
      else if(before.reasons.includes('single-approval'))reason='single-approval';
      else if(full(r.sequence,least(policy.maxRounds,d.cap,after.rounds)))reason='limit';
      else if(q('SELECT 1 FROM discussion_rounds WHERE chain=? AND review=? LIMIT 1',j.chain,JSON.stringify(review)))reason='stalled';
      change('UPDATE discussion_rounds SET review=?,reviewed=? WHERE job=?',JSON.stringify(review),now(),id);
      if(reason)close(j.chain,reason);
      return report(source,id);
    });
  }
  function finish(source,id){
    return transaction(()=>{
      const j=owned(source,id);
      sameTail(j);
      check(j.status==='received'&&row(id).review,'review-required');
      close(j.chain,'stop');return report(source,id);
    });
  }
  return {reserve,brief,guard,atDispatch,preSend,after,report,review,finish,checkClock,persistent,delegation,revoked};
}

// Render only reviewed summaries. Escape untrusted literal punctuation before
// embedding any text in Markdown. No hidden auto-fetches or command links.
function markdown(view){
  const escape=value=>String(value).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    .replace(/[\\`*_[\]~|]/g,c=>'\\'+c).replace(/:(?=\/\/)/g,'&#58;');
  const titles={'codex-lead':'Codex 主持，反重力找反例','peer-draft':'反重力先拟方案，Codex 核验',
    'joint-brief':'双方只做一次简短评估','codex-only':'停止派给反重力',paused:'暂停本轮协作'};
  const state={waiting:'等待收发',review:'等待 Codex 核验',continue:'可以继续核对',held:'等待用户确认',closed:'已结束'};
  const why={agree:'已达成一致',disagree:'仍有分歧',gap:'缺少依据',decision:'交用户决定',stop:'主动结束',
    quota:'额度限制','codex-paused':'Codex 额度暂停','antigravity-paused':'反重力额度暂停','round-quota':'额度变化，已拦下追问','quota-unavailable':'额度未核实',deadline:'时限已到',
    'single-approval':'仅获准一次',limit:'达到轮次上限',budget:'讨论预算不足',ask:'余量偏低',check:'余量未知',codex:'交还 Codex',block:'额度已用完',
    'auto-revoked':'自主授权已撤回','auto-quota':'额度不适合自主派发',stalled:'没有新的依据',
    failed:'未成功',cancelled:'已取消',expired:'已过期','worker-restarted':'收发组件重启'};
  const time=n=>(n/1000).toFixed(2)+' 秒';
  const lines=['# '+escape(view.topic),'', '**'+state[view.state]+'**'+(view.reason?' · '+escape(why[view.reason]||view.reason):''),
    '', '收到 '+view.rounds.filter(r=>r.status==='received').length+' 轮回信'+(view.limit!=null?'，本次最多 '+view.limit+' 轮':'，按需讨论')+'。'+(view.elapsedMs==null?'':'共 '+time(view.elapsedMs)+'。'),
    '',view.autoReason?'本次由 Codex 发起自主协作。':'用户指定协作。',
    '',view.timeMode==='persistent'?'发起线程已核验持续模式，每轮回信仍有时限。':'普通计时，各轮共用总时限。',
    '', '以下是 Codex 整理的公开摘要。'];
  for(const r of view.rounds){
    const title='## 第 '+r.sequence+' 轮';
    lines.push('',title+(r.durationMs==null?'':' · '+time(r.durationMs)),'');
    if(r.plan){
      const pct=x=>{const nums=Object.values(x.remaining);return !nums.length?'未启用':nums.includes(null)?'未知':Math.min(...nums)+'%';};
      lines.push((r.sent==null?'计划分工 · ':'')+titles[r.role]+'。检查时各自启用窗口的最低余量为 Codex '+pct(r.plan.codex)+'，反重力 '+pct(r.plan.google)+'。','');
    }
    lines.push('- **Codex 提议**　'+escape(r.position));
    if(r.review){
      lines.push('- **反重力意见**　'+escape(r.review.peer));
      if(r.review.difference)lines.push('- **'+(r.review.outcome==='gap'?'证据缺口':'分歧或待定项')+'**　'+escape(r.review.difference));
      lines.push('- **本轮结论**　'+escape(r.review.conclusion));
    }else lines.push('- **进度**　'+(r.received!=null?'已收到回信，尚未整理。':r.sent!=null?'已投递，尚无有效回信。':'未确认投递。'));
  }
  return lines.join('\n')+'\n';
}

module.exports={plan,schema,prepare,discussionStore,markdown,autoQuota,checkSanitized};
