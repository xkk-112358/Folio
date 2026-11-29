import React, {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {scrollToPdfDestination} from './pdf-links.js';

export function nextOriginalPage(current,count,columns,independent,down){const step=independent?1:columns;const next=down?current+step:Math.max(1,current-step);return next>=1&&next<=count&&next!==current?next:null}
export function scrollWithinPane(node){const area=node?.closest('.text-reader-pane');if(area)area.scrollTo({top:area.scrollTop+node.getBoundingClientRect().top-area.getBoundingClientRect().top-24,behavior:'auto'});}

export default function OriginalPanes(props){
 const independent=props.columns===2&&props.scrollMode==='independent';
 return <div className={'original-panes '+(independent?'independent':'shared')}>{Array.from({length:independent?2:1},(_,pane)=><ContinuousPane key={`${props.documentId}-${props.columns}-${independent}-${pane}`} {...props} independent={independent} pane={pane}/>)}</div>;
}

function ContinuousPane({PdfPage,documentId,fileUrl,count,pageDimensions,columns,independent,pane,activePane,onActivePane,pages,onPage,navigation,zoom,notes,onQuote,onError}){
 const area=useRef(),latest=useRef(),initialized=useRef(false),lastNavigation=useRef(navigation);
 const [width,setWidth]=useState(0),[visible,setVisible]=useState(new Set()),[linkTarget,setLinkTarget]=useState(null);
 const step=independent?1:columns;
 const rows=Array.from({length:Math.ceil(count/step)},(_,i)=>i*step+1);
 latest.current={pages,onPage};
 useLayoutEffect(()=>{const observer=new ResizeObserver(()=>setWidth(area.current.clientWidth-32));observer.observe(area.current);return()=>observer.disconnect()},[]);
 const sheetWidth=Math.max(100,(width-(step-1)*20)/step)*zoom;
 useLayoutEffect(()=>{
  if(!width)return;
  const changed=lastNavigation.current!==navigation;lastNavigation.current=navigation;
  if(initialized.current&&(!changed||activePane!==pane))return;
  const target=area.current.querySelector(`[data-page="${pages[independent?pane:0]}"]`);
  const row=target?.closest('[data-spread]');
  if(row)area.current.scrollTo({top:row.offsetTop-16,behavior:initialized.current?'smooth':'instant'});
  initialized.current=true;
 },[width,navigation,activePane,pane,independent,pages]);
 useEffect(()=>{
  if(!width)return;
  const observer=new IntersectionObserver(entries=>setVisible(previous=>{const next=new Set(previous);for(const entry of entries){const p=Number(entry.target.dataset.page);if(entry.isIntersecting)next.add(p);else next.delete(p)}return next}),{root:area.current,rootMargin:'800px 0px'});
  area.current.querySelectorAll('[data-page]').forEach(node=>observer.observe(node));return()=>observer.disconnect();
 },[width,count,step]);
 function navigateLink(destination){
  if(scrollToPdfDestination(area.current,destination)){
   setLinkTarget({...destination,request:performance.now()});
   onActivePane(pane);
   latest.current.onPage(pane,destination.page);
  }
 }
 function scrolled(){
  const element=area.current,threshold=element.scrollTop+Math.min(160,element.clientHeight*.25);
  let page=1;
  for(const row of element.querySelectorAll('[data-spread]')){if(row.offsetTop<=threshold)page=Number(row.dataset.spread);else break}
  if(page!==latest.current.pages[pane])latest.current.onPage(pane,page);
 }
 return <div ref={area} className={'original-pane '+(activePane===pane?'active-pane':'')} tabIndex={0} aria-label={independent?(pane===0?'左侧原文':'右侧原文'):'原文阅读区'} onScroll={scrolled} onPointerDown={()=>onActivePane(pane)} onFocus={()=>onActivePane(pane)}>{width>0&&rows.map(start=><div className="original-spread" data-spread={start} key={start} style={{width:sheetWidth*step+(step-1)*20}}>{Array.from({length:Math.min(step,count-start+1)},(_,i)=>{const p=start+i,dimensions=pageDimensions?.[p-1],ratio=dimensions?.width&&dimensions?.height?dimensions.height/dimensions.width:792/612;return <section className="original-sheet" data-page={p} key={p} style={{width:sheetWidth,flex:'none'}} onMouseUp={()=>{const selection=window.getSelection();if(selection&&!selection.isCollapsed&&area.current.contains(selection.anchorNode))onQuote(selection.toString(),p,pane)}}><div className="pane-label">原文第 {p} 页</div><div data-pdf-surface style={{height:sheetWidth*ratio,position:'relative'}}>{visible.has(p)?<PdfPage documentId={documentId} fileUrl={fileUrl} page={p} targetWidth={sheetWidth} notes={notes.filter(n=>n.globalHighlight||n.page===p)} onError={onError} onNavigate={navigateLink}/>:<div className="pdf-placeholder">第 {p} 页</div>}{linkTarget?.page===p&&<div key={linkTarget.request} className="pdf-destination-highlight" aria-label="链接目标位置" style={{top:`${Math.min(97,linkTarget.offset*100)}%`}}/>}</div></section>})}</div>)}</div>;
}
