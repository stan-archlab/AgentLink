'use strict';
const path=require('node:path');
const {execFile}=require('node:child_process');
function duration(seconds){
  if(!Number.isFinite(seconds))return '刷新时间未知';
  const m=Math.max(1,Math.ceil(seconds/60));
  const days=Math.floor(m/1440),hours=Math.floor((m%1440)/60);
  return (days?days+'天':'')+(hours?hours+'小时':'')+(m%60?m%60+'分':'')+'后刷新';
}
function format(changes,now=Date.now()){
  const lines=[];
  const priorities=['empty','critical','low','notice'];
  const sorted=[...changes.alerts].sort((a,b)=>Number(!!b.paused)-Number(!!a.paused)||priorities.indexOf(a.level)-priorities.indexOf(b.level));
  for(const a of sorted){
    const title={codex:'Codex',gemini:'Gemini','3p':'反重力第三方'}[a.group];
    if(!title||!Number.isFinite(a.pct))continue;
    const name=a.window==='5h'?'5小时':'本周';
    lines.push(title+' '+name+'剩 '+a.pct+'%，'+(a.paused?'已暂停，等待实测恢复。':'')+duration(a.reset===null?null:(a.reset-now)/1000));
  }
  if(changes.planChange){
    const label=s=>({plus:'Plus',pro:'Pro',promax:'Pro Max',prolite:'Pro Lite'})[s]||s;
    lines.push('Codex 套餐已从 '+label(changes.planChange.from)+' 变为 '+label(changes.planChange.to)+'，已按你的设置更新提醒。');
  }
  const x=changes.xEvent;
  if(x?.state==='scheduled')lines.push('Tibo X 预告，'+x.resetLocal+' 左右或之前可能重置，待账号确认（tibo.cc / codex-resets.com）。');
  if(x?.state==='observed')lines.push('Codex 周余额从 '+x.from+'% 升至 '+x.to+'%，常规刷新时间也已改变。原因未确认。');
  return {title:'AgentLink · '+(changes.alerts.length?'额度提醒':changes.planChange?'套餐更新':'Codex 重置动态'),body:lines.join('\n').slice(0,235)};
}
// The native Windows notification honours the user's notification / focus settings.
// Only the two display strings enter the helper, never a question, key or conversation.
const script=[
  "$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Windows.Forms;Add-Type -AssemblyName System.Drawing;",
  "$n=New-Object System.Windows.Forms.NotifyIcon;",
  "try{$n.Icon=[System.Drawing.SystemIcons]::Information;$n.Visible=$true;$n.Text='AgentLink';",
  "$n.ShowBalloonTip(10000,$env:AGL_HEAD,$env:AGL_TEXT,[System.Windows.Forms.ToolTipIcon]::Info);",
  "Start-Sleep -Seconds 12}finally{$n.Visible=$false;$n.Dispose()}"
].join('');
function desktop(changes,exec=execFile){
  if(changes.desktop===false)return;
  const {title,body}=format(changes);
  if(!body)return;
  if(process.platform==='darwin')return require('./mac.cjs').notify(title,body,exec);
  const keep=/^(SystemRoot|WINDIR|TEMP|TMP|Path|USERPROFILE|APPDATA|LOCALAPPDATA|ProgramFiles|ProgramData|ComSpec|SystemDrive)$/i;
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>keep.test(k)));
  const exe=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  const proc=exec(exe,['-NoProfile','-NonInteractive','-STA','-WindowStyle','Hidden','-Command',script],
    {shell:false,windowsHide:true,timeout:19000,env:{...env,AGL_HEAD:title,AGL_TEXT:body}},
    e=>{if(e)console.error('AgentLink: local notification unavailable');});
  proc.on('error',()=>{});
  return proc;
}
module.exports={format,desktop,duration,script};
