import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {validateVisionPage,validateLayout,mapRegion,regionPrompt,splitRegion,visionSource,parseVisionJSON,VisionValidationError} from '../vision.mjs';

import {readerBlocks,cropRenderGeometry} from '../src/reader-layout.js';

test('author text can be derived only from validated author fields',()=>{
  const page={number:1,width:600,height:800};
  const author={type:'authors',rect:[0,0,100,50],authors:[{name:'A. Author',affiliations:['Institute'],email:'a@example.test'}]};
  const validate=block=>validateVisionPage({page:1,blocks:[block]},page)[0];
  assert.equal(validate(author).text,'A. Author\nInstitute\na@example.test');
  assert.equal(validate({...author,text:'Printed author text'}).text,'Printed author text');
  assert.throws(()=>validate({...author,text:42}),/text/);
  assert.throws(()=>validate({...author,authors:[{name:''}]}),/name/);
  assert.throws(()=>validate({type:'paragraph',rect:author.rect}),/text/);
});

test('captions inherit wide graphics without moving or duplicating references',()=>{
  const blocks=[
    {id:'caption',type:'caption',page:1,text:'Table 2',rect:[100,10,150,20]},
    {id:'table',type:'table',page:1,rect:[20,35,550,150]},
    {id:'ref',type:'reference',page:1,number:1,text:'Author. Full title. Venue. DOI.'},
    {id:'note',type:'footnote',page:1,text:'Sidebar only'},
    {id:'other-caption',type:'caption',page:2,text:'Figure 1',rect:[100,10,150,20]}
  ];
  const paper={pages:[{number:1,width:600}],blocks,references:[blocks[2]]};
  const out=readerBlocks(paper);
  assert.deepEqual(out.map(b=>b.id),['caption','table','ref','other-caption']);
  assert.equal(out[0].spanning,true);assert.equal(out[3].spanning,undefined);
  assert.equal(out[2].text,blocks[2].text);assert.equal(blocks[0].spanning,undefined);
  const explicit=readerBlocks({...paper,blocks:[{...blocks[0],rect:[0,700,30,20]},{...blocks[1],captionId:'caption'}]});
  assert.equal(explicit[0].spanning,true);
  const override=readerBlocks(paper,{table:{rect:[25,40,500,120],rotation:270,beforeId:'caption'}});
  assert.equal(override[0].id,'table');assert.equal(override[0].rotation,270);
  assert.deepEqual(override[0].rect,[25,40,500,120]);
});

test('clockwise crop transforms fit all four corners and size sideways crops',()=>{
  for(const rotation of [0,90,180,270]){
    const rect=[10,20,100,50],g=cropRenderGeometry(rect,rotation,200);
    assert.equal(g.width,200);assert.equal(g.height,rotation%180?400:100);
    const [a,b,c,d,e,f]=g.transform;
    const points=[[10,20],[110,20],[10,70],[110,70]].map(([x,y])=>[a*x*g.scale+c*y*g.scale+e,b*x*g.scale+d*y*g.scale+f]);
    assert.equal(Math.min(...points.map(p=>p[0])),0);assert.equal(Math.max(...points.map(p=>p[0])),g.width);
    assert.equal(Math.min(...points.map(p=>p[1])),0);assert.equal(Math.max(...points.map(p=>p[1])),g.height);
    if(rotation===90)assert.deepEqual(points[0],[200,0]);
    if(rotation===270)assert.deepEqual(points[0],[0,400]);
  }
});

