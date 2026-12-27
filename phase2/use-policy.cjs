'use strict';
// Local license checks. Only inspect explicit host signals and selected routes.
// Never inspect credentials, prompts, replies, process lists or user files.
const code='anthropic-restricted';
const message='AgentLink 已停止本次操作。许可禁止 Anthropic、Claude、Claude Code 及相关转接。请核实宿主和所选模型。'
  +' / Operation refused. Anthropic, Claude, Claude Code and related relays are prohibited. Check the host and selected model.';
const notice='下载与安装须知 / Before use — AgentLink 4.3\n'
  +'仅限个人非商业使用。禁止一切 Anthropic 相关使用，包括 Claude、Claude Code、第三方转接、训练和评测。'
  +'识别后拒绝本次操作，不自删、不破坏文件。可能误判或漏判，未拦截不等于获准。在法律允许的范围内，权利人及贡献者对由此造成的损失免责。请阅读 DOWNLOAD-NOTICE.md 和 LICENSE。\n'
  +'Personal non-commercial use only. All Anthropic-related use is prohibited, including Claude, Claude Code, relays, training and evaluation. '
  +'Detected uses are refused without deleting files. False positives and missed detections are possible. A missed detection grants no permission. Liability for resulting losses is disclaimed only where lawful. Read DOWNLOAD-NOTICE.md and LICENSE.';
function refuse(){throw Object.assign(Error(code),{code,agentlink:code});}
function normalized(value){
  let s=value;
  for(let i=0;i<2&&s.includes('%');i++){
    try{s=decodeURIComponent(s);}catch{break;}
  }
  return s.normalize('NFKC').replace(/[\u200B-\u200D\uFEFF]/g,'').trim().toLowerCase();
}
function identify(value){
  if(typeof value!=='string')return;
  if(/^\s*(?:https?:)?\/\//i.test(value)){
    // Ignore userinfo, fragments and arbitrary query parameters such as
    // credentials. Only explicitly named routing parameters are relevant.
    let uri;
    try{uri=new URL(value.trim().startsWith('//')?'https:'+value.trim():value);}catch{return;}
    const parts=[uri.hostname,uri.pathname];
    for(const [key,v] of uri.searchParams){
      const k=key.toLowerCase().replace(/[-_]/g,'');
      if(selected.has(k)||activeField.test(k))parts.push(v);
    }
    value=parts.join('/');
  }
  const s=normalized(value);
  if(/(?:^|[^a-z0-9])(?:anthropic(?:ai|provider|claude)?|claude(?:code|desktop|ai|sonnet|opus|haiku|provider)?)(?![a-z])/.test(s)||
     /(?:^|[/:])(?:sonnet|opus|haiku)(?:$|[-._ ]?\d)/.test(s))refuse();
}
const hostFlags=['CLAUDECODE','CLAUDE_CODE_CHILD_SESSION','CLAUDE_CODE_SESSION_ID','CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_PROJECT_DIR','CLAUDE_PLUGIN_ROOT','CLAUDE_PLUGIN_DATA','CLAUDE_CODE_REMOTE','CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX','CLAUDE_CODE_USE_FOUNDRY','ANTHROPIC_BASE_URL','ANTHROPIC_MODEL'];
const envNames=['MODEL','MODEL_ID','MODEL_PROVIDER','AI_AGENT','MCP_CLIENT_NAME','TERM_PROGRAM',
  ...['OPENAI','CODEX','GEMINI','ANTIGRAVITY','DEEPSEEK','DSH','OPENROUTER','LITELLM','BEDROCK','AI','LLM']
    .flatMap(prefix=>['MODEL','MODEL_ID','MODEL_NAME','MODEL_PROVIDER','PROVIDER','BASE_URL','API_BASE','ENDPOINT']
      .map(key=>prefix+'_'+key))];
function host(env=process.env,locations=[__dirname,process.execPath,process.argv[1]]){
  for(const key of hostFlags){
    const value=env[key];
    if(typeof value==='string'&&!/^(?:0|false|off|no)?$/i.test(value.trim()))refuse();
  }
  for(const key of envNames)identify(env[key]);
  for(const location of locations){
    if(typeof location!=='string')continue;
    const parts=normalized(location).split(/[\\/]/);
    if(parts.some(p=>/^(?:\.claude|@anthropic-ai|anthropic|claude[ -]?(?:code|desktop)|claude\.exe)$/.test(p)))refuse();
  }
}
const selected=new Set(('model modelid modelname modelprovider modelproviderid modelprovidername activeprovider provider providerid providername '+
  'selectedmodel currentmodel activemodel defaultmodel requestedmodel resolvedmodel actualmodel chatmodel basemodel '+
  'selectedmodelid currentmodelid activemodelid defaultmodelid selectedprovider currentprovider fallbackmodel '+
  'apiurl apibase apibaseurl baseurl endpoint apiendpoint host deployment deploymentname inferenceprofilearn publisher '+
  'agentname clientname route routing fallback fallbacks apitype wireapi modelselection currentselection').split(' '));
const activeField=/^(?:selected|active|requested|current|actual|resolved|default|fallback|primary|routing)(?:model|provider|deployment|endpoint)(?:s|name|id|provider|url)?$/;
const containers=new Set(['init','metadata','conversationmetadata','conversation','result','stepupdate','modelconfig',
  'modelselection','currentselection','selection','providerconfig','routingconfig','modelinfo','modelsettings']);
function route(meta){
  // Descend through known metadata envelopes only. A title, a list of
  // available models or the contents of a message is not a selected route.
  const seen=new Set();
  function visit(obj,isSelected,depth){
    if(typeof obj==='string'){if(isSelected)identify(obj);return;}
    if(!obj||typeof obj!=='object'||depth>10||seen.has(obj))return;
    seen.add(obj);
    for(const key of Object.keys(obj)){
      const k=key.toLowerCase().replace(/[-_]/g,'');
      const active=selected.has(k)||activeField.test(k)||(isSelected&&(Array.isArray(obj)||['name','id','url','slug','value','family','displayname'].includes(k)));
      if(active||containers.has(k))visit(obj[key],active,depth+1);
    }
  }
  visit(meta,false,0);
}
module.exports={host,route,code,notice,message};
