'use strict';
// A grant pins whole approved records on disk. No source body, file handle,
// user prompt, remote file path or executable command is a grant.
const fs=require('node:fs'),path=require('node:path');
const {createHash,randomBytes}=require('node:crypto');
const {check,realPath}=require('./routing.cjs');
const {fields,safeNote,privateRecord}=require('./board.cjs');
const sha=data=>createHash('sha256').update(data).digest('hex');
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const kinds=['requirement','acceptance','code','attempt','evidence'];
const maxFile=1024*1024, maxTotal=12*maxFile;
const badPart=/(?:^|[_.-])(?:logs?|saved?|saves|accounts?|credential[s]?|secrets?|private|sessions?|auth|keys?|config|settings|tokens?|cookies?|chat|transcripts?|profiles?|dumps?|backup|data|databases?|personal|userdata|vendor|node_modules|env|passwords?|id_rsa|pair|credentials|sidecar|inboxes|replies)(?:[_.-]|$)|个人|存档|密钥|私密|密码|聊天|日志|账号|隐私|身份证|通讯录/i;
const docExt=/\.(?:md|txt|rst|adoc|feature)$/i;
const codeExt=/\.(?:c|cc|cxx|cpp|hpp|hh|h|hxx|inc|inl|ipp|tpp|cs|fs|go|java|kt|kts|js|jsx|mjs|cjs|tsx?|py|rb|rs|swift|lua|php|vue|svelte|css|scss|html|dart|scala|zig|m|mm|sh|ps1|gd)$/i;
const patchExt=/\.(?:patch|diff)$/i,metricExt=/\.json$/i;
const isPatch=item=>item.kind==='attempt'&&patchExt.test(item.path);
const isReport=item=>item.kind==='evidence'&&metricExt.test(item.path);
const isSource=item=>item.kind==='code'||isPatch(item);
function relative(rel,kind){
  check(typeof rel==='string'&&rel.length<=210&&rel===rel.normalize('NFKC')&&!path.isAbsolute(rel),'unsafe-source');
  const parts=rel.split('/');
  check(parts.length<=18&&parts.every(x=>/^[\p{L}\p{N}_][\p{L}\p{N} ._-]*$/u.test(x)&&!/[. ]$/.test(x)&&!badPart.test(x)&&
    !/^(?:nul|aux|com\d|lpt\d|con|prn)(?:\.|$)/i.test(x)),'unsafe-source');
  check(kind==='code'?codeExt.test(rel):docExt.test(rel)||kind==='attempt'&&patchExt.test(rel)||kind==='evidence'&&metricExt.test(rel),'unsafe-source');
  return parts;
}
// This is an input validator for textual code changes, not a patch tool.
// Paths are checked for sensitive names and never opened or executed.
function checkPatch(text){
  let headers=0,hunks=0,waiting=false;
  const valid=f=>{if(f!=='/dev/null')relative(f.replace(/^[ab]\//,''),'code');};
  for(const line of text.split(/\r\n?|\n/)){
    if(/^diff /.test(line)){
      const m=line.match(/^diff --git (a\/\S+) (b\/\S+)$/);
      check(m&&!waiting,'unsafe-patch');valid(m[1]);valid(m[2]);
    }else if(line.startsWith('--- ')||line.startsWith('+++ ')){
      check(waiting===line.startsWith('+++ '),'unsafe-patch');
      valid(line.slice(4));
      if(waiting)headers++;
      waiting=!waiting;
    }else if(/^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/.test(line)){
      check(headers&&!waiting,'unsafe-patch');hunks++;
    }else{
      check(!waiting&&(!line||/^index [0-9a-f]{4,64}\.\.[0-9a-f]{4,64}(?: [0-7]{6})?$/.test(line)||
        /^(?:new file|deleted file|old|new) mode [0-7]{6}$/.test(line)||
        hunks&&(/^[ +\-]/.test(line)||line==='\\ No newline at end of file')),'unsafe-patch');
    }
  }
  check(headers&&hunks&&!waiting,'unsafe-patch');
}
const metrics=new Set(('total passed failed skipped success count errors warnings failures attempts runs samples cases tests results checks '+
  'actual expected observed value delta min max mean median ratio score sum durationMs elapsedMs duration_ms elapsed_ms '+
  'pass fail ok index step line input output before after status metrics measurements summary version').split(' '));
const isHash=k=>/^(?:(?:artifact|input|output|content|source|report|file|patch|sample|result|code)_?)?sha256$/i.test(k);
function extraMetrics(item){
  const extra=item.metrics;
  if(extra===undefined)return [];
  check(isReport(item)&&Array.isArray(extra)&&extra.length>=1&&extra.length<=32&&new Set(extra).size===extra.length,'unsafe-metric');
  for(const k of extra){
    check(typeof k==='string'&&/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(k)&&!isHash(k)&&
      !/user|name|secret|token|credential|key|passw|privat|auth|owner|session|message|detail|text|comment|desc|url|uri|account|device|host|address|cookie|mail|phone|mobile|chat|path|login|identif|^ip$|^id$|^guid$|(?:_|[a-z])id$|\d{6}/i.test(k),'unsafe-metric');
  }
  return extra;
}
function checkReport(text,item){
  // No escapes: ambiguous keys are not allowed. Comparing key counts also
  // rejects all duplicates, including nested duplicates hidden by JSON.parse.
  const allowed=new Set([...metrics,...extraMetrics(item)]);
  const valid=ok=>check(ok,'unsafe-evidence');
  valid(!text.includes('\\'));
  let data;try{data=JSON.parse(text);}catch{valid(false);}
  valid(data&&typeof data==='object'&&!Array.isArray(data));
  let count=0,fields=0,values=0;
  function visit(v,level){
    valid(++count<=40000&&level<=10);
    if(typeof v==='number'){
      valid(Number.isFinite(v)&&Math.abs(v)<=Number.MAX_SAFE_INTEGER&&!/^1[3-9]\d{9}$/.test(String(Math.abs(v))));
      values++;return;
    }
    if(typeof v==='boolean'){values++;return;}
    valid(v&&typeof v==='object');
    if(Array.isArray(v)){for(const x of v)visit(x,level+1);return;}
    for(const [k,x] of Object.entries(v)){
      fields++;
      if(isHash(k))valid(typeof x==='string'&&/^[a-f0-9]{64}$/i.test(x));
      else{valid(allowed.has(k));visit(x,level+1);}
    }
  }
  visit(data,0);
  valid(values&&fields===(text.match(/"\s*:/g)||[]).length);
  // Remove *only* verified SHA-256 fields for the secondary sensitivity
  // check. Return the untouched record, including its digests, to the reader.
  return text.replace(/"[a-f0-9]{64}"/ig,'""');
}
// Match the entire URL in an identifiable GNU licence comment. Never fetch
// a URL, follow redirects or exempt the rest of the line from screening.
function licenseHeader(text){
  if(!text.includes('://'))return text;
  const lines=text.slice(0,12288).split(/\r\n?|\n/).slice(0,100);
  const link=/(^|[ \t<])https?:\/\/(?:www\.)?gnu\.org\/licenses\/(?:(?:old-licenses\/)?(?:a?gpl|lgpl|fdl)(?:-[123]\.[012])?\.html)?(?=>?\.?[ \t]*(?:\*\/)?[ \t]*$)/;
  let license=false,comment=false;
  for(let i=0;i<lines.length;i++){
    const line=lines[i].replace(/^[ +\-]/,'').trim();
    if(/^\/\*/.test(line)){comment=true;license=false;}
    const slash=/^\/\//.test(line);
    if(!comment&&!slash){license=false;continue;}
    if(/GNU (?:Affero |Lesser )?General Public License|SPDX-License-Identifier:\s*(?:A?GPL|LGPL)-[123]\./i.test(line))license=true;
    if(license&&link.test(line)){
      // Replace by offset within this header only. Do not replace identical
      // strings outside the comment or URL suffixes across the scan boundary.
      const m=link.exec(line),url=m[0].slice(m[1].length);
      let offset=0;
      for(let k=0;k<i;k++){
        offset+=lines[k].length;
        offset+=text.slice(offset,offset+2)==='\r\n'?2:1;
      }
      const start=offset+lines[i].lastIndexOf(url);
      if(start>=offset&&offset+lines[i].length<12288)
        text=text.slice(0,start)+' '.repeat(url.length)+text.slice(start+url.length);
    }
    if(comment&&line.includes('*/')){comment=false;license=false;}
  }
  return text;
}
// Defense in depth. Content review by the owner is still required. Refuse
// the entire file instead of editing a quote, or silently hiding a line.
function screen(text,item){
  if(isPatch(item))checkPatch(text);
  if(isReport(item))text=checkReport(text,item);
  else if(isSource(item))text=licenseHeader(text);
  const v=text.normalize('NFKC');
  check(!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u2028\u2029]|\p{Default_Ignorable_Code_Point}/u.test(v),'source-encoding');
  const sensitive=[
    /[^\s@]@[a-z0-9.-]{1,120}\.[a-z]{2,}|(?<!\d)1[3-9]\d{9}(?!\d)|(?<!\d)\d{17}[\dx](?!\d)|[a-z]:[\\/]|\\\\[a-z0-9]|\/(?:Users|home|root|mnt|private|etc|var)\/|(?:https?|file|ssh|ftp|postgres|mysql):\/\//i,
    /(?:password|passwd|api[-_ ]?key|private[-_ ]?key|credentials?|secret|cookie|(?:access|refresh|auth|session)[_-]?token|authorization|token|密码|密钥|口令|住址|姓名|手机号|身份证|收件人|账号|用户名|家庭地址)["']?\s*[:=：]|-----BEGIN|Bearer\s+\S+|(?:gh[pousr]_|github_pat_|sk-|AIza|AKIA|eyJ)[a-z0-9_+./-]{10,}|(?:[a-z0-9+/_-]{60,})|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}|S-1-5-21-\d|^ *(?:user|assistant|system|tool|用户|助手)\s*[:：]/im,
    /^(?:\[[\dT: .-]{8,}\]|(?:19|20)\d\d-\d\d-\d\d[ T]\d{2}:\d{2}:\d{2})\s*(?:\w+\s+)?(?:TRACE|DEBUG|INFO|WARNING|WARN|ERROR|FATAL)\b/im
  ];
  check(!privateRecord(v)&&!sensitive.some(re=>re.test(v)),'source-sensitive');
}
function openOriginal(project,item,other){
  const parts=relative(item.path,item.kind);
  const file=path.join(project,...parts);
  check(!/^\\\\/.test(project)&&!other.some(dir=>same(file,dir)||same(file.slice(0,dir.length+1),dir+path.sep)),'unsafe-source');
  function inspect(){
    let cursor=project;
    check(fs.lstatSync(cursor).isDirectory()&&same(realPath(cursor),cursor),'unsafe-source');
    for(const p of parts.slice(0,-1)){
      cursor=path.join(cursor,p);
      const d=fs.lstatSync(cursor);
      check(d.isDirectory()&&!d.isSymbolicLink()&&same(realPath(cursor),cursor)&&
        !fs.lstatSync(path.join(cursor,'.git'),{throwIfNoEntry:false}),'unsafe-source');
    }
    const st=fs.lstatSync(file,{bigint:true});
    check(st.isFile()&&st.nlink===1n&&!st.isSymbolicLink()&&same(realPath(file),file),'unsafe-source');
    check(st.size>0n&&st.size<=BigInt(isSource(item)?4*maxFile:isReport(item)?maxFile/4:maxFile),'source-size');
    return st;
  }
  let data;
  try{
    const a=inspect();
    const stable=b=>check(a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.ctimeNs===b.ctimeNs&&a.mtimeNs===b.mtimeNs&&
      b.isFile()&&b.nlink===1n,'source-changed');
    const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0)|(fs.constants.O_NONBLOCK||0));
    try{
      stable(fs.fstatSync(fd,{bigint:true}));stable(inspect());
      data=Buffer.alloc(Number(a.size));
      for(let off=0;off<data.length;){
        const n=fs.readSync(fd,data,off,data.length-off,off);
        check(n>0,'source-changed');off+=n;
      }
      stable(fs.fstatSync(fd,{bigint:true}));stable(inspect());
    }finally{fs.closeSync(fd);}
  }catch(e){
    if(['unsafe-source','source-size','source-changed'].includes(e.code))throw e;
    check(false,'source-unavailable');
  }
  const digest=sha(data);
  if(item.sha)check(item.sha===digest,'source-changed');
  let text;
  try{text=new TextDecoder('utf-8',{fatal:true}).decode(data);}catch{check(false,'source-encoding');}
  check(text.trim().length>0,'source-encoding');
  screen(text,item);
  const lines=text.split(/\r\n?|\n/);
  if(!lines.at(-1))lines.pop();
  check(lines.length<=(isSource(item)?150000:40000),'source-size');
  // Addressable by a logical name and page only. Every line keeps its
  // original line number. A page fits even when the remote asks for eight.
  const pages=[];
  let content=[],size=0;
  const flush=()=>{if(content.length)pages.push(content);content=[];size=0;};
  for(let i=0;i<lines.length;i++){
    const line=lines[i],n=JSON.stringify(line).length+12;
    if(n<=1340){
      if(size+n>1340)flush();
      content.push([i+1,line]);size+=n;
      continue;
    }
    check((isSource(item)||isReport(item))&&line.length<=(isReport(item)?maxFile/4:65536),'source-line');
    flush();
    // Split a long original line without bisecting a UTF-16 surrogate pair.
    // Small overlap lets a literal search locate matches at a page break.
    let start=0;
    while(start<line.length){
      let end=Math.min(line.length,start+1100);
      while(JSON.stringify(line.slice(start,end)).length>1300)end-=128;
      if(end<line.length&&/[\uD800-\uDBFF]/.test(line[end-1]))end--;
      pages.push([[i+1,line.slice(start,end),start+1]]);
      if(end===line.length)break;
      start=end-80;
      if(/[\uDC00-\uDFFF]/.test(line[start]))start--;
    }
  }
  flush();
  const meta={key:item.key,kind:item.kind,path:item.path,sha:digest,bytes:data.length,lines:lines.length,pages:pages.length};
  if(item.origin)meta.origin=item.origin;
  if(item.metrics)meta.metrics=item.metrics;
  return {meta,lines,pages};
}
function schema(db){
  db.exec('CREATE TABLE IF NOT EXISTS reading_plans(project TEXT PRIMARY KEY,source TEXT,expires INTEGER,digest TEXT,body TEXT);'+
    'CREATE TABLE IF NOT EXISTS reading_grants(project TEXT PRIMARY KEY,epoch INTEGER NOT NULL,digest TEXT,body TEXT,at INTEGER NOT NULL);'+
    'CREATE TABLE IF NOT EXISTS reading_owners(project TEXT PRIMARY KEY,source TEXT NOT NULL,epoch INTEGER NOT NULL);'+
    'CREATE TABLE IF NOT EXISTS reading_changes(project TEXT NOT NULL,epoch INTEGER NOT NULL,digest TEXT,at INTEGER NOT NULL,PRIMARY KEY(project,epoch));');
}
function library(sql,here,now,routes){
  const {all,change,transaction,q}=sql;
  const bound=source=>{
    routes.thread(source);
    check(routes.binding(source)?.state==='bound','project-unbound');
  };
  const current=project=>q('SELECT * FROM reading_grants WHERE project=?',project);
  const expose=row=>row?.digest?{enabled:true,epoch:row.epoch,at:row.at,digest:row.digest,...JSON.parse(row.body)}:
    {enabled:false,epoch:row?.epoch||0};
  function scope(source){
    routes.thread(source);
    if(routes.binding(source)?.state!=='bound')return {enabled:false};
    return expose(current(here.key));
  }
  function load(project,entries){
    const children=all('SELECT project FROM thread_routes UNION SELECT project FROM project_places UNION SELECT project FROM projects '+
      'UNION SELECT project FROM work_members UNION SELECT project FROM shared_work UNION SELECT project FROM reading_grants')
      .map(r=>r.project).filter(d=>{
        if(typeof d!=='string'||!path.isAbsolute(d))return false;
        const rel=path.relative(project,d);
        return rel&&!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep);
      });
    let sum=0;
    const records=entries.map(v=>{
      let item;
      try{item=openOriginal(project,v,children);}
      catch(e){
        if(typeof v.key==='string'&&/^[a-z][a-z0-9_-]{0,29}$/.test(v.key))e.recordKey=v.key;
        throw e;
      }
      sum+=item.meta.bytes;check(sum<=maxTotal,'source-size');
      return item;
    });
    return new Map(records.map(v=>[v.meta.key,v]));
  }
  function open(project,digest,epoch,afterMerge=false){
    const row=current(project);
    check(row?.digest&&row.digest===digest&&row.epoch===epoch,'scope-revoked');
    check(sha(row.body)===digest,'scope-changed');
    const info=expose(row);
    const records=load(project,afterMerge?info.files.filter(f=>f.kind!=='code'):info.files);
    return {info,records};
  }
  function plan(source,input){
    bound(source);
    fields(input,['files','desktop']);
    const {files,desktop=false}=input;
    check(Array.isArray(files)&&files.length>0&&files.length<=48&&typeof desktop==='boolean','scope-plan');
    const seen=new Set(),names=new Set();
    for(const f of files){
      fields(f,['key','kind','path','origin','metrics']);
      check(f.origin===undefined||['requirement','acceptance'].includes(f.kind)&&['record','ratified'].includes(f.origin),'scope-origin');
      extraMetrics(f);
      check(typeof f.key==='string'&&/^[a-z][a-z0-9_-]{0,29}$/.test(f.key)&&kinds.includes(f.kind)&&!seen.has(f.key),'scope-plan');
      safeNote(f.key);relative(f.path,f.kind);
      check(!names.has(f.path.toLowerCase()),'scope-plan');
      seen.add(f.key);names.add(f.path.toLowerCase());
    }
    check(kinds.slice(0,3).every(kind=>files.some(f=>f.kind===kind)),'missing-record');
    const records=load(here.key,files);
    const confirmRecords=files.filter(f=>f.origin==='ratified').map(f=>f.key);
    const manifest={projectKey:here.box,desktop,confirmRecords,nonce:randomBytes(12).toString('hex'),files:[...records.values()].map(r=>r.meta)};
    const body=JSON.stringify(manifest),digest=sha(body),expires=now()+600000;
    change('INSERT OR REPLACE INTO reading_plans VALUES(?,?,?,?,?)',here.key,source,expires,digest,body);
    return {enabled:false,confirmationRequired:true,expires,digest,...manifest};
  }
  function revise(digest,body){
    const epoch=(current(here.key)?.epoch||0)+1,at=now();
    change('INSERT OR REPLACE INTO reading_grants VALUES(?,?,?,?,?)',here.key,epoch,digest,body,at);
    change('INSERT INTO reading_changes VALUES(?,?,?,?)',here.key,epoch,digest,at);
    change('DELETE FROM reading_plans WHERE project=?',here.key);
    return expose(current(here.key));
  }
  function allow(source,box,digest,approved,confirmed=false){
    check(approved===true,'approval-required');check(box===here.box,'project-approval-required');
    return transaction(()=>{
      bound(source);
      const p=q('SELECT * FROM reading_plans WHERE project=? AND source=?',here.key,source);
      check(p&&p.expires>now()&&p.digest===digest&&sha(p.body)===digest,'scope-plan');
      const manifest=JSON.parse(p.body);
      check(manifest.projectKey===box,'scope-plan');
      if(manifest.files.some(f=>f.origin==='ratified'))check(confirmed===true,'records-not-confirmed');
      load(here.key,manifest.files);
      const result=revise(digest,p.body);
      change('INSERT OR REPLACE INTO reading_owners VALUES(?,?,?)',here.key,source,result.epoch);
      return result;
    });
  }
  function revoke(source,box,approved){
    check(approved===true,'approval-required');check(box===here.box,'project-approval-required');
    routes.thread(source);
    return transaction(()=>{
      const own=q('SELECT source FROM reading_owners WHERE project=? AND epoch=?',here.key,current(here.key)?.epoch??0);
      if(own?.source!==source)bound(source);
      change('DELETE FROM reading_owners WHERE project=?',here.key);
      return revise(null,null);
    });
  }
  function verify(source){
    bound(source);
    const r=current(here.key);
    check(r?.digest,'scope-disabled');
    const {info}=open(here.key,r.digest,r.epoch);
    return {...info,verified:true};
  }
  return {plan,allow,revoke,open,verify,scope,current};
}
module.exports={library,schema};
