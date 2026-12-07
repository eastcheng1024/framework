"use strict";
const $=id=>document.getElementById(id);
const strings={
 en:{back:"‹ Sequence",title:"Plug debugger",plugs:"Plugs",debugLabel:"Debug",configuration:"Configuration",connect:"Connect",disconnect:"Disconnect",methodsTitle:"Methods",historyTitle:"Calls",logsTitle:"Logs",call:"Call",idle:"Idle",connected:"Connected",connecting:"Connecting…",disconnecting:"Disconnecting…",error:"Error",noMethods:"Connect to list callable methods.",noPlugs:"No declared plugs.",waiting:"Waiting for method result",cleanup:"Connection closed. Verify the device is in a safe state; cleanup was not confirmed.",scope:"Developer session. Calls may operate attached devices; this is not a test run.",invalid:"Invalid argument",ms:"ms",ok:"OK",required:"Required"},
 zh:{back:"‹ 返回序列",title:"插件调试器",plugs:"插件",debugLabel:"调试",configuration:"构造配置",connect:"连接",disconnect:"断开",methodsTitle:"方法",historyTitle:"调用记录",logsTitle:"日志",call:"调用",idle:"未连接",connected:"已连接",connecting:"连接中…",disconnecting:"断开中…",error:"错误",noMethods:"连接后可查看可调用的方法。",noPlugs:"没有已声明的插件。",waiting:"等待调用返回",cleanup:"连接已关闭，但清理未获确认，请检查设备状态。",scope:"开发调试会话。方法可能操作已连接的设备，不计为正式测试。",invalid:"参数无效",ms:"毫秒",ok:"成功",required:"必填"}
};
let locale=localStorage.getItem("local-studio-language")==="zh-CN"?"zh":"en";
const t=k=>strings[locale][k]||k;
let plugs=[],key=new URLSearchParams(location.search).get("plug"), state={};
let error="", configDraft={}, methodDraft={}, opened=new Set(), previous="";
function elem(tag,text,attrs={}){
 const e=document.createElement(tag);if(text!=null)e.textContent=text;
 for(const [k,v] of Object.entries(attrs))e.setAttribute(k,v);
 return e;
}
function json(v){return typeof v==="string"?v:JSON.stringify(v,null,2);}
async function api(path,data){
 const response=await fetch("/api/debug/"+path,data===undefined?{}:{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
 const x=await response.json();if(!response.ok)throw Error(x.error||response.status);return x;
}
function value(raw, hint){
 const kind=String(hint||"").toLowerCase().replace(/['"]/g,"");
 if(kind==="str"||kind==="string")return raw;
 if(kind==="float"||kind==="int"||kind==="number"){const x=Number(raw);if(!raw.trim()||!Number.isFinite(x)||(kind==="int"&&!Number.isInteger(x)))throw Error(t("invalid"));return x;}
 if(kind==="bool"){if(raw==="true")return true;if(raw==="false")return false;throw Error(t("invalid"));}
 try{return JSON.parse(raw);}catch{return raw;}
}
function render(){
 const p=plugs.find(x=>x.key===key);
 const focused=document.activeElement;
 if(focused&&["INPUT","TEXTAREA"].includes(focused.tagName))return;
 document.documentElement.lang=locale==="zh"?"zh-CN":"en";
 for(const id of ["back","title","plugs","debugLabel","configuration","connect","disconnect","methodsTitle","historyTitle","logsTitle"])$(id).textContent=t(id);
 $("language").value=locale==="zh"?"zh-CN":"en";
 $("list").replaceChildren(...plugs.map(plug=>{
  const b=elem("button",plug.name,{"aria-current":String(key===plug.key)});
  b.disabled=!["idle","error",undefined].includes(state.state);
  b.onclick=()=>{key=plug.key;configDraft={};methodDraft={};opened.clear();error="";render();};
  return b;
 }));
 if(!plugs.length)$("list").textContent=t("noPlugs");
 $("name").textContent=p?.name||"—";$("path").textContent=p?.python||"";
 $("state").textContent=t(state.state||"idle");
 const busy=!["idle","error",undefined].includes(state.state);
 $("connect").disabled=busy||!p;$("disconnect").disabled=!busy||state.state==="disconnecting";
 $("note").hidden=false;$("note").textContent=error||state.error||(state.cleanup===false?t("cleanup"):t("scope"));
 $("note").classList.toggle("err",!!(error||state.error));
 $("config").replaceChildren(...Object.entries(p?.config||{}).map(([k,v])=>{
  const id="config-"+k;const row=elem("div",null,{class:"row"});
  const input=elem("input",null,{id,placeholder:json(v)});
  input.disabled=busy;input.value=configDraft[k]??json(v);
  input.oninput=()=>{configDraft[k]=input.value;};
  row.append(elem("label",k,{for:id}),input);return row;
 }));
 const active=key===state.key;
 const methods=active?state.methods||[]:[];
 $("methods").replaceChildren(...methods.map((m,i)=>{
  const panel=elem("details");panel.open=opened.has(m.name);
  panel.ontoggle=()=>{if(panel.open)opened.add(m.name);else opened.delete(m.name);};
  const defs=m.params||m.parameters||[];
  panel.append(elem("summary",m.name+"("+defs.map(x=>x.name).join(", ")+")"));
  if(m.doc)panel.append(elem("p",m.doc,{class:"muted"}));
  const entries=methodDraft[m.name]??=Object.create(null);
  for(const [j,p] of defs.entries()){
   const id="param-"+i+"-"+j, row=elem("div",null,{class:"row"});
   const input=elem("input",null,{id,placeholder:p.required?t("required"):json(p.default??"")});
   input.value=entries[p.name]??"";
   input.oninput=()=>{entries[p.name]=input.value;};
   row.append(elem("label",p.name+(p.annotation?" · "+p.annotation:""),{for:id}),input);panel.append(row);
  }
  const call=elem("button",t("call"),{class:"method-call primary"});
  call.disabled=state.state!=="connected"||!!state.pending;
  call.onclick=async()=>{
   try{
    error="";const args=[],kwargs=Object.create(null);const pos=defs.filter(x=>(x.declared_kind||x.kind)==="positional_only");
    for(const param of defs){
     const raw=entries[param.name];
     const kind=param.declared_kind||param.kind;
     if(raw===undefined||raw===""){
      if(param.required)throw Error(param.name+": "+t("required"));
      if(kind==="positional_only"&&pos.slice(pos.indexOf(param)+1).some(x=>entries[x.name]))args.push(param.default);
      continue;
     }
     const v=value(raw,param.annotation||param.type);
     if(kind==="positional_only")args.push(v);
     else if(kind==="var_positional"){if(!Array.isArray(v))throw Error(t("invalid"));args.push(...v);}
     else if(kind==="var_keyword"){if(!v||Array.isArray(v)||typeof v!=="object")throw Error(t("invalid"));Object.assign(kwargs,v);}
     else kwargs[param.name]=v;
    }
    state=await api("call",{method:m.name,args,kwargs});
   }catch(e){error=e.message;}
   render();
  };
  panel.append(call);return panel;
 }));
 if(!methods.length)$("methods").textContent=t("noMethods");
 $("history").replaceChildren(...(active?state.calls||[]:[]).slice().reverse().map(c=>{
  const d=elem("details");d.append(elem("summary",c.method+" · "+(c.ok?t("ok"):t("error"))+" · "+(c.ms??0)+" "+t("ms")),
   elem("pre",c.ok?json(c.result):c.error||t("error")));return d;
 }));
 if(state.pending)$("history").prepend(elem("p",t("waiting"),{role:"status"}));
 $("logs").textContent=(active?state.logs||[]:[]).map(l=>l.message||JSON.stringify(l)).join("\n");
}
$("language").onchange=()=>{locale=$("language").value==="zh-CN"?"zh":"en";localStorage.setItem("local-studio-language",$("language").value);render();};
$("connect").onclick=async()=>{
 try{
  error="";const p=plugs.find(x=>x.key===key);
  const overrides={};
  for(const [k,v] of Object.entries(configDraft))if(v!==json(p.config[k]))overrides[k]=value(v,typeof p.config[k]);
  state=await api("connect",{plug:key,overrides});
 }catch(e){error=e.message;}
 render();
};
$("disconnect").onclick=async()=>{try{error="";state=await api("disconnect",{});}catch(e){error=e.message;}render();};
async function poll(){try{
 const next=await api("state");const encoded=JSON.stringify(next);state=next;
 if(encoded!==previous){previous=encoded;if(next.key&&!["idle","error"].includes(next.state))key=next.key;render();}
}catch(e){error=e.message;render();}finally{setTimeout(poll,650);}}
(async()=>{try{plugs=(await api("plugs")).plugs;if(!plugs.some(x=>x.key===key))key=plugs[0]?.key;}catch(e){error=e.message;}render();poll();})();
