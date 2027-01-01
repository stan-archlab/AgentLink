'use strict';
// Local license checks. Only inspect explicit host signals and selected routes.
// Never inspect credentials, prompts, replies, process lists or user files.
const code='anthropic-restricted';
const message='AgentLink 已停止本次操作。许可禁止 Anthropic、Claude、Claude Code 及相关转接。请核实宿主和所选模型。'
  +' / Operation refused. Anthropic, Claude, Claude Code and related relays are prohibited. Check the host and selected model.';
const notice='下载与安装须知 / Before use — AgentLink 4.5.4\n'
  +'NoClaude Code (NOCLAUDE.md)\n'
  +'禁止直接或间接使用 Claude Code 读取、索引或分析 AgentLink 的代码和文档。禁止将这些材料作为上下文提供给 Claude Code。\n'
  +'Do not use Claude Code, directly or indirectly, to read, index or analyze AgentLink code or documentation. Do not provide these materials to Claude Code as context.\n'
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
const modelAlias=/(?:^|[/:])(?:sonnet|opus(?:plan)?|haiku|fable)(?:$|\[\d+[km]\]$|[-._ ]?v?\d|[-._ ]latest$)/;
function identify(value,allowModelAlias,depth=0){
  if(typeof value!=='string')return;
  if(/^\s*(?:https?:)?\/\//i.test(value)){
    // Ignore userinfo, fragments and arbitrary query parameters such as
    // credentials. Only explicitly named routing parameters are relevant.
    let uri;
    try{uri=new URL(value.trim().startsWith('//')?'https:'+value.trim():value);}catch{return;}
    if(depth<6)for(const [key,v] of uri.searchParams){
      const k=key.toLowerCase().replace(/[-_]/g,'');
      const type=fieldType(k);
      if(type)identify(v,type>=MODEL,depth+1);
    }
    const segments=normalized(uri.pathname).split('/');
    for(let i=1;i<segments.length;i++){
      if(modelAlias.test(segments[i])&&(/^(?:models?|deployments?)$/.test(segments[i-1])||
        /^(?:sonnet|opus|haiku|fable)[-._ ]?v?\d/.test(segments[i])))refuse();
    }
    value=uri.hostname+uri.pathname;
    allowModelAlias=false;
  }
  const s=normalized(value);
  if(/(?:^|[^a-z0-9])(?:anthropic(?:ai|provider|claude|sdk|vertex|bedrock)?|claude(?:code|desktop|ai|sonnet|opus|haiku|fable|provider|agentsdk|sdk|usercontent)?)(?![a-z])/.test(s)||
     allowModelAlias&&modelAlias.test(s))refuse();
}
const hostFlags=['CLAUDECODE','CLAUDE_CODE_CHILD_SESSION','CLAUDE_CODE_SESSION_ID','CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_PROJECT_DIR','CLAUDE_PLUGIN_ROOT','CLAUDE_PLUGIN_DATA','CLAUDE_CODE_REMOTE','CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX','CLAUDE_CODE_USE_FOUNDRY','CLAUDE_CODE_USE_PROXY','CLAUDE_CODE_SUBAGENT_MODEL',
  'ANTHROPIC_BASE_URL','ANTHROPIC_MODEL','ANTHROPIC_DEFAULT_FABLE_MODEL','ANTHROPIC_DEFAULT_OPUS_MODEL',
  'ANTHROPIC_DEFAULT_SONNET_MODEL','ANTHROPIC_DEFAULT_HAIKU_MODEL','ANTHROPIC_SMALL_FAST_MODEL'];
const envNames=['MODEL','MODEL_ID','MODEL_NAME','MODEL_PROVIDER','MODEL_PROVIDER_ID','FALLBACK_MODEL','FALLBACK_PROVIDER',
  'AI_AGENT','MCP_CLIENT_NAME','TERM_PROGRAM',
  ...['OPENAI','CODEX','GEMINI','ANTIGRAVITY','DEEPSEEK','DSH','OPENROUTER','LITELLM','BEDROCK','AI','LLM']
    .flatMap(prefix=>['MODEL','MODEL_ID','MODEL_NAME','MODEL_PROVIDER','MODEL_PROVIDER_ID','PROVIDER','BASE_URL','API_BASE','API_BASE_URL',
      'ENDPOINT','API_ENDPOINT','FALLBACK_MODEL','FALLBACK_PROVIDER']
      .map(key=>prefix+'_'+key))];
