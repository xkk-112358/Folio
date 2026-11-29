import React,{useLayoutEffect,useRef,useState} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {paginateReaderBlocks} from './reader-layout.js';

// Only plain text is divisible. Math HTML, citations, note controls and other
// semantic leaves are atomic; wrappers (including reference buttons) survive.
const textParts=value=>String(value).match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+\s*|\s+/gu)||[];
const atomic=child=>child.props.dangerouslySetInnerHTML||child.type==='sup'||child.props.className?.includes('paper-inline-math')||child.props.className?.includes('paper-display-math')||!child.props.children;
function contentLength(content){
 let length=0;
 React.Children.forEach(content,child=>{
  if(typeof child==='string'||typeof child==='number')length+=textParts(child).length;
  else if(React.isValidElement(child))length+=atomic(child)?1:contentLength(child.props.children);
 });
 return length;
}
// Slice through the tree, not through flattened wrapper clones. In particular a
// reference remains one full-width button, rather than one button per word.
function sliceContent(content,start,end){
 let offset=0;
 function visit(value){
  return React.Children.map(value,(child,index)=>{
   if(typeof child==='string'||typeof child==='number'){
    return textParts(child).map(text=>{const position=offset++;return position>=start&&position<end?<span key={position} data-reader-unit="true">{text}</span>:null});
   }
   if(!React.isValidElement(child))return null;
   if(atomic(child)){const position=offset++;return position>=start&&position<end?React.cloneElement(child,{key:index}):null;}
   const before=offset,children=visit(child.props.children);
   return offset>start&&before<end?React.cloneElement(child,{key:index},children):null;
  });
 }
 return visit(content);
}
function sliceBlock(item,start,end,measuring=false,overflow=false){
 const original=item.node;
 const props={key:`${item.key}:${start}`,id:measuring?undefined:start===0?original.props.id:undefined,
  'data-fragment-start':start,'data-fragment-end':end,
  'data-frame-overflow':overflow?'true':undefined};
 if(measuring){props['data-block-id']=undefined;props['data-page']=undefined;}
 return React.cloneElement(original,props,item.split?sliceContent(original.props.children,start,end):original.props.children);
}

