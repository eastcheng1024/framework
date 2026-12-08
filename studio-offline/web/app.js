"use strict";
const $ = q=>document.querySelector(q);
const zh = {Inspector:"检查器",Run:"运行",YAML:"YAML 源码",Plugs:"插件",Setup:"准备",Main:"主流程",
Teardown:"清理",Local:"本地",File:"文件",Select:"从左边选择一个阶段或插件",Details:"属性",
Name:"名称",Key:"键名",Python:"Python",Description:"说明",Dependencies:"依赖",Measurements:"测量项",
Limit:"限值",Save:"保存",Reload:"重新加载",Saved:"已写回本地",Up:"上移",Down:"下移",
Full:"运行整套流程",Single:"运行此阶段",Stop:"停止",Status:"状态",Idle:"未运行",Running:"运行中",
Events:"事件与日志",Phases:"已完成阶段",PASS:"通过",FAIL:"失败",ERROR:"错误",STOP:"已停止",
Connect:"连接",Disconnect:"断开",Constructor:"构造参数（JSON）",Method:"方法",Call:"调用",
Args:"位置参数（JSON）",Kwargs:"关键字参数（JSON）",Choose:"选择方法",Result:"结果",Connected:"已连接",
"Connecting…":"连接中…",Prompt:"需要操作员输入",Submit:"提交",Seed:"本地运行 · 未启动",
"Source required":"请先保存源码后再运行",Required:"必填",Search:"查看",Plan:"试跑范围",
Suffix:"包含准备、依赖和清理阶段，由测试引擎解析"};
const en = {Select:"Select a phase or plug",Full:"Run full procedure",Single:"Run this phase",
Constructor:"Constructor parameters (JSON)",Args:"Positional arguments (JSON)",Kwargs:"Keyword arguments (JSON)",
Seed:"Local run · not started",Suffix:"Setup, dependencies and teardown are selected by the engine"};
let lang=localStorage.getItem("studio-offline-language")==="zh"?"zh":"en";
const t=k=>(lang==="zh"?zh[k]:en[k])||k;
let data, selected=null, view="inspect", token="", notice="", draft=null, run=null, plug=null;
let constructorDraft=null, pending=false, runPending=false, plugPending=false, activePoll=false;
const stages=[["setup","Setup"],["main","Main"],["teardown","Teardown"]];
const element=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n};
function button(text,fn,cls){const n=element("button",text,cls);n.type="button";n.addEventListener("click",fn);return n}
function box(title){const node=element("section",undefined,"card");node.append(element("h2",title));return node}
function detail(node,key,value){if(value==null||value==="")return;const line=element("div",undefined,"field");line.append(element("span",key),element("span",String(value)));node.append(line)}
function storeView(next){view=next;notice="";render()}
function select(kind,key){selected={kind,key};constructorDraft=null;storeView("inspect")}
const safeJSON = (x)=>JSON.stringify(x,null,2);
async function api(path,body){
 const options=body===undefined?{}:{method:"POST",headers:{"Content-Type":"application/json","X-Studio-Token":token},body:JSON.stringify(body)};
 const response=await fetch("/api/"+path,options);const result=await response.json();
 if(!response.ok)throw Error(result.error||response.statusText);return result;
}
async function reload(){
 try{data=await api("project");token=data.token;draft=null;notice=data.error||"";render()}
 catch(e){fail(e)}
}
function fail(e){notice=String(e.message||e);showNotice()}
function showNotice(){const n=$("#notice");n.textContent=notice;n.hidden=!notice}
async function edit(body){
 if(pending)return;
 pending=true;
 try{const d=await api("save",{revision:data.revision,...body});data={...d,token};draft=null;notice=t("Saved");render()}
 catch(e){fail(e)}finally{pending=false}
}
function selection(){
 const d=data?.definition; if(!d||!selected)return null;
 return (d[selected.kind]||[]).find(x=>x.key===selected.key)||null;
}
function heading(key){$("#heading").textContent=key}
function renderOutline(){
 const d=data?.definition, out=$("#outline");out.replaceChildren();out.className="outline";
 const p=$("#project");p.replaceChildren(element("span",d?.name||"Studio Offline"),element("span",data?.file||"","sub"));
 for(const [kind,label] of [["plugs","Plugs"],...stages]){
   out.append(element("div",t(label),"group"));
   for(const item of d?.[kind]||[]){
     const b=button(item.name||item.key,()=>select(kind,item.key));
     b.setAttribute("aria-current",String(selected?.key===item.key&&selected?.kind===kind));
     if(item.sequence_path?.length)b.title=item.sequence_path.join(" / ");
     out.append(b)
   }
 }
}
function render(){
 document.documentElement.lang=lang==="zh"?"zh-CN":"en";$("#language").value=lang;
 $("#connection").textContent="● "+t("Local");
 for(const nav of $("#tabs").children){
   nav.textContent=t(({inspect:"Inspector",run:"Run",yaml:"YAML"})[nav.dataset.view]);
   nav.setAttribute("aria-current",String(nav.dataset.view===view));
 }
 renderOutline();showNotice();
 $("#panel").replaceChildren();$("#tools").replaceChildren();
 if(view==="yaml")renderYaml();else if(view==="run")renderRun();else renderInspect();
}
function renderYaml(){
 heading(t("YAML"));
 const c=box(data?.file||t("File"));const text=element("textarea",undefined,"yaml");
 text.setAttribute("aria-label",t("YAML"));text.spellcheck=false;text.value=draft??data?.source??"";
 text.addEventListener("input",()=>draft=text.value);c.append(text);
 $("#tools").append(button(t("Reload"),reload),button(t("Save"),()=>edit({action:"yaml",source:text.value}),"primary"));
 $("#panel").append(c)
}
function renderInspect(){
 const p=selection(), out=$("#panel");
 heading(p?.name||t("Inspector"));
 if(!p){out.append(element("div",t("Select"),"card empty"));return;}
 const card=box(t("Details"));
 detail(card,t("Name"),p.name);detail(card,t("Key"),p.key);detail(card,t("Python"),p.python);
 detail(card,t("Description"),p.description);detail(card,t("Dependencies"),p.depends_on?.join(", "));
 out.append(card);
 if(selected.kind==="plugs"){renderPlug(p);return}
 const kind=selected.kind;
 const index=(data.definition[kind]||[]).indexOf(p);
 const editable=!(p.sequence_path?.length);
 if(editable){
  const up=button(t("Up"),()=>edit({action:"move",stage:kind,phase:p.key,delta:-1}));
  const dn=button(t("Down"),()=>edit({action:"move",stage:kind,phase:p.key,delta:1}));
  up.disabled=index<=0;dn.disabled=index>=data.definition[kind].length-1;
  $("#tools").append(up,dn);
 }
 if(kind==="main"){
  const preview=button(t("Single"),()=>startRun(p.key),"primary");preview.title=t("Suffix");$("#tools").append(preview);
 }
 if(p.measurements?.length){
  const measures=box(t("Measurements"));
  p.measurements.forEach((m,mi)=>{
   const group=element("section");group.append(element("h2",m.name||m.key));
   detail(group,t("Key"),m.key);
   (m.validators||[]).forEach((v,vi)=>{
    const row=element("div",undefined,"limit");
    row.append(element("span",v.operator||t("Limit")));
    if(editable&&typeof v.expected_value==="number"){
     const field=element("input");field.type="number";field.step="any";field.value=v.expected_value;
     field.setAttribute("aria-label",`${t("Limit")} ${mi+1}.${vi+1}`);
     row.append(field,button(t("Save"),()=>{if(field.value!=="")edit({action:"limit",stage:kind,phase:p.key,measurement:mi,validator:vi,value:Number(field.value)})}));
    }else row.append(element("code",safeJSON(v.expected_value)));
    group.append(row);
   });
   measures.append(group)
  })
  out.append(measures)
 }
}
function jsonField(form, name, value, onInput){
 const label=element("label",undefined,"field");label.append(element("span",name));
 const area=element("textarea");area.setAttribute("aria-label",name);area.value=value;
 if(onInput)area.addEventListener("input",()=>onInput(area.value));label.append(area);form.append(label);
 return area;
}
function last(events,kind){return events.findLast(e=>e.type===kind)}
function renderPlug(p){
 const out=$("#panel"), card=box(t("Plugs")), d=plug, evt=d?.events||[];
 const live=d&&d.exit===null, online=last(evt,"plug_connected");
 if(!live){
  const fields=jsonField(card,t("Constructor"),constructorDraft??safeJSON(p.config||{}),v=>constructorDraft=v);
  const notices=last(evt,"local_error");if(notices)detail(card,t("ERROR"),notices.error);
  card.append(button(t("Connect"),async()=>{if(plugPending)return;plugPending=true;try{
   plug=await api("plug",{key:p.key,revision:data.revision,with:JSON.parse(fields.value)});
   render();
  }catch(e){fail(e)}finally{plugPending=false}},"primary"));
 }else{
  detail(card,t("Status"),online?t("Connected"):t("Connecting…"));
  card.append(button(t("Disconnect"),()=>sendPlug({type:"disconnect"})));
  if(online){
   const methods=element("select");methods.setAttribute("aria-label",t("Method"));
   methods.append(new Option(t("Choose"),""));
   const hints=element("p",undefined,"muted");card.append(methods,hints);
   for(const method of online.methods)methods.append(new Option(method.name,method.name));
   methods.addEventListener("change",()=>{
    const m=online.methods.find(v=>v.name===methods.value);
    hints.textContent=m ? m.parameters.map(p=>p.name+(p.required?" *":"")).join(", ") : "";
   });
   const a=jsonField(card,t("Args"),"[]"), k=jsonField(card,t("Kwargs"),"{}");
   card.append(button(t("Call"),()=>{
    try{if(methods.value)sendPlug({type:"call",method:methods.value,args:JSON.parse(a.value),kwargs:JSON.parse(k.value)})}
    catch(e){fail(e)}
   },"primary"));
  }
 }
 const result=element("pre"), r=last(evt,"plug_result");result.id="plug-result";
 if(r)result.textContent=safeJSON(r.response);
 card.append(result);out.append(card)
}
async function sendPlug(body){try{plug=await api("plug/input",body);updatePlug()}catch(e){fail(e)}}
function updatePlug(){
 if(view!=="inspect"||selected?.kind!=="plugs")return;
 const target=$("#plug-result"), r=last(plug?.events||[],"plug_result");
 if(target&&r)target.textContent=safeJSON(r.response);
}
async function startRun(phase=null){
 if(runPending)return;
 if(draft!==null&&draft!==data.source){fail(Error(t("Source required")));return}
 runPending=true;
 try{run=await api("run",{phase,revision:data.revision});storeView("run")}
 catch(e){fail(e)}finally{runPending=false}
}
async function postRun(body){
 try{run=await api("run/input",body);const node=$("#result");if(node)updateRun()}
 catch(e){fail(e)}
}
let displayedPrompt=null;
function renderRun(){
 heading(t("Run"));
 $("#tools").append(button(t("Full"),()=>startRun(),"primary"),button(t("Stop"),()=>postRun({type:"stop"})));
 const card=box(t("Status"));card.append(element("div",undefined,"result"));card.lastChild.id="result";
 const prompt=box(t("Prompt"));prompt.id="prompt";prompt.hidden=true;
 const jobs=box(t("Phases"));jobs.append(element("div"));jobs.lastChild.id="jobs";
 const logs=box(t("Events"));logs.append(element("pre"));logs.lastChild.id="events";
 $("#panel").append(card,prompt,jobs,logs);displayedPrompt=null;updateRun()
}
function updateRun(){
 const ev=run?.events||[];const status=$("#result");if(!status)return;
 const outcome=last(ev,"local_outcome")?.outcome||(run?.exit===2?"error":null);
 status.className="result "+(outcome||"");
 status.textContent=outcome?t(outcome.toUpperCase()):t(run?"Running":"Seed");
 const jobs=$("#jobs");jobs.replaceChildren();
 for(const j of ev.filter(x=>x.type==="job_complete")){
  const e=element("div",`${j.phase_name}: ${t(String(j.outcome).toUpperCase())}`,"event "+j.outcome);
  for(const m of j.measurements||[])e.append(element("div",`${m.name||m.key}: ${m.value??""} ${m.unit||""}`,"sub"));
  jobs.append(e)
 }
 $("#events").textContent=ev.map(x=>x.type==="diagnostic"?x.text:JSON.stringify(x)).join("\n");
 const answered=new Set(ev.filter(x=>x.type==="response_accepted").map(x=>x.request_id));
 const req=ev.find(x=>["identify_request","ui_request"].includes(x.type)&&!answered.has(x.request_id));
 const el=$("#prompt");
 if(!req||run.exit!==null){el.hidden=true;displayedPrompt=null;return}
 if(displayedPrompt===req.request_id&&req.request_id)return;
 displayedPrompt=req.request_id;el.hidden=false;el.replaceChildren(element("h2",t("Prompt")));
 if(!req.request_id){return}
 const values={};
 for(const field of req.components||[]){
  const label=element("label",undefined,"field");label.append(element("span",field.label||field.title||field.key));
  const input=element("input");input.type="text";input.value=field.default_value??"";
  label.append(input);el.append(label);values[field.key]=input;
 }
 el.append(button(t("Submit"),()=>postRun({type:"respond",request_id:req.request_id,values:Object.fromEntries(Object.entries(values).map(([k,v])=>[k,v.value]))}),"primary"))
}
async function poll(){
 if(activePoll)return;activePoll=true;
 try{
  if(run&&run.exit===null){run=await api("run");if(view==="run")updateRun();}
  if(plug&&plug.exit===null){
   const was=Boolean(last(plug.events,"plug_connected"));plug=await api("plug");
   if(plug.exit!==null||was!==Boolean(last(plug.events,"plug_connected"))){
     if(view==="inspect"&&selected?.kind==="plugs")render()
   }else updatePlug();
  }
 }catch(e){fail(e)}finally{activePoll=false}
}
$("#language").addEventListener("change",e=>{lang=e.target.value;localStorage.setItem("studio-offline-language",lang);render()});
for(const b of $("#tabs").children)b.addEventListener("click",()=>storeView(b.dataset.view));
reload();setInterval(poll,450);
