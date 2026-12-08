'use strict';
const el = id => document.getElementById(id);
const make = (tag, attrs = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null) continue;
    if (key === 'class') node.className = value;
    else if (key === 'htmlFor') node.htmlFor = value;
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else if (['value', 'checked', 'disabled', 'open'].includes(key)) node[key] = value;
    else node.setAttribute(key, value);
  }
  for (const child of children.flat(Infinity)) if (child !== undefined && child !== null) node.append(child);
  return node;
};
const iconShapes = {
  file:'<path d="M8 3h7l4 4v13H8z M15 3v5h4 M5 6H3v16h13v-2"/>',
  lock:'<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  check:'<path d="m4 12 5 5L20 6"/>', chevron:'<path d="m6 9 6 6 6-6"/>',
  arrow:'<path d="m9 6 6 6-6 6"/>', settings:'<path d="M3 6h7m4 0h7M3 12h12m4 0h2M3 18h4m4 0h10"/><circle cx="12" cy="6" r="2"/><circle cx="17" cy="12" r="2"/><circle cx="9" cy="18" r="2"/>',
  play:'<path d="M6 3v18l15-9z"/>', sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  disk:'<path d="M4 4h13l3 3v13H4zM8 4v6h8V4M8 20v-7h8v7"/>',
  plug:'<path d="M8 3v5m8-5v5M6 8h12v4a6 6 0 0 1-12 0zM12 18v4"/>',
  phase:'<path d="M8 5h13M8 12h13M8 19h13M2 5h2M2 12h2M2 19h2"/>',
  identity:'<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8" cy="10" r="2"/><path d="M5 16c0-3 6-3 6 0m3-6h4m-4 5h4"/>',
  trash:'<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 10v7m4-7v7"/>',
  plus:'<path d="M12 5v14M5 12h14"/>', runtime:'<path d="m8 7-5 5 5 5m8-10 5 5-5 5m-2-14-4 18"/>',
  branch:'<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="6" r="2"/><path d="M6 7v10m0-3c0-5 12-1 12-6"/>',
  screen:'<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8m-4-4v4"/>',
  rule:'<path d="m3 6 3-3 15 15-3 3zM7 6l-2 2m5 1-2 2m5 1-2 2m5 1-2 2"/>',
  copy:'<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/>',
  undo:'<path d="m8 5-5 5 5 5M4 10h10a5 5 0 0 1 0 10h-5"/>', yaml:'<path d="M8 4H5v16h3m8-16h3v16h-3M9 15l5-6"/>'
};
function icon(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg','svg');
  s.setAttribute('class','icon'); s.setAttribute('viewBox','0 0 24 24'); s.setAttribute('fill','none'); s.setAttribute('stroke','currentColor'); s.setAttribute('stroke-width','1.6'); s.setAttribute('stroke-linecap','round'); s.setAttribute('stroke-linejoin','round'); s.setAttribute('aria-hidden','true');
  s.innerHTML = iconShapes[name] || iconShapes.phase;
  return s;
}
const EN = {
  files:'Files', connected:'Connected', disconnected:'Disconnected', valid:'Valid', issues:'Issues', draft:'Unsaved changes', inspector:'Inspector', run:'Run', save:'Save', theme:'Switch theme', workbench:'Sequence Workbench', local:'Local', undo:'Undo', redo:'Redo', yaml:'Edit YAML', reload:'Reload from disk', project:'Procedure', footer:'Local development mode', plugs:'Plugs', setup:'Setup', main:'Main', teardown:'Teardown', identify:'Identify Unit', add:'Add', phase:'Phase', sequence:'Sequence', plug:'Plug', unit:'Unit', choose:'Select a phase, plug or the unit in the sequence to edit it here.', properties:'Properties', name:'Name', key:'Key', description:'Description', runtime:'Runtime', python:'Python', file:'File', 'function':'Function', 'class':'Class', copy:'Copy location', args:'Parameters', cfg:'Config', scope:'Scope', slot:'Slot', execution:'Execution', station:'Station', control:'Control flow', deps:'Depends on', timeout:'Timeout', noTimeout:'no timeout', retry:'Retry limit', retryDelay:'Retry delay', operator:'Operator UI', wait:'Wait for operator', panel:'Panel file', noUi:'No operator UI components.', components:'Components', measurements:'Measurements', noMeasurements:'No measurements.', unitName:'Unit', validators:'Validators', validator:'Validator', addValidator:'Add validator', expected:'Expected value', aggregation:'Aggregation', aggregations:'Aggregations', chart:'Chart', addX:'Add X axis', addY:'Add Y axis', axis:'Axis', type:'Type', label:'Label', required:'Required', default:'Default value', selected:'Select…', serial:'Serial Number', part:'Part Number', revision:'Revision Number', batch:'Batch Number', operated:'Operated By', auto:'Auto-identify', locked:'Lock value', placeholder:'Placeholder', prefix:'Prefix', suffix:'Suffix', minLength:'Min length', maxLength:'Max length', pattern:'Pattern', patternMessage:'Pattern message', subunits:'Sub-units', cancel:'Cancel', close:'Close', remove:'Delete', removeConfirm:'Delete the selected item?', addPhase:'Add to', addHelp:'A phase of the procedure, or a sequence: a YAML file of phases called with uses:.', placeholderPhase:'Measure voltage', keyHint:'The key derives from the name.', inspectHint:'The Inspector opens on the new item.', path:'Sequence file', set:'Set', boolean:'Boolean', number:'Number', text:'Text', json:'JSON', value:'Value', onPage:'On this page', untouched:'Nothing saved yet', saved:'Saved locally', reloaded:'Reloaded from disk', discard:'Discard unsaved changes?', validate:'Validate', editRaw:'Edit YAML', workers:'Workers', strategy:'Strategy', slots:'Slots', failure:'First failure', env:'Environment', actions:'After phase', selectFile:'Select a Python file', noSymbol:'Choose a function', parametersHelp:'Named arguments written to with:. Injected values, plugs and previous phase results are not listed.', available:'Available fields', environment:'Environment', include:'Uses', saveFirst:'Saving before run…', empty:'Nothing to display', loading:'Loading procedure…', exec:'Executable', cmd:'Command', argList:'Arguments', none:'No code', orderUp:'Move up', orderDown:'Move down', addArgument:'Add parameter', addKey:'Add key', note:'Optional', minimum:'Minimum', maximum:'Maximum', step:'Step', bind:'Binding', options:'Options', version:'Version', runtimeValue:'Value', axes:'Chart axes', deleteAxis:'Remove axis', format:'Display format', moveStage:'Move to stage', sequenceFiles:'Sequence files', noSequence:'No sequence YAML in this project', noCopy:'Could not copy location', copied:'Location copied', localRun:'Run locally', statusRunning:'Runner opened', retryInvalid:'Enter valid JSON', enterKey:'Enter a unique key', newPlug:'New plug', enable:'Enable item', enabled:'Enabled', details:'Details', openRunner:'Open operator view', fileChanged:'File changed on disk'
};
const ZH = {
  files:'文件', connected:'已连接', disconnected:'未连接', valid:'校验通过', issues:'校验问题', draft:'有未保存修改', inspector:'检查器', run:'运行', save:'保存', theme:'切换主题', workbench:'序列工作台', local:'本地', undo:'撤销', redo:'重做', yaml:'编辑 YAML', reload:'从磁盘重新加载', project:'测试流程', footer:'本地开发模式', plugs:'插件', setup:'准备', main:'主测试', teardown:'收尾', identify:'识别产品', add:'添加', phase:'步骤', sequence:'子序列', plug:'插件', unit:'产品', choose:'在左侧序列中选择步骤、插件或产品识别，然后在这里编辑。', properties:'属性', name:'名称', key:'键', description:'描述', runtime:'运行方式', python:'Python', file:'文件', 'function':'函数', 'class':'类', copy:'复制位置', args:'参数', cfg:'配置', scope:'作用域', slot:'工位', execution:'整次运行', station:'测试站', control:'控制流程', deps:'依赖步骤', timeout:'超时', noTimeout:'无超时', retry:'重试次数', retryDelay:'重试延迟', operator:'操作员界面', wait:'等待操作员', panel:'面板文件', noUi:'暂无操作员组件。', components:'组件', measurements:'测量项', noMeasurements:'暂无测量项。', unitName:'单位', validators:'校验器', validator:'校验器', addValidator:'添加校验器', expected:'期望值', aggregation:'聚合项', aggregations:'聚合项', chart:'图表', addX:'添加 X 轴', addY:'添加 Y 轴', axis:'坐标轴', type:'类型', label:'标签', required:'必填', default:'默认值', selected:'请选择…', serial:'序列号', part:'料号', revision:'版本号', batch:'批次号', operated:'操作员', auto:'自动识别', locked:'锁定值', placeholder:'占位文字', prefix:'前缀', suffix:'后缀', minLength:'最小长度', maxLength:'最大长度', pattern:'正则表达式', patternMessage:'不匹配提示', subunits:'子产品', cancel:'取消', close:'关闭', remove:'删除', removeConfirm:'删除当前项目？', addPhase:'添加至', addHelp:'可以添加单个步骤，也可以通过 uses: 引用另一个 YAML 子序列。', placeholderPhase:'测量电压', keyHint:'键值会由名称生成。', inspectHint:'添加后打开检查器，可立即配置。', path:'子序列文件', set:'设置', boolean:'布尔值', number:'数字', text:'文字', json:'JSON', value:'值', onPage:'本页目录', untouched:'尚未保存', saved:'已保存到本地', reloaded:'已从磁盘重新加载', discard:'丢弃尚未保存的修改？', validate:'校验', editRaw:'编辑 YAML', workers:'并行工作数', strategy:'策略', slots:'工位', failure:'首次失败', env:'环境变量', actions:'步骤结束后', selectFile:'选择 Python 文件', noSymbol:'选择函数', parametersHelp:'参数写入 with:。框架注入值、插件及前序步骤结果不会列在这里。', available:'可用字段', environment:'环境', include:'引用', saveFirst:'运行前正在保存…', empty:'暂无内容', loading:'正在加载测试流程…', exec:'可执行程序', cmd:'命令', argList:'参数列表', none:'不执行代码', orderUp:'上移', orderDown:'下移', addArgument:'添加参数', addKey:'添加键', note:'可选', minimum:'最小值', maximum:'最大值', step:'步长', bind:'绑定', options:'选项', version:'版本', runtimeValue:'运行值', axes:'图表坐标轴', deleteAxis:'删除轴', format:'显示格式', moveStage:'移动到阶段', sequenceFiles:'子序列文件', noSequence:'此项目中没有子序列 YAML', noCopy:'无法复制位置', copied:'已复制位置', localRun:'本地运行', statusRunning:'已打开执行界面', retryInvalid:'请输入有效 JSON', enterKey:'请输入不重复的键', newPlug:'新插件', enable:'启用', enabled:'启用', details:'详情', openRunner:'打开执行界面', fileChanged:'文件已在磁盘上变更'
};
Object.assign(EN,{previewPhase:"Run this phase",previewTitle:"Main phase debug run",previewWarning:"Debug only, not a production test. The selected Main phase, its dependency closure, and the listed setup and teardown stages may operate the configured devices. Unrelated Main phases will not run. Review the scope before starting.",previewStart:"Start debug run",previewEmpty:"None",previewDisabled:"Disabled (skipped)",previewTarget:"Selected",previewDirty:"Save and validate edits before running this phase.",plugDebugger:"Plug debugger",plugKeyRequired:"Set an explicit plug key before opening the debugger."});
Object.assign(ZH,{previewPhase:"单独运行此步骤",previewTitle:"主测试步骤调试",previewWarning:"此运行仅用于调试，不是产线测试。仅运行选中的主测试步骤、它所依赖的步骤，以及下列准备和收尾步骤。这些步骤可能操作已配置的设备；无关的主测试步骤不会运行。请确认范围后再开始。",previewStart:"开始调试",previewEmpty:"无",previewDisabled:"已禁用（跳过）",previewTarget:"已选中",previewDirty:"请先保存并校验修改，再运行此步骤。",plugDebugger:"插件调试器",plugKeyRequired:"请先为插件设置一个明确的键。"});
Object.assign(EN,{nestedSource:'Source YAML',nestedShared:'This edit affects every call that uses this file.',nestedEdit:'Edit nested phase',nestedSaveFirst:'Save or discard the procedure draft before editing a sequence file.',nestedUnavailable:'This sequence source is not available for local editing',nestedEmpty:'No phases'});
Object.assign(ZH,{nestedSource:'源 YAML',nestedShared:'此修改会影响引用该文件的所有调用。',nestedEdit:'编辑嵌套步骤',nestedSaveFirst:'请先保存或放弃主流程草稿，再编辑子序列。',nestedUnavailable:'此子序列源文件不支持本地编辑',nestedEmpty:'没有步骤'});
Object.assign(EN,{debugLeaving:'Disconnecting the plug before leaving…',debugExitError:'Could not close the debug session. Stay here and check its connection.',debugExitWarning:'The session ended, but device cleanup was not confirmed. Check the instrument.'});
Object.assign(ZH,{debugLeaving:'正在断开调试插件…',debugExitError:'未能关闭调试会话。请留在此页检查连接。',debugExitWarning:'调试会话已结束，但清理未获确认。请检查仪器。'});
const STAGES=['setup','main','teardown'];
const S={language:localStorage.getItem('local-studio-language')||'en',theme:localStorage.getItem('local-studio-theme')||'light',view:null,current:null,selected:null,undo:[],redo:[],dirty:false,valid:null,error:'',closed:new Set(),openRows:new Set(),busy:false,drag:null};
const tr=k=>(S.language==='zh-CN'?ZH:EN)[k]||EN[k]||k;
const ident=['serial_number','part_number','revision_number','batch_number','operated_by'];
const labels={serial_number:'serial',part_number:'part',revision_number:'revision',batch_number:'batch',operated_by:'operated'};
const actions=(i,t,fn,cl='ghost',extra={})=>make('button',{type:'button',class:cl,onclick:fn,...extra},i?icon(i):null,t||null);
const clone=v=>structuredClone(v);
const json=v=>JSON.stringify(v);
const stateDoc=()=>S.current?.document||{};
const valueAt=p=>p.reduce((a,k)=>a?.[k],stateDoc());
const obj=(x)=>x && typeof x==='object'&&!Array.isArray(x);
function position(p,create=false) {
  let a=stateDoc();
  for(let i=0;i<p.length-1;i++){const k=p[i];if(a[k]==null){if(!create)return [null,p.at(-1)];a[k]=typeof p[i+1]==='number'?[]:{};}a=a[k];}
  return [a,p.at(-1)];
}
function record(fn) {
  const previous=clone(stateDoc()), selected=S.selected?clone(S.selected):null;
  fn();
  if(json(previous)===json(stateDoc()))return false;
  S.undo.push({document:previous,selected}); S.undo=S.undo.slice(-80); S.redo=[];
  changed();return true;
}
function changed(){S.dirty=json(stateDoc())!==S.view;S.valid=null;S.error='';}
function patch(p,v, refresh=true){record(()=>{const [node,key]=position(p,v!==undefined);if(!node)return;if(v===undefined)delete node[key];else node[key]=v;});if(refresh)render();else renderToolbar();}
function removeAt(p){record(()=>{const [node,key]=position(p);if(Array.isArray(node))node.splice(key,1);else if(node)delete node[key];});}
function travel(back){
  const from=back?S.undo:S.redo,to=back?S.redo:S.undo;
  if(!from.length)return;
  to.push({document:clone(stateDoc()),selected:S.selected?clone(S.selected):null});
  const state=from.pop();S.current.document=state.document;S.selected=state.selected;
  changed();render();
}
function dirtyExit(){return !S.dirty||confirm(tr('discard'));}
let toastTimer;
function toast(message,error=false){const node=el('toast');node.hidden=false;node.classList.toggle('error',error);node.textContent=message;clearTimeout(toastTimer);toastTimer=setTimeout(()=>node.hidden=true,5200);}
function setButton(id,ico,text,fn){const b=el(id);b.replaceChildren(...(ico?[icon(ico)]:[]),text??'');b.onclick=fn;}
let runVisible=false,debugVisible=false,debugLoaded=false,debugLeaving=null,debugExitSerial=0;
const debugFrame=()=>el('studio-debugger');
function syncDebugLocale(){
 const frame=debugFrame();
 frame.title=tr('plugDebugger');
 if(debugVisible && debugLoaded)frame.contentWindow.postMessage({type:'studio-debug-locale',language:S.language,theme:S.theme},location.origin);
}
debugFrame().addEventListener('load',()=>{
 if(!debugVisible)return;
 debugLoaded=true;syncDebugLocale();
 if(debugLeaving)postDebugExit();
});
function updatePanels(){
 el('studio-run').hidden=!runVisible;
 el('studio-debug').hidden=!debugVisible;
 el('selection').hidden=runVisible||debugVisible;
 el('content-scroll').hidden=runVisible||debugVisible;
 renderToolbar();
}
function postDebugExit(){
 debugFrame().contentWindow.postMessage({type:'studio-debug-close',id:debugLeaving.id},location.origin);
}
function leaveDebug(next){
 if(!debugVisible){next();return;}
 if(debugLeaving)return;
 const id=++debugExitSerial;
 const timer=setTimeout(()=>{
   if(debugLeaving?.id!==id)return;
   debugLeaving=null;toast(tr('debugExitError'),true);renderToolbar();
 },40000);
 debugLeaving={id,timer,next};
 toast(tr('debugLeaving'));
 renderToolbar();
 if(debugLoaded)postDebugExit();
}
function finishDebugExit(result){
 if(!debugLeaving || result.id!==debugLeaving.id)return;
 const {timer,next}=debugLeaving;
 clearTimeout(timer);
 debugLeaving=null;
 if(!result.closed){toast(tr('debugExitError'),true);renderToolbar();return;}
 debugVisible=false;debugLoaded=false;
 debugFrame().removeAttribute('src');
 el('toast').hidden=true;
 updatePanels();next();
 if(result.cleanup===false)toast(tr('debugExitWarning'),true);
}
function toolbarRun(){
 if(debugVisible)return;
 const selected=selectedItem();
 if(selected?.[0].kind==='plugs'){openPlugDebugger(selected[2]);return;}
 if(consoleFrame().hasAttribute('src'))openConsole();else runDialog();
}
const consoleFrame=()=>el('studio-operator');
function syncConsoleLocale(){
 const frame=consoleFrame();
 frame.title=tr('openRunner');
 if(frame.hasAttribute('src'))frame.contentWindow?.postMessage({type:'studio-locale',language:S.language,theme:S.theme},location.origin);
}
function showRun(visible){
 runVisible=visible;
 updatePanels();
}
function openConsole(){
 const frame=consoleFrame();
 if(!frame.hasAttribute('src')){
  frame.src='/operator/?studio=1';
  frame.hidden=false;
 }
 showRun(true);
}
consoleFrame().addEventListener('load',syncConsoleLocale);
window.addEventListener('message',event=>{
 if(event.origin!==location.origin)return;
 if(debugVisible && event.source===debugFrame().contentWindow && event.data?.type==='studio-debug-closed'){
  finishDebugExit(event.data);
 }
 if(event.source===consoleFrame().contentWindow && event.data?.type==='studio-inspector'){
  showRun(false);
  el('inspect').focus();
 }
});
function renderToolbar(){
  setButton('files','file',tr('files'),filesDialog);el('files').append(icon('chevron'));
  el('connected').replaceChildren(icon('lock'),S.current?tr('connected'):tr('disconnected'));
  const st=el('status');st.className='ghost '+(S.error?'error':S.valid===true?'good':'muted');
  setButton('status',S.error?null:S.valid===true?'check':null,S.error?tr('issues'):S.valid===true?tr('valid'):S.dirty?tr('draft'):tr('validate'),()=>S.error?displayIssues():validate());
  setButton('inspect','settings',tr('inspector'),()=>leaveDebug(()=>showRun(false)));
  el('inspect').disabled=!!debugLeaving;
  setButton('run','play',tr('run'),toolbarRun);
  for(const [id,active] of [['inspect',!runVisible&&!debugVisible],['run',runVisible||debugVisible]]){
    el(id).classList.toggle('active',active);
    el(id).setAttribute('aria-pressed',String(active));
  }
  setButton('studio-run-full','play',tr('localRun'),runDialog);
  el('studio-run-full').disabled=S.busy;
  syncConsoleLocale();syncDebugLocale();
  setButton('theme','sun','',()=>{S.theme=S.theme==='light'?'dark':'light';localStorage.setItem('local-studio-theme',S.theme);render();});
  el('theme').title=tr('theme');
  setButton('save','disk',tr('save'),()=>save());el('save').disabled=S.busy||!S.current||!S.dirty;
  el('run').disabled=S.busy||!S.current;
  el('language').value=S.language;
  document.documentElement.lang=S.language;
  document.documentElement.dataset.theme=S.theme;
  document.title=tr('workbench')+(S.current?' · '+(stateDoc().name||S.current.filename||''):'');
}
function choose(kind,index=null){if(debugVisible){leaveDebug(()=>choose(kind,index));return;}if(runVisible)showRun(false);S.selected={kind,index};el('content-scroll').scrollTop=0;render();}
function stageItems(k){const x=stateDoc()[k];return Array.isArray(x)?x:[];}
function navRow(kind,index,v){
  const isUnit=kind==='unit', isPlug=kind==='plugs';
  const active=S.selected?.kind===kind&&S.selected?.index===index;
  const node=make('div',{class:'nav-row'+(active?' selected':''),draggable:String(Number.isInteger(index))});
  if(Number.isInteger(index)){
    node.append(make('span',{class:'drag','aria-hidden':'true'},'⠿'));
    node.addEventListener('dragstart',e=>{S.drag={kind,index};e.dataTransfer.setData('text/plain',kind+':'+index);e.dataTransfer.effectAllowed='move';});
    node.addEventListener('dragend',()=>{S.drag=null;document.querySelectorAll('.over').forEach(n=>n.classList.remove('over'));});
    node.addEventListener('dragover',e=>{if(S.drag?.kind===kind){e.preventDefault();node.classList.add('over');}});
    node.addEventListener('dragleave',()=>node.classList.remove('over'));
    node.addEventListener('drop',e=>{e.preventDefault();node.classList.remove('over');if(S.drag?.kind===kind)move(kind,S.drag.index,index);});
  }
  const count=isPlug?Object.keys(v?.with||v?.config||{}).length:isUnit?ident.filter(k=>valueAt(['unit',k])||stateDoc()[k]).length:(v?.measurements||[]).length;
  const glyph=isUnit?'identity':isPlug?'plug':v?.uses?'branch':'arrow';
  const linked=S.current?.sequences?.root?.[kind]?.[index];
  const sourceName=linked?.uses===v?.uses && linked?.source?S.current.sequences.sources[linked.source]?.name:'';
  const name=isUnit?tr('identify'):v?.name||sourceName||v?.key||v?.uses||tr('phase');
  const meta=isPlug?(count?count+' '+tr('cfg').toLowerCase():''):isUnit?(count?'⚡ '+count:''):(v?.python?'⌘ ':'')+(count?'♢'+count:'');
  const btn=actions(null,null,()=>choose(kind,index),'main-row',{'aria-label':name,'aria-current':active?'true':undefined});
  btn.append(icon(glyph),make('span',{class:v?.enabled===false?'muted':''},name),make('span',{class:'mono small'},meta));
  node.append(btn);
  return node;
}
const sequenceOpen=new Set();
function sequenceBranch(item,path,seen=[]){
  const source=item?.source;
  const doc=source&&S.current?.sequences?.sources?.[source];
  if(!doc||seen.includes(source)||seen.length>=8)
    return make('p',{class:'nested-note muted'},tr('nestedUnavailable'));
  const block=make('details',{class:'nested-call',open:sequenceOpen.has(path)});
  const label=item.name||doc.name;
  block.append(make('summary',{'aria-label':label},icon('branch'),label,item.key?make('small',{class:'mono muted'},item.key):null));
  function populate(){
    if(block.children.length>1)return;
    for(const stage of STAGES){
    const rows=Object.entries(doc.stages?.[stage]||{});
    const section=make('section',{class:'nested-stage'},make('div',{class:'stage-head'},tr(stage)));
    for(const [index,child] of rows){
      const key=path+'/'+stage+'/'+index;
      if(child.uses){
        section.append(sequenceBranch(child,key,[...seen,source]));
      }else{
        const title=child.name||child.key||tr('phase');
        const button=actions('arrow',title,()=>editSequencePhase(source,stage,Number(index),child),'ghost nested-phase',{'aria-label':title});
        if(child.key)button.append(make('small',{class:'mono muted'},child.key));
        section.append(button);
      }
    }
    if(!rows.length)section.append(make('div',{class:'nested-note muted'},tr('nestedEmpty')));
      block.append(section);
    }
  }
  if(block.open)populate();
  block.addEventListener('toggle',()=>{
    if(!block.isConnected)return;
    if(block.open){sequenceOpen.add(path);populate();}else sequenceOpen.delete(path);
  });
  return block;
}
function editSequencePhase(source,stage,index,phase){
  document.activeElement?.blur();
  if(S.dirty||S.busy){toast(tr('nestedSaveFirst'),true);return;}
  const revision=S.current.sequences.revision;
  const name=make('input',{type:'text',required:true,maxLength:300,value:phase.name||'','aria-label':tr('name')});
  const description=make('textarea',{rows:3,maxLength:8000,'aria-label':tr('description')},phase.description||'');
  const error=make('p',{class:'error',role:'alert'});
  const commit=actions('disk',tr('save'),async()=>{
    if(!name.value.trim()){name.reportValidity();return;}
    if(S.dirty||S.busy)return;
    S.busy=true;commit.disabled=true;error.textContent='';renderToolbar();
    try{
      const data=await api('/api/sequence-phase',{source,stage,index,revision,name:name.value,description:description.value});
      el('modal').close();setState(data);toast(tr('saved'));
    }catch(e){error.textContent=e.message;}
    finally{S.busy=false;commit.disabled=false;renderToolbar();}
  },'solid');
  openDialog(tr('nestedEdit'),tr('nestedSource')+': '+source,[
    make('p',{class:'small muted'},tr('nestedShared')),
    ...(phase.key?[make('code',{class:'small muted'},phase.key)]:[]),
    row('name',name),row('description',description),error
  ],[actions(null,tr('cancel'),()=>el('modal').close()),commit]);
  name.focus();
}
function navGroup(key){
  const label=tr(key).toLocaleUpperCase();
  const header=make('div',{class:'stage-head'},make('span',{},icon(key==='plugs'?'plug':'phase'),label),actions('plus','',()=>createDialog(key),'ghost icon-only',{title:tr('add')+' '+tr(key),'aria-label':tr('add')+' '+tr(key)}));
  const box=make('section',{class:'stage','data-stage':key},header);
  if(key==='setup')box.append(navRow('unit',null,stateDoc().unit));
  stageItems(key).forEach((row,index)=>{
    box.append(navRow(key,index,row));
    const entry=S.current?.sequences?.root?.[key]?.[index];
    if(row?.uses && entry?.uses===row.uses && entry?.source)
      box.append(sequenceBranch({...entry,name:row.name,key:row.key},key+'/'+index+'/'+entry.source));
  });
  return box;
}
function renderNav(){
  const node=el('navigation'); if(!S.current){node.replaceChildren(make('p',{class:'muted'},tr('loading')));return;}
  const head=actions(null,null,()=>choose('project'),'ghost project-line');
  head.append(make('span',{},stateDoc().name||S.current.filename||tr('project')),stateDoc().version?make('small',{class:'mono'},'v'+stateDoc().version):'');
  node.replaceChildren(head,...['plugs',...STAGES].map(navGroup));
}
function move(kind,from,to) {
  const items=stageItems(kind);
  if(from===to||to<0||to>=items.length)return;
  record(()=>{const [item]=items.splice(from,1);items.splice(to,0,item);const current=S.selected;if(current?.kind===kind&&Number.isInteger(current.index)){if(current.index===from)current.index=to;else if(from<current.index&&current.index<=to)current.index--;else if(to<=current.index&&current.index<from)current.index++;}});
  render();
}
function selectedItem(){const s=S.selected;if(!s)return null;if(s.kind==='project')return [s,stateDoc(),[]];if(s.kind==='unit')return [s,stateDoc().unit||{},['unit']];const item=valueAt([s.kind,s.index]);return item?[s,item,[s.kind,s.index]]:null;}
function toggle(checked,fn, label=tr('enabled')){return actions(null,null,()=>fn(!checked),'switch',{role:'switch','aria-checked':String(!!checked),'aria-label':label});}
function renderSelection(){
  const sel=selectedItem(),bar=el('selection');bar.className=sel&&STAGES.includes(sel[0].kind)?'phase':''; if(!sel){bar.replaceChildren();return;}
  const [s,o,p]=sel,isStage=STAGES.includes(s.kind), isItem=Number.isInteger(s.index);
  const k=isStage?(o.uses?'sequence':'phase'):s.kind==='plugs'?'plug':s.kind==='unit'?'unit':'project';
  bar.replaceChildren(icon(k==='plug'?'plug':k==='unit'?'identity':'phase'),make('span',{class:'label'},tr(k).toLocaleUpperCase()),make('span',{},s.kind==='unit'?tr('identify'):o.name||o.uses||tr(k)));
  if(isStage)bar.append(make('span',{class:'pill'},tr(s.kind)),toggle(o.enabled!==false,on=>patch([...p,'enabled'],on?undefined:false)));
  if(s.kind==='main'&&!o.uses)bar.append(actions('play',tr('previewPhase'),()=>previewPhase(p),'ghost',{
    disabled:o.enabled===false||o.result==='skip',title:tr('previewPhase')
  }));
  if(s.kind==='plugs')bar.append(actions('settings',tr('plugDebugger'),()=>openPlugDebugger(p),'ghost'));
  if(isItem){bar.append(make('span',{class:'spacer'}),actions(null,'↑',()=>move(s.kind,s.index,s.index-1),'ghost icon-only',{title:tr('orderUp'),disabled:s.index===0}),actions(null,'↓',()=>move(s.kind,s.index,s.index+1),'ghost icon-only',{title:tr('orderDown'),disabled:s.index===stageItems(s.kind).length-1}),actions('trash','',()=>confirmDelete(p),'ghost icon-only error',{title:tr('remove'),'aria-label':tr('remove')}));}
}
function confirmDelete(path){
  openDialog(tr('remove'),tr('removeConfirm'),[],[actions(null,tr('cancel'),()=>el('modal').close()),actions('trash',tr('remove'),()=>{removeAt(path);S.selected=null;el('modal').close();render();},'solid')]);
}
function row(label,input){
  const id='f-'+Math.random().toString(36).slice(2,10);
  if(['INPUT','SELECT','TEXTAREA','BUTTON'].includes(input.tagName))input.id=id;
  return make('div',{class:'entry'},make('label',{htmlFor:id},tr(label)),input);
}
function field(p,label,opts={}){
  const v=valueAt(p), format=opts.format||'text';
  const txt=format==='json'&&v!==undefined?JSON.stringify(v):v??'';
  const attrs={class:opts.mono?'mono '+(opts.flat===false?'':'flat'):opts.flat===false?'':'flat',type:format==='number'?'number':'text',value:String(txt),placeholder:opts.placeholder||'',disabled:!!opts.disabled,'aria-label':tr(label)};
  const input=opts.multiline?make('textarea',{...attrs,type:undefined,rows:opts.rows||2}):make('input',attrs);
  if(opts.multiline) input.value=String(txt);
  const submit=()=>{
    try{
      const s=input.value;
      if(s===''){patch(p,undefined,opts.refresh===true);return;}
      const parsed=format==='json'?JSON.parse(s):format==='number'?Number(s):s;
      if(format==='number'&&!Number.isFinite(parsed))throw Error(tr('retryInvalid'));
      patch(p,parsed,opts.refresh===true);
    }catch(e){toast(tr('retryInvalid')+': '+e.message,true);}
  };
  input.addEventListener('change', submit);
  if(!opts.multiline)input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();input.blur();}});
  return row(label,input);
}
function selectInput(items,current,fn,aria){
  const select=make('select',{'aria-label':aria||tr('selected')});
  for(const [v,t] of items)select.append(make('option',{value:v},t));
  if(current!==undefined&&!items.some(([v])=>v===current))select.append(make('option',{value:current},String(current)));
  select.value=current??items[0]?.[0]??'';
  select.addEventListener('change',()=>fn(select.value));
  return select;
}
function selector(p,label,items,fallback=''){return row(label,selectInput(items,valueAt(p)??fallback,v=>patch(p,v||undefined),tr(label)));}
function switchField(p,label,defaultValue=false){return row(label,toggle(valueAt(p)??defaultValue,on=>patch(p,on),tr(label)));}
function componentValueEditor(p,label){
  const current=valueAt(p);
  const kind=Array.isArray(current)||obj(current)?'json':typeof current==='number'?'number':typeof current==='boolean'?'boolean':'text';
  const container=make('div',{class:'chipline'});
  const styled={type:'text',value:current===undefined?'':kind==='json'?json(current):String(current),'aria-label':tr(label)};
  const input=make('input',styled);
  const pick=selectInput(['text','number','boolean','json'].map(x=>[x,tr(x)]),kind,()=>{},tr('type'));
  const commit=()=>{
    try {
      const v=input.value,k=pick.value;
      const val=v===''?undefined:k==='text'?v:k==='number'?Number(v):k==='boolean'?(['true','false'].includes(v)?v==='true':(()=>{throw Error('true / false');})()):JSON.parse(v);
      if(k==='number'&&val!==undefined&&!Number.isFinite(val))throw Error(tr('number'));
      patch(p,val,false);
    } catch(e){toast(tr('retryInvalid')+': '+e.message,true);}
  };
  pick.addEventListener('change',()=>{input.placeholder=pick.value==='boolean'?'true / false':pick.value==='json'?'[] / {}':'';input.focus();});
  input.addEventListener('change',commit);
  container.append(pick,input);
  return row(label,container);
}
let links=[];
function card(k,ico,fields,extras=[],sub='', idExtra=''){
  const id='section-'+k+idExtra;links.push([id,tr(k)]);
  const box=make('details',{class:'card',id,open:!S.closed.has(id)});
  const caret=icon('chevron');caret.classList.add('down');
  const tail=make('span',{class:'summary-tail'},...extras,caret);
  extras.forEach(x=>x.addEventListener('click',e=>e.stopPropagation()));
  box.append(make('summary',{},icon(ico),make('strong',{},tr(k)),sub?make('span',{class:'muted small'},sub):null,tail),make('div',{class:'card-fields'},...fields));
  box.querySelector('summary').addEventListener('click',e=>{if(e.target.closest('button'))return;setTimeout(()=>box.open?S.closed.delete(id):S.closed.add(id),0);});
  return box;
}
function subcard(id,label,ico,content,remove){
  const box=make('details',{class:'subcard',open:S.openRows.has(id)});
  const tail=remove?actions('trash','',e=>{e.preventDefault();e.stopPropagation();remove();},'ghost icon-only muted right-end',{title:tr('remove'),'aria-label':tr('remove')+' '+label}):null;
  box.append(make('summary',{},icon(ico),label,tail),make('div',{class:'card-fields'},...content));
  box.querySelector('summary').addEventListener('click',e=>{if(!e.target.closest('button'))setTimeout(()=>box.open?S.openRows.add(id):S.openRows.delete(id),0);});
  return box;
}
function properties(p,extra=[]){return card('properties','settings',[field([...p,'name'],'name'),field([...p,'key'],'key',{mono:true}),field([...p,'description'],'description',{placeholder:'—'}),...extra]);}
function pythonParts(spec){
  if(typeof spec!=='string')return ['',''];
  const [m,...f]=spec.split(':');
  const path=m.endsWith('.py')||m.includes('/')?m:m.replaceAll('.','/')+'.py';
  return [path,f.join(':')||path.split('/').at(-1).replace(/\.py$/,'')];
}
function pythonSetter(p,path,symbol){
  const name=path.replace(/\.py$/,'').replaceAll('/','.');
  patch([...p,'python'],path?name+(symbol?':'+symbol:''):undefined);
}
function pairSelectors(p,o,isPlug){
  const [path,symbol]=pythonParts(o.python);
  const symbols=S.current?.symbols||{};
  const files=[...new Set([...(S.current?.files||[]).filter(f=>f.endsWith('.py')),...Object.keys(symbols)])].sort();
  const defs=symbols[path]?.[isPlug?'classes':'functions']||[];
  const filePick=selectInput([['',tr('selectFile')],...files.map(x=>[x,x])],path,v=>pythonSetter(p,v,(symbols[v]?.[isPlug?'classes':'functions']||[])[0]?.name||''),tr('file'));
  filePick.classList.add('mono');
  const functionPick=selectInput([['',tr('noSymbol')],...defs.map(x=>[x.name,x.name])],symbol,v=>pythonSetter(p,path,v),tr(isPlug?'class':'function'));
  if(!defs.length&&path){
    const i=make('input',{value:symbol,'aria-label':tr(isPlug?'class':'function'),placeholder:tr('noSymbol')});i.onchange=()=>pythonSetter(p,path,i.value.trim());
    return [[row('file',filePick),row(isPlug?'class':'function',i)],defs,path,symbol];
  }
  return [[row('file',filePick),row(isPlug?'class':'function',functionPick)],defs,path,symbol];
}
function copyLocation(path,symbol){return actions('copy',tr('copy'),async e=>{e.preventDefault();try{await navigator.clipboard.writeText(path+(symbol?':'+symbol:''));toast(tr('copied'));}catch(_){toast(path+(symbol?':'+symbol:''));}},'');}
function editMap(p, existing, expected=[],addLabel='addKey',infer=false){
  const data=obj(existing)?existing:{};
  const keys=[...new Set([...expected.map(x=>x.name),...Object.keys(data)])];
  const rows=keys.map(k=>{
    const base=expected.find(x=>x.name===k);
    const typ=base?.type?.replace(/^['"]|['"]$/g,'');
    if(!Object.hasOwn(data,k)&&infer&&base?.default!=null){
      const raw=String(base.default);
      const seed=typ==='bool'||['True','False'].includes(raw)?raw==='True':(['float','int'].includes(typ)||/^[+-]?\d+(?:\.\d+)?$/.test(raw))&&Number.isFinite(Number(raw))?Number(raw):'';
      const pair=make('div',{class:'chipline'},make('code',{class:'muted small'},raw),actions('plus',tr('set'),()=>patch([...p,k],seed),'ghost'));
      return row(k,pair);
    }
    if(!Object.hasOwn(data,k)&&infer&&typ==='bool')return switchField([...p,k],k,false);
    if(!Object.hasOwn(data,k)&&infer&&['float','int'].includes(typ))return field([...p,k],k,{format:'number',placeholder:tr('value')});
    if(!Object.hasOwn(data,k))return field([...p,k],k,{placeholder:tr('value')});
    return componentValueEditor([...p,k],k);
  });
  rows.push(actions('plus',tr(addLabel),()=>keyDialog(key=>patch([...p,key],''),keys),'ghost small'));
  return rows;
}
function runtimeCard(p,o,isPlug=false,extraActions=[]){
  const [picks,defs,path,symbol]=pairSelectors(p,o,isPlug);
  const mode=o.executable!==undefined?'exec':o.python?'python':'none';
  const choices=isPlug?[]:[row('runtime',selectInput([['python','Python'],['exec',tr('exec')],['none',tr('none')]],mode,m=>{
    record(()=>{const n=valueAt(p);delete n.python;delete n.executable;if(m==='python')n.python='phases.main';if(m==='exec')n.executable={command:''};});render();
  },tr('runtime')))];
  const exe=p.concat('executable');
  const body=(isPlug||mode==='python')?picks:mode==='exec'?(typeof o.executable==='string'?[field(exe,'cmd')]:[field([...exe,'command'],'cmd',{mono:true}),field([...exe,'args'],'argList',{format:'json',mono:true})]):[];
  return [card(isPlug?'python':'runtime','runtime',[...choices,...body],[...extraActions,...(path?[copyLocation(path,symbol)]:[])],!isPlug&&mode==='python'?'Python':''),defs.find(x=>x.name===symbol)];
}
function keyDialog(callback,used=[]){
  const i=make('input',{'aria-label':tr('key'),placeholder:tr('key'),autofocus:''});
  openDialog(tr('addKey'),tr('enterKey'),[i],[actions(null,tr('cancel'),()=>el('modal').close()),actions('plus',tr('add'),()=>{
    const k=i.value.trim();
    if(!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)||used.includes(k)){toast(tr('enterKey'),true);return;}
    el('modal').close();callback(k);
  },'solid')]);i.focus();
}
function putArray(p,entry){patch(p,[...((valueAt(p)||[])),entry]);}
function validatorRows(p,list=[]){
 const operators=['==','!=','>','>=','<','<=','in','not in','matches'];
 return [...list.map((v,i)=>make('div',{class:'validator'},selectInput(operators.map(x=>[x,x]),v?.operator,next=>patch([...p,i,'operator'],next),tr('validator')),componentValueEditor([...p,i,'expected_value'],'expected').lastChild,actions('trash','',()=>{removeAt([...p,i]);render();},'ghost icon-only muted',{'aria-label':tr('remove')+' '+tr('validator')}))),
 actions('plus',tr('addValidator'),()=>openValidator(p),'ghost small')];
}
function openValidator(p){
 const op=selectInput(['==','!=','>','>=','<','<=','in','not in','matches'].map(x=>[x,x]),'==',()=>{},tr('validator'));
 const value=make('input',{'aria-label':tr('expected'),placeholder:tr('expected')});
 const kind=selectInput(['number','text','boolean','json'].map(x=>[x,tr(x)]),'number',()=>{},tr('type'));
 openDialog(tr('addValidator'),'', [row('validator',op),row('type',kind),row('expected',value)],[actions(null,tr('cancel'),()=>el('modal').close()),actions('plus',tr('add'),()=>{
  try{
   if(value.value.trim()==='')throw Error(tr('expected'));
   const raw=value.value,typ=kind.value;
   let v=typ==='text'?raw:typ==='number'?Number(raw):typ==='json'?JSON.parse(raw):raw==='true'?true:raw==='false'?false:null;
   if(v===null||(typ==='number'&&!Number.isFinite(v)))throw Error(tr('retryInvalid'));
   if(['in','not in'].includes(op.value)&&(!Array.isArray(v)||!v.length))throw Error(tr('json')+' []');
   putArray(p,{operator:op.value,expected_value:v});el('modal').close();
  }catch(error){toast(error.message,true);}
 },'solid')]);value.focus();
}
function structuredMeasurement(p,m){
 const chart=make('div',{class:'card-fields'},
    make('strong',{},tr('aggregations')),
    ...((m.aggregations||[]).map((item,i)=>subcard(json([...p,'aggregations',i]),item.name||tr('aggregation'),'rule',[field([...p,'aggregations',i,'name'],'name'),field([...p,'aggregations',i,'unit'],'unitName'),...validatorRows([...p,'aggregations',i,'validators'],item.validators||[])],()=>{removeAt([...p,'aggregations',i]);render();}))),
    actions('plus',tr('aggregation'),()=>namedDialog('aggregation',name=>putArray([...p,'aggregations'],{name})),'ghost small'),
    make('strong',{},tr('chart')),field([...p,'title'],'name'),
    m.x_axis?subcard(json([...p,'x_axis']),'X '+tr('axis'),'branch',[field([...p,'x_axis','name'],'name'),field([...p,'x_axis','unit'],'unitName'),...validatorRows([...p,'x_axis','validators'],m.x_axis.validators||[])],()=>patch([...p,'x_axis'],undefined)):actions('plus',tr('addX'),()=>namedDialog('axis',name=>patch([...p,'x_axis'],{name})),'ghost small'),
    ...((m.y_axis||[]).map((item,i)=>subcard(json([...p,'y_axis',i]),item.name||tr('axis'),'branch',[field([...p,'y_axis',i,'name'],'name'),field([...p,'y_axis',i,'unit'],'unitName'),...validatorRows([...p,'y_axis',i,'validators'],item.validators||[])],()=>{removeAt([...p,'y_axis',i]);render();}))),
    actions('plus',tr('addY'),()=>namedDialog('axis',name=>putArray([...p,'y_axis'],{name})),'ghost small'));
 return [field([...p,'name'],'name'),field([...p,'key'],'key',{mono:true}),field([...p,'unit'],'unitName'),field([...p,'description'],'description'),make('strong',{class:'small'},tr('validators')),...validatorRows([...p,'validators'],m.validators||[]),chart];
}
function namedDialog(k,done,prefill=''){
 const i=make('input',{'aria-label':tr('name'),placeholder:tr('name'),value:prefill});
 const submit=()=>{const name=i.value.trim();if(!name){i.focus();return;}el('modal').close();done(name);};
 i.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();submit();}});
 openDialog(tr('add')+' '+tr(k),'',[i],[actions(null,tr('cancel'),()=>el('modal').close()),actions('plus',tr('add'),submit,'solid')]);i.focus();
}
function measurements(p,items=[]){
 items=items||[];
 const add=actions('plus',tr('add'),()=>namedDialog('measurements',name=>{const path=[...p,'measurements'];S.openRows.add(json([...path,items.length]));putArray(path,{name});}),'ghost small');
 return card('measurements','rule',items.length?items.map((m,i)=>{
  const path=[...p,'measurements',i];
  return subcard(json(path),[m.name||m.key||tr('measurements'),m.unit].filter(Boolean).join('  '),'rule',structuredMeasurement(path,m),()=>{removeAt(path);render();});
 }):[make('p',{class:'muted'},tr('noMeasurements'))],[add]);
}
function uiCard(p,ui={}){
 ui=ui||{};
 const path=[...p,'ui'];
 const fields=[switchField([...path,'requires_input'],'wait'),field([...path,'panel'],'panel',{mono:true})];
 const kinds=['text_input','number_input','textarea','switch','radio','select','multiselect','checklist','slider','text','image','progress'];
 for(const [i,c] of (ui.components||[]).entries()){
  const cp=[...path,'components',i];
  fields.push(subcard(json(cp),c.label||c.key||c.type,'screen',[
   selector([...cp,'type'],'type',kinds.map(k=>[k,k])),field([...cp,'key'],'key'),field([...cp,'label'],'label'),field([...cp,'description'],'description'),field([...cp,'placeholder'],'placeholder'),switchField([...cp,'required'],'required'),field([...cp,'bind'],'bind'),componentValueEditor([...cp,'default_value'],'default'),field([...cp,'options'],'options',{format:'json'}),...['min','max','step'].map((k,i)=>field([...cp,k],['minimum','maximum','step'][i],{format:'number'}))
  ],()=>{removeAt(cp);render();}));
 }
 if(!(ui.components||[]).length)fields.push(make('p',{class:'muted'},tr('noUi')));
 return card('operator','screen',fields,[actions('plus',tr('add'),()=>namedDialog('components',label=>{
  const cp=[...path,'components'];S.openRows.add(json([...cp,(ui.components||[]).length]));putArray(cp,{type:'text_input',label});
 }),'ghost small')]);
}
function flowCard(s,o,p){
 const all=STAGES.flatMap(stage=>stageItems(stage)).map(x=>x.key||x.name?.toLowerCase().replace(/\W+/g,'_')).filter(Boolean);
 const deps=Array.isArray(o.depends_on)?o.depends_on:o.depends_on?[o.depends_on]:[];
 const chips=make('div',{class:'chipline'},...deps.map(k=>make('span',{class:'pill'},k,actions(null,'×',()=>patch([...p,'depends_on'],deps.filter(x=>x!==k)),'ghost',{'aria-label':tr('remove')+' '+k}))));
 chips.append(selectInput([['','+ '+tr('add')],...all.filter(x=>x!==o.key&&!deps.includes(x)).map(x=>[x,x])],'',key=>{if(key)patch([...p,'depends_on'],[...deps,key]);},tr('deps')));
 const rows=[row('deps',chips)];
 if(s.kind!=='main')rows.push(selector([...p,'scope'],'scope',[['','—'],['slot',tr('slot')],['execution',tr('execution')]]));
 if(!o.uses)rows.push(field([...p,'timeout'],'timeout',{placeholder:tr('noTimeout')}),field([...p,'retry','limit'],'retry',{format:'number',placeholder:'0'}),field([...p,'retry','delay'],'retryDelay',{placeholder:'0s'}),field([...p,'then'],'actions',{format:'json',mono:true}));
 return card('control','branch',rows);
}
function renderPhase(s,o,p){
 const argsKey=json([...p,'with']);
 const showArgs=actions('settings',tr('args'),e=>{e.preventDefault();S.openRows.add(argsKey);render();el('section-args')?.scrollIntoView({block:'nearest'});},'ghost small');
 const [rt,def]=runtimeCard(p,o,false,o.python?[showArgs]:[]);
 const reserved=new Set(['measurements','log','ui','unit','attach','run','phase','config','inputs','secrets','parameters','previous','self',...stageItems('plugs').map(x=>x.key),...STAGES.flatMap(stage=>stageItems(stage).map(x=>x.key))]);
 const params=(def?.parameters||[]).filter(param=>!reserved.has(param.name)&&!String(param.name).startsWith('*'));
 return [properties(p),rt,
 ...(o.python&&(params.length||Object.keys(o.with||{}).length||S.openRows.has(argsKey))?[card('args','settings',[make('p',{class:'muted small'},tr('parametersHelp')),...editMap([...p,'with'],o.with,params,'addArgument',true)])]:[]),
 flowCard(s,o,p),uiCard(p,o.ui),measurements(p,o.measurements),
 card('env','settings',editMap([...p,'env'],o.env))];
}
function renderCall(s,o,p){
 const files=(S.current.files||[]).filter(x=>/\.ya?ml$/i.test(x)&&x!==S.current.filename);
 return [properties(p,[selector([...p,'uses'],'path',[['',tr('selected')],...files.map(x=>[x,x])])]),flowCard(s,o,p),card('args','settings',editMap([...p,'with'],o.with,[],'addArgument'))];
}
function renderPlug(o,p){
 const [rt,def]=runtimeCard(p,o,true);
 return [properties(p,[selector([...p,'scope'],'scope',[['',tr('slot')],...['slot','execution','station'].map(x=>[x,tr(x)])])]),rt,
 card('cfg','settings',editMap([...p,o.config!==undefined?'config':'with'],o.with||o.config,(def?.parameters||[]).filter(param=>param.name!=='self'),'addKey',true),[],def?def.name+'.__init__':'')];
}
function renderUnit(){
 const u=stateDoc().unit||{};
 return [card('auto','identity',[switchField(['unit','auto_identify'],'auto')]),...ident.map(k=>{
  const p=k==='operated_by'?[k]:['unit',k];
  return card(labels[k],'identity',[field([...p,'default_value'],'default'),switchField([...p,'locked'],'locked'),field([...p,'placeholder'],'placeholder'),field([...p,'description'],'description'),field([...p,'prefix'],'prefix'),field([...p,'suffix'],'suffix'),field([...p,'min_length'],'minLength',{format:'number'}),field([...p,'max_length'],'maxLength',{format:'number'}),field([...p,'pattern'],'pattern',{mono:true}),field([...p,'pattern_message'],'patternMessage')],[],['serial_number','part_number'].includes(k)?tr('required'):tr('note'));
 }),card('subunits','identity',[field(['unit','sub_units'],'subunits',{format:'json',mono:true,multiline:true})])];
}
function renderProject(){
 return [card('properties','settings',[field(['name'],'name'),field(['version'],'version'),field(['description'],'description',{multiline:true})]),
 card('execution','phase',[field(['execution','workers'],'workers',{format:'number'}),field(['execution','strategy'],'strategy'),field(['execution','slots'],'slots',{format:'json'}),field(['execution','on_first_failure'],'failure')]),
 card('operator','screen',[field(['ui','panel'],'panel')]),card('env','settings',editMap(['env'],stateDoc().env))];
}
function renderCards(){
 const main=el('inspector'),side=el('outline'),sel=selectedItem();links=[];
 if(!sel){main.replaceChildren(make('p',{class:'plain-message'},S.current?tr('choose'):tr('loading')));side.replaceChildren();return;}
 const [s,o,p]=sel;
 main.replaceChildren(...(s.kind==='project'?renderProject():s.kind==='unit'?renderUnit():s.kind==='plugs'?renderPlug(o,p):o.uses?renderCall(s,o,p):renderPhase(s,o,p)));
 const labels=new Map(links);
 side.replaceChildren(make('p',{},tr('onPage')),make('nav',{class:'outline-list'},...[...main.querySelectorAll('.card')].map(node=>actions(null,labels.get(node.id),()=>node.scrollIntoView({behavior:'smooth',block:'start'})))));
}
function render(){const scroll=el('content-scroll').scrollTop;renderToolbar();renderNav();renderSelection();renderCards();el('content-scroll').scrollTop=scroll;}
function openDialog(title,subtitle,content,actionsList,wide=false){
 const d=el('modal');if(d.open)d.close();d.dataset.wide=String(wide);
 d.replaceChildren(make('h2',{},title),subtitle?make('p',{},subtitle):null,make('div',{class:'dialog-content'},...content),make('div',{class:'dialog-actions'},...actionsList));
 d.showModal();
}
function createDialog(stage){
 const isPlug=stage==='plugs', mode={value:'phase'};
 const kind=make('div',{class:'chipline'});
 const label=make('input',{placeholder:isPlug?tr('newPlug'):tr('placeholderPhase'),'aria-label':tr('name')});
 const file=selectInput([['',tr('selected')],...(S.current?.files||[]).filter(p=>p!==S.current.filename&&/\.ya?ml$/i.test(p)).map(p=>[p,p])],'',()=>{},tr('path'));
 file.hidden=true;
 function tab(m){mode.value=m;file.hidden=m!=='sequence';label.placeholder=m==='sequence'?tr('name'):tr('placeholderPhase');[...kind.children].forEach((b,i)=>b.classList.toggle('active',i===(m==='phase'?0:1)));}
 if(!isPlug){kind.append(actions('phase',tr('phase'),()=>tab('phase'),'ghost active'),actions('branch',tr('sequence'),()=>tab('sequence'),'ghost'));}
 const submit=()=>{
  const name=label.value.trim();let item;
  if(mode.value==='sequence'){if(!file.value){file.focus();return;}item={uses:file.value,...(name?{name}:{})};}
  else {if(!name){label.focus();return;}item={name};if(isPlug){const known=Object.entries(S.current.symbols||{}).find(([,value])=>value.classes?.length);if(known)item.python=known[0].replace(/\.py$/,'').replaceAll('/','.')+':'+known[1].classes[0].name;}}
  record(()=>{let arr=stateDoc()[stage];if(!Array.isArray(arr))arr=stateDoc()[stage]=[];arr.push(item);S.selected={kind:stage,index:arr.length-1};});
  el('modal').close();el('content-scroll').scrollTop=0;render();
 };
 label.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();submit();}};
 openDialog(tr(isPlug?'newPlug':'addPhase')+(isPlug?'':' '+tr(stage)),isPlug?'':tr('addHelp'),[kind,label,file,make('p',{class:'small'},tr('keyHint')+' '+tr('inspectHint'))],[actions(null,tr('cancel'),()=>el('modal').close()),actions('plus',tr('add'),submit,'solid')]);label.focus();
}
async function api(path,data){
 const r=await fetch(path,data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
 let resp;try{resp=await r.json();}catch{throw Error(r.statusText||r.status);}
 if(!r.ok||resp?.error)throw Error(typeof resp?.error==='string'?resp.error:JSON.stringify(resp.error||resp));
 return resp;
}
function setState(data,initial=false){
 if(!data||!obj(data.document))throw Error('Procedure response is missing a document');
 S.current=data;S.view=json(data.document);S.dirty=false;S.valid=true;S.error='';if(initial){S.undo=[];S.redo=[];S.selected=null;}render();
}
async function load(initial=true){try{setState(await api('/api/procedure'),initial);}catch(e){S.error=e.message;renderToolbar();toast(S.error,true);}}
async function validate(show=true){
 if(!S.current||S.busy)return false;
 try{await api('/api/validate',{document:stateDoc(),revision:S.current.revision});S.valid=true;S.error='';renderToolbar();if(show)toast(tr('valid'));return true;}
 catch(e){S.valid=false;S.error=e.message;renderToolbar();if(show)displayIssues();return false;}
}
async function save(show=true){
 if(!S.current||S.busy)return false;
 if(!S.dirty)return true;
 S.busy=true;renderToolbar();
 try{
  const snapshot=json(stateDoc()),resp=await api('/api/procedure',{document:stateDoc(),revision:S.current.revision});
  if(json(stateDoc())!==snapshot){
   const newer=stateDoc();setState(resp);S.current.document=newer;changed();render();
  }else setState(resp);
  if(show)toast(tr('saved'));return true;
 }catch(e){S.valid=false;S.error=e.message;renderToolbar();displayIssues();return false;}
 finally{S.busy=false;renderToolbar();}
}
function displayIssues(){if(!S.error)return;openDialog(tr('issues'),'', [make('pre',{class:'long-error'},S.error)],[actions(null,tr('close'),()=>el('modal').close())],true);}
function filesDialog(){
 const menu=make('div',{class:'file-menu'},
 actions('undo',tr('undo'),()=>{el('modal').close();travel(true);},'ghost',{disabled:!S.undo.length}),
 actions('undo',tr('redo'),()=>{el('modal').close();travel(false);},'ghost',{disabled:!S.redo.length}),
 actions('yaml',tr('yaml'),rawDialog,'ghost',{disabled:!S.current}),
 actions('file',tr('reload'),()=>{if(dirtyExit()){el('modal').close();load().then(()=>toast(tr('reloaded')));}},'ghost'),
 actions('check',tr('validate'),()=>{el('modal').close();validate();},'ghost',{disabled:!S.current}),
 make('div',{class:'file-list'},...((S.current?.files||[]).slice(0,80).map(n=>make('code',{class:'muted small'},n)))));
 openDialog(tr('files'),S.current?.filename||'', [menu],[actions(null,tr('close'),()=>el('modal').close())]);
}
function rawDialog(){
 if(!dirtyExit())return;
 const yaml=make('textarea',{class:'yaml','aria-label':tr('yaml')},S.current.yaml||'');yaml.value=S.current.yaml||'';
 openDialog(tr('editRaw'),S.current.filename,[yaml],[actions(null,tr('cancel'),()=>el('modal').close()),actions('disk',tr('save'),async()=>{
  try{const before=clone(stateDoc()),result=await api('/api/yaml',{yaml:yaml.value,revision:S.current.revision});S.undo.push({document:before,selected:S.selected});S.redo=[];el('modal').close();setState(result);toast(tr('saved'));}catch(e){toast(e.message,true);}
 },'solid')],true);
}
async function previewPhase(p){
 if(!S.current||S.busy)return;
 document.activeElement?.blur();
 const phase=valueAt(p);
 if(!phase||p[0]!=='main'||phase.uses||phase.enabled===false||phase.result==='skip')return;
 if(S.dirty){toast(tr('previewDirty'),true);return;}
 const selector=phase.key?{phase_key:phase.key}:{phase_name:phase.name};
 const revision=S.current.revision;
 let scope;
 try{scope=await api('/api/phase-preview',{...selector,revision});}
 catch(error){toast(error.message,true);return;}
 const stageSections=STAGES.map(stage=>{
  const entries=scope[stage]||[];
  return make('section',{class:'preview-stage'},make('strong',{},tr(stage)),
   entries.length?make('ul',{},...entries.map(item=>make('li',{},
    item.name+(item.key!==item.name?' ('+item.key+')':''),
    item.target?make('strong',{class:'pill'},tr('previewTarget')):null,
    item.enabled===false?make('span',{class:'pill muted'},tr('previewDisabled')):null
   ))):make('p',{class:'muted'},tr('previewEmpty')));
 });
 const confirm=actions('play',tr('previewStart'),async()=>{
    confirm.disabled=true;
    try{await api('/api/run',{phase_key:scope.phase_key,revision,scope});el('modal').close();openConsole();}
    catch(error){toast(error.message,true);confirm.disabled=false;}
 },'solid');
 openDialog(tr('previewTitle'),tr('previewWarning'),stageSections,[actions(null,tr('cancel'),()=>el('modal').close()),confirm],true);
}
function openPlugDebugger(p){
 document.activeElement?.blur();
 const plug=valueAt(p);
 if(S.dirty){toast(tr('previewDirty'),true);return;}
 if(!plug?.key){toast(tr('plugKeyRequired'),true);return;}
 if(debugVisible)return;
 runVisible=false;debugVisible=true;debugLoaded=false;
 debugFrame().src='/debugger/?studio=1&plug='+encodeURIComponent(plug.key);
 updatePanels();
}
function runDialog(){
 if(!S.current)return;
 openDialog(tr('localRun'),stateDoc().name||S.current.filename,[],[
 actions(null,tr('cancel'),()=>el('modal').close()),
 actions('play',tr('openRunner'),async()=>{
  el('modal').close();
  if(S.dirty&&!await save(false))return;
  if(S.dirty)return;
  S.busy=true;renderToolbar();
  try{await api('/api/run',{});openConsole();}
  catch(e){toast(e.message,true);}
  finally{S.busy=false;renderToolbar();}
 },'solid')]);
}
el('language').onchange=()=>{const next=el('language').value;if(document.activeElement!==el('language'))document.activeElement?.blur();S.language=next;localStorage.setItem('local-studio-language',S.language);render();};
window.addEventListener('keydown',e=>{
 if(!(e.ctrlKey||e.metaKey))return;
 const k=e.key.toLowerCase();
 if(k==='s'){e.preventDefault();document.activeElement?.blur();save();}
 if(k==='z'&&!['INPUT','TEXTAREA'].includes(document.activeElement?.tagName)){e.preventDefault();travel(!e.shiftKey);}
 if(k==='y'&&!['INPUT','TEXTAREA'].includes(document.activeElement?.tagName)){e.preventDefault();travel(false);}
});
window.addEventListener('beforeunload',e=>{if(S.dirty){e.preventDefault();e.returnValue='';}});
render();load();