const page={number:1,width:595,height:842};
const block=(type,extra={})=>({type,text:'Visual OCR evidence',rect:[0,0,100,30],...extra});
const regions=[{type:'paragraph',rect:[300,40,200,100]},{type:'paragraph',rect:[10,40,200,100]},{type:'algorithm',rect:[10,200,500,300]},{type:'table',rect:[10,510,500,200]},{type:'figure',rect:[10,720,200,100]}];
test('actionable field diagnostics, strict fences and bounded coordinate roundoff',()=>{
  const check = b => validateVisionPage({page:1,blocks:[b]},page);
  for(const number of [undefined,0,-1,1.5,'1','invalid',Number.MAX_SAFE_INTEGER+1]) {
    assert.throws(()=>check(block('footnote',{number})),/blocks\[0\]\.number:/);
  }
  for(const number of [2,'*','†','‡','**','§','¶','‖']) {
    assert.equal(check(block('footnote',{number}))[0].number,number);
    assert.equal(check(block('paragraph',{runs:[{text:'note',noteNumber:number}]}))[0].runs[0].noteNumber,number);
  }
  assert.throws(()=>check(block('reference',{number:'invalid'})),/blocks\[0\]\.number:/);
  assert.throws(()=>check(block('authors',{authors:[{name:'A',email:'',affiliations:[42]}]})),/blocks\[0\]\.authors\[0\]\.affiliations\[0\]:/);
  assert.throws(()=>check(block('private-content')),e=>e instanceof VisionValidationError && e.message.startsWith('blocks[0].type:') && !e.message.includes('private-content'));
  const json=JSON.stringify({page:1,blocks:[block('footnote',{number:1})]});
  for(const source of [json,'```json\n'+json+'\n```','```\r\n'+json+'\r\n```']) assert.deepEqual(parseVisionJSON(source),JSON.parse(json));
  for(const source of ['[]','null','```json\n'+json+'\n``` extra','prefix '+json,'```json\n'+json+'\n```\n```json\n{}\n```','{"private-content":']) assert.throws(()=>parseVisionJSON(source),e=>e instanceof VisionValidationError && !e.message.includes('private-content'));
  assert.deepEqual(check(block('paragraph',{rect:[-0.0000005,0,595.000001,30]}))[0].rect,[0,0,595,30]);
  assert.deepEqual(check(block('paragraph',{rect:[0,-0.0000005,100,842.000001]}))[0].rect,[0,0,100,842]);
  assert.throws(()=>check(block('paragraph',{rect:[-0.000002,0,10,10]})),/blocks\[0\]\.rect\[0\]:/);
  assert.throws(()=>check(block('paragraph',{rect:[0,0,595.000002,10]})),/blocks\[0\]\.rect\[2\]: x \+ width 必须 <= 595/);
  assert.throws(()=>check(block('paragraph',{rect:[0,0,0,10]})),/width 必须 > 0/);
  assert.throws(()=>check(block('paragraph',{rect:[0,0,NaN,10]})),/必须是有限数值/);
  assert.throws(()=>validateLayout({page:1,regions:[{type:'table',rect:[0,0,596,10]}]},page),/regions\[0\]\.rect\[2\]:/);
});

