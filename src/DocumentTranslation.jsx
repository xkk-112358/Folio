import React, {useEffect,useMemo,useRef,useState} from 'react';
import {getTranslationJob,responseData} from './translation-jobs.js';

import {appFetch as fetch,STATIC_MODE} from './static-transport.js';
const TYPES=new Set(['title','heading','paragraph','caption','reference','footnote']);
const EMPTY=Object.freeze({});
export const isTranslationBlock=block=>TYPES.has(block?.type);

export function useDocumentTranslation({documentId,paper,texts,textsReady,enabled,settingsKey}){
 const [provider,setProvider]=useState(()=>{
  try{return STATIC_MODE||localStorage.getItem('folio-translation-provider')==='model'?'model':'libretranslate'}catch{return 'libretranslate'}
 }),[reload,setReload]=useState(0),[edits,setEdits]=useState({}),[editsStatus,setEditsStatus]=useState('loading');
 useEffect(()=>{if(enabled)try{localStorage.setItem('folio-translation-provider',provider)}catch{}},[provider,enabled]);
 const candidates=useMemo(()=>{
  if(!paper||!textsReady)return [];
  const blocks=new Map();
  for(const block of [...paper.blocks,...(paper.references||[]).map(b=>({...b,type:'reference'})),...(paper.footnotes||[]).map(b=>({...b,type:'footnote'}))]){
   const text=Object.hasOwn(texts,block.id)?texts[block.id]:block.text;
   if(block.id&&isTranslationBlock(block)&&typeof text==='string'&&text.trim())blocks.set(block.id,{...block,text});
  }
  return [...blocks.values()];
 },[paper,texts,textsReady]);
 const scope=useMemo(()=>({documentId,source:paper?.source||'local',provider,settingsKey,enabled,candidates}),[documentId,paper?.source,provider,settingsKey,enabled,candidates,reload]);
 const [state,setState]=useState({scope:null,blocks:EMPTY,status:'loading',error:''});
 const session=useRef(null);
 useEffect(()=>{
  const current={scope,controller:new AbortController(),job:null};
  session.current=current;
  const valid=()=>session.current===current&&!current.controller.signal.aborted;
  setEdits({});setEditsStatus(enabled&&paper&&textsReady?'loading':'ready');
  setState({scope,blocks:EMPTY,status:'loading',error:''});
  let unsubscribe=()=>{};
  if(enabled&&paper&&textsReady){
   const job=getTranslationJob(scope);
   current.job=job;
   let editsReady=false,editsError='';
   const update=()=>{
    if(!valid())return;
    const snapshot=job.state;
    // An edit-read failure must not hide or stop an already running job.
    setState({scope,...snapshot,...(editsError?{error:editsError,status:job.running?'running':'cache-error'}:!editsReady&&!job.running?{status:'loading'}:{})});
   };
   unsubscribe=job.subscribe(update);
   update();
   job.load(true);
   fetch(`/api/documents/${encodeURIComponent(documentId)}/translation-edits?source=${encodeURIComponent(scope.source)}&provider=${provider}`,{signal:current.controller.signal}).then(responseData).then(saved=>{
    if(!valid())return;
    if(!saved||Array.isArray(saved)||typeof saved!=='object'||Object.values(saved).some(value=>typeof value!=='string'))throw Error('译文编辑数据无效');
    editsReady=true;setEdits(saved);setEditsStatus('ready');update();
   }).catch(error=>{if(valid()){editsError=error.message;setEditsStatus('error');update()}});
  }
  // The controller belongs only to the manual-edit read, never to the job.
  return()=>{unsubscribe();current.controller.abort();if(session.current===current)session.current=null};
 },[scope,paper,textsReady]);
 const visible=state.scope===scope?state:{blocks:EMPTY,status:'loading',error:''};
 function start(force=false){
  const current=session.current;
  if(!enabled||current?.scope!==scope||editsStatus!=='ready')return;
  return current.job?.start(force===true);
 }
 function stop(){const current=session.current;if(current?.scope===scope)current.job?.stop()}
 function retryCache(){
  // Refresh scope through a separate generation, without mutating the selected engine.
  setReload(value=>value+1);
 }
 async function saveEdit(blockId,text){const current=session.current;if(!enabled||current?.scope!==scope||editsStatus!=='ready'||!candidates.some(block=>block.id===blockId))throw Error('译文尚未就绪，无法保存');const response=await fetch(`/api/documents/${encodeURIComponent(documentId)}/translation-edits?source=${encodeURIComponent(scope.source)}&provider=${provider}`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({blockId,text})});const data=await responseData(response);if(session.current!==current)return;setEdits(previous=>{const next={...previous};if(text===null)delete next[blockId];else next[blockId]=text;return next});return data}
 const activeEdits=state.scope===scope?edits:EMPTY;
 const mergedBlocks=useMemo(()=>({...visible.blocks,...Object.fromEntries(Object.entries(activeEdits).map(([id,text])=>[id,{...(visible.blocks[id]||{}),text,runs:undefined}]))}),[visible.blocks,activeEdits]);
 return {...visible,blocks:mergedBlocks,scope,provider,setProvider,start,stop,retryCache,saveEdit,edits:state.scope===scope?edits:EMPTY,editsReady:state.scope===scope&&editsStatus==='ready',total:candidates.length,done:visible.force?visible.runDone:candidates.filter(b=>Object.hasOwn(visible.blocks,b.id)).length,ready:enabled&&textsReady&&!!paper};
}

