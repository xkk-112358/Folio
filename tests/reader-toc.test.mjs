import {test} from 'node:test';
import assert from 'node:assert/strict';
import {recognizeToc,mapTocTargets,pdfTocMetadata} from '../src/reader-toc.js';
const blocks=[{id:'contents',type:'heading',page:1,text:'Contents'},{id:'entry',type:'paragraph',page:1,text:'1.2 Assumptions on the distribution of the covariates . 5'},{id:'next',type:'paragraph',page:1,text:'2 Methods .... 12'},{id:'heading',type:'heading',page:8,text:'1.2 Assumptions on the distribution of the covariates'}];
test('separates printed labels and uses exact unique heading, not printed page',()=>{
 const entries=recognizeToc(blocks),mapped=mapTocTargets(entries,blocks);
 assert.deepEqual(mapped.get('entry'),{title:blocks[3].text,label:'5',level:2,target:{id:'heading',page:8}});
 assert.equal(mapped.get('next').target,undefined);
});
test('native destinations win; explicit unique page labels support roman numerals',()=>{
 const entries=recognizeToc(blocks);
 assert.equal(mapTocTargets(entries,blocks,[],[{title:blocks[3].text,page:9}]).get('entry').target.page,9);
 const roman=[{id:'h',type:'heading',page:1,text:'目录'},{id:'r',type:'paragraph',page:1,text:'Preface iii'}];
 assert.equal(mapTocTargets(recognizeToc(roman),roman,['i','ii','iii']).get('r').target.page,3);
 assert.equal(mapTocTargets(recognizeToc(roman),roman,['iii','iii']).get('r').target,undefined);
});
test('retains formula source and derives nested section levels',()=>{
 const rows=[{id:'h',type:'heading',page:1,text:'Contents'},...['1 Overview','1.2 Bounds for $x^2$','1.2.3 Rate $\\\\alpha$','第二章 方法','第一节 假设'].map((text,i)=>({id:String(i),type:'paragraph',page:1,text:text+' .... 5'}))];
 const entries=recognizeToc(rows);
 assert.deepEqual([...entries.values()].map(e=>e.level),[1,2,3,1,2]);
 assert.equal(entries.get('1').title,'1.2 Bounds for $x^2$');
 assert.equal(mapTocTargets(entries,rows,[],[{title:'1.2 Bounds for $x^2$',page:9,level:4}]).get('1').level,4);
});
test('ordinary prose and isolated page-like endings are not directory rows',()=>{
 assert.equal(recognizeToc([{id:'p',type:'paragraph',page:1,text:'We collected data in 2024'}]).size,0);
});
test('native metadata resolves bookmarks and tolerates absent metadata',async()=>{
 const data=await pdfTocMetadata({numPages:20,getPageLabels:async()=>null,getOutline:async()=>[{title:'Methods',dest:[7,{name:'Fit'}]}]});
 assert.deepEqual(data,{labels:[],bookmarks:[{title:'Methods',page:8,level:1}]});
});