test('regional text uses crop provenance while mixed equations remain strict',()=>{
  const p={...page,number:2};
  const region=validateLayout({page:2,regions:Array(3).fill({type:'paragraph',rect:[40,200,350,104]})},p)[2];
  const textBlocks=[
    {type:'paragraph',text:'First'},
    {type:'paragraph',text:'Second',rect:[0,80,350,30],runs:[{text:'Second',noteNumber:8}]},
    {type:'title',text:'Title',rect:null},
    {type:'heading',text:'Heading',level:2,rect:'unused'},
    {type:'authors',text:'Author',authors:[{name:'A',email:'',affiliations:['Lab']}],rect:[-1,0,999,5]},
    {type:'caption',text:'Caption',rect:[0,0,1,1]},
    {type:'reference',text:'Full original reference',number:7},
    {type:'footnote',text:'Original note',number:8}
  ];
  const equation={type:'equation',text:'Formula',latex:'x^2',rect:[10,20,50,30]};
  const input={page:2,blocks:[...textBlocks,equation]},snapshot=structuredClone(input);
  const mapped=mapRegion(input,p,region);
  assert.deepEqual(input,snapshot);
  assert.equal(region.id,'p2-r3');
  mapped.slice(0,-1).forEach((b,i)=>{
    assert.deepEqual(b.rect,region.rect);assert.equal(b.coordinatePrecision,'region');
    assert.equal(b.text,textBlocks[i].text);assert.equal(b.id,`v-p2-r3-b${i+1}`);
    assert.equal(b.pageWidth,p.width);assert.equal(b.pageHeight,p.height);
  });
  assert.deepEqual(mapped[1].runs,textBlocks[1].runs);
  assert.deepEqual(mapped[4].authors,textBlocks[4].authors);
  assert.equal(mapped[6].number,7);assert.equal(mapped[7].number,8);
  assert.deepEqual(mapped.at(-1).rect,[50,220,50,30]);
  assert.equal(mapped.at(-1).coordinatePrecision,undefined);
  assert.deepEqual(mapRegion(input,p,region),mapped);
  const rendered=readerBlocks({pages:[p],blocks:mapped,references:[mapped[6]]});
  assert.deepEqual(rendered.map(b=>b.id),mapped.filter(b=>b.type!=='footnote').map(b=>b.id));
  // Caption spanning describes its source region extent, not an exact text box.
  assert.equal(rendered.find(b=>b.type==='caption').spanning,true);
  for(const rect of [undefined,[0,80,50,30],[-1,0,50,30],[0,0,351,30]])
    assert.throws(()=>mapRegion({page:2,blocks:[textBlocks[0],{...equation,rect}]},p,region),/blocks\[1\]\.rect/);
  for(const b of [null,[],42,'text',false])
    assert.throws(()=>mapRegion({page:2,blocks:[b]},p,region),/blocks\[0\]:/);
  for(const [b,field] of [
    [{type:'paragraph'},'text'],[{type:'paragraph',text:42},'text'],
    [{type:'paragraph',text:'x'.repeat(30001)},'text'],
    [{type:'heading',text:'H',level:0},'level'],
    [{type:'authors',text:'A',authors:[{name:'A',email:'',affiliations:[42]}]},'authors'],
    [{type:'reference',text:'R',number:'7'},'number'],
    [{type:'footnote',text:'N',number:'invalid'},'number'],
    [{type:'paragraph',text:'P',runs:[{text:'P',noteNumber:'invalid'}]},'runs'],
    [{type:'paragraph',text:'P',runs:[{text:42}]},'runs']
  ]) assert.throws(()=>mapRegion({page:2,blocks:[b]},p,region),e=>e instanceof VisionValidationError && e.message.startsWith(`blocks[0].${field}`));
  assert.throws(()=>mapRegion({...input,page:1},p,region),/page:/);
  assert.throws(()=>validateVisionPage({page:2,blocks:[textBlocks[0]]},p),/rect:/);
  const prompt=regionPrompt(p,region);
  assert.match(prompt,/do NOT return rect/);assert.match(prompt,/Equations MUST include accurate local rect/);
  assert(!prompt.includes('Every block requires type, text, rect'));
});

