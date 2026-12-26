'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {format,desktop}=require('./alert.cjs');
const msg={alerts:[{group:'gemini',window:'weekly',pct:1,level:'critical',reset:1800000060000},
  {group:'codex',window:'5h',pct:9.5,level:'notice',reset:1800003600000}],planChange:null};
test('窗口名称和倒计时准确，周额度优先，合并一次通知，不插入命令',async()=>{
  const info=format(msg,1800000000000);
  assert.ok(info.body.includes('周')&&info.body.includes('1%')&&info.body.includes('1分'));
  assert.ok(info.body.includes('Codex')&&info.body.includes('5小时'));
  const calls=[];
  desktop(msg,(...a)=>{calls.push(a);return {on(){},unref(){}};});
  assert.equal(calls.length,1);assert.equal(calls[0][2].shell,false);
  assert.equal(calls[0][2].windowsHide,true);
  assert.ok(!calls[0][1].join(' ').includes('9.5%'));
  assert.ok(!calls[0][2].env.OPENAI_API_KEY);
});
test('手动配置的本地弹窗关闭、正常数值不弹窗',()=>{
  let count=0;
  desktop({alerts:[]},()=>count++);
  desktop({...msg,desktop:false},()=>count++);
  assert.equal(count,0);
});
test('套餐变化提示给出原套餐与新套餐，窗口设置不冒充官方限制',()=>{
  const {title,body}=format({alerts:[],planChange:{from:'plus',to:'promax'}});
  assert.ok(title.includes('套餐'));
  assert.match(body,/Plus.*Pro/i);
});
