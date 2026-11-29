import JSZip from 'jszip';
import {appFetch as fetch} from './static-transport.js';
import katex from 'katex';
import {readerBlocks,cropRenderGeometry} from './reader-layout.js';

const escapeHtml=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const mdText=value=>String(value??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
export function readerSnapshot({paper,crops,effectiveBlock,translationMode=false}){
 const blocks=readerBlocks(paper,crops);
 for(const ref of paper.references||[])if(!blocks.some(b=>b.id===ref.id))blocks.push({...ref,type:'reference'});
 const ordered=[...new Set(blocks.map(b=>b.page))].sort((a,b)=>a-b).flatMap(page=>blocks.filter(b=>b.page===page));
 const footnotes=new Map([...paper.blocks.filter(b=>b.type==='footnote'),...(paper.footnotes||[])].map(b=>[b.id,b]));
 return {mode:translationMode?'译文':'文本',source:paper.source||'local',blocks:structuredClone(ordered.map(effectiveBlock)),footnotes:structuredClone([...footnotes.values()].map(effectiveBlock))};
}
function textOf(block){return block.runs?.length?block.runs.map(r=>r.noteNumber!=null?`[注 ${r.noteNumber} · 第 ${block.page} 页]`:r.text||'').join(''):block.text??block.authors?.map(a=>a.name).join(' · ')??''}
export async function prepareReaderExport(snapshot,{documentId,documentType,acquirePdf}){
 const response=await fetch(`/api/documents/${encodeURIComponent(documentId)}/formulas?source=${encodeURIComponent(snapshot.source)}`);
 if(!response.ok)throw Error('读取已保存公式失败，请重试导出');
 const formulas=await response.json();
 if(!formulas||Array.isArray(formulas)||typeof formulas!=='object'||Object.values(formulas).some(v=>typeof v!=='string'))throw Error('已保存公式数据格式无效');
 const result=structuredClone(snapshot);result.warnings=[];
 let resource;
 try{
  for(const block of result.blocks){
   if(block.type==='equation')block.latex=formulas[block.id]??block.latex??'';
   if(!['figure','table','equation'].includes(block.type)||(block.type==='equation'&&block.latex.trim()))continue;
   if(documentType!=='pdf'||!Array.isArray(block.rect)||block.rect.length!==4||!block.rect.every(Number.isFinite)||block.rect[2]<=0||block.rect[3]<=0){block.missing='缺图：无可用 PDF 裁切坐标，请核对原文';result.warnings.push(block.missing);continue}
   resource??=acquirePdf(documentId);
   const pdf=await resource.promise,page=await pdf.getPage(block.page);
   const {scale,width,height,transform}=cropRenderGeometry(block.rect,block.rotation||0,1600);
   const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
   try{await page.render({canvasContext:canvas.getContext('2d'),viewport:page.getViewport({scale}),transform,intent:'print'}).promise;block.image=canvas.toDataURL('image/png')}finally{canvas.width=canvas.height=0}
  }
 }finally{resource?.release()}
 result.title=textOf(result.blocks.find(b=>b.type==='title')||{})||'文献';
 result.filename=(result.title.replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').trim().slice(0,80)||'文献')+'-'+result.mode;
 return result;
}
export function readerMarkdown(snapshot){
 const images=[];
 const body=snapshot.blocks.map(block=>{
  const text=mdText(textOf(block));
  if(block.type==='equation'&&block.latex?.trim())return `$$\n${block.latex}\n$$`;
  if(block.image){const path=`images/image-${images.length+1}.png`;images.push({path,data:block.image.split(',')[1]});return `![${block.type==='table'?'表格':'原文裁切'} · 第 ${block.page} 页](${path})${text?'\n\n'+text:''}`}
  if(block.missing)return `${text}\n\n> ${block.missing}（第 ${block.page} 页）`;
  if(block.type==='title')return '# '+text;
  if(block.type==='heading')return '#'.repeat(Math.min(6,Math.max(2,(block.level||1)+1)))+' '+text;
  if(block.type==='reference'&&!/^\s*(?:\[\s*\d+\s*\]|\d+[.)])/.test(text))return `[${block.number??''}] ${text}`;
  return text;
 }).join('\n\n');
 const notes=snapshot.footnotes.map(b=>`[注 ${b.number} · 第 ${b.page} 页] ${mdText(textOf(b))}`).join('\n\n');
 return {text:`> ${snapshot.mode}视图全文快照${snapshot.mode==='译文'?'；未翻译的段落保留原文':''}\n\n${body}${notes?'\n\n## 注释\n\n'+notes:''}\n`,images};
}
export async function markdownArtifact(snapshot){
 const {text,images}=readerMarkdown(snapshot);
 if(!images.length)return {blob:new Blob([text],{type:'text/markdown;charset=utf-8'}),filename:snapshot.filename+'.md'};
 const zip=new JSZip();zip.file(snapshot.filename+'.md',text);for(const image of images)zip.file(image.path,image.data,{base64:true});
 return {blob:await zip.generateAsync({type:'blob'}),filename:snapshot.filename+'.zip'};
}
function htmlText(value){
 return String(value??'').split(/(\$\$[\s\S]+?\$\$|\$[^\n$]+?\$)/g).map(part=>{
  const display=part.startsWith('$$');if(part.startsWith('$')&&part.endsWith('$'))try{return katex.renderToString(part.slice(display?2:1,display?-2:-1),{displayMode:display,throwOnError:true,trust:false,maxExpand:1000,maxSize:20})}catch{}
  return escapeHtml(part).replace(/\n/g,'<br>');
 }).join('');
}
export function readerExportHtml(snapshot,katexCssUrl){
 const blocks=snapshot.blocks.map(b=>{
  const text=htmlText(textOf(b));
  if(b.type==='equation'&&b.latex?.trim()){try{return '<div class="equation">'+katex.renderToString(b.latex,{displayMode:true,throwOnError:true,trust:false,maxExpand:1000,maxSize:20})+'</div>'}catch{return '<pre>'+escapeHtml(b.latex)+'</pre>'}}
  if(b.image)return `<figure><img src="${escapeHtml(b.image)}" alt="原文裁切"><figcaption>${text}</figcaption></figure>`;
  if(b.missing)return `<p>${text}</p><p class="notice">${escapeHtml(b.missing)}</p>`;
  const tag=b.type==='title'?'h1':b.type==='heading'?'h2':'p';
  return `<${tag}>${b.type==='reference'&&!/^\s*(?:\[\s*\d+\s*\]|\d+[.)])/.test(text)?'['+escapeHtml(b.number??'')+'] ':''}${text}</${tag}>`;
 }).join('\n');
 return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escapeHtml(snapshot.filename)}</title><link rel="stylesheet" href="${escapeHtml(katexCssUrl)}"><style>@page{size:A4;margin:18mm}body{color:#111;background:#fff;font:11pt/1.65 Arial,"Microsoft YaHei",sans-serif;margin:0;overflow-wrap:anywhere}h1{font-size:22pt}h2{font-size:16pt;break-after:avoid}figure,.equation{break-inside:avoid;margin:16pt 0}img{max-width:100%;max-height:235mm;object-fit:contain}pre{white-space:pre-wrap}.notice,small{color:#555}.katex-display{white-space:normal}p{orphans:3;widows:3}</style></head><body><small>${escapeHtml(snapshot.mode)}视图全文快照${snapshot.mode==='译文'?'；未翻译的段落保留原文':''}</small>${blocks}${snapshot.footnotes.length?'<h2>注释</h2>'+snapshot.footnotes.map(b=>`<p>[注 ${escapeHtml(b.number)} · 第 ${escapeHtml(b.page)} 页] ${htmlText(textOf(b))}</p>`).join(''):''}</body></html>`;
}
const PDF_WIDTH=658,PDF_HEIGHT=987; // A4 content area: 174 × 261 mm at 96 dpi.
function checkAbort(signal){signal?.throwIfAborted()}
export async function createExportFrame(snapshot,cssUrl,{signal}={}){
 const frame=document.createElement('iframe');frame.title='PDF 导出排版';frame.dataset.readerExport='true';frame.style.cssText=`position:fixed;left:-10000px;top:0;width:${PDF_WIDTH}px;height:1123px;border:0`;
 let timer,abort;
 try{
  checkAbort(signal);
  await Promise.race([
   (async()=>{
    await new Promise(resolve=>{frame.onload=resolve;frame.srcdoc=readerExportHtml(snapshot,cssUrl);document.body.append(frame)});
    const doc=frame.contentDocument;
    const style=doc.createElement('style');style.textContent=`html,body{width:${PDF_WIDTH}px}body{display:flow-root}img{display:block;max-height:850px}small{display:block}*{box-sizing:border-box}`;doc.head.append(style);
    await Promise.all([...doc.images].map(image=>image.decode()));
    await doc.fonts.ready;
   })(),
   new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('PDF 排版加载超时')),30000);abort=()=>reject(signal.reason);signal?.addEventListener('abort',abort,{once:true})})
  ]);
  checkAbort(signal);return frame;
 }catch(error){frame.remove();throw error}
 finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);frame.onload=null}
}
// Intervals represent indivisible blocks, text lines or inline math. Never cut through them.
export function planPdfPages(height,intervals,pageHeight=PDF_HEIGHT){
 const pages=[];let start=0;
 while(start<height){
  let end=Math.min(height,start+pageHeight);
  if(end<height){
   let previous;
   do{previous=end;for(const box of intervals)if(box.top<end&&box.bottom>end)end=Math.min(end,box.top)}while(end<previous);
  }
  if(end<=start)throw Error('导出内容无法安全分页，请检查过大的公式或图片');
  pages.push({top:start,height:end-start});start=end;
 }
 return pages;
}
function exportIntervals(doc){
 const intervals=[];
 const add=rect=>{if(rect.height>0)intervals.push({top:Math.max(0,Math.floor(rect.top)),bottom:Math.ceil(rect.bottom)})};
 for(const block of doc.body.children){
  const rect=block.getBoundingClientRect();
  if(rect.height<=PDF_HEIGHT-2){add(rect);continue}
  // Oversized paragraphs/figure captions split only between complete text lines.
  const walk=node=>{
   if(node.nodeType===3){
    const range=doc.createRange();
    for(let i=0;i<node.length;i++){range.setStart(node,i);range.setEnd(node,i+1);for(const r of range.getClientRects())add(r)}
   }else if(node.nodeType===1){
    if(node.matches('img,.katex'))add(node.getBoundingClientRect());
    else for(const child of node.childNodes)walk(child);
   }
  };walk(block);
 }
 // Coalesce overlapping character rectangles into full line bands.
 intervals.sort((a,b)=>a.top-b.top);const merged=[];
 for(const box of intervals){const last=merged.at(-1);if(last&&box.top<last.bottom)last.bottom=Math.max(last.bottom,box.bottom);else merged.push({...box})}
 return merged;
}
export async function pdfArtifact(snapshot,cssUrl,{signal}={}){
 let frame,canvas;
 try{
  const [{jsPDF},{default:html2canvas}]=await Promise.all([import('jspdf'),import('html2canvas')]);
  checkAbort(signal);frame=await createExportFrame(snapshot,cssUrl,{signal});
  const doc=frame.contentDocument;
  // Fit unusually wide/tall math as a unit; images retain aspect ratio via CSS.
  for(const node of doc.querySelectorAll('.equation,pre,.katex-display')){
   const rect=node.getBoundingClientRect(),width=Math.max(rect.width,node.scrollWidth);
   const scale=Math.min(1,PDF_WIDTH/width,(PDF_HEIGHT-4)/rect.height);
   if(scale<1)node.style.zoom=String(scale);
  }
  const height=Math.ceil(doc.body.getBoundingClientRect().height);
  const pages=planPdfPages(height,exportIntervals(doc));
  const pdf=new jsPDF({unit:'mm',format:'a4',compress:true});
  for(const [index,page] of pages.entries()){
   checkAbort(signal);
   canvas=await html2canvas(doc.body,{backgroundColor:'#fff',scale:2,width:PDF_WIDTH,height:page.height,x:0,y:page.top,scrollX:0,scrollY:0,windowWidth:PDF_WIDTH,windowHeight:1123,logging:false});
   checkAbort(signal);
   if(index)pdf.addPage();
   pdf.addImage(canvas,'PNG',18,18,174,page.height*174/PDF_WIDTH,undefined,'FAST');
   canvas.width=canvas.height=0;canvas=null;
   await new Promise(resolve=>setTimeout(resolve,0));
  }
  checkAbort(signal);return {blob:pdf.output('blob'),filename:snapshot.filename+'.pdf'};
 }finally{if(canvas)canvas.width=canvas.height=0;frame?.remove()}
}
