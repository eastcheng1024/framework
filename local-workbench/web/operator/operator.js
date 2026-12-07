"use strict";

const $ = (id) => document.getElementById(id);
const words = {
  en: {station:"STATION", stationValue:"LOCAL", procedure:"PROCEDURE", next:"Next unit", start:"Start test", newRun:"NEW RUN", identify:"Identify the unit", ready:"Ready", starting:"Starting", waiting:"Waiting for your input", running:"Testing", complete:"Run complete", stopped:"Stopped", progressLabel:"phases", phases:"Phases", logs:"Logs", details:"Details", stop:"Stop", stopping:"Stopping", continue:"Continue", noLogs:"No logs yet", noPhases:"No phases yet", report:"Local report", reportError:"Report not saved", copy:"Copy", copied:"Copied", connection:"Cannot connect to the local runner", local:"Local execution · no external service", sound:"Sound", dark:"Switch to dark theme", light:"Switch to light theme", fullscreen:"Fullscreen", close:"Close details", unknown:"Unknown procedure", failure:"The runner ended without a verdict", current:"Current phase", choose:"Select an option"},
  "zh-CN": {station:"工站", stationValue:"本地", procedure:"流程", next:"下一件", start:"开始测试", newRun:"新测试", identify:"识别待测件", ready:"就绪", starting:"正在启动", waiting:"等待你的输入", running:"测试中", complete:"测试完成", stopped:"已停止", progressLabel:"个步骤", phases:"步骤", logs:"日志", details:"详情", stop:"停止", stopping:"正在停止", continue:"继续", noLogs:"暂无日志", noPhases:"暂无步骤", report:"本地日志", reportError:"日志未保存", copy:"复制", copied:"已复制", connection:"无法连接本地执行器", local:"本地执行 · 不使用外部服务", sound:"声音提示", dark:"切换深色主题", light:"切换浅色主题", fullscreen:"全屏", close:"关闭详情", unknown:"未知流程", failure:"执行器结束，未返回测试结论", current:"当前步骤", choose:"请选择"},
};
Object.assign(words.en,{preview:"Main phase debug · not for production",previewDone:"Debug run complete",backEditor:"Back to sequence editor"});
Object.assign(words["zh-CN"],{preview:"主测试步骤调试 · 非产线测试",previewDone:"调试运行完成",backEditor:"返回序列编辑器"});
function saved(key, fallback) { try {return localStorage.getItem(key) || fallback;} catch (_) {return fallback;} }
function save(key, value) {try {localStorage.setItem(key, value);} catch (_) {}}
const locationURL=new URL(location.href);
const embedded=window.parent!==window && locationURL.searchParams.get("studio")==="1";
let lang = embedded?saved("local-studio-language","en"):saved("operator-language","en");
if (!words[lang]) lang="en";
let dark = saved(embedded?"local-studio-theme":"operator-theme","light")==="dark";
let sound = saved("operator-sound","off")==="on";
let audio=null;
let detailTab="phases";
let generation=null, cursor=0, busy=false, stopping=false, polling=false, proc="", transient="", autorun=false;
let state;
function reset() {
  state={mode:"full",phaseKey:null,active:false, outcome:null, expected:0, plan:null, prompts:new Map(), phases:new Map(), plugs:new Map(), measurements:new Map(), units:new Map(), logs:[], total:0, done:0, start:null, end:null, report:null, reportError:null, slots:{}, error:null};
  cursor=0; stopping=false;
}
reset();
const t = (key) => words[lang][key] || key;
function el(tag, cls, text) {
  const n=document.createElement(tag);
  if (cls) n.className=cls;
  if (text != null) n.textContent=text;
  return n;
}
const knownOutcome=new Set(["pass","fail","error","stop","skip","retry","running","pending","success"]);
function outcome(v){const s=String(v || "").toLowerCase();return knownOutcome.has(s)?s:"";}
function scalar(value) {
  if (value == null) return "";
  if (typeof value!=="object") return value;
  if (!Array.isArray(value)) {
    for (const key of ["Numeric","Number","String","Bool","Boolean","Integer","Scalar","Float","Text","Value"]) if (Object.hasOwn(value,key)) return scalar(value[key]);
  }
  return JSON.stringify(value);
}
function array(value){if(Array.isArray(value))return value.map(String);return String(value||"").split(",").filter(Boolean);}
function updateStrings() {
  document.documentElement.lang=lang;
  document.documentElement.dataset.theme=dark?"dark":"light";
  document.querySelectorAll("[data-i]").forEach(n=>n.textContent=t(n.dataset.i));
  $("language").hidden=embedded;
  $("language").textContent=lang==="en"?"中文":"English";
  $("theme").hidden=embedded;
  for(const [id,key] of [["open-details","details"],["close-details","close"],["sound","sound"],["theme",dark?"light":"dark"],["fullscreen","fullscreen"]]){
    $(id).title=t(key);$(id).setAttribute("aria-label",t(key));
  }
  $("sound").textContent=sound?"♫":"♬";$("sound").setAttribute("aria-pressed",String(sound));
  $("theme").textContent=dark?"☾":"☼";
  $("details").setAttribute("aria-label",t("details"));
}
function addLog(text, item={}) {
  if(text==null || String(text).length===0) return;
  state.logs.push({message:typeof text==="string"?text:JSON.stringify(text),phase:item.phase_key,level:item.level,timestamp:item.timestamp});
  if(state.logs.length>1500) state.logs.splice(0,100);
}
function requestPrompt(e){
  const id=e.request_id;
  if(!id)return;
  const existing=state.prompts.get(id);
  if(existing){
    existing.config=e.config||{};
    for(const c of (e.components||existing.config.components||[])){
      const current=existing.components.get(c.key);
      existing.components.set(c.key,{...current,...c});
      if(c.value!==undefined) existing.values[c.key]=c.value;
    }
    existing.dirty=true;
    return;
  }
  const config=e.config||{};
  const p={id,kind:e.type,job:e.job_id,phase:e.phase_key,slot:e.slot_id,config,
    components:new Map((e.components||config.components||[]).map(c=>[c.key,{...c}])),
    values:Object.create(null),errors:Object.create(null),error:"",submitted:false,dirty:true,node:null,controls:new Map()};
  state.prompts.set(id,p);
}
function showError(message) {transient=String(message||"");renderFooter();}
function finishPrompt(id){state.prompts.delete(id);}
function phaseKey(e){return e.job_id || `${e.slot_id||""}/${e.phase_key||""}`;}
function handle(e) {
  switch(e.type) {
    case "local_start": break;
    case "local_run": if(e.report)state.report=e.report; break;
    case "local_unit": case "unit_identified":
      state.units.set(e.slot_id||"",e.info||e.unit_info||{});
      break;
    case "plan":
      state.plan=e; state.expected=e.total_expected_jobs||e.phases?.length||0;
      break;
    case "identify_request": case "ui_request": requestPrompt(e); break;
    case "response_error": {
      const p=state.prompts.get(e.request_id);
      if(p){p.errors=e.errors||{};p.error=e.error||"";p.submitted=false;refreshPromptErrors(p);}
      else showError(e.error||e.errors);
      break;
    }
    case "response_accepted": finishPrompt(e.request_id); break;
    case "job_progress": {
      const key=phaseKey(e);
      state.phases.set(key,{...state.phases.get(key),...e});
      if(["skipped","completed","cancelled"].includes(e.status))
        for(const [id,p] of state.prompts) if(p.job===e.job_id)finishPrompt(id);
      break;
    }
    case "job_complete": {
      const key=phaseKey(e);state.phases.set(key,{...state.phases.get(key),...e,status:"completed"});
      for(const [id,p] of state.prompts) if(p.job===e.job_id)finishPrompt(id);
      if(e.error)addLog(e.error,e);
      break;
    }
    case "stats": case "complete":
      state.total=e.total_jobs||state.expected;state.done=e.completed_jobs||0;state.start=e.start_time||state.start;state.end=e.end_time||state.end;state.slots=e.slot_outcomes||state.slots;
      break;
    case "sequence_complete": addLog(`${e.name||e.key}: ${String(e.outcome||"").toUpperCase()}`,e);break;
    case "ui_update": {
      let data=e.data||{};if(typeof data==="string"){try{data=JSON.parse(data);}catch{return;}}
      const key=data.id||data.key;
      for(const p of state.prompts.values()){
        if((e.request_id && p.id===e.request_id) || (e.job_id && p.job===e.job_id)){
          if(e.action==="set_value" && key){
            p.values[key]=data.value;
            const control=p.controls.get(key);if(control)control.set(data.value);
          }else if(e.action==="set_properties" && key && p.components.has(key)){
            Object.assign(p.components.get(key),data.properties||{});
            p.dirty=true;
          }else if(["dismiss","close","hide"].includes(e.action))finishPrompt(p.id);
        }
      }
      break;
    }
    case "measurement_recorded":
      state.measurements.set(`${phaseKey(e)}:${e.name}`,e);
      break;
    case "plug_status": state.plugs.set(e.plug_key,e);break;
    case "phase_log_line": case "plug_log": case "diagnostic": addLog(e.message||e.error||e.log,e);break;
    case "input_error": case "local_error":
      addLog(e.error,e);if(e.type==="local_error")state.error=e.error||t("failure");else showError(e.error);
      break;
    case "local_outcome":
      state.outcome=outcome(e.outcome)||"error";state.end=state.end||new Date().toISOString();
      break;
    case "local_finished": state.reportError=e.report_error||null;break;
    case "process_end": if (!state.outcome && !state.error) state.error=t("failure"); break;
    case "attachment_added": addLog(e.name,e);break;
    default: break;
  }
}
async function getJSON(path, opts={}) {
  const response=await fetch(path,{cache:"no-store", ...opts});
  let payload;
  try{payload=await response.json();}catch{throw new Error(t("connection"));}
  if(!response.ok || payload.error) throw new Error(payload.error || t("connection"));
  return payload;
}
const post=(path,data)=>getJSON(path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
async function poll() {
  if(polling)return;
  polling=true;
  try {
    let result=await getJSON(`/api/run?after=${cursor}`);
    const fresh=result.generation;
    if(generation!==fresh || Number(result.cursor)<cursor){
      if(cursor!==0) result=await getJSON("/api/run?after=0");
      reset();generation=result.generation;
    }
    if(result.procedure) proc=result.procedure;
    let hadOutcome=state.outcome;
    for(const event of result.events||[])handle(event);
    state.active=!!result.active;
    state.mode=result.mode==="phase_preview"?"phase_preview":"full";
    state.phaseKey=state.mode==="phase_preview"?result.phase_key:null;
    if(!state.active && state.error && !state.outcome)state.outcome="error";
    if(!hadOutcome && state.outcome)playSound(state.outcome);
    if(result.report)state.report=result.report;
    if(Number.isInteger(result.cursor))cursor=result.cursor;
    if(transient===t("connection"))transient="";
    render();
    if(autorun){autorun=false;if(!state.active)await start(true);}
  } catch(error) {
    showError(error.message||t("connection"));
  } finally {polling=false;setTimeout(poll,state.active?180:500);}
}
async function start(fullOverride=false){
  if(state.active||busy||(state.mode==="phase_preview"&&fullOverride!==true))return;
  busy=true;transient="";render();
  try{
    const result=await post("/api/run",{});
    reset();generation=result.generation;state.active=true;state.start=new Date().toISOString();
  }catch(e){showError(e.message);}
  finally{busy=false;render();}
}
async function send(message) {
  try {await post("/api/input",message);}
  catch(e){showError(e.message);throw e;}
}
function addAction(title, fn, disabled=false) {
  const b=el("button","action",title);b.type="button";b.disabled=disabled;
  b.append(el("kbd","", "↵"));
  b.addEventListener("click",fn);return b;
}
function fieldError(p,key){return p.errors?.[key]||"";}
function refreshPromptErrors(p) {
  for(const [key,control] of p.controls){
    const error=fieldError(p,key);control.error.textContent=error;control.input?.setAttribute("aria-invalid",String(!!error));
  }
  if(p.formError)p.formError.textContent=p.error||"";
  if(p.button)p.button.disabled=p.submitted;
}
function componentField(c,p,index) {
  const node=el("div","control");
  const label=el("label","",p.kind==="identify_request"&&lang==="zh-CN"?({serial_number:"序列号",part_number:"物料编号",revision_number:"版本号",batch_number:"批次号",operated_by:"操作员"}[c.key]||c.label||c.key):(c.label||c.key));
  const id=`field-${p.id}-${index}`;label.htmlFor=id;node.append(label);
  const wrap=el("div","field-wrap");node.append(wrap);
  const options=Array.isArray(c.options)?c.options:[];
  const init=Object.hasOwn(p.values,c.key)?p.values[c.key]:(c.value??c.default_value??"");
  let input,get,set;
  if(!c.is_input && !c.locked){
    if(c.type==="progress"){
      input=el("progress");input.max=Number(c.max)>0?Number(c.max):100;
      set=v=>{if(v==null||v==="")input.removeAttribute("value");else input.value=Number(v);};
    }else if(c.type==="image"){
      input=el("img");input.alt=c.label||c.key;
      set=v=>{if(typeof v==="string"&&/^data:image\/(png|jpeg|gif|webp);base64,/i.test(v))input.src=v;else input.removeAttribute("src");};
    }else {
      input=el("div","display");
      set=v=>input.textContent=String(scalar(v));
    }
  } else if(["select","multiselect"].includes(c.type)){
    input=el("select","input");input.multiple=c.type==="multiselect";
    if(!input.multiple){const o=el("option","",t("choose"));o.value="";input.append(o);}
    for(const opt of options){const o=el("option","",opt.label??opt.value);o.value=String(opt.value);input.append(o);}
    get=()=>input.multiple?[...input.selectedOptions].map(o=>o.value).join(","):input.value;
    set=v=>{if(input.multiple){const a=array(v);for(const o of input.options)o.selected=a.includes(o.value);}else input.value=String(v??"");};
  } else if(["radio","checklist"].includes(c.type)){
    input=el("fieldset","choice-grid");
    const checks=[];
    for(const opt of options){
      const row=el("label","choice");const cb=el("input");cb.type=c.type==="radio"?"radio":"checkbox";cb.name=id;cb.value=String(opt.value);cb.disabled=!!c.locked;
      row.append(cb,el("span","",opt.label??opt.value));input.append(row);checks.push(cb);
    }
    get=()=>checks.filter(cb=>cb.checked).map(cb=>cb.value).join(",");
    set=v=>{const a=array(v);for(const cb of checks)cb.checked=a.includes(cb.value);};
  } else {
    input=el(c.type==="textarea"?"textarea":"input","input");
    if(c.type!=="textarea"){
      input.type={number_input:"number",number:"number",slider:"range",switch:"checkbox"}[c.type]||"text";
      if(input.type==="number")input.step="any";
      if(input.type==="range")input.min="0";
    }
    if(input.type==="checkbox"){
      input.classList.remove("input");
      set=v=>{input.checked=v===true||String(v).toLowerCase()==="true";};get=()=>String(input.checked);
    } else {
      set=v=>{input.value=String(scalar(v));};get=()=>input.value;
    }
    if(c.placeholder)input.placeholder=c.placeholder;
    if(c.min!=null && ["number","range"].includes(input.type))input.min=String(c.min);
    if(c.max!=null && ["number","range"].includes(input.type))input.max=String(c.max);
    if(c.step!=null && ["number","range"].includes(input.type))input.step=String(c.step);
    if(c.max_length!=null && ["text","textarea"].includes(input.type))input.maxLength=parseInt(c.max_length,10);
    if(c.key==="serial_number" && p.kind==="identify_request"){
      input.classList.add("scan");const prefix=el("span","prefix","⛶");prefix.setAttribute("aria-hidden","true");wrap.append(prefix);
    }else if(c.prefix){const prefix=el("span","prefix",c.prefix);wrap.append(prefix);input.style.paddingLeft="46px";}
    if(c.suffix){const suffix=el("span","suffix",c.suffix);wrap.append(suffix);input.style.paddingRight="44px";}
  }
  input.id=id;
  if(c.required)input.setAttribute("aria-required","true");
  if(c.locked){if("readOnly" in input)input.readOnly=true;if(["radio","checkbox","range","select-one","select-multiple"].includes(input.type))input.disabled=true;}
  set(init);wrap.append(input);
  if(c.description && p.kind!=="identify_request")node.append(el("small","",c.description));
  const error=el("small","field-error",fieldError(p,c.key));error.id=id+"-error";input.setAttribute("aria-describedby",error.id);node.append(error);
  if(get&&!c.locked){
    const remember=()=>{p.values[c.key]=get();delete p.errors[c.key];refreshPromptErrors(p);updatePanel(p);};
    input.addEventListener("input",remember);input.addEventListener("change",remember);
  }
  return {node,input,error,get:c.locked?null:get,set};
}
const htmlTags=new Set("div span p b strong em i small section article header footer aside main ul ol li table tbody thead tfoot tr td th h1 h2 h3 h4 h5 h6 dl dt dd br hr pre code label input button select option textarea fieldset legend meter progress blockquote figure figcaption slot".split(" "));
const svgTags=new Set("svg g rect circle ellipse path polygon polyline line text tspan defs lineargradient radialgradient stop clipPath mask title desc".toLowerCase().split(" "));
const panelAttributes=new Set("id class role title name value type min max step placeholder disabled readonly checked multiple selected rows cols width height viewbox x y x1 x2 y1 y2 cx cy r rx ry d points fill stroke stroke-width stroke-dasharray stroke-linejoin stroke-linecap transform opacity text-anchor dominant-baseline offset stop-color stop-opacity clip-path preserveaspectratio colspan rowspan for".split(" "));
function safeStyle(css){
  return typeof css==="string" && !/url|@|image-set|\\|javascript|expression|behavior/i.test(css);
}
function preparePanel(html,p){
  const container=el("div","panel-host");
  const shadow=container.attachShadow({mode:"open"});
  const imported=new DOMParser().parseFromString(html,"text/html");
  const all=imported.querySelectorAll("style");
  for(const style of all){
    if(safeStyle(style.textContent)){
      const rules=el("style","",style.textContent);
      shadow.append(rules);
    }
  }
  function clean(n){
    if(n.nodeType===Node.TEXT_NODE)return document.createTextNode(n.data);
    if(n.nodeType!==Node.ELEMENT_NODE)return null;
    const tag=n.localName.toLowerCase(), svg=n.namespaceURI==="http://www.w3.org/2000/svg";
    if(!(svg?svgTags:htmlTags).has(tag))return null;
    const out=svg?document.createElementNS(n.namespaceURI,n.localName):el(tag);
    for(const a of n.attributes){
      const key=a.name.toLowerCase();
      if(key==="style"){if(safeStyle(a.value))out.setAttribute("style",a.value);}
      else if(panelAttributes.has(key)||key.startsWith("data-")||key.startsWith("aria-")){
        if(!/url\s*\(/i.test(a.value)||/^(fill|stroke|clip-path|mask)$/.test(key)&&/^url\(#[a-z\w.-]+\)$/i.test(a.value))out.setAttribute(a.name,a.value);
      }
    }
    for(const child of n.childNodes){const v=clean(child);if(v)out.append(v);}
    return out;
  }
  for(const n of imported.body.childNodes){const safe=clean(n);if(safe)shadow.append(safe);}
  const bindings=[...shadow.querySelectorAll("[data-bind]")];
  const submit=shadow.querySelector('button[type="submit"]');
  for(const btn of shadow.querySelectorAll("button")){
    const submitBtn=btn.getAttribute("type")==="submit";
    btn.type="button";
    btn.addEventListener("click",()=>{
      if(submitBtn){
        if(btn.name && p.components.has(btn.name))setPanelValue(p,btn.name,btn.value);
        submitPrompt(p);
      }else if(btn.name==="stop")stop();
      else if(btn.name && (p.config.panel?.events||[]).includes(btn.name))send({type:"press",request_id:p.id,name:btn.name}).catch(()=>{});
    });
  }
  const usedInputs=new Set();
  for(const input of shadow.querySelectorAll("input[name],textarea[name],select[name]")){
    const key=input.name;
    if(!p.components.has(key))continue;
    usedInputs.add(key);
    const c=p.components.get(key);
    const val=c.value??c.default_value;
    if(c.locked)input.disabled=true;
    if(val!==undefined){
      if(input.type==="checkbox")input.checked=val===true||val==="true";
      else if(input.type==="radio")input.checked=String(val)===input.value;
      else input.value=String(val);
    }
    const onInput=()=>{
      if(input.type==="radio"&&!input.checked)return;
      setPanelValue(p,key,input.type==="checkbox"?String(input.checked):input.value);
    };
    input.addEventListener("input",onInput);input.addEventListener("change",onInput);
    input.addEventListener("keydown",e=>{if(e.key==="Enter"&&input.tagName!=="TEXTAREA"){e.preventDefault();if(!submit)submitPrompt(p);}});
  }
  const slots=new Map([...shadow.querySelectorAll("slot[name]")].map(s=>[s.getAttribute("name"),s]));
  p.panel={container,shadow,bindings,submit:!!submit,usedInputs,slots};return container;
}
function setPanelValue(p,key,value){
  p.values[key]=value;const control=p.controls.get(key);if(control)control.set(value);updatePanel(p);
}
function displayFormat(value, format){
  if(value==null||value==="")return "";
  if(format&&/^0(?:\.0+)?$/.test(format)&&Number.isFinite(Number(value)))return Number(value).toFixed(format.includes(".")?format.split(".")[1].length:0);
  return String(scalar(value));
}
function measureRange(reading){
  let low=null,high=null;
  for(const validator of reading?.validators||[]){
    const expected=Number(scalar(validator.expected_value));
    if(!Number.isFinite(expected))continue;
    const op=validator.operator;
    if(op===">"||op===">=")low=low==null?expected:Math.max(low,expected);
    if(op==="<"||op==="<=")high=high==null?expected:Math.min(high,expected);
  }
  return {low,high};
}
function updatePanel(p){
  if(!p.panel)return;
  for(const n of p.panel.bindings){
    const path=n.dataset.bind.split(".");
    const [space,key,attr]=path;let v=null, verdict="", low=null, high=null;
    if(space==="measurements"||key==="measurements"){
      const phase=space==="measurements"?null:space;
      const name=phase?attr:key;
      const property=phase?path[3]:attr;
      const reading=[...state.measurements.values()].reverse().find(m=>m.name===name&&
        (phase?m.phase_key===phase&&(m.slot_id===p.slot||!m.slot_id):m.job_id===p.job||!p.job));
      if(reading){
        verdict=outcome(reading.outcome)==="success"?"pass":outcome(reading.outcome);
        ({low,high}=measureRange(reading));
        v={outcome:verdict?verdict.toUpperCase():"UNSET",low,high,units:reading.unit}[property]??(property?null:scalar(reading.value));
      }
    }else if(space==="ui"){
      const c=p.components.get(key);v=p.values[key]??c?.value??c?.default_value;
    }else if(space==="unit"){
      v=state.units.get(p.slot||"")?.[key]??[...state.units.values()][0]?.[key];
    }else if(space==="phase"){
      const ph=state.phases.get(p.job);v={name:ph?.phase_name,key:p.phase,status:ph?.status,outcome:ph?.outcome}[key];
    }else if(space==="run"){
      const unit=state.units.get(p.slot||"")||[...state.units.values()][0];
      if(key==="procedure")v=attr==="name"?proc:null;
      else if(key==="slot")v=p.slot;
      else v={status:(state.outcome||"running").toUpperCase(),outcome:state.outcome?.toUpperCase(),operated_by:unit?.operated_by}[key];
    } else if(key==="status")v=state.plugs.get(space)?.status;
    const exists = v!==null&&v!==undefined&&["string","number","boolean"].includes(typeof v);
    const field = ["INPUT","TEXTAREA","SELECT"].includes(n.tagName);
    if(exists){
      const raw=String(scalar(v));
      n.dataset.value=raw;
      if(["METER","PROGRESS"].includes(n.tagName)&&Number.isFinite(Number(v)))n.value=Number(v);
      else if(!field && n.children.length===0)n.textContent=displayFormat(v,n.dataset.format);
      const numeric=typeof v==="number"?v:typeof v==="boolean"?Number(v):null;
      if(numeric!==null&&Number.isFinite(numeric))n.style.setProperty("--value",String(numeric));else n.style.removeProperty("--value");
      if(verdict)n.dataset.outcome=verdict.toUpperCase();else n.removeAttribute("data-outcome");
      for(const [css,num] of [["--low",low],["--high",high]])if(num!==null)n.style.setProperty(css,String(num));else n.style.removeProperty(css);
    }else{
      n.removeAttribute("data-value");n.removeAttribute("data-outcome");
      for(const css of ["--value","--low","--high"])n.style.removeProperty(css);
      if(!field && !n.children.length)n.textContent="";
    }
  }
}
async function submitPrompt(p) {
  if(p.submitted)return;
  const vals={};
  for(const [key,c] of p.controls)if(c.get) vals[key]=c.get();
  for(const key of p.panel?.usedInputs||[]) if(Object.hasOwn(p.values,key))vals[key]=String(scalar(p.values[key]));
  for(const [key,data] of p.components)if(!data.locked && Object.hasOwn(p.values,key)&&!Object.hasOwn(vals,key)&&data.is_input)vals[key]=String(scalar(p.values[key]));
  p.errors={};p.error="";p.submitted=true;refreshPromptErrors(p);
  try{await send({type:"respond",request_id:p.id,values:vals});}
  catch(e){p.submitted=false;p.error=e.message;refreshPromptErrors(p);}
}
function buildPrompt(p) {
  const isIdentify=p.kind==="identify_request";
  const node=el("section",isIdentify?"identify":"prompt-form");
  const header=el("div");header.append(el("div","eyebrow",isIdentify?t("newRun"):t("current")));
  const planned=state.plan?.phases?.find(ph=>ph.phase_key===p.phase);
  header.append(el("h1","",isIdentify?t("identify"):(planned?.phase_name||p.phase||t("waiting"))));node.append(header);
  if(p.slot)header.append(el("small","muted",p.slot));
  const form=el("form","inputs");
  const inputs=el("div","inputs");form.append(inputs);
  p.controls=new Map();p.panel=null;
  const custom=p.config.panel?.html;
  if(typeof custom==="string")inputs.append(preparePanel(custom,p));
  let index=0;
  let requires=isIdentify||p.config.requires_input;
  for(const c of p.components.values()){
    const control=componentField(c,p,index++);
    p.controls.set(c.key,control);
    const shown=!(p.panel?.usedInputs.has(c.key) || p.panel?.bindings.find(n=>n.dataset.bind===`ui.${c.key}`)&&!c.is_input);
    const slot=p.panel?.slots.get(c.key);
    if(slot)slot.replaceWith(control.node);
    else if(shown)inputs.append(control.node);
    if(c.is_input&&!c.locked)requires=true;
  }
  if(requires && !p.panel?.submit){
    p.button=addAction(isIdentify?t("start"):t("continue"),()=>submitPrompt(p),p.submitted);
    form.append(p.button);
  }else p.button=null;
  p.formError=el("div","field-error",p.error);p.formError.setAttribute("role","alert");form.append(p.formError);
  form.noValidate=true;
  form.addEventListener("submit",e=>{e.preventDefault();if(!p.panel?.submit)submitPrompt(p);});
  form.addEventListener("keydown",e=>{if(e.key==="Enter"&&e.target.tagName==="INPUT"&&requires&&!p.panel?.submit){e.preventDefault();submitPrompt(p);}});
  node.append(form);
  p.node=node;p.dirty=false;
  refreshPromptErrors(p);updatePanel(p);
  return node;
}
function duration(){
  const start=Date.parse(state.start);const end=state.end?Date.parse(state.end):Date.now();
  if(!Number.isFinite(start)||!Number.isFinite(end))return "";
  const cs=Math.floor(Math.max(0,end-start)/10);
  return [Math.floor(cs/6000),Math.floor(cs/100)%60].map(n=>String(n).padStart(2,"0")).join(":")+"."+String(cs%100).padStart(2,"0");
}
function phaseProgress(){
  const planned=state.plan?.phases||[];
  const slots=state.plan?.slots||[];
  const jobs=new Map();
  for(const phase of state.phases.values()){
    const id=`${phase.phase_key||phase.phase_name||phase.job_id}:${phase.slot_id||""}`;
    jobs.set(id,phase);
  }
  const phases=[];
  for(const plan of planned){
    const single=["SetupAll","TeardownAll"].includes(plan.stage_scope)||!slots.length;
    for(const slot of single?[""]:slots){
      const job=jobs.get(`${plan.phase_key}:${slot}`);
      if(job)jobs.delete(`${plan.phase_key}:${slot}`);
      phases.push(job||{...plan,slot_id:slot,status:"pending"});
    }
  }
  phases.push(...jobs.values());
  const done=phases.filter(p=>["completed","skipped","cancelled"].includes(p.status)&&outcome(p.outcome)!=="retry").length;
  return {phases,done,total:phases.length};
}
function renderFooter(){
  $("lamp").classList.toggle("active",state.active);
  $("procedure-name").textContent=proc||t("unknown");
  $("notice").hidden=!transient;$("notice").textContent=transient;
  const status=$("status");status.replaceChildren();
  const prompt=[...state.prompts.values()][0];
  const steps=phaseProgress();
  if(prompt && !state.outcome){
    status.append(el("strong","",prompt.kind==="identify_request"?t("identify"):prompt.phase||t("current")),el("span","","/"),el("span","",stopping?t("stopping"):t("waiting")));
  }else{
    const elapsed=duration();
    if(elapsed)status.append(el("span","duration",elapsed));
    status.append(el("strong","",state.outcome?(state.outcome==="stop"?t("stopped"):t("complete")):busy?t("starting"):stopping?t("stopping"):state.active?t("running"):t("ready")));
    const {total,done}=steps;
    if(total)status.append(el("span","","/"),el("span","",lang==="zh-CN"?`${done} / ${total} ${t("progressLabel")}`:`${done} of ${total} ${t("progressLabel")}`));
  }
  const timeline=$("timeline");timeline.replaceChildren();
  const m=steps.total;
  timeline.hidden=!m;
  if(m){
    const known=steps.phases;
    for(let i=0;i<Math.min(m,150);i++){
      const ph=known[i];
      const status=outcome(ph?.outcome||ph?.status)||(state.outcome==="pass"?"pass":"");
      const seg=el("span",`segment ${status}`);
      if(ph)seg.title=`${ph.phase_name||ph.phase_key}: ${status.toUpperCase()}`;
      timeline.append(seg);
    }
  }
  $("stop").hidden=!state.active || !!state.outcome;$("stop").disabled=stopping;
}
let screenMode="", screenKey="";
function render() {
  const preview=state.mode==="phase_preview";
  const badge=$("preview-badge");badge.hidden=!preview;
  if(preview)badge.textContent=t("preview")+(state.phaseKey?" · "+state.phaseKey:"");
  const main=$("screen");
  if(state.prompts.size && !state.outcome){
    if(screenMode!=="prompt"){main.replaceChildren();screenMode="prompt";}
    const keep=new Set();
    for(const p of state.prompts.values()){
      const previous=p.node, needsFocus=!previous;
      const node=p.dirty?buildPrompt(p):p.node;keep.add(node);
      if(node!==previous && previous?.isConnected)previous.replaceWith(node);
      if(node.parentNode!==main)main.append(node);
      if(needsFocus){
        const field=node.querySelector("input:not([disabled]):not([readonly]),textarea,select");
        if(field){field.focus();if(field.type==="text")field.select();}
      }
      updatePanel(p);
    }
    for(const n of main.children)if(!keep.has(n))n.remove();
  }else{
    const mode=state.outcome?"result":busy||state.active?"running":"ready";
    const key=[mode,lang,proc,state.outcome,state.report,state.reportError,state.error,stopping,state.active,state.mode,state.phaseKey].join("|");
    if(screenMode!==mode||screenKey!==key){
      screenMode=mode;screenKey=key;main.replaceChildren();
      const stage=el("section",mode==="result"?"center-stage result-stage":"center-stage");
      if(mode==="result"){
        if(preview)stage.append(el("div","eyebrow",t("previewDone")));
        stage.append(el("h1",`verdict ${state.outcome}`,state.outcome.toUpperCase()));
        const series=el("div","serials");
        for(const [slot,unit] of state.units)if(unit.serial_number){
          const line=el("div");line.append(el("span","","⌗"),document.createTextNode((slot&&slot!=="default"?slot+" · ":"")+unit.serial_number));series.append(line);
        }
        if(series.childNodes.length)stage.append(series);
        if(Object.keys(state.slots).length>1){
          const list=el("div","serials");
          for(const [slot,res] of Object.entries(state.slots))list.append(el("div",`outcome ${outcome(res)}`,`${slot} · ${String(res).toUpperCase()}`));
          stage.append(list);
        }
        if(state.error)stage.append(el("p","muted",state.error));
        const report=el("div","report");
        if(state.reportError){report.append(el("span","",`${t("reportError")}: ${state.reportError}`));}
        else if(state.report){
          const line=el("div","report-path");
          const leaf=String(state.report).split(/[\\/]/).filter(Boolean).slice(-2).join("/");
          const code=el("code","",leaf);code.title=state.report;line.append(code);
          report.append(el("span","",t("report")),line);
          const copy=el("button","",t("copy"));copy.type="button";copy.addEventListener("click",async()=>{
            try{await navigator.clipboard.writeText(state.report);copy.textContent=t("copied");}
            catch{const range=document.createRange();range.selectNodeContents(report.querySelector("code"));const s=getSelection();s.removeAllRanges();s.addRange(range);}
          });line.append(copy);
        }
        if(report.childNodes.length)stage.append(report);
        stage.append(preview?addAction(t("backEditor"),()=>embedded?window.parent.postMessage({type:"studio-inspector"},location.origin):location.assign("/editor/"),state.active):addAction(t("next"),start,state.active));
      } else if(mode==="running"){
        stage.append(el("div","eyebrow",t("newRun")),el("h1","",stopping?t("stopping"):t("running")));
      } else {
        stage.append(el("div","eyebrow",t("newRun")),el("h1","",proc||t("ready")),addAction(t("start"),start));
      }
      main.append(stage);
    }
  }
  renderFooter();renderDetails();
}
function measurementLine(v) {
  const raw=scalar(v.value);
  return `${v.name||v.key||""}: ${raw}${v.unit?" "+v.unit:""}${v.outcome?" · "+String(v.outcome).toUpperCase():""}`;
}
let detailKey="";
function renderDetails() {
  if($("details").hidden)return;
  const box=$("detail-body");
  const phases=phaseProgress().phases;
  const logs=state.logs;
  const key=JSON.stringify([lang,detailTab,phases.map(p=>[p.job_id,p.status,p.outcome,p.retry_count,p.error]),logs.length,logs.at(-1)?.message,[...state.measurements.values()].map(m=>[m.name,m.value,m.outcome])]);
  if(key===detailKey)return;detailKey=key;
  const nearBottom=box.scrollHeight-box.clientHeight-box.scrollTop<35;
  box.replaceChildren();
  if(detailTab==="logs"){
    for(const log of logs){
      const row=el("article");
      row.append(el("div","muted",[log.timestamp,log.level,log.phase].filter(Boolean).join(" · ")),el("div","",log.message));box.append(row);
    }
    if(!logs.length)box.append(el("article","muted",t("noLogs")));
    if(nearBottom)box.scrollTop=box.scrollHeight;
  } else {
    for(const ph of phases){
      const row=el("article");
      const line=el("div","phase-row");line.append(el("strong","",ph.phase_name||ph.phase_key),el("span",`outcome ${outcome(ph.outcome||ph.status)}`,String(ph.outcome||ph.status||"").toUpperCase()));row.append(line);
      if(ph.slot_id&&ph.slot_id!=="default")row.append(el("div","muted",ph.slot_id));
      for(const m of state.measurements.values())if(m.job_id===ph.job_id)row.append(el("div","measurement",measurementLine(m)));
      if(ph.error)row.append(el("p","muted",ph.error));
      box.append(row);
    }
    if(!phases.length && state.plan?.phases?.length)for(const ph of state.plan.phases)box.append(el("article","muted",ph.phase_name||ph.phase_key));
    if(!box.childNodes.length)box.append(el("article","muted",t("noPhases")));
  }
}
function toggleDetails(force){
  $("details").hidden=typeof force==="boolean"?!force:!$("details").hidden;
  $("open-details").setAttribute("aria-expanded",String(!$("details").hidden));
  detailKey="";renderDetails();
}
async function stop(){
  if(stopping||!state.active)return;
  stopping=true;render();
  try{await send({type:"stop"});}catch{stopping=false;render();}
}
function playSound(result){
  if(!sound||!audio||!["pass","fail","error"].includes(result))return;
  try{
    const osc=audio.createOscillator(), gain=audio.createGain();
    osc.frequency.value=result==="pass"?660:220;gain.gain.value=.06;
    osc.connect(gain);gain.connect(audio.destination);osc.start();osc.stop(audio.currentTime+.18);
  }catch{}
}
$("stop").addEventListener("click",stop);
$("open-details").addEventListener("click",()=>toggleDetails());
$("close-details").addEventListener("click",()=>toggleDetails(false));
$("theme").addEventListener("click",()=>{dark=!dark;save("operator-theme",dark?"dark":"light");updateStrings();});
$("sound").addEventListener("click",()=>{
  sound=!sound;save("operator-sound",sound?"on":"off");
  if(sound){try{audio??=new AudioContext();audio.resume();}catch{}}
  updateStrings();
});
$("fullscreen").addEventListener("click",()=>{const p=document.fullscreenElement?document.exitFullscreen?.():document.documentElement.requestFullscreen?.();p?.catch(()=>{});});
$("language").addEventListener("click",()=>{
  lang=lang==="en"?"zh-CN":"en";save("operator-language",lang);
  for(const p of state.prompts.values())p.dirty=true;
  updateStrings();render();
});
for(const [id,type] of [["phase-tab","phases"],["log-tab","logs"]])$(id).addEventListener("click",()=>{
  detailTab=type;for(const [tab,k] of [["phase-tab","phases"],["log-tab","logs"]])$(tab).setAttribute("aria-selected",String(k===type));renderDetails();
});
let popSource=null;
for(const [id,text] of [["station-button",()=>t("local")],["procedure-button",()=>proc||t("unknown")]])$(id).addEventListener("click",e=>{
  e.stopPropagation();const popup=$("info-popover");popup.hidden=!popup.hidden&&popSource===id;popup.textContent=text();popSource=id;
  for(const n of ["station-button","procedure-button"])$(n).setAttribute("aria-expanded",String(!popup.hidden && n===id));
});
document.addEventListener("click",e=>{if(!$("info-popover").contains(e.target)){$("info-popover").hidden=true;for(const n of ["station-button","procedure-button"])$(n).setAttribute("aria-expanded","false");}});
document.addEventListener("keydown",e=>{
  if(e.key==="Escape"){if(!$("details").hidden)toggleDetails(false);return;}
  if(e.key==="Enter"&&!e.repeat&&!state.active&&!busy&&!e.target.closest?.("button,input,textarea,select")){e.preventDefault();start();}
});
window.addEventListener("message",event=>{
  if(!embedded || event.origin!==location.origin || event.source!==window.parent ||
     event.data?.type!=="studio-locale" || !Object.hasOwn(words,event.data.language))return;
  const next=event.data.language, nextDark=event.data.theme==="dark";
  if(lang===next && dark===nextDark)return;
  lang=next;dark=nextDark;
  for(const p of state.prompts.values())p.dirty=true;
  updateStrings();render();
});
if(!embedded && locationURL.searchParams.get("autorun")==="1"){
  autorun=true;locationURL.searchParams.delete("autorun");history.replaceState(null,"",locationURL);
}
updateStrings();render();poll();
