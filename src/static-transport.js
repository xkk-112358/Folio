export const STATIC_MODE=globalThis.window?.FOLIO_STATIC===true;
export const STATIC_UNAVAILABLE='纯前端版暂不提供此操作；AI、OCR、翻译生成和后端服务均已禁用。';
let loading,state,storageKey;
const clone=value=>structuredClone(value);
const pick=(value,keys)=>Object.fromEntries(keys.filter(k=>Object.hasOwn(value,k)).map(k=>[k,value[k]]));
async function snapshot(){
 if(!loading)loading=fetch(new URL('./static-library.json',document.baseURI)).then(async r=>{if(!r.ok)throw Error('无法读取真实文献快照');const data=await r.json();storageKey='folio-static-local-v1:'+data.revision;state=data;try{const saved=JSON.parse(localStorage.getItem(storageKey));if(saved){const ids=new Set(data.library.documents.map(d=>d.id));state.library.notes=saved.notes.filter(n=>ids.has(n.documentId));state.library.matrix=saved.matrix;state.library.matrixFields=saved.matrixFields;for(const d of state.library.documents)Object.assign(d,saved.documents?.[d.id]||{});}}catch{/* Read-only snapshot remains available when storage is inaccessible. */}return state;}).catch(e=>{loading=null;throw e});
 return loading;
}
function persist(next){
 const library=next.library;
 const saved={notes:library.notes,matrix:library.matrix,matrixFields:library.matrixFields,documents:Object.fromEntries(library.documents.map(d=>[d.id,pick(d,['status','favorite','tags'])]))};
 try{localStorage.setItem(storageKey,JSON.stringify(saved))}catch{throw Error('浏览器本地存储不可用或已满，修改未保存。')}
 state.library=library;
}
export function documentFileUrl(id){
 if(!STATIC_MODE)return '/api/files/'+encodeURIComponent(id);
 const doc=state?.library.documents.find(d=>d.id===id);
 if(!doc)throw Error('找不到已打包的原文');
 return new URL(doc.staticUrl,document.baseURI).href;
}
export async function staticApi(path,options={}){
 options.signal?.throwIfAborted();
 const url=new URL(path,'https://folio.invalid');
 const route=url.pathname.replace(/^\/api/,'');
 const method=(options.method||'GET').toUpperCase();
 // Reject generation before even loading a snapshot. No backend requests are sent.
 if(/^\/(ai|settings|import|chat-sessions|trash)(\/|$)/.test(route))throw Error(STATIC_UNAVAILABLE);
 const data=await snapshot();options.signal?.throwIfAborted();
 if(method==='GET'){
  if(route==='/library')return clone(data.library);
  const match=route.match(/^\/documents\/([^/]+)\/([^/]+)$/);
  const id=match&&decodeURIComponent(match[1]),resource=data.resources[id];
  if(!resource)throw Error('此内容未打包，暂不可用。');
  const kind=match[2],provider=url.searchParams.get('provider')||'model';
  if(kind==='structure-sources')return {mineru:resource.structure?.source==='mineru',mineruStatus:resource.structure?'complete':'failed'};
  if(kind==='structure'){if(!resource.structure)throw Error('尚无已提取文本，暂不可用。');return clone(resource.structure)}
  if(kind==='graph')return {graph:clone(resource.graph)};
  if(kind==='translations')return {blocks:clone(resource.translations[provider]||{})};
  if(kind==='translation-edits')return clone(resource.translationEdits[provider]||{});
  if(['texts','crops','formulas'].includes(kind))return clone(resource[kind]);
  throw Error(STATIC_UNAVAILABLE);
 }
 const body=typeof options.body==='string'?JSON.parse(options.body):{};
 const next={library:clone(state.library)};
 let result={ok:true};
 if(route==='/notes'&&method==='POST'){
  if(!next.library.documents.some(d=>d.id===body.documentId))throw Error('文献不存在');
  result={...pick(body,['documentId','page','quote','text','color','kind','category','globalHighlight','occurrence']),id:crypto.randomUUID(),createdAt:new Date().toISOString()};next.library.notes.push(result);
 }else if(route.startsWith('/notes/')&&['PATCH','DELETE'].includes(method)){
  const id=decodeURIComponent(route.slice(7)),note=next.library.notes.find(n=>n.id===id);if(!note)throw Error('笔记不存在');
  if(method==='DELETE')next.library.notes=next.library.notes.filter(n=>n.id!==id);else Object.assign(note,pick(body,['text','quote','color','kind','category','globalHighlight','occurrence']));
 }else if(route==='/matrix'&&method==='PUT'){
  next.library.matrixFields=body.matrixFields;const ids=new Set(next.library.documents.map(d=>d.id));next.library.matrix=Object.fromEntries(Object.entries(body.matrix).filter(([id])=>ids.has(id)));
 }else if(/^\/documents\/[^/]+$/.test(route)&&method==='PATCH'){
  const doc=next.library.documents.find(d=>d.id===decodeURIComponent(route.split('/')[2]));if(!doc)throw Error('文献不存在');Object.assign(doc,pick(body,['status','favorite','tags']));
 }else throw Error(STATIC_UNAVAILABLE);
 persist(next);return clone(result);
}
// Explicit per-call transport; never replaces window.fetch.
export async function appFetch(input,options){
 if(!STATIC_MODE)return fetch(input,options);
 try{return new Response(JSON.stringify(await staticApi(String(input),options)),{status:200,headers:{'Content-Type':'application/json'}})}catch(e){if(e.name==='AbortError')throw e;return new Response(JSON.stringify({error:e.message}),{status:403,headers:{'Content-Type':'application/json'}})}
}