test('strict schemas, bounded split, graphic preservation and original coordinate mapping',()=>{
  const valid=[block('authors',{authors:[{name:'Test',affiliations:['Lab'],email:''}]}),block('equation',{latex:'x^2'}),block('algorithm'),block('reference',{number:1}),block('heading',{level:2})];
  const out=validateVisionPage({page:1,blocks:valid},page);assert.equal(out[2].kind,'algorithm');
  for(const b of [block('unknown'),block('equation',{latex:3}),block('heading',{level:0}),block('reference',{number:'1'}),block('paragraph',{rect:[0,0,600,10]})])assert.throws(()=>validateVisionPage({page:1,blocks:[b]},page));
  const layout=validateLayout({page:1,regions},page);
  assert.deepEqual(mapRegion({page:1,blocks:[block('paragraph')]},page,layout[0])[0].rect,[300,40,200,100]);
  assert.deepEqual(validateLayout({page:1,regions:[{type:'paragraph',rect:[0,0,595,842]}]},page)[0].rect,[0,0,595,842]);
  assert.throws(()=>validateLayout({page:1,regions:Array(97).fill(regions[0])},page));
  assert.throws(()=>validateLayout({page:1,regions:[{type:'table',rect:[0,0,600,842]}]},page));
  for(const r of layout.slice(2))assert.equal(splitRegion(r),null);
  const child=splitRegion(layout[0])[1];assert.deepEqual(child.rect,[300,90,200,50]);assert.equal(splitRegion(splitRegion(child)[0]),null);
  assert.throws(()=>mapRegion({page:1,blocks:[block('paragraph')]},page,layout[2]));
  assert.throws(()=>mapRegion({page:1,blocks:[]},page,layout[0]));
});
test('rotation validates strictly, maps without changing coordinates and falls back to layout',()=>{
  for(const rotation of [0,90,180,270]){
    const region=validateLayout({page:1,regions:[{type:'algorithm',rect:[10,200,500,300],rotation}]},page)[0];
    assert.equal(region.rotation,rotation);
    const mapped=mapRegion({page:1,blocks:[block('algorithm')]},page,region)[0];
    assert.equal(mapped.rotation,rotation);assert.deepEqual(mapped.rect,region.rect);
    assert.equal(mapRegion({page:1,blocks:[block('algorithm',{rotation:0})]},page,region)[0].rotation,0);
    assert.equal(validateVisionPage({page:1,blocks:[block('table',{rotation})]},page)[0].rotation,rotation);
  }
  for(const rotation of [-90,360,45,'90',null,NaN]){
    assert.throws(()=>validateVisionPage({page:1,blocks:[block('figure',{rotation})]},page));
    assert.throws(()=>validateLayout({page:1,regions:[{type:'figure',rect:[0,0,100,100],rotation}]},page));
  }
});

