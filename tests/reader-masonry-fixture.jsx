import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import * as pdfjs from 'pdfjs-dist';
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import StructuredReader from '../src/StructuredReader.jsx';
import ReaderContextMenu from '../src/ReaderContextMenu.jsx';
pdfjs.GlobalWorkerOptions.workerSrc=worker;
const longDocument=new URLSearchParams(location.search).has('long');
const pages=Array.from({length:longDocument?121:6},(_,i)=>({number:i+1,width:595,height:842}));
const blocks=pages.flatMap(({number:page})=>[{id:`h${page}`,type:'heading',level:1,page,text:`Synthetic page ${page}`},...Array.from({length:page%2?12:2},(_,i)=>({id:`p${page}-${i}`,type:'paragraph',page,text:`Page ${page} paragraph ${i}. [1] `+'Synthetic reading content with $x^2+y^2$ inline math. '.repeat(6)}))]);
blocks.push({id:'eq',type:'equation',page:2,latex:'E=mc^2'},{id:'fig',type:'figure',page:2,rect:[40,40,20,200]},{id:'rotated',type:'figure',page:4,rect:[40,40,20,200],rotation:90},{id:'ref',type:'reference',number:1,page:6,text:'[1] Synthetic reference target.'});
const paper={source:'local',pages,blocks,outline:blocks.filter(b=>b.type==='heading'),references:blocks.filter(b=>b.type==='reference'),footnotes:[]};
blocks.unshift({id:'long',type:'paragraph',page:1,text:'LONG START '+('A long paragraph preserves words, citations [1] and inline math $x^2$. '.repeat(160))+' LONG END'});
if(new URLSearchParams(location.search).has('toc'))blocks.unshift({id:'math-title',type:'title',page:1,text:'Bounds for $x^2$'},{id:'math-heading',type:'heading',level:2,page:1,text:'1.2 Rate $y^2$'},{id:'toc-title',type:'heading',page:1,text:'Contents'},{id:'toc-four',type:'paragraph',page:1,text:'Synthetic page 4 . 2'},{id:'toc-unknown',type:'paragraph',page:1,text:'Unmatched chapter .... 99'},{id:'toc-math',type:'paragraph',page:1,text:'1.2 Bounds for $x^2+y^2$ .... 4'},{id:'toc-nested',type:'paragraph',page:1,text:'1.2.1 Rate $\\alpha$ .... 5'});
window.fixturePaper=paper;
const originalFetch=window.fetch.bind(window);let edits={},translation={};
window.fetch=async(input,options={})=>{
 const url=String(input);if(!url.startsWith('/api/'))return originalFetch(input,options);
 window.fixtureRequests.push({url,method:options.method||'GET'});
 if(url.startsWith('/api/files/'))return originalFetch('/tests/fixtures/reading-test.pdf',options);
 let value={};
 if(url.includes('structure-sources'))value={};else if(/\/structure(?:\?|$)/.test(url))value=paper;
 else if(url.includes('/texts')){if(options.method==='PUT'){const b=JSON.parse(options.body);edits={...edits,[b.blockId]:b.text}}value=edits}
 else if(url.includes('/translations')){if(options.method==='POST'){const b=JSON.parse(options.body);translation[b.blockId]={text:'Translated content. '+('译文内容，保持源页身份和完整段落。'.repeat(30))}}value={blocks:{...translation}}}
 return new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});
};
window.fixtureRequests=[];window.fixtureErrors=[];window.addEventListener('error',e=>window.fixtureErrors.push({message:e.message,stack:e.error?.stack,value:String(e.error)}));
// Run from the browser after each translation, resize, zoom or mode change.
// This checks live fragments, never the inert measurement probes.
window.assertReaderIntegrity=()=>{
 const flow=document.querySelector('.reader-paged-flow');
 if(flow&&flow.dataset.paginationReady!=='true')throw Error('Pagination has not settled');
 const frames=[...document.querySelectorAll('.reader-frame:not(.reader-frame-probe)')];
 if(frames.some(n=>n.scrollHeight>n.clientHeight+2))throw Error('Display frame overflow');
 if(frames.some(n=>Math.abs(n.offsetHeight-frames[0].offsetHeight)>1))throw Error('Unequal display frames');
 const ids=[...document.querySelectorAll('[id]')].map(n=>n.id);
 if(new Set(ids).size!==ids.length)throw Error('Duplicate DOM IDs');
 if(flow){
  for(const id of new Set([...flow.querySelectorAll('[data-block-id]')].map(n=>n.dataset.blockId))){
   const nodes=[...flow.querySelectorAll('[data-block-id]')].filter(n=>n.dataset.blockId===id);
   if(Number(nodes[0].dataset.fragmentStart)!==0)throw Error('Missing first fragment: '+id);
   nodes.forEach((n,i)=>{if(!n.dataset.page||(i&&n.dataset.fragmentStart!==nodes[i-1].dataset.fragmentEnd))throw Error('Lost source identity or fragment gap: '+id)});
  }
  for(const block of paper.blocks)if(![...flow.querySelectorAll('[data-block-id]')].some(n=>n.dataset.blockId===block.id))throw Error('Missing block: '+block.id);
 }
 if(window.fixtureErrors.length)throw Error(JSON.stringify(window.fixtureErrors));
 return {frames:frames.length,blocks:document.querySelectorAll('[data-block-id]').length};
};
function App(){
 const [columns,setColumns]=useState(2),[mode,setMode]=useState('shared'),[translated,setTranslated]=useState(false),[zoom,setZoom]=useState(1),[page,setPage]=useState(1),[navigation,setNavigation]=useState(0),[source,setSource]=useState(null),[context,setContext]=useState(null),[notes,setNotes]=useState([]),[noteTarget,setNoteTarget]=useState(null);
 return <>{context&&<ReaderContextMenu menu={context} onClose={()=>setContext(null)} onNote={()=>{}} onDelete={()=>{}} onAI={()=>{}}/>}<nav><button onClick={()=>setTranslated(v=>!v)}>Translation</button><button onClick={()=>setMode(v=>v==='shared'?'independent':'shared')}>Independent</button><button onClick={()=>setColumns(v=>3-v)}>Columns</button><button onClick={()=>setZoom(v=>v===1?1.25:1)}>Zoom</button><button onClick={()=>{setPage(4);setNavigation(v=>v+1)}}>Page 4</button><button onClick={()=>{setNotes([{id:'note',page:4,quote:'Synthetic page 4',color:'yellow'}]);setNoteTarget({id:'note',pane:0})}}>Note 4</button><button onClick={()=>{setPage(121);setNavigation(v=>v+1)}}>Page 121</button><button onClick={()=>{setNotes([{id:'last-note',page:121,quote:'Synthetic page 121',color:'purple'}]);setPage(121);setNavigation(v=>v+1);setNoteTarget({id:'last-note',page:121,pane:0,request:performance.now()})}}>Note 121</button><output id="current">{page}</output><output id="source">{source?.page}:{source?.id}</output>{context?.edit&&<button onClick={()=>context.edit()}>Edit block</button>}</nav><div className="reading-area" style={{height:'85vh',display:'flex'}}><StructuredReader documentId="synthetic" documentType="pdf" columns={columns} scrollMode={mode} page={page} panePages={[page,2]} activePane={0} onPanePage={(_pane,p)=>setPage(p)} navigation={navigation} notes={notes} noteTarget={noteTarget} zoom={zoom} translationMode={translated} onSource={setSource} onQuote={()=>{}} onReaderContext={(e,c)=>{e.preventDefault();setContext({...c,x:e.clientX,y:e.clientY})}} outline={false}/></div></>;
}
createRoot(document.getElementById('root')).render(<App/>);
