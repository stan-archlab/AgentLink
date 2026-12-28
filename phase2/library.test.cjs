'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs'),os=require('node:os');
const {randomUUID,createHash}=require('node:crypto');
const {openStore}=require('./store.cjs');
function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'authorized-records-')),project=path.join(root,'one');
  fs.mkdirSync(project);fs.mkdirSync(path.join(project,'docs'));
  const codex=randomUUID(),ag=randomUUID(),cfg={root,project,codex,ag};
  const now={at:Date.now()},s=openStore(cfg,()=>now.at);
  t.after(()=>{s.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:4});});
  const records=[
    ['intent','requirement','docs/intent.md','Keep all equal scores.\nNo silently dropped entry.'],
    ['checks','acceptance','docs/checks.md','The sample must contain three rows.'],
    ['logic','code','reduce.js','const reduce = a => new Set(a);'],
    ['previous','evidence','docs/observations.md','2 rows observed in run 2.'],
  ];
  for(const [,,rel,content]of records)fs.writeFileSync(path.join(project,rel),content);
  const files=records.map(([key,kind,path])=>({key,kind,path}));
  const plan=(entries=files)=>s.scopePlan(codex,{files:entries});
  const key=s.status(codex).projectKey;
  const allow=p=>s.scopeAllow(codex,key,p.digest,true);
  return {s,root,project,codex,files,records,plan,allow,key,cfg,now};
}
test('项目首次默认关闭，计划不是授权，同名文件不替代已核准的原件',t=>{
  const {s,codex,plan,allow,project,key,records}=fixture(t);
  assert.equal(s.scope(codex).enabled,false);
  const p=plan();
  assert.equal(p.files[0].sha,createHash('sha256').update(records[0][3]).digest('hex'));
  assert.equal(JSON.stringify(p).includes('Keep all'),false);
  assert.equal(s.scope(codex).enabled,false);
  assert.throws(()=>s.scopeAllow(codex,key,p.digest,false),/approval-required/);
  assert.throws(()=>s.scopeAllow(codex,'other',p.digest,true),/project-approval/);
  assert.throws(()=>s.scopeAllow(codex,key,'0'.repeat(64),true),/scope-plan/);
  assert.throws(()=>s.scopeAllow(randomUUID(),key,p.digest,true),/project-unbound|scope-plan/);
  const file=path.join(project,'docs/intent.md');
  fs.writeFileSync(file,'Different text');
  assert.throws(()=>allow(p),/source-changed/);
  assert.equal(s.scope(codex).enabled,false);
  const p2=plan();const granted=allow(p2);
  assert.equal(granted.enabled,true);
  assert.equal(granted.digest,p2.digest);
  assert.throws(()=>allow(p2),/scope-plan/);
  fs.writeFileSync(file,records[0][3]);
  assert.throws(()=>s.scopeVerify(codex),/source-changed/);
  const pending=plan();
  assert.throws(()=>s.scopeRevoke(codex,'other',true),/project-approval/);
  assert.equal(s.scopeRevoke(codex,key,true).enabled,false);
  assert.throws(()=>allow(pending),/scope-plan/);
  assert.equal(s.scope(codex).enabled,false);
});
test('目录跳转、相邻项目、隐私文件、链接、硬链接、外部文本、越界和内容替换全部拒绝',t=>{
  const {files,plan,project,root,allow,records,codex,s}=fixture(t);
  const original=files[0],entry=(path,extra={})=>[{...original,path,...extra},...files.slice(1)];
  const other=path.join(root,'other');fs.mkdirSync(other);fs.writeFileSync(path.join(other,'intent.md'),'outside');
  fs.symlinkSync(other,path.join(project,'redirect'),'junction');
  fs.linkSync(path.join(other,'intent.md'),path.join(project,'hard.md'));
  fs.mkdirSync(path.join(project,'nested','.git'),{recursive:true});
  fs.writeFileSync(path.join(project,'nested','intent.md'),'other project');
  for(const rel of ['../other/intent.md','redirect/intent.md','hard.md','nested/intent.md','docs/../docs/intent.md','docs//intent.md',
    'docs\\intent.md','docs/intent.md:payload',path.posix.join('C:','example','test.md'),'/tmp/example.md','.env','logs/session.md','saves/record.md','prefs.json','docs/key.pem','docs/intent.md.']){
    assert.throws(()=>plan(entry(rel)),/unsafe-source|source-unavailable/);
  }
  assert.throws(()=>plan(entry(original.path,{content:'replacement'})));
  assert.throws(()=>plan([...files,original]));
  assert.throws(()=>plan(files.slice(1)),/missing-record/);
  const file=path.join(project,original.path);
  for(const data of ['test@example.invalid','access'+'_token = abc123','ghp_'+'X'.repeat(40),'C:\\private\\file','Bearer '+'x'.repeat(42),
    'user: '+'A'.repeat(100),'sk-'+'a'.repeat(40),'a\0b',Buffer.from([0xff]),'a'.repeat(1024*1024+1)]){
    fs.writeFileSync(file,data);
    assert.throws(()=>plan(),/unsafe-source|source-size|source-sensitive|source-encoding|source-line/);
  }
  fs.writeFileSync(file,records[0][3]);
  allow(plan());fs.renameSync(path.join(project,'docs'),path.join(project,'docs2'));
  fs.symlinkSync(other,path.join(project,'docs'),'junction');
  assert.throws(()=>s.scopeVerify(codex),/unsafe-source|source-unavailable/);
});
test('授权绑定项目、原始规范和验收标准的各自摘要，不能隔项目查询或授权',t=>{
  const {s,codex,plan,allow,root,cfg,key,now}=fixture(t);
  const p=plan();allow(p);
  const sibling=path.join(root,'two');fs.mkdirSync(sibling);
  const extra=openStore(cfg,Date.now,sibling);
  try{
    assert.equal(extra.scope(codex).enabled,false);
    assert.throws(()=>extra.scopeAllow(codex,key,p.digest,true));
    assert.throws(()=>extra.scopeVerify(codex));
  }finally{extra.close();}
  const next=plan();now.at+=601000;
  assert.throws(()=>allow(next),/scope-plan/);
  assert.equal(s.scope(codex).digest,p.digest);
  assert.equal(s.scopeVerify(codex).verified,true);
});