test('durable layout and region lifecycle, bounded truncation, namespaces, config/delete safety and legacy cache',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'folio-vision-'));
  let child,mode='good',calls=[],hold,held;
  const upstream=createServer(async(req,res)=>{
    let raw='';for await(const part of req)raw+=part;
    const body=JSON.parse(raw),prompt=body.messages[0].content,isLayout=prompt.includes('Analyze ONLY');
    calls.push(body);assert.equal(body.messages[1].content[0].type,'image_url');assert(!('thinking' in body));
    assert.equal(body.max_tokens,isLayout?4096:16384);
    if(mode==='hold'){held?.();await new Promise(resolve=>{hold=resolve});}
    if(mode==='fail'){res.writeHead(503);res.end('{}');return;}
    const number=Number(prompt.match(/"page":(\d+)/)[1]);
    let payload;
    if(isLayout)payload={page:number,regions};
    if(isLayout && (mode==='layout-invalid' || (mode==='layout-correct' && !prompt.includes('previous layout failed')))) payload={page:number,regions:[{type:'paragraph',rect:[0,787,100,200]}]};
    if(!isLayout) {
      const type=prompt.match(/of type (\w+)/)[1];
      payload={page:number,blocks:[block(type)]};
    }
    if(mode==='empty')payload={page:number,blocks:[]};
    if(mode==='missing')payload={page:number};
    if(mode==='bad')payload={page:1,blocks:[block('equation',{latex:42})]};
    if(mode==='footnote-bad')payload={page:number,blocks:[block('footnote',{number:'invalid',text:'PRIVATE_RAW_SENTINEL'})]};
    if(mode==='footnote-good')payload={page:number,blocks:[block('footnote',{number:8})]};
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({choices:[{finish_reason:mode==='length'?'length':'stop',message:{content:mode==='reasoning'?'':JSON.stringify(payload),...(mode==='reasoning'?{reasoning_content:'thinking'}:{})}}]}));
  });
  upstream.listen(0,'127.0.0.1');await once(upstream,'listening');
  const port=32179,base=`http://127.0.0.1:${port}/api`,config={baseUrl:`http://127.0.0.1:${upstream.address().port}/v1`,model:'mock-vision',visionEnabled:true,disableThinking:true};
  async function start(){child=spawn(process.execPath,['server.mjs'],{cwd:new URL('..',import.meta.url),env:{...process.env,FOLIO_DATA_DIR:dir,FOLIO_PORT:String(port),FOLIO_MINERU_PYTHON:process.execPath,FOLIO_MINERU_RUNNER:new URL('./mineru-mock.mjs',import.meta.url).pathname.replace(/^\/(\w:)/,'$1')},stdio:['ignore','pipe','pipe']});await new Promise((resolve,reject)=>{let err='';child.stderr.on('data',d=>err+=d);child.stdout.on('data',d=>{if(String(d).includes('server ready'))resolve()});child.once('exit',c=>reject(Error('server exited '+c+err)));child.once('error',reject)});}
  async function stop(){const exit=once(child,'exit');child.kill();await exit;child=null;}
  async function request(route,method='GET',body){if(/\/(structure|crops|formulas)$/.test(route)) {const current=await (await fetch(base+'/settings')).json();route+='?source='+(current.visionEnabled?visionSource(current):'local');} const r=await fetch(base+route,{method,headers:body instanceof FormData?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:body instanceof FormData?body:JSON.stringify(body)});return {status:r.status,data:r.status===204?null:await r.json()};}
  async function importFile(name='reading-test.pdf'){const form=new FormData();form.append('files',new Blob([await readFile(new URL('./fixtures/'+name,import.meta.url))]),name);return (await request('/import','POST',form)).data;}
  const image='data:image/jpeg;base64,/9j/2Q==';
  try{
    await start();
    assert.equal((await request('/settings','PUT',config)).status,400);
    assert.equal((await request('/settings','PUT',{...config,apiKey:'mock-key'})).status,200);
    const officeImport=await importFile('双语阅读测试.docx');
    assert.equal(officeImport.errors.length,0);
    assert.equal(officeImport.documents[0].ocrEngine,'mineru');
    await request('/documents/'+officeImport.documents[0].id,'DELETE');
    const doc=(await importFile()).documents[0],url='/documents/'+doc.id,source=(await request(url+'/vision')).data.source;
    const post=(route,data={})=>request(url+route+'?source='+source,'POST',data);
    assert.equal(source,visionSource(config));
    assert.equal((await request(url+'/vision/start','POST',{})).status,400);
    assert.equal((await request(url+'/vision/start?source=wrong','POST',{})).status,409);
    await post('/vision/start');assert.equal(calls.length,0);
    assert.equal((await post('/vision/complete')).status,409);
    assert.equal((await post('/vision/pages/1',{image:'data:image/jpeg;base64,YWJjZA=='})).status,400);
    assert.equal((await post('/vision/pages/1/p1-r1',{image})).status,400);
    mode='length';assert.equal((await post('/vision/pages/1',{image})).status,502);
    assert.deepEqual((await request(url+'/vision')).data.layouts,{});
    mode='layout-invalid';const correctionStart=calls.length;
    assert.equal((await post('/vision/pages/1',{image})).status,502);
    assert.equal(calls.length-correctionStart,2);
    assert.deepEqual((await request(url+'/vision')).data.layouts,{});
    mode='layout-correct';const correctedStart=calls.length;
    assert.equal((await post('/vision/pages/1',{image})).status,200);
    assert.equal(calls.length-correctedStart,2);
    mode='good';
    const count=calls.length;assert.equal((await post('/vision/pages/1')).data.cached,true);assert.equal(calls.length,count);
    assert.equal((await post('/vision/pages/1/__proto__',{image})).status,400);
    assert.equal((await post('/vision/pages/1/p1-r99',{image})).status,400);
    assert.equal((await post('/vision/pages/1/p1-r1',{image})).status,200);
    for(const kind of ['fail','bad','reasoning']){mode=kind;assert.equal((await post('/vision/pages/1/p1-r2',{image})).status,502);}
    await stop();await start();mode='good';
    const status=(await request(url+'/vision')).data;assert.deepEqual(status.completedPages,[]);assert(status.layouts[1].regions[0].blocks);
    const before=calls.length;assert.equal((await post('/vision/pages/1/p1-r1')).data.cached,true);assert.equal(calls.length,before);
    assert.equal((await post('/vision/complete')).status,409);assert.equal((await request(url+'/structure')).status,409);
    assert.equal((await request('/library')).data.documents[0].pages[0].text,'');
    // Only text is split. Parent is never transcribed again; restart preserves the tree.
    mode='length';assert.equal((await post('/vision/pages/1/p1-r2',{image})).data.split,true);
    await stop();await start();
    mode='good';assert.equal((await post('/vision/pages/1/p1-r2')).data.cached,true);
    for(const id of ['p1-r2-1','p1-r2-2','p1-r3','p1-r4','p1-r5'])assert.equal((await post('/vision/pages/1/'+id,{image})).status,200);
    const complete=await post('/vision/complete');assert.equal(complete.status,200);
    const blocks=complete.data.blocks;
    assert.deepEqual(blocks.map(b=>b.id),['v-p1-r1-b1','v-p1-r2-1-b1','v-p1-r2-2-b1','v-p1-r3-b1','v-p1-r4-b1','v-p1-r5-b1']);
    assert.deepEqual(blocks[0].rect,[300,40,200,100]);assert.deepEqual(blocks[2].rect,[10,90,200,50]);
    assert.equal(blocks[3].kind,'algorithm');assert.deepEqual(blocks[3].rect,regions[2].rect);
    assert.match((await request('/library')).data.documents[0].pages[0].text,/Visual OCR/);
    assert.equal((await request(url+'/crops?source='+source,'PUT',{blockId:blocks[3].id,rect:[20,20,100,50]})).status,200);
    await request('/settings','PUT',{...config,model:'other'});
    assert.equal((await request(url+'/structure?source='+source)).status,409);assert.deepEqual((await request(url+'/crops')).data,{});
    await request('/settings','PUT',{...config,visionEnabled:false});assert.equal((await request(url+'/structure')).data.source,'local');
    await request('/settings','PUT',config);assert((await request(url+'/crops')).data[blocks[3].id]);
    // Existing version-1 completed caches retain their source, IDs and overrides.
    const legacy={source,pages:[page],results:{1:[{...blocks[0],id:'v-p1-b1'}]},complete:true};
    await writeFile(path.join(dir,doc.id+'.'+source+'.json'),JSON.stringify(legacy));
    await stop();await start();assert.equal((await request(url+'/structure')).data.blocks[0].id,'v-p1-b1');
    // Two pages must both finish before any retrieval text is published.
    const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>'];
    let pdf='%PDF-1.4\n';const offsets=[];
    objects.forEach((o,i)=>{offsets.push(Buffer.byteLength(pdf));pdf+=`${i+1} 0 obj\n${o}\nendobj\n`;});
    const xref=Buffer.byteLength(pdf);pdf+='xref\n0 5\n0000000000 65535 f \n'+offsets.map(o=>String(o).padStart(10,'0')+' 00000 n \n').join('')+`trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
    const form=new FormData();form.append('files',new Blob([pdf]),'two-pages.pdf');
    const multi=(await request('/import','POST',form)).data.documents[0],multiUrl='/documents/'+multi.id;
    const mp=(suffix)=>request(multiUrl+suffix+'?source='+source,'POST',{image});
    await mp('/vision/start');await mp('/vision/pages/1');
    for(let i=1;i<=5;i++)await mp('/vision/pages/1/p1-r'+i);
    assert.equal((await mp('/vision/complete')).status,409);
    assert((await request('/library')).data.documents.find(d=>d.id===multi.id).pages.every(p=>p.text===''));
    await stop();await start();assert.deepEqual((await request(multiUrl+'/vision')).data.completedPages,[1]);
    await mp('/vision/pages/2');mode='fail';assert.equal((await mp('/vision/pages/2/p2-r1')).status,502);
    mode='good';for(let i=1;i<=5;i++)assert.equal((await mp('/vision/pages/2/p2-r'+i)).status,200);
    assert.equal((await mp('/vision/complete')).data.pages.length,2);
    // Isolated seven-saved/eighth-failed fixture; no real document/cache is accessed.
    const partialDoc=(await importFile()).documents[0],partialUrl='/documents/'+partialDoc.id;
    const savedTypes=['paragraph','title','authors','heading','paragraph','paragraph','footnote'];
    const fixtureRegions=Array.from({length:8},(_,i)=>({id:`p1-r${i+1}`,type:savedTypes[i] || 'footnote',rect:[0,i*80,200,50],depth:0,...(i<7?{blocks:[{...block(savedTypes[i]),id:`v-p1-r${i+1}-b1`,page:1,...(i===6?{number:7}:{})}]}:{})}));
    const fixture={source,pages:[page],results:{},complete:false,layouts:{1:{roots:fixtureRegions.map(r=>r.id),regions:fixtureRegions}}};
    const fixturePath=path.join(dir,partialDoc.id+'.'+source+'.json');
    await writeFile(fixturePath,JSON.stringify(fixture));
    const snapshot=await readFile(fixturePath,'utf8');
    const pp=suffix=>request(partialUrl+suffix+'?source='+source,'POST',{image});
    mode='footnote-bad';
    const failed=await pp('/vision/pages/1/p1-r8');
    assert.equal(failed.status,502);
    assert.match(failed.data.error,/区域 p1-r8 \(footnote\).*blocks\[0\]\.number:/);
    assert(!failed.data.error.includes('PRIVATE_RAW_SENTINEL'));
    assert(!failed.data.error.includes('mock-key'));
    assert.equal(await readFile(fixturePath,'utf8'),snapshot);
    await stop();await start();
    const resumed=(await request(partialUrl+'/vision')).data;
    assert.equal(resumed.layouts[1].regions.filter(r=>r.blocks).length,7);
    assert.deepEqual(resumed.completedPages,[]);
    const savedCalls=calls.length;
    for(let i=1;i<=7;i++)assert.equal((await pp('/vision/pages/1/p1-r'+i)).data.cached,true);
    assert.equal(calls.length,savedCalls);
    mode='footnote-good';assert.equal((await pp('/vision/pages/1/p1-r8')).status,200);
    assert.equal(calls.length,savedCalls+1);
    const after=JSON.parse(await readFile(fixturePath,'utf8'));
    assert.deepEqual(after.layouts[1].regions.slice(0,7),fixtureRegions.slice(0,7));
    assert.equal(after.results[1].length,8);
    // Manual review uses only isolated fixtures, never the real cache.
    const reviewDoc=(await importFile()).documents[0],reviewUrl='/documents/'+reviewDoc.id;
    const reviewPath=path.join(dir,reviewDoc.id+'.'+source+'.json');
    const reviewRegions=structuredClone(fixtureRegions);
    reviewRegions[7].type='paragraph';
    reviewRegions.push({id:'p1-r9',type:'paragraph',rect:[298,776,16,16],depth:0});
    await writeFile(reviewPath,JSON.stringify({...fixture,layouts:{1:{roots:reviewRegions.map(r=>r.id),regions:reviewRegions}}}));
    const rp=(route,body)=>request(reviewUrl+route+'?source='+source,'POST',body);
    mode='missing';const missing=await rp('/vision/pages/1/p1-r8',{image});assert.equal(missing.status,502);assert.equal(missing.data.code,undefined);
    mode='empty';const empty=await rp('/vision/pages/1/p1-r8',{image});
    assert.equal(empty.status,502);assert.equal(empty.data.code,'EMPTY_REGION');
    assert.deepEqual(empty.data.region,{id:'p1-r8',page:1,rect:reviewRegions[7].rect,type:'paragraph'});
    await stop();await start();
    assert.equal((await request(reviewUrl+'/vision')).data.layouts[1].regions[7].failure.code,'EMPTY_REGION');
    const manualCalls=calls.length;
    for(const payload of [{action:'success'},{action:'skip'},{action:'skip',reason:' '},{action:'transcribe',text:''},{action:'transcribe',text:'x'.repeat(30001)},{action:'transcribe',text:'x',rect:[0,0,1,1]},{action:'transcribe',text:'x',type:'equation'}]) assert.equal((await rp('/vision/review/1/p1-r8',payload)).status,400);
    assert.equal((await request(reviewUrl+'/vision/review/1/p1-r8','POST',{action:'skip',reason:'blank'})).status,400);
    assert.equal((await request(reviewUrl+'/vision/review/1/p1-r8?source=wrong','POST',{action:'skip',reason:'blank'})).status,409);
    assert.equal((await rp('/vision/review/1/p1-r1',{action:'skip',reason:'blank'})).status,409);
    assert.equal((await rp('/vision/review/1/p1-r99',{action:'skip',reason:'blank'})).status,409);
    assert.equal((await rp('/vision/review/1/p1-r8',{action:'transcribe',text:'  Exact transcription\nsecond line  '})).status,200);
    await stop();await start();
    let reviewed=JSON.parse(await readFile(reviewPath,'utf8'));
    assert.deepEqual(reviewed.layouts[1].regions.slice(0,7),reviewRegions.slice(0,7));
    assert.equal(reviewed.layouts[1].regions[7].blocks[0].text,'  Exact transcription\nsecond line  ');
    assert.equal(reviewed.layouts[1].regions[7].blocks[0].provenance.status,'reviewed');
    assert.equal(reviewed.results[1],undefined);
    assert.equal((await rp('/vision/review/1/p1-r9',{action:'skip',reason:'Reviewed: decorative mark, no text'})).status,200);
    reviewed=JSON.parse(await readFile(reviewPath,'utf8'));
    assert.equal(reviewed.layouts[1].regions[8].review.status,'omitted');
    assert.deepEqual(reviewed.layouts[1].regions[8].blocks,[]);
    assert.deepEqual(reviewed.results[1].map(b=>b.id),reviewRegions.slice(0,8).map(r=>`v-${r.id}-b1`));
    assert.equal((await rp('/vision/complete',{})).status,200);
    assert.equal(calls.length,manualCalls);
    assert.equal((await rp('/vision/review/1/p1-r9',{action:'skip',reason:'again'})).status,409);
    mode='good';
    const fresh=(await importFile()).documents[0],freshUrl='/documents/'+fresh.id;
    const fp=(suffix)=>request(freshUrl+suffix+'?source='+source,'POST',{image});
    await fp('/vision/start');await fp('/vision/pages/1');
    // Bounded split depth stops repeated paid calls, including after restart.
    mode='length';await fp('/vision/pages/1/p1-r1');await fp('/vision/pages/1/p1-r1-1');
    assert.equal((await fp('/vision/pages/1/p1-r1-1-1')).status,502);
    let n=calls.length;assert.equal((await fp('/vision/pages/1/p1-r1-1-1')).status,409);assert.equal(calls.length,n);
    assert.equal((await fp('/vision/pages/1/p1-r3')).status,502);
    n=calls.length;assert.equal((await fp('/vision/pages/1/p1-r3')).status,409);assert.equal(calls.length,n);
    let st=(await request(freshUrl+'/vision')).data;assert(!st.layouts[1].regions.find(r=>r.id==='p1-r3').children);
    // Config revision rejects in-flight results even when changed back to same source.
    mode='hold';let wait=new Promise(resolve=>{held=resolve});const pending=fp('/vision/pages/1/p1-r2');await wait;
    assert.equal((await fp('/vision/pages/1/p1-r2')).status,409);
    await request('/settings','PUT',{...config,model:'changed'});await request('/settings','PUT',config);hold();assert.equal((await pending).status,409);
    st=(await request(freshUrl+'/vision')).data;assert(!st.layouts[1].regions.find(r=>r.id==='p1-r2').blocks);
    // Deletion cannot resurrect cache when a provider response arrives.
    wait=new Promise(resolve=>{held=resolve});const deleted=fp('/vision/pages/1/p1-r2');await wait;
    await request(freshUrl,'DELETE');hold();assert.equal((await deleted).status,404);
    const retained=JSON.parse(await readFile(path.join(dir,fresh.id+'.'+source+'.json'),'utf8'));
    assert(!retained.layouts[1].regions.find(r=>r.id==='p1-r2').blocks);
    assert.equal((await request(freshUrl+'/vision')).status,404);
  }finally{hold?.();if(child)await stop();await new Promise(resolve=>upstream.close(resolve));await rm(dir,{recursive:true,force:true});}
});
