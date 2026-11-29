import React, {useEffect, useMemo, useRef, useState} from 'react';
import {graphLayout} from './graph-layout.js';
import {ArrowUpRight, ChevronDown, ChevronRight, ChevronUp, Download, Loader2, Minus, Plus, RefreshCw, RotateCcw} from 'lucide-react';
import './DocumentGraph.css';
import {STATIC_MODE} from './static-transport.js';

const colors=['#39735a','#356fa4','#8561a8','#af7137','#ab526c','#398786','#777a35','#6267ab'];
const edgePath=(a,b)=>{const start=a.x<b.x?a.x+245:a.x,end=a.x<b.x?b.x:b.x+245,dir=Math.sign(end-start);return `M ${start} ${a.y+49} C ${start+dir*30} ${a.y+49}, ${end-dir*30} ${b.y+49}, ${end} ${b.y+49}`;};
export default function DocumentGraph({document:paper, graph, loading, generating, error, onRetry, onGenerate, onPage, onView, onBarsHidden}) {
 const [layout,setLayout]=useState('tree'),[zoom,setZoom]=useState(100),[collapsed,setCollapsed]=useState({}),[selected,setSelected]=useState(null),[hidden,setHidden]=useState(false),[exporting,setExporting]=useState(false),[exportError,setExportError]=useState('');
 const canvasRef=useRef(null),drag=useRef(null),suppressClick=useRef(false);
 const nodes=graph?.nodes||[];
 const {visible,positions,edges,width,height}=useMemo(()=>graphLayout(nodes,'tree',collapsed),[nodes,collapsed]);
 const focus=nodes.find(n=>n.id===selected);
 function alterZoom(delta){setZoom(v=>Math.min(160,Math.max(50,v+delta)));}
 useEffect(()=>{const el=canvasRef.current;if(!el)return;const wheel=e=>{if(e.ctrlKey){e.preventDefault();e.stopPropagation();alterZoom(e.deltaY>0?-10:10);}else if(Math.abs(e.deltaY)>4){const next=e.deltaY>0;setHidden(next);onBarsHidden?.(next);}};el.addEventListener('wheel',wheel,{passive:false});return()=>el.removeEventListener('wheel',wheel);},[!!graph]);
 function startDrag(e){if(e.button!==0||e.target.closest('.graph-collapse'))return;suppressClick.current=false;drag.current={id:e.pointerId,x:e.clientX,y:e.clientY,left:e.currentTarget.scrollLeft,top:e.currentTarget.scrollTop};}
 function moveDrag(e){const d=drag.current;if(!d||d.id!==e.pointerId)return;if(Math.hypot(e.clientX-d.x,e.clientY-d.y)>4){suppressClick.current=true;e.currentTarget.setPointerCapture(e.pointerId);e.currentTarget.classList.add('is-dragging');}if(suppressClick.current){e.currentTarget.scrollLeft=d.left-(e.clientX-d.x);e.currentTarget.scrollTop=d.top-(e.clientY-d.y);}}
 function endDrag(e){drag.current=null;e.currentTarget.classList.remove('is-dragging');if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);}
 async function exportPng(){
  setExporting(true);setExportError('');
  try{
   await document.fonts.ready;
   const image=document.createElement('canvas'),ctx=image.getContext('2d');
   const wrap=(text,font,maxWidth)=>{ctx.font=font;const lines=[];for(const paragraph of String(text||'').split('\n')){let line='';for(const ch of paragraph){if(line&&ctx.measureText(line+ch).width>maxWidth){lines.push(line);line='';}line+=ch;}lines.push(line);}return lines;};
   const cards=visible.map(n=>{const title=wrap(n.label,'bold 14px sans-serif',290),summary=wrap(n.summary||'暂无摘要','12px sans-serif',290),position=positions.get(n.id);return {n,title,summary,height:32+title.length*20+summary.length*18+(n.page!=null?24:0),x:position.x-150,y:position.y,depth:position.depth};});
   const rowHeight=Math.max(...cards.map(c=>c.height))+48;
   const minX=Math.min(...cards.map(card=>card.x)),maxX=Math.max(...cards.map(card=>card.x)),rootCard=cards.find(card=>card.n.parentId==null);for(const card of cards){card.x=(card.x-minX)/300*380;card.y=card.y/150*rowHeight;}
   let exportWidth=Math.max(...cards.map(c=>c.x+320))+72;{const centered=rootCard.x+(rootCard.x-minX)/300*380;for(const card of cards)card.x+=exportWidth/2-centered-160;}
   const heading=wrap(graph.title||paper.title,'bold 18px sans-serif',exportWidth-72),headingHeight=heading.length*26+36;
   const minCardX=Math.min(...cards.map(card=>card.x)),maxCardX=Math.max(...cards.map(card=>card.x+320)),shiftX=36-minCardX;for(const card of cards)card.x+=shiftX;exportWidth=Math.max(exportWidth,maxCardX+shiftX+36);const exportHeight=Math.max(...cards.map(c=>c.y+c.height))+headingHeight+36;
   const scale=Math.min(2,16384/exportWidth,16384/exportHeight,Math.sqrt(48000000/(exportWidth*exportHeight)));
   image.width=Math.ceil(exportWidth*scale);image.height=Math.ceil(exportHeight*scale);ctx.scale(scale,scale);ctx.fillStyle='#f5f7f4';ctx.fillRect(0,0,exportWidth,exportHeight);
   const drawLines=(lines,x,y,font,color,lineHeight)=>{ctx.font=font;ctx.fillStyle=color;lines.forEach((line,i)=>ctx.fillText(line,x,y+i*lineHeight));};
   const tint=color=>{const value=color.slice(1),channels=[0,2,4].map(index=>parseInt(value.slice(index,index+2),16));return `rgb(${channels.map(channel=>Math.round(channel*.07+255*.93)).join(' ')})`;};
   drawLines(heading,36,30,'bold 18px sans-serif','#26342d',26);ctx.translate(36,headingHeight);
   const byId=new Map(cards.map(c=>[c.n.id,c]));ctx.lineWidth=2;
   const cardsById=new Map(cards.map(card=>[card.n.id,card]));
   const exportEdges=cards.filter(card=>card.n.parentId).map(card=>({parent:cardsById.get(card.n.parentId),child:card}));
   for(const edge of exportEdges){const {parent,child}=edge;if(!parent||!child)continue;ctx.strokeStyle=colors[child.depth%colors.length];const parentLeft=parent.x>child.x,ax=parent.x+(parentLeft?0:320),ay=parent.y+parent.height/2,bx=child.x+(parentLeft?320:0),by=child.y+child.height/2;ctx.beginPath();ctx.moveTo(ax,ay);ctx.bezierCurveTo((ax+bx)/2,ay,(ax+bx)/2,by,bx,by);ctx.stroke();}
   for(const c of cards){const color=colors[c.depth%colors.length];ctx.fillStyle=tint(color);ctx.fillRect(c.x,c.y,320,c.height);ctx.strokeStyle=color;ctx.strokeRect(c.x,c.y,320,c.height);ctx.fillStyle=color;ctx.fillRect(c.x,c.y,4,c.height);drawLines(c.title,c.x+15,c.y+24,'bold 14px sans-serif',color,20);drawLines(c.summary,c.x+15,c.y+32+c.title.length*20,'12px sans-serif','#657268',18);if(c.n.page!=null)drawLines([`第 ${c.n.page} 页`],c.x+15,c.y+c.height-12,'11px sans-serif',color,18);}
   const blob=await new Promise((resolve,reject)=>image.toBlob(b=>b?resolve(b):reject(Error('无法创建 PNG 图片')),'image/png'));const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=(graph.title||paper.title||'文献图谱').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_')+'.png';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }catch(e){setExportError('导出失败：'+e.message);}finally{setExporting(false);}
 }
 return <section className="document-graph" aria-label="文献知识图谱">
  <header className={'graph-toolbar '+(hidden?'is-collapsed':'')}>
   <select aria-label="阅读视图" value="graph" onChange={e=>onView(e.target.value)}>{[['original','原文视图'],['text','文本视图'],['translation','译文视图'],['graph','图谱视图']].map(([value,label])=><option key={value} value={value} disabled={paper.demo&&value==='translation'}>{label}</option>)}</select>
   {!hidden&&<><div className="graph-heading"><h2 title={graph?.title||paper.title}>{graph?.title||paper.title}</h2><p>{graph?`${nodes.length} 个主题节点 · ${graph.generatedAt?new Date(graph.generatedAt).toLocaleString():'已保存'}`:loading?'正在读取已有图谱…':'将文献中的主题与论点整理为层级图'}</p></div><div className="graph-actions"><div className="graph-layout" role="group" aria-label="图谱布局"><button aria-pressed="true">树状</button></div><div className="graph-zoom" role="group" aria-label="图谱缩放"><button aria-label="缩小图谱" onClick={()=>alterZoom(-10)} disabled={zoom<=50}><Minus size={15}/></button><button aria-label={`当前缩放 ${zoom}%，重置缩放`} onClick={()=>setZoom(100)}>{zoom}%</button><button aria-label="放大图谱" onClick={()=>alterZoom(10)} disabled={zoom>=160}><Plus size={15}/></button></div><button className="graph-icon-action" title="重新读取图谱" aria-label="重新读取图谱" disabled={loading||generating} onClick={onRetry}><RefreshCw size={16}/></button>{graph&&<><button className="secondary" disabled={STATIC_MODE||generating||paper.demo} onClick={onGenerate}><RotateCcw size={14}/>{generating?'正在生成…':'重新生成'}</button><button className="secondary" disabled={exporting} onClick={exportPng}><Download size={14}/>{exporting?'正在导出…':'下载 PNG'}</button></>}</div></>}
   <button className="graph-icon-action graph-toolbar-toggle" aria-label={hidden?'展开图谱工具栏':'收起图谱工具栏'} aria-expanded={!hidden} onClick={()=>{setHidden(!hidden);onBarsHidden?.(false);}}>{hidden?<ChevronDown size={16}/>:<ChevronUp size={16}/>}</button>
  </header>
  {(error||exportError)&&<div className="graph-error" role="alert">{exportError||`读取或生成图谱失败：${error}`}{error&&<button onClick={onRetry}>重试读取</button>}</div>}
  {!graph&&!loading&&<div className="graph-empty"><div className="graph-empty-mark">F</div><h3>还没有这篇文献的图谱</h3><p>{STATIC_MODE?'未保存这篇文献的图谱，暂不可用。纯前端版不会调用 AI 生成内容。':'使用已配置的 AI，根据本文内容生成主题关系图。生成会发送文献文本到你配置的模型。'}</p><button className="primary" disabled={STATIC_MODE||paper.demo||generating} onClick={onGenerate}>{generating?<><Loader2 className="spin" size={16}/>正在生成图谱…</>:<><RotateCcw size={16}/>生成图谱</>}</button>{paper.demo&&<small>示例文献不可生成图谱。请导入自己的文献。</small>}</div>}
  {graph&&<div className="graph-workspace"><div ref={canvasRef} className="graph-canvas" aria-label="可滚动的文献图谱" onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag} onClickCapture={e=>{if(suppressClick.current){e.preventDefault();e.stopPropagation();suppressClick.current=false;}}}><div className="graph-stage-wrap" style={{width:width*zoom/100,height:height*zoom/100}}><div className="graph-stage" style={{width,height,transform:`scale(${zoom/100})`}}><svg className="graph-edges" width={width} height={height} aria-hidden="true">{edges.map(([a,b],i)=><path key={i} d={edgePath(a,b)} style={{stroke:colors[b.depth%colors.length]}}/>)}</svg>{visible.map(node=>{const p=positions.get(node.id),kids=nodes.some(n=>n.parentId===node.id);return <article key={node.id} className={'graph-node '+(selected===node.id?'is-selected':'')} style={{left:p.x,top:p.y,'--node-color':colors[p.depth%colors.length]}}><button className="graph-node-main" onClick={()=>setSelected(node.id)} aria-label={`查看节点：${node.label}`}><strong>{node.label}</strong><span>{node.summary||'暂无摘要'}</span>{node.page!=null&&<small>第 {node.page} 页</small>}</button>{kids&&<button className="graph-collapse" aria-label={`${collapsed[node.id]?'展开':'折叠'}分支：${node.label}`} onClick={()=>setCollapsed(v=>({...v,[node.id]:!v[node.id]}))}>{collapsed[node.id]?<ChevronRight size={14}/>:<ChevronDown size={14}/>}</button>}</article>})}</div></div></div>{focus&&<aside className="graph-detail" aria-label="节点详情"><button className="graph-detail-close" aria-label="关闭节点详情" onClick={()=>setSelected(null)}>×</button><span className="graph-kicker">主题节点</span><h3>{focus.label}</h3><p>{focus.summary||'暂无摘要。'}</p>{focus.page!=null&&<button className="graph-source" onClick={()=>onPage(focus.page)}>查看原文第 {focus.page} 页 <ArrowUpRight size={14}/></button>}</aside>}<span className="graph-gesture-hint">按住左键拖动 · Ctrl + 滚轮缩放</span></div>}
  {generating&&graph&&<div className="graph-regenerating" role="status"><Loader2 className="spin" size={16}/>正在生成新图谱，当前图谱保留至生成成功</div>}
 </section>;
}