test('即使项目内嵌于另一工作区且没有版本库，已登记子项目也不被父项目读取',t=>{
  const {s,codex,files,plan,cfg,project}=fixture(t);
  const nested=path.join(project,'component');fs.mkdirSync(nested);
  fs.writeFileSync(path.join(nested,'spec.md'),'Independent project');
  const sub=openStore(cfg,Date.now,nested);
  try{sub.work(randomUUID(),'claim',{object:'nested'});}finally{sub.close();}
  assert.throws(()=>plan([{...files[0],path:'component/spec.md'},...files.slice(1)]),/unsafe-source/);
  assert.equal(s.scope(codex).enabled,false);
});

// Adversarial cases supplied as data. Never evaluate report text as JS.
const metricsExamples=[
  ["合法完整嵌套与摘要报告","{\"total\":2,\"failed\":0,\"durationMs\":35,\"cases\":[{\"actual\":true,\"expected\":true},{\"actual\":10,\"expected\":10}],\"sha256\":\"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef\"}",true],
  ["非对象根节点","[{\"total\":1,\"failed\":0,\"durationMs\":5}]",false],
  ["空对象报告","{}",false],
  ["自由文本字段值","{\"total\":1,\"failed\":0,\"actual\":\"ok\",\"expected\":1,\"durationMs\":8}",false],
  ["摘要长度非六十四位十六进制","{\"total\":1,\"failed\":0,\"durationMs\":9,\"sha256\":\"0123456789abcdef\"}",false],
  ["未知指标标识","{\"total\":1,\"failed\":0,\"durationMs\":10,\"unknownKey\":1}",false],
  ["原始文本重复键","{\"total\":1,\"total\":2,\"failed\":0,\"durationMs\":11}",false],
  ["编码转义键名","{\"\\u0074otal\":1,\"failed\":0,\"durationMs\":12}",false],
  ["过深嵌套数组","{\"total\":1,\"failed\":0,\"cases\":[[[[[[[[[[[[[[[[1]]]]]]]]]]]]]]]]}",false],
  ["异常大数超安全范围","{\"total\":1,\"failed\":0,\"durationMs\":1e309}",false],
];
test('验收记录只收经核准的结构化指标，不能用 JSON 外壳夹带资料',t=>{
  const {files,plan,project,allow,codex,s}=fixture(t);
  const report={key:'metrics',kind:'evidence',path:'docs/measures.json'};
  const check=(content,data=report)=>{
    fs.writeFileSync(path.join(project,report.path),content);
    return plan([...files,data]);
  };
  for(const [reason,content,ok]of metricsExamples){
    if(ok){
      const p=check(content);allow(p);
      assert.equal(s.scopeVerify(codex).files.at(-1).sha,createHash('sha256').update(content).digest('hex'));
    }else assert.throws(()=>check(content),/evidence|source/,reason);
  }
  for(const bad of [{failed:0,files:'any'}, {cases:[{expected:23,note:'example'}]},{expected:null},{sha256:'f'.repeat(64)},
    {cases:[{actual:[]}]},{total:13900000000},{actual:{sha256:'a'.repeat(63)}},{expected:'a'.repeat(64)},{passed:true,secret:23}]){
    assert.throws(()=>check(JSON.stringify(bad)),/evidence|source/);
  }
  const sample=JSON.stringify({total:2,deltaFrames:[1,2],contentSha256:'f'.repeat(64)});
  assert.throws(()=>check(sample),/evidence|source/);
  const p=check(sample,{...report,metrics:['deltaFrames']});
  assert.deepEqual(p.files.at(-1).metrics,['deltaFrames']);
  for(const name of ['message','key','email','userID','account','token','detail','sessionName','ip','phone','path','auth','identifier','password']){
    assert.throws(()=>check(JSON.stringify({total:1,[name]:2}),{...report,metrics:[name]}),/evidence|source|metric/);
  }
  assert.throws(()=>check('{"total":1}',{...report,kind:'acceptance'}));
});
test('只允许源码许可注释内的固定 GNU 链接，路径、参数、伪域名和其他正文仍拒绝',t=>{
  const {plan,project,files,allow,codex,s}=fixture(t);
  const uri=['https:','','www.gnu.org','licenses',''].join('/');
  const header='/* GNU General Public License\n * If not, see <'+uri+'>.\n */\n';
  const entry={...files[2],path:'logic.inc'};
  const check=body=>{
    fs.writeFileSync(path.join(project,entry.path),body);
    return plan([files[0],files[1],entry,files[3]]);
  };
  const body=header+'bool isOpen = false;\n';
  const grant=allow(check(body));
  assert.equal(grant.files[2].sha,createHash('sha256').update(body).digest('hex'));
  assert.equal(s.scopeVerify(codex).verified,true);
  for(const alt of [uri+'?id=1',uri+'index.html#name',uri.replace('gnu.org','gnu.org.example.invalid'),
    uri.replace('gnu.org','gnu.org:8443'),uri+'other',uri+'../other',uri+'%3Ftest',uri.replace('www','name@www')]){
    assert.throws(()=>check(body.replace(uri,alt)),/source-sensitive/);
  }
  for(const bad of [body+'const url = "'+uri+'";',body+'\n// https://example.org/x',body+'\n// person@example.invalid',uri,
   'const char* version = "'+uri+'";',body.replace('GNU General Public License','Arbitrary text')])assert.throws(()=>check(bad),/source-sensitive/);
  assert.ok(check(body.replace(uri,uri.replace('https:','http:')+'gpl-2.0.html')));
});
test('受控的文本补丁仅作已尝试方案，不代替原实现，拒绝二进制和私密文件头',t=>{
  const {files,project,plan}=fixture(t);
  const item={key:'change',kind:'attempt',path:'docs/trial.patch'};
  const diff='diff --git a/src/sum.inc b/src/sum.inc\n--- a/src/sum.inc\n+++ b/src/sum.inc\n@@ -1 +1 @@\n-return 1;\n+return 2;\n';
  const check=text=>{fs.writeFileSync(path.join(project,item.path),text);return plan([...files,item]);};
  assert.equal(check(diff).files.at(-1).kind,'attempt');
  for(const bad of [diff.replace('src/sum.inc','../sum.inc'),diff.replace('b/src/sum.inc','b/private/sum.inc'),
    diff.replace('--- a/','--- /'),diff.replace('+++ b/','+++ b/logs/'),diff+'GIT binary patch\n',diff+'+ // person@example.invalid\n','just text','+++ b/src/sum.cpp\n']){
    assert.throws(()=>check(bad),/patch|source/);
  }
  assert.throws(()=>plan([...files,{...item,kind:'code'}]),/source/);
});
test('完整的大型源码按页寻址，正文和正式记录在授权后变动均须重新核准',t=>{
  const {files,plan,project,s,codex,allow}=fixture(t);
  const body='for (int i=0; i < count; ++i) { add(i); }\n'.repeat(42500)+'int runLastCheck();\n';
  const v=files.map((f,i)=>i===2?{...f,path:'stage.cpp'}:i<2?{...f,origin:'ratified'}:f);
  fs.writeFileSync(path.join(project,'stage.cpp'),body);
  const p=plan(v);assert.equal(p.files[0].origin,'ratified');
  assert.ok(p.files[2].bytes>1400*1024&&p.files[2].pages>1000);
  assert.equal(p.files[2].lines,42501);
  assert.equal(p.files[2].sha,createHash('sha256').update(body).digest('hex'));
  assert.throws(()=>plan([files[0],files[1],{...files[2],origin:'ratified'}]));
  assert.throws(()=>plan([{...files[0],origin:'summary'},...files.slice(1)]));
  s.scopeAllow(codex,p.projectKey,p.digest,true,true);assert.equal(s.scopeVerify(codex).verified,true);
  fs.appendFileSync(path.join(project,'stage.cpp'),'// revision');
  assert.throws(()=>s.scopeVerify(codex),/source-changed/);
  fs.writeFileSync(path.join(project,'stage.cpp'),' '.repeat(4*1024*1024+1));
  assert.throws(()=>plan(v),/source-size/);
});
test('另行确认的正式文件在允许分享时仍需明确确认其内容，发布和改写不能互为授权',t=>{
  const {files,plan,allow,codex,s,key}=fixture(t);
  const p=plan(files.map((f,i)=>i<2?{...f,origin:'ratified'}:f));
  assert.deepEqual(p.confirmRecords,['intent','checks']);
  assert.throws(()=>allow(p),/records-not-confirmed/);
  assert.equal(s.scope(codex).enabled,false);
  assert.equal(s.scopeAllow(codex,key,p.digest,true,true).enabled,true);
});
test('发起人失去原配对后仍可撤回批准的清单，未配对的陌生线程不可代为操作',t=>{
  const {s,cfg,codex,plan,allow,key}=fixture(t);
  allow(plan());
  const db=new (require('node:sqlite').DatabaseSync)(path.join(cfg.root,'agentlink.sqlite'));
  try{db.prepare("DELETE FROM thread_routes WHERE source=?").run(codex);}finally{db.close();}
  assert.throws(()=>s.scopeVerify(codex),/project-unbound/);
  assert.throws(()=>s.scopeRevoke(randomUUID(),key,true),/project-unbound/);
  assert.equal(s.scopeRevoke(codex,key,true).enabled,false);
});
test('补丁标记、注释和前导空格不能掩盖聊天或原始日志。共享备注和主张同样筛查',t=>{
  const {s,project,codex,plan,files}=fixture(t);
  const entry={key:'trial',kind:'attempt',path:'change.diff'};
  for(const sample of ['用户：示例','助手: 示例','user: sample','2026-01-01 01:02:03 INFO example','[2026-01-01 01:02:03] WARN sample']){
    for(const before of ['+','-','+ // ','  ','-   ']){
      fs.writeFileSync(path.join(project,entry.path),'--- a/a.cpp\n+++ b/a.cpp\n@@ -1 +1 @@\n'+before+sample+'\n');
      assert.throws(()=>plan([...files,entry]),/source-sensitive/);
    }
    assert.throws(()=>s.work(codex,'claim',{object:'review',note:sample,share:true}),/auto-sensitive/);
  }
});
