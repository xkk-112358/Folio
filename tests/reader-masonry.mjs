import test from 'node:test';
import assert from 'node:assert/strict';
import {pageGridPositions,visibleReaderPage,cropDisplayGeometry,cropRenderGeometry,paginateReaderBlocks} from '../src/reader-layout.js';
test('uneven pages retain alternating columns and independent vertical progress',()=>{
 assert.deepEqual(pageGridPositions([1000,100,150.2,200]),[{column:1,start:1,span:1000},{column:2,start:1,span:100},{column:1,start:1025,span:151},{column:2,start:125,span:200}]);
 assert.equal(pageGridPositions([0])[0].span,1);
});
test('visible page follows visual top, not an earlier tall DOM page',()=>{
 const pages=[{page:1,top:-900,bottom:1100},{page:2,top:-900,bottom:-700},{page:3,top:1124,bottom:1500},{page:4,top:24,bottom:400}];
 assert.equal(visibleReaderPage(pages,40,700,1).page,4);
 assert.equal(visibleReaderPage([{page:1,top:24,bottom:500},{page:2,top:24,bottom:500}],40,700,2).page,2);
 assert.equal(visibleReaderPage([],40,700),null);
});
test('long text is partitioned once, in order, without omissions',()=>{
 const blocks=[{length:235,split:true},{length:1,split:false},{length:78,split:true}];
 const frames=paginateReaderBlocks(blocks,100,(i,a,b)=>i===1?75:(b-a)*2);
 for(let i=0;i<blocks.length;i++){
  const fragments=frames.flat().filter(f=>f.index===i);
  assert.equal(fragments[0].start,0);
  assert.equal(fragments.at(-1).end,blocks[i].length);
  fragments.slice(1).forEach((f,j)=>assert.equal(f.start,fragments[j].end));
 }
 frames.forEach(frame=>assert.ok(frame.reduce((sum,f)=>sum+(f.index===1?75:(f.end-f.start)*2),0)<=100));
});
test('atomic oversized units terminate with accessible overflow and headings keep next',()=>{
 const frames=paginateReaderBlocks([{length:1},{length:1,keepWithNext:true},{length:20,split:true},{length:1}],100,(i,a,b)=>i===0?70:i===1?20:i===3?150:(b-a)*3);
 assert.equal(frames[0].length,1);
 assert.equal(frames[1][0].index,1);
 assert.equal(frames.at(-1)[0].overflow,true);
});
test('new translation length and resized capacity produce fresh complete plans',()=>{
 for(const length of [15,800,4])for(const capacity of [80,140]){
  const frames=paginateReaderBlocks([{length,split:true}],capacity,(_i,a,b)=>(b-a)*4);
  assert.equal(frames.flat().reduce((n,f)=>n+f.end-f.start,0),length);
 }
});

test('rotation reserves full crop aspect ratio without changing high-resolution rendering',()=>{
 for(const rotation of [0,90,180,270]){
  const display=cropDisplayGeometry([10,20,20,200],rotation);
  assert.deepEqual(display,rotation%180?{width:200,height:20}:{width:20,height:200});
  const rendered=cropRenderGeometry([10,20,20,200],rotation,display.width*3);
  assert.equal(rendered.width,display.width*3);assert.equal(rendered.height,display.height*3);
 }
});
