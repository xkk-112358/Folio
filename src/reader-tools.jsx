import React from 'react';

export const NOTE_COLORS=[['yellow','黄色','#fff0a8'],['green','绿色','#c8edc4'],['blue','蓝色','#cce5ff'],['pink','粉色','#ffd1df'],['purple','紫色','#e1d3fa'],['orange','橙色','#ffdbad']];
export function NoteColorSelect({value,onChange,disabled=false}){
 return <label>高亮颜色<select aria-label="高亮颜色" value={value||'yellow'} disabled={disabled} onChange={e=>onChange(e.target.value)}>{NOTE_COLORS.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>;
}

export function highlightNotes(root, notes) {
 if (!root) return;
 root.querySelectorAll('mark[data-note-id]').forEach(mark=>mark.replaceWith(...mark.childNodes));
 root.normalize();
 const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT,{acceptNode:node=>node.parentElement.closest('button,textarea,.katex,figcaption,.academic-page-label,.paper-running-head')?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT});
 const nodes=[];let text='',node,lastBlock;
 while((node=walker.nextNode())){const block=node.parentElement.closest('p,h1,h2,h3,h4,li,[data-block-id]');if(nodes.length&&block!==lastBlock)text+='\n';nodes.push({node,start:text.length});text+=node.textContent;lastBlock=block;}
 const positions=[];let normalized='';
 for(let i=0;i<text.length;i++){if(!/\s|\u00ad/.test(text[i])){positions.push(i);normalized+=text[i];}}
 const ranges=[];
 for(const note of notes){
  const exact=note.kind==='translation'||note.globalHighlight;
  const quote=exact?(note.quote||''):(note.quote||'').replace(/\s|\u00ad/g,'');
  if(!quote)continue;
  const haystack=exact?text:normalized;
  let occurrence=0;
  for(let offset=0;offset<haystack.length;){
   const index=haystack.indexOf(quote,offset);if(index<0)break;
   offset=index+quote.length;
   if(!note.globalHighlight&&occurrence++<(note.occurrence||0))continue;
   const word=/^[\p{L}\p{N}_]+$/u.test(quote)&&/[A-Za-z]/.test(quote);
   if(exact&&word&&(/[\p{L}\p{N}_]/u.test(haystack[index-1]||'')||/[\p{L}\p{N}_]/u.test(haystack[offset]||'')))continue;
   ranges.push({start:exact?index:positions[index],end:exact?offset:positions[offset-1]+1,note});
   if(!note.globalHighlight)break;
  }
 }
 for(const {node,start} of nodes){
  const end=start+node.length,matches=ranges.filter(r=>r.start<end&&r.end>start);if(!matches.length)continue;
  const cuts=[...new Set([0,node.length,...matches.flatMap(r=>[Math.max(0,r.start-start),Math.min(node.length,r.end-start)])])].sort((a,b)=>a-b);
  const fragment=document.createDocumentFragment();
  for(let i=0;i<cuts.length-1;i++){
   const a=cuts[i],b=cuts[i+1],covering=matches.filter(r=>r.start<=start+a&&r.end>=start+b);
   const part=document.createTextNode(node.textContent.slice(a,b));
   if(covering.length){
    const primary=covering.find(r=>r.note.kind==='translation')||covering[0],mark=document.createElement('mark');
    mark.dataset.noteId=primary.note.id;mark.dataset.noteKind=primary.note.kind||'note';
    mark.dataset.noteIds=JSON.stringify([...new Set(covering.map(r=>r.note.id))]);
    const color=NOTE_COLORS.find(([id])=>id===primary.note.color)?.[2]||(/^#[0-9a-f]{6}$/i.test(primary.note.color||'')?primary.note.color:primary.note.kind==='translation'?'#cce5ff':'#fff0a8');
    mark.style.backgroundColor=root.closest('.textLayer')?color+'80':color;
    mark.tabIndex=0;mark.append(part);fragment.append(mark);
   }else fragment.append(part);
  }
  node.replaceWith(fragment);
 }
}

export function ResizeHandle({label,width,onResize,reverse=false,min=130,max=500}) {
 return <div className="resize-handle" role="separator" aria-label={label} aria-orientation="vertical" aria-valuemin={min} aria-valuemax={max} aria-valuenow={width} tabIndex={0} onKeyDown={e=>{if(!['ArrowLeft','ArrowRight'].includes(e.key))return;e.preventDefault();onResize(Math.max(min,Math.min(max,width+(e.key==='ArrowRight'?10:-10)*(reverse?-1:1))));}} onPointerDown={e=>{e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);e.currentTarget.dataset.startX=e.clientX;e.currentTarget.dataset.startWidth=width;}} onPointerMove={e=>{if(!e.currentTarget.hasPointerCapture(e.pointerId))return;const scale=Number(getComputedStyle(e.currentTarget.closest('.paper-view')||e.currentTarget).zoom)||1;onResize(Math.max(min,Math.min(max,Number(e.currentTarget.dataset.startWidth)+(e.clientX-Number(e.currentTarget.dataset.startX))*(reverse?-1:1)/scale)));}} onPointerUp={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);}}/>;
}
