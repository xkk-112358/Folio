import test from 'node:test';
import assert from 'node:assert/strict';
import {MAX_PDF_LINKS,safePdfUrl,pdfLinkOverlays,resolvePdfDestination,scrollToPdfDestination} from './pdf-links.js';
const viewport={width:600,height:800,convertToViewportPoint:(x,y)=>[x,800-y],convertToViewportRectangle:([x,y,r,t])=>[x,800-y,r,800-t]};
const link={subtype:'Link',rect:[60,600,180,640],dest:'citation'};
const doc={numPages:6,getDestination:async()=>[{num:10,gen:0},{name:'XYZ'},0,600,null],getPageIndex:async()=>3,getPage:async()=>({view:[0,0,600,800],getViewport:()=>viewport})};
test('external links allow only absolute web/mail URLs and reject active/local protocols',()=>{
 for(const url of ['https://example.org/paper','http://example.org','mailto:author@example.org'])assert.ok(safePdfUrl(url));
 for(const url of ['javascript:alert(1)','file:///C:/secret','data:text/html,hi','vbscript:msgbox(1)','//example.org','relative.pdf','java\nscript:alert(1)','https://good.org\u0000.evil'])assert.equal(safePdfUrl(url),null);
});
test('native annotation rectangles convert, normalize, clip, and stay bounded',()=>{
 const links=pdfLinkOverlays([link,{...link,rect:[-10,900,60,720]},{...link,subtype:'Text'},{...link,noView:true},{...link,rect:[0,0,NaN,10]},{...link,rect:[0,0,0,10]},{...link,dest:undefined,url:'javascript:alert(1)'}],viewport);
 assert.equal(links.length,2);for(const [key,value] of Object.entries({left:10,top:20,width:20,height:5}))assert.ok(Math.abs(parseFloat(links[0].style[key])-value)<1e-10);
 assert.deepEqual(links[1].style,{left:'0%',top:'0%',width:'10%',height:'10%'});
 assert.equal(pdfLinkOverlays(Array(MAX_PDF_LINKS+30).fill(link),viewport).length,MAX_PDF_LINKS);
 assert.deepEqual(pdfLinkOverlays([],viewport),[]);
});
test('named refs and explicit zero-based page indices resolve to normalized offsets',async()=>{
 assert.deepEqual(await resolvePdfDestination(doc,'citation'),{page:4,offset:.25});
 assert.deepEqual(await resolvePdfDestination(doc,[1,{name:'FitH'},400]),{page:2,offset:.5});
 assert.deepEqual(await resolvePdfDestination(doc,[0,{name:'FitR'},0,100,200,600]),{page:1,offset:.25});
 assert.deepEqual(await resolvePdfDestination(doc,[5,{name:'Fit'}]),{page:6,offset:0});
 assert.deepEqual(await resolvePdfDestination(doc,[2,{name:'XYZ'},null,null,null]),{page:3,offset:0});
 assert.deepEqual(await resolvePdfDestination(doc,[2,{name:'FitBH'},-200]),{page:3,offset:1});
});
test('destinations use rotated/cropped viewport coordinates and reject broken targets',async()=>{
 const rotated={...doc,getPage:async()=>({view:[20,30,620,830],getViewport:()=>({height:600,convertToViewportPoint:(x,y)=>[y-30,x-20]})})};
 assert.deepEqual(await resolvePdfDestination(rotated,[1,{name:'XYZ'},320,600]),{page:2,offset:.5});
 for(const dest of [null,[],[6,{name:'Fit'}],[-1,{name:'Fit'}],[0,{name:'Bogus'}],[0,{name:'FitR'},1]])assert.equal(await resolvePdfDestination(doc,dest),null);
 assert.equal(await resolvePdfDestination({...doc,getDestination:async()=>null},'missing'),null);
 assert.equal(await resolvePdfDestination({...doc,getPageIndex:async()=>{throw Error('bad ref')}},'bad'),null);
});
test('installed PDF.js reads native annotations and resolves named and explicit references',async()=>{
 const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
 const objects=[
  '<< /Type /Catalog /Pages 2 0 R /Names << /Dests << /Names [(cite) [4 0 R /XYZ 0 600 null]] >> >> >>',
  '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Annots [5 0 R 6 0 R 7 0 R] >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] >>',
  '<< /Type /Annot /Subtype /Link /Rect [60 600 180 640] /Dest (cite) >>',
  '<< /Type /Annot /Subtype /Link /Rect [60 500 180 540] /A << /S /URI /URI (https://example.org/paper) >> >>',
  '<< /Type /Annot /Subtype /Link /Rect [60 400 180 440] /Dest [4 0 R /FitH 400] >>'
 ];
 let pdf='%PDF-1.7\n';const offsets=[0];
 objects.forEach((object,i)=>{offsets.push(Buffer.byteLength(pdf));pdf+=`${i+1} 0 obj\n${object}\nendobj\n`});
 const xref=Buffer.byteLength(pdf);pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`;
 pdf+=offsets.slice(1).map(offset=>`${String(offset).padStart(10,'0')} 00000 n \n`).join('');
 pdf+=`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
 const task=getDocument({data:new Uint8Array(Buffer.from(pdf)),isEvalSupported:false});
 try{
  const actual=await task.promise,page=await actual.getPage(1),annotations=await page.getAnnotations({intent:'display'});
  const links=pdfLinkOverlays(annotations,page.getViewport({scale:1.5}));
  assert.equal(links.length,3);assert.equal(links[1].href,'https://example.org/paper');
  assert.deepEqual(await resolvePdfDestination(actual,links[0].dest),{page:2,offset:.25});
  assert.deepEqual(await resolvePdfDestination(actual,links[2].dest),{page:2,offset:.5});
 }finally{await task.destroy()}
});
test('same-pane scrolling selects exact page in shared pairs, includes offset, and repeats',()=>{
 const makeArea=()=>({scrollTop:100,clientTop:2,getBoundingClientRect:()=>({top:40}),scrollTo({top,behavior}){assert.equal(behavior,'auto');this.scrollTop=top},querySelector(selector){const page=Number(selector.match(/\d+/)[0]);return page===4?{querySelector:s=>s==='[data-pdf-surface]'?{getBoundingClientRect:()=>({top:42+1200-this.scrollTop,height:1000})}:null}:null}});
 const left=makeArea(),right=makeArea();
 assert.equal(scrollToPdfDestination(right,{page:4,offset:.6}),true);assert.equal(right.scrollTop,1784);assert.equal(left.scrollTop,100);
 right.scrollTop=450;scrollToPdfDestination(right,{page:4,offset:.6});assert.equal(right.scrollTop,1784);
 scrollToPdfDestination(left,{page:4,offset:0});assert.equal(left.scrollTop,1184);assert.equal(right.scrollTop,1784);
 assert.equal(scrollToPdfDestination(left,{page:7,offset:0}),false);
});
