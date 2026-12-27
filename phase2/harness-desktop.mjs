// Optional Cordis plugin for the installed Harness desktop. It receives
// only one-use AgentLink requests and has no network listener.
import {createRequire} from 'node:module';
import path from 'node:path';
import os from 'node:os';
import {inject as services,perform} from './harness-runtime.mjs';
const {serve}=createRequire(import.meta.url)('./harness-host.cjs');
export const name='agentlink-desktop';
export const inject=services;
export function apply(ctx){
  const root=process.platform==='darwin'?createRequire(import.meta.url)('./mac.cjs').locations().root:
    path.join(os.homedir(),'Documents','Codex','AgentLink');
  let box;
  try{
    box=serve(root,(data,cwd,active)=>{
      const controller=ctx.get('sessionController');
      if(!controller&&data.op!=='check')throw Object.assign(Error('desktop-controller-missing'),{code:'desktop-controller-missing',notStarted:true});
      return perform(ctx,data,cwd,active,controller);
    });
    ctx.on('dispose',()=>box.close());
  }catch{
    box?.close();
    // An absent or disabled companion must not prevent Desktop startup.
    ctx.logger?.warn?.('AgentLink desktop companion is inactive');
  }
}
