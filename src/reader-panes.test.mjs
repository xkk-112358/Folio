import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {normalizeReferences} from './reader-layout.js';
test('numbered bibliography recovers existing OCR targets without treating ordinary lists as references',()=>{
 const blocks=[{id:'ordinary',type:'paragraph',text:'1. Step one',page:1},{id:'heading',type:'heading',text:'References',page:2},{id:'r1',type:'paragraph',text:'1. Author. Paper.',page:2},{id:'r2',type:'paragraph',text:'[ 2 ] Another paper.',page:3},{id:'appendix',type:'heading',text:'Appendix',page:4},{id:'other',type:'paragraph',text:'3. Experiment',page:4}];
 const paper=normalizeReferences({blocks,references:[]});assert.deepEqual(paper.references.map(r=>[r.id,r.number,r.page]),[['r1',1,2],['r2',2,3]]);assert.equal(blocks[2].type,'paragraph');assert.equal(normalizeReferences(paper).references.length,2);
});
const result=await build({entryPoints:[new URL('./OriginalPanes.jsx',import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,'$1')],bundle:true,write:false,format:'esm',platform:'node'});
const {nextOriginalPage,scrollWithinPane}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
test('shared PDF pairs advance together and stop on the odd last page',()=>{assert.equal(nextOriginalPage(1,5,2,false,true),3);assert.equal(nextOriginalPage(3,5,2,false,true),5);assert.equal(nextOriginalPage(5,5,2,false,true),null);assert.equal(nextOriginalPage(5,5,2,false,false),3);assert.equal(nextOriginalPage(1,5,2,false,false),null);assert.equal(nextOriginalPage(4,4,2,false,true),null)});
test('independent and single PDF panes advance one page',()=>{assert.equal(nextOriginalPage(2,5,2,true,true),3);assert.equal(nextOriginalPage(2,5,1,false,true),3);assert.equal(nextOriginalPage(1,1,2,true,true),null)});
test('reference positioning stays inside its own target pane in both directions and repeats',()=>{const pane=()=>({scrollTop:140,getBoundingClientRect:()=>({top:80}),scrollTo({top}){this.scrollTop=top}});const left=pane(),right=pane();const node=(area,target)=>({closest:s=>s==='.text-reader-pane'?area:null,getBoundingClientRect:()=>({top:80+target-area.scrollTop})});scrollWithinPane(node(right,900));assert.equal(right.scrollTop,876);assert.equal(left.scrollTop,140);right.scrollTop=200;scrollWithinPane(node(right,900));assert.equal(right.scrollTop,876);scrollWithinPane(node(left,500));assert.equal(left.scrollTop,476);assert.equal(right.scrollTop,876);scrollWithinPane(null);assert.equal(right.scrollTop,876)});