export default function DocumentTranslation({translation,open}){
 const {scope,provider,setProvider,status,error,total,done,start,stop,retryCache,ready,force}=translation;
 const running=status==='running',loading=status==='loading';
 const complete=ready&&!loading&&total>0&&done===total&&!running;

 const resumeForce=force&&(status==='error'||status==='stopped');
 const unavailable=STATIC_MODE||!ready||loading||running||!total||status==='cache-error';
 const statusText=!ready?'等待文献与文本加载':loading?'正在读取翻译缓存…':`${done} / ${total} 块${force?'已重新翻译':'已翻译'}${running?' · 翻译中':status==='stopped'?' · 已停止':status==='error'?' · 翻译失败':complete?' · 已完成':''}`;
 if(!open)return null;
 if(STATIC_MODE)return <section className="document-translation" aria-label="文献翻译"><strong>已有译文 · 本地快照</strong><p role="status">{statusText}。缺失译文暂不可用，对应段落保留原文并标记；不发送翻译请求。</p><label>缓存来源 <select aria-label="翻译引擎" value={provider} onChange={e=>setProvider(e.target.value)}><option value="model">模型译文缓存</option><option value="libretranslate">LibreTranslate 译文缓存</option></select></label>{error&&<p role="alert">{error}</p>}</section>;
 return <section className="document-translation" aria-label="文献翻译">
  <div className="translation-summary">
   <strong>文献翻译 · {provider==='model'?'API 模型':'LibreTranslate'}</strong>
   <span role="status" aria-live="polite">{statusText}</span>
   <progress aria-label={force?'重新翻译进度':'翻译进度'} max={total||1} value={done}/>
   {running&&<button type="button" onClick={stop}>停止</button>}

  </div>
  <div className="translation-details">
   <div className="translation-controls"><label>翻译引擎 <select aria-label="翻译引擎" value={provider} onChange={event=>setProvider(event.target.value)}><option value="libretranslate">本地 LibreTranslate</option><option value="model">已配置 API 模型</option></select></label>
    {status==='cache-error'?<button type="button" onClick={retryCache}>重试读取缓存</button>:<button type="button" onClick={()=>start(resumeForce===true)} disabled={unavailable||done===total}>{resumeForce?'继续未完成的重新翻译':status==='error'?'重试未完成翻译':done?'继续翻译':'开始翻译'}</button>}
    <button type="button" onClick={()=>start(true)} disabled={unavailable}>{resumeForce?'重试当前引擎未完成的重新翻译':'使用当前引擎重新翻译全文'}</button>
    {provider!=='model'&&<button type="button" onClick={()=>setProvider('model')}>切换至 API 模型（随后点击重新翻译）</button>}
   </div>
   <p>仅点击开始 / 继续 / 重新翻译后发送翻译请求；切换引擎只读取缓存。重新翻译期间保留旧译文，成功后逐段替换。未译段保留原文（左侧虚线）。作者、图表和公式保持原样。译文可选区记笔记，不支持修改原文。{provider==='model'?' 已选择 API 模型，请点击开始或重新翻译；使用已配置模型可能产生费用。':''}</p>
  </div>
  {error&&<p role="alert">{error}。已成功译文保留，{status==='cache-error'?'请重试读取缓存':'重试时继续未完成部分'}。</p>}
 </section>;
}