// The source sections are inputs, not display pages. The live DOM contains one
// copy of every fragment; probes are short-lived, inert and have no React effects.
export default function ReaderPageFrames({children,onLayout}){
 const host=useRef(),anchor=useRef(),callback=useRef(onLayout),[plan,setPlan]=useState(null);
 callback.current=onLayout;
 const sections=React.Children.toArray(children);
 const items=sections.flatMap(section=>React.Children.toArray(section.props.children).filter(n=>React.isValidElement(n)&&n.props['data-block-id']).map(node=>{
  const split=['p','h1','h2','h3'].includes(node.type)&&!node.props['data-reader-editor'];
  const length=split?contentLength(node.props.children):1;
  return {node,key:node.props['data-block-id'],page:node.props['data-page'],split,length,keepWithNext:['h1','h2','h3'].includes(node.type)};
 }));
 // Rendering a stale range after translation/editing could omit its new tail.
 const version=items.map(i=>`${i.key}:${i.node.key}:${i.length}`).join('|');
 const valid=plan?.version===version;
 useLayoutEffect(()=>{
  const flow=host.current,area=flow.closest('.text-reader-pane');let raf=0,disposed=false;
  function remember(){
   const top=area.getBoundingClientRect().top;
   const candidates=[...flow.querySelectorAll('[data-block-id]')].map(node=>({id:node.dataset.blockId,start:Number(node.dataset.fragmentStart||0),top:node.getBoundingClientRect().top-top,bottom:node.getBoundingClientRect().bottom-top}));
   anchor.current=area.scrollTop>0?candidates.filter(n=>n.bottom>40).sort((a,b)=>Math.abs(a.top-40)-Math.abs(b.top-40))[0]:null;
  }
  function measure(){
   raf=0;if(disposed||!flow.clientWidth||!items.length)return;
   const width=(flow.clientWidth-24)/2;
   // Academic page proportion; independent of source page length and reader zoom.
   const height=Math.max(580,Math.round(width*Math.SQRT2));
   flow.style.setProperty('--display-frame-height',`${height}px`);
   const probe=document.createElement('section');probe.className='academic-page-group reader-frame reader-frame-probe';probe.setAttribute('inert','');probe.setAttribute('aria-hidden','true');probe.style.width=`${width}px`;flow.append(probe);
   let next;
   try{
    const style=getComputedStyle(probe),capacity=height-parseFloat(style.paddingTop)-parseFloat(style.paddingBottom)-2-42;
    const cache=new Map();
    const measureBlock=(index,start,end)=>{
     const key=`${index}:${start}:${end}`;if(cache.has(key))return cache.get(key);
     const item=items[index];probe.replaceChildren();
     if(item.split){probe.innerHTML=renderToStaticMarkup(sliceBlock(item,start,end,true));}
     else {
      const live=[...flow.querySelectorAll('[data-block-id]')].find(n=>n.dataset.blockId===item.key);
      if(live){const clone=live.cloneNode(true);clone.removeAttribute('id');clone.querySelectorAll('[id]').forEach(n=>n.removeAttribute('id'));clone.removeAttribute('data-frame-overflow');probe.append(clone);}
     }
     const node=probe.firstElementChild;
     if(node)node.style.display='flow-root';
     const css=node&&getComputedStyle(node);
     const size=node?node.offsetHeight+parseFloat(css.marginTop||0)+parseFloat(css.marginBottom||0):0;
     cache.set(key,size);return size;
    };
    next=paginateReaderBlocks(items,capacity,measureBlock);
   }finally{probe.remove();}
   const signature=JSON.stringify(next);
   setPlan(old=>old?.version===version&&old.signature===signature?old:{version,signature,frames:next});
  }
  const schedule=()=>{if(!raf)raf=requestAnimationFrame(measure)};
  // Observe content, not frame allocation, to avoid ResizeObserver feedback.
  const observer=new ResizeObserver(schedule);observer.observe(flow);
  flow.querySelectorAll('[data-block-id]').forEach(n=>observer.observe(n));
  area.addEventListener('scroll',remember,{passive:true});flow.addEventListener('load',schedule,true);flow.addEventListener('toggle',schedule,true);
  document.fonts?.addEventListener('loadingdone',schedule);
   if(!anchor.current)remember();schedule();
  return()=>{disposed=true;cancelAnimationFrame(raf);observer.disconnect();area.removeEventListener('scroll',remember);flow.removeEventListener('load',schedule,true);flow.removeEventListener('toggle',schedule,true);document.fonts?.removeEventListener('loadingdone',schedule)};
 },[version,plan?.signature]);
 useLayoutEffect(()=>{
  if(!valid)return;
  const flow=host.current,area=flow.closest('.text-reader-pane'),saved=anchor.current;
  if(saved){
   const nodes=[...flow.querySelectorAll('[data-block-id]')].filter(n=>n.dataset.blockId===saved.id);
   const node=nodes.find(n=>Number(n.dataset.fragmentStart)<=saved.start&&Number(n.dataset.fragmentEnd)>saved.start)||nodes[0];
   if(node)area.scrollTop+=node.getBoundingClientRect().top-area.getBoundingClientRect().top-saved.top;
  }
  callback.current?.();
 },[plan,valid]);
 return <div className="academic-flow reader-paged-flow" ref={host} data-pagination-ready={valid?'true':'false'}>{valid?plan.frames.map((frame,index)=>{
  const pages=[...new Set(frame.map(f=>items[f.index].page))];
  return <section className="academic-page-group reader-frame" data-display-page={index+1} key={index}>
   <div className="academic-page-label">原文第 {pages.join('、')} 页 · 阅读页 {index+1}</div>
   <div className="reader-frame-body">{frame.map(f=>sliceBlock(items[f.index],f.start,f.end,false,f.overflow))}</div>
  </section>;
 }):children}</div>;
}

// Match over a whole source page, not one display frame. Temporary grouping
// retains the original DOM nodes and restores their locations before paint.
export function highlightSourceFragments(root,notes,highlight){
 const blocks=[...root.querySelectorAll('[data-block-id]')].filter(node=>!node.matches('[data-reader-editor]')&&!node.querySelector('[data-reader-editor]'));
 const pages=[...new Set(blocks.map(n=>n.dataset.page))];
 for(const page of pages){
  const scope=document.createElement('div'),held=[];
  for(const node of blocks.filter(n=>n.dataset.page===page)){
   const placeholder=document.createComment('source-fragment');node.replaceWith(placeholder);scope.append(node);held.push({node,placeholder});
  }
  try{highlight(scope,notes.filter(n=>n.globalHighlight||n.page===Number(page)))}
  finally{held.forEach(({node,placeholder})=>placeholder.replaceWith(node))}
 }
}
