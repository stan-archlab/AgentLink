'use strict';
const fs=require('node:fs'),path=require('node:path');
function inbox(root,entry,create=false,brain=null){
  if(!/^[0-9a-f]{16}$/.test(entry.id))throw Error('invalid-id');
  if(entry.channel==='scratch'){
    // Only the expressly selected chat's own working directory and this one
    // job file. Never enumerate chats, scan for replies, or create folders here.
    if(!brain||!path.isAbsolute(brain))throw Error('invalid-inbox');
    const pending=create&&entry.action==='new'&&!entry.target;
    const base=fs.lstatSync(brain,{throwIfNoEntry:!pending});
    if(base&&!base.isDirectory())throw Error('invalid-inbox');
    const name='agentlink-'+entry.id+'.txt';
    if(pending)return path.join(brain,'<当前会话ID>','scratch',name);
    if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(entry.target))throw Error('invalid-target');
    const chat=path.join(brain,entry.target),dir=path.join(chat,'scratch');
    if(!fs.lstatSync(chat).isDirectory())throw Error('invalid-inbox');
    const scratch=fs.lstatSync(dir,{throwIfNoEntry:!create});
    if(scratch&&!scratch.isDirectory())throw Error('invalid-inbox');
    return path.join(dir,name);
  }
  if(entry.channel&&entry.channel!=='inbox')throw Error('invalid-channel');
  const folders=entry.box==='legacy'?['replies']:['inboxes',entry.box];
  if(entry.box!=='legacy'&&!/^[0-9a-f]{24}$/.test(entry.box))throw Error('invalid-inbox');
  let dir=root;
  for(const part of folders){
    dir=path.join(dir,part);
    if(create&&!fs.existsSync(dir))fs.mkdirSync(dir);
    if(!fs.lstatSync(dir).isDirectory())throw Error('invalid-inbox');
  }
  return path.join(dir,entry.id+'.txt');
}
function readReply(filename,target,settle=0,delivery=false){
  const limit=delivery?require('./delivery.cjs').wireLimit:8000;
  const stat=fs.lstatSync(filename,{throwIfNoEntry:false});
  if(!stat||stat.size===0)return;
  if(!stat.isFile()||stat.nlink!==1||stat.size>(delivery?limit*4:32768))throw Error('invalid-file');
  if(settle && Date.now()-stat.mtimeMs<settle)return;
  const text=new TextDecoder('utf-8',{fatal:true}).decode(fs.readFileSync(filename));
  const after=fs.lstatSync(filename);
  if(stat.size!==after.size||stat.mtimeMs!==after.mtimeMs||stat.ino!==after.ino)return;
  const [id,...lines]=text.trim().split(/\r?\n/);
  if(id.trim().toLowerCase()!==target)throw Error('wrong-thread');
  const body=lines.join('\n').trim();
  if(!body||body.length>limit||/[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(body))throw Error('invalid-body');
  return body;
}
module.exports={inbox,readReply};
