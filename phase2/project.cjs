'use strict';
// A CLI project has an explicit project UUID, a separate conversation UUID and
// one canonical local workspace. A label or the newest open tab never suffices.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {fileURLToPath}=require('node:url');
const {check,uuid,realPath,routeKey,active}=require('./routing.cjs');
const canon=p=>process.platform==='win32'?p.toLowerCase():p;
const same=(a,b)=>canon(path.resolve(a))===canon(path.resolve(b));
function regular(p,dir){
  const st=fs.lstatSync(p,{throwIfNoEntry:false});
  check((dir?st?.isDirectory():st?.isFile()&&st.nlink===1&&st.size<1024*1024)&&same(realPath(p),p),'project-unverified');
}
function checkProject(project,id,target,home=os.homedir()){
  check(uuid(target)&&uuid(id)&&id!==target&&path.isAbsolute(project),'invalid-target');
  const file=path.join(home,'.gemini','config','projects',id+'.json');
  regular(file,false);
  const info=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
  const rows=info?.projectResources?.resources;
  check(info?.id===id&&Array.isArray(rows)&&rows.length===1&&typeof rows[0]?.folderUri==='string','project-mismatch');
  const url=new URL(rows[0].folderUri);
  check(url.protocol==='file:'&&!url.host&&!url.search&&!url.hash,'project-mismatch');
  const dir=fileURLToPath(url);
  check(same(dir,project)&&same(realPath(dir),project)&&fs.lstatSync(dir).isDirectory(),'project-mismatch');
  regular(path.join(home,'.gemini','antigravity-cli','brain',target),true);
  return {name:typeof info.name==='string'&&/^[^\x00-\x1f\u007f]{1,120}$/.test(info.name)?info.name:path.basename(project),dir:realPath(dir)};
}
function schema(db){
  db.exec('CREATE TABLE IF NOT EXISTS project_trial_aliases(job TEXT PRIMARY KEY,title TEXT NOT NULL)');
  db.exec('CREATE TABLE IF NOT EXISTS project_trials(job TEXT PRIMARY KEY,previous TEXT,projectId TEXT NOT NULL,name TEXT NOT NULL,expected INTEGER NOT NULL)');
}
// A trial holds the source via jobs.one_active_per_thread. The old route is not
// edited while the new terminal is being checked. Errors require no rollback.
function projectRoutes(sql,here,now,home,proposed){
  const {change,q}=sql;
  function select(project,source,opt,expected,job=null){
    const {target,id}=opt;
    const old=q('SELECT * FROM thread_routes WHERE project=? AND source=?',project,source);
    check(!old||old.state==='bound','project-unbound');
    if(expected!==undefined)check((old?.target||null)===expected,'location-changed');
    check(target!==source&&id!==source&&uuid(target)&&uuid(id),'invalid-target');
    check(!q("SELECT 1 FROM thread_routes WHERE target=? OR source=? UNION ALL SELECT 1 FROM route_history WHERE target=?",target,target,target),'target-in-use');
    check(!q("SELECT 1 FROM jobs WHERE target=? AND status IN "+active+" AND id<>?",target,job||''),'target-in-use');
    check(!q("SELECT 1 FROM jobs j LEFT JOIN project_trials t ON t.job=j.id WHERE j.target=? AND j.channel='cli' AND "+
      "j.sent IS NOT NULL AND (j.project<>? OR j.source<>? OR (t.projectId IS NOT NULL AND t.projectId<>?))",
      target,project,source,id),'target-in-use');
    check(!q("SELECT 1 FROM thread_routes WHERE nativeId=? AND project<>? UNION ALL SELECT 1 FROM project_places WHERE nativeId=? AND project<>?",id,project,id,project),'project-in-use');
    const {name}=checkProject(project,id,target,home);
    return {project,source,target,place:'cli',channel:'cli',box:routeKey(project,source),nativeId:id,nativeName:name,
      previousTarget:old?.target||null,requestedTitle:name+' · '+routeKey(project,source).slice(0,6),label:old?.label||path.basename(project)};
  }
  function preflight(source,options,expected){
    check(Number.isInteger(options.expected)&&options.expected>0&&options.expected<=99999999,'invalid-test-count');
    const alias=options.alias===undefined?null:proposed(source,options.alias);
    return {...select(here.key,source,options,expected),expected:options.expected,alias};
  }
  function reserve(job,route){
    if(route.alias)change('INSERT INTO project_trial_aliases(job,title) VALUES(?,?)',job,route.alias);
    change('INSERT INTO project_trials VALUES (?,?,?,?,?)',job,route.previousTarget,route.nativeId,route.nativeName,route.expected);
  }
  function trial(j){
    if(j.channel!=='cli'||j.action!=='test')return null;
    const t=q('SELECT * FROM project_trials WHERE job=?',j.id);
    if(!t)return null;
    const candidate=select(j.project,j.source,{target:j.target,id:t.projectId},t.previous,j.id);
    check(candidate.nativeName===t.name&&candidate.box===j.box,'project-mismatch');
    return {...candidate,state:'bound',expected:t.expected};
  }
  function promote(j){
    const r=trial(j);
    if(!r)return;
    const old=q('SELECT * FROM thread_routes WHERE project=? AND source=?',r.project,r.source);
    if(old){
      change("INSERT INTO route_history(project,label,box,target,requestedTitle,created,reason) VALUES(?,?,?,?,?,?,'replaced')",
        old.project,old.label,old.box,old.target,old.requestedTitle,old.created);
      check(change('DELETE FROM thread_routes WHERE project=? AND source=? AND target=?',r.project,r.source,old.target),'location-changed');
    }
    change("INSERT INTO thread_routes(project,source,label,box,target,state,created,requestedTitle,channel,place,nativeName,nativeId) VALUES(?,?,?,?,?,'bound',?,?,'cli','cli',?,?)",
      r.project,r.source,r.label,r.box,r.target,now(),r.requestedTitle,r.nativeName,r.nativeId);
    const alias=q('SELECT title FROM project_trial_aliases WHERE job=?',j.id);
    if(alias)change('INSERT INTO route_aliases(project,source,target,title) VALUES(?,?,?,?)',r.project,r.source,r.target,alias.title);
    change('DELETE FROM test_previews WHERE project=? AND source=?',r.project,r.source);
  }
  return {preflight,reserve,trial,promote};
}
module.exports={schema,projectRoutes,checkProject,same};
