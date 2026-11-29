import {test} from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {readerSnapshot,prepareReaderExport,readerMarkdown,markdownArtifact,readerExportHtml,planPdfPages} from '../src/reader-export.js';
test('PDF pagination covers the full document and keeps blocks and lines intact',()=>{
 const intervals=[{top:0,bottom:80},{top:90,bottom:130},{top:140,bottom:180},{top:190,bottom:230},{top:240,bottom:280}];
 const pages=planPdfPages(290,intervals,100);
 assert.deepEqual(pages,[{top:0,height:90},{top:90,height:100},{top:190,height:100}]);
 assert.equal(pages.reduce((n,p)=>n+p.height,0),290);
 for(const p of pages)assert.ok(!intervals.some(b=>b.top<p.top+p.height&&b.bottom>p.top+p.height));
 assert.throws(()=>planPdfPages(200,[{top:0,bottom:200}],100),/安全分页/);
});
const paper={source:'local',pages:[{number:1,width:595}],blocks:[{id:'title',type:'title',page:1,text:'Synthetic export'},{id:'p',type:'paragraph',page:1,text:'Original'},{id:'eq',type:'equation',page:1,latex:'old'},{id:'fig',type:'figure',page:1,text:'Figure description'}],references:[{id:'ref',number:1,page:1,text:'Synthetic reference'}],footnotes:[{id:'note',number:1,page:1,text:'Synthetic note'}]};
test('snapshot preserves overrides, translation, order, references and notes once',()=>{
 const snapshot=readerSnapshot({paper,crops:{fig:{beforeId:'p'}},translationMode:true,effectiveBlock:b=>({...b,text:b.id==='p'?'Translated override':b.text})});
 assert.deepEqual(snapshot.blocks.map(b=>b.id),['title','fig','p','eq','ref']);assert.equal(snapshot.footnotes.length,1);
 const md=readerMarkdown(snapshot).text;assert.match(md,/Translated override/);assert.equal(md.match(/Synthetic reference/g).length,1);assert.match(md,/Synthetic note/);assert.match(md,/未翻译/);
});
test('saved formulas override block latex and DOCX retains missing graphic text',async()=>{
 const prior=globalThis.fetch;globalThis.fetch=async()=>({ok:true,json:async()=>({eq:'x^2'})});
 try{const output=await prepareReaderExport(readerSnapshot({paper,crops:{},effectiveBlock:b=>b}),{documentId:'fixture',documentType:'docx'});const md=readerMarkdown(output).text;assert.match(md,/x\^2/);assert.doesNotMatch(md,/old/);assert.match(md,/缺图/);assert.match(md,/Figure description/);assert.equal((await markdownArtifact(output)).filename,'Synthetic export-文本.md')}finally{globalThis.fetch=prior}
});
test('ZIP contains relative images and full markdown; export escapes injected HTML',async()=>{
 const snapshot={filename:'fixture',mode:'文本',footnotes:[],blocks:[{type:'paragraph',text:'<script>alert(1)</script> $x^2$'},{type:'figure',image:'data:image/png;base64,aGVsbG8=',page:1}]};
 const artifact=await markdownArtifact(snapshot);const zip=await JSZip.loadAsync(await artifact.blob.arrayBuffer());assert.equal(await zip.file('images/image-1.png').async('string'),'hello');assert.match(await zip.file('fixture.md').async('string'),/images\/image-1.png/);
 const html=readerExportHtml(snapshot,'/assets/katex.css');assert.doesNotMatch(html,/<script>/);assert.match(html,/&lt;script&gt;/);assert.match(html,/class="katex"/);assert.doesNotMatch(html,/(?:src|href)="https?:\/\//);
});
test('formula read failure fails export rather than silently using stale formula',async()=>{const prior=globalThis.fetch;globalThis.fetch=async()=>({ok:false});try{await assert.rejects(()=>prepareReaderExport(readerSnapshot({paper,crops:{},effectiveBlock:b=>b}),{documentId:'fixture'}),/公式失败/)}finally{globalThis.fetch=prior}});
