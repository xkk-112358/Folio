import React,{useEffect,useLayoutEffect,useRef,useState} from 'react';

// Children is a factory: no rich-text elements exist for sleeping source pages.
export default function ReaderSourceWindow({pages,targetPage,editingPage,children,onLayout,localFrames=false}){
 const host=useRef(),[near,setNear]=useState(()=>new Set(pages.slice(0,2))),[selected,setSelected]=useState(new Set());
 useEffect(()=>{
  const node=host.current,area=node.closest('.text-reader-pane');
  const observer=new IntersectionObserver(entries=>setNear(previous=>{
   const next=new Set(previous);let changed=false;
   for(const entry of entries){const page=Number(entry.target.dataset.page);if(entry.isIntersecting!==next.has(page)){changed=true;if(entry.isIntersecting)next.add(page);else next.delete(page)}}
   return changed?next:previous;
  }),{root:area,rootMargin:'1000px 0px'});
  [...node.children].forEach(shell=>observer.observe(shell));
  function selectionChanged(){
   const selection=window.getSelection(),next=new Set();
   if(selection&&!selection.isCollapsed)for(const shell of node.children){
    if(shell.dataset.sourceMounted!=='true')continue;
    for(let i=0;i<selection.rangeCount;i++)if(selection.getRangeAt(i).intersectsNode(shell)){next.add(Number(shell.dataset.page));break;}
   }
   setSelected(previous=>previous.size===next.size&&[...next].every(page=>previous.has(page))?previous:next);
  }
  document.addEventListener('selectionchange',selectionChanged);
  return()=>{observer.disconnect();document.removeEventListener('selectionchange',selectionChanged)};
 },[pages]);
 return <div ref={host} className={'academic-flow reader-source-window'+(localFrames?' reader-local-frames':'')}>{pages.map(number=><SourceShell key={number} number={number} active={near.has(number)||selected.has(number)||number===targetPage||number===editingPage} onLayout={onLayout}>{()=>children(number)}</SourceShell>)}</div>;
}

function SourceShell({number,active,children,onLayout}){
 const shell=useRef(),height=useRef(900),callback=useRef(onLayout),[held,setHeld]=useState(false);
 callback.current=onLayout;
 const mounted=active||held;
 useLayoutEffect(()=>{
  const node=shell.current;
  if(!mounted)return;
  const measure=()=>{
   const next=node.offsetHeight,previous=height.current;
   if(next<=0)return;
   height.current=next;
   const area=node.closest('.text-reader-pane'),rect=node.getBoundingClientRect();
   // This pane disables native anchoring. Compensate changes wholly above it.
   if(area&&rect.bottom<=area.getBoundingClientRect().top){const scale=rect.height/next;area.scrollTop+=(next-previous)*scale;}
  };
  const retainEditor=()=>setHeld(!!node.querySelector('[data-reader-editor]'));
  measure();retainEditor();
  const resize=new ResizeObserver(measure);resize.observe(node);
  const mutation=new MutationObserver(retainEditor);mutation.observe(node,{childList:true,subtree:true});
  const raf=requestAnimationFrame(()=>callback.current?.());
  return()=>{measure();resize.disconnect();mutation.disconnect();cancelAnimationFrame(raf)};
 },[mounted]);
 return <section ref={shell} className="academic-page-group reader-source-shell" data-page={number} data-source-mounted={mounted?'true':'false'} style={mounted?undefined:{height:height.current}}>{mounted?children():<div className="academic-page-label">原文第 {number} 页 · 滚动到附近加载</div>}</section>;
}