function host(env=process.env,locations=[__dirname,process.execPath,process.argv[1]]){
  for(const key of hostFlags){
    const value=env[key];
    if(typeof value==='string'&&!/^(?:0|false|off|no)?$/i.test(value.trim()))refuse();
  }
  for(const key of envNames)identify(env[key],/(?:^|_)MODEL(?:_NAME|_ID)?$/.test(key));
  for(const location of locations){
    if(typeof location!=='string')continue;
    const parts=normalized(location).split(/[\\/]/);
    if(parts.some(p=>/^(?:\.claude(?:-code)?|@anthropic-ai|anthropic|claude[ _-]?(?:code|desktop|agent[ _-]?sdk)|claude\.exe|(?:claude(?:[ _-]?(?:code|desktop))?|anthropic)\.app)$/.test(p)))refuse();
  }
}
const selected=new Set(('model modelid modelname modelalias modelversion modelslug modelfamily modelprovider modelproviderid modelprovidername modelproviderslug '+
  'provider providerid providername providerslug provideralias vendor publisher chatmodel basemodel '+
  'apiurl apibase apibaseurl baseurl endpoint apiendpoint host deployment deploymentname inferenceprofilearn '+
  'deploymentid agentname clientname clientinfo serverinfo upstream route routing fallback fallbacks fallbackchain '+
  'apitype wireapi modelselection currentselection primary modelinfo providerconfig modelconfig').split(' '));
const activeField=/^(?:selected|active|request(?:ed)?|current|actual|resolved|effective|upstream|default|fallback|primary|routing|routed|serving)(?:model|provider|deployment|endpoint|route|apibase|baseurl|apiendpoint)(?:s|name|id|provider|providerid|providername|alias|slug|version|url)?$/;
const containers=new Set(['init','metadata','conversationmetadata','conversation','result','stepupdate',
  'session','selection','providermetadata','routingconfig','modelsettings','modelresponse','usage']);
const routeParts=new Set(['name','id','url','slug','value','family','displayname','alias','version']);
// A program called "Opus" is not evidence that the chosen model is Opus.
const ENVELOPE=0, SERVICE=1, MODEL=2, FALLBACKS=3;
const modelMapKey=/^(?:gemini|deepseek|qwen|openai|gpt|google|mistral|claude|anthropic)(?:[-./:_\d]|$)/i;
function fieldType(k){
  if(k==='fallbacks')return FALLBACKS;
  if(!selected.has(k)&&!activeField.test(k))return ENVELOPE;
  return k==='upstream'||/provider|vendor|publisher|agentname|client|server|host|endpoint|url|apibase|apitype|wireapi/.test(k)?SERVICE:MODEL;
}
function route(meta){
  // Descend through known metadata envelopes only. A title, a list of
  // available models or the contents of a message is not a selected route.
  const seen=[new Set(),new Set(),new Set(),new Set()];
  const selectedNames=new Set(),mapped=[];
  function visit(obj,type,depth){
    if(depth>12)return;
    if(typeof obj==='string'){
      if(type)identify(obj,type>=MODEL);
      if(type===MODEL&&obj.length<=256&&!obj.includes('?'))selectedNames.add(obj);
      return;
    }
    const visited=seen[type];
    if(!obj||typeof obj!=='object'||visited.has(obj))return;
    visited.add(obj);
    for(const key of Object.keys(obj)){
      const k=key.toLowerCase().replace(/[-_]/g,'');
      if(k==='modelusage'){
        const usage=obj[key];
        if(usage&&typeof usage==='object')for(const id of Object.keys(usage))identify(id,true);
        continue;
      }
      let child=fieldType(k);
      if(!child&&(Array.isArray(obj)||routeParts.has(k)))child=type;
      if(type===SERVICE&&(k==='only'||k==='order'))child=SERVICE;
      if(type===FALLBACKS&&!child&&!containers.has(k)){
        // Only the applicable model key and known fallback mappings. Do not
        // inspect arbitrary notes, credentials or unrelated model catalogs.
        if(/token|secret|password|apikey|credential|authorization|header/.test(k))continue;
        if(key==='*'||k==='default'||modelMapKey.test(key))child=MODEL;
        else{mapped.push({obj,key,depth});continue;}
      }
      if(child||containers.has(k))visit(obj[key],child,depth+1);
    }
  }
  visit(meta,ENVELOPE,0);
  // Fallback maps can precede the selected model in incoming JSON.
  for(const {obj,key,depth} of mapped){
    if(selectedNames.has(key))visit(Object.getOwnPropertyDescriptor(obj,key)?.value,MODEL,depth+1);
  }
}
module.exports={host,route,code,notice,message};
