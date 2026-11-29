import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createMineruQueue,validateMineru,runMineru} from '../mineru.mjs';

const root=fileURLToPath(new URL('..',import.meta.url));

test('structured stdout progress is bounded, decoded and validated offline',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'folio-progress-'));
 const previous={python:process.env.FOLIO_MINERU_PYTHON,runner:process.env.FOLIO_MINERU_RUNNER};
 try {
  const script=path.join(dir,'runner.mjs');
  await writeFile(script,`import {writeFileSync} from 'node:fs';
import path from 'node:path';
const send = value => process.stdout.write('FOLIO_PROGRESS '+JSON.stringify(value)+'\\n');
process.stdout.write('ordinary log\\nFOLIO_PROGRESS invalid\\n'+'x'.repeat(10000)+'\\n');
send({stage:'unknown',label:'bad'});
send({stage:'parsing',label:''});
const message=Buffer.from('FOLIO_PROGRESS '+JSON.stringify({stage:'initialization',label:'初始化'})+'\\r\\n');
const split=message.indexOf(Buffer.from('初'))+1;
process.stdout.write(message.subarray(0,split));
await new Promise(r=>setTimeout(r,10));
process.stdout.write(message.subarray(split));
send({stage:'parsing',label:'解析',percent:25,extra:'ignored'});
send({stage:'parsing',label:'解析',percent:25});
send({stage:'conversion',label:'x'.repeat(300),percent:101});
process.stderr.write('FOLIO_PROGRESS {"stage":"parsing","label":"stderr ignored"}\\n');
writeFileSync(path.join(process.argv[3],'cache.json'),JSON.stringify({complete:true}));
process.stdout.write('FOLIO_PROGRESS '+JSON.stringify({stage:'conversion',label:'done'}));
`);
  process.env.FOLIO_MINERU_PYTHON=process.execPath;process.env.FOLIO_MINERU_RUNNER=script;
  const events=[];
  assert.deepEqual(await runMineru({original:path.join(dir,'unused.docx'),work:dir,onProgress:p=>events.push(p)}),{complete:true});
  assert.deepEqual(events,[{stage:'initialization',label:'初始化'},{stage:'parsing',label:'解析',percent:25},{stage:'conversion',label:'x'.repeat(160)},{stage:'conversion',label:'done'}]);
 } finally {
  for(const [key,value] of [['FOLIO_MINERU_PYTHON',previous.python],['FOLIO_MINERU_RUNNER',previous.runner]]) {
   if(value===undefined)delete process.env[key];else process.env[key]=value;
  }
  await rm(dir,{recursive:true,force:true});
 }
});

test('queue persists progress and clears it across failure, retry, completion and recovery',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'folio-progress-queue-'));
 let state={documents:[{id:'progress',type:'docx',pages:[],ocrProgress:{stage:'parsing',label:'stale',percent:90}}]};
 let emit,resolve,reject,writes=0;
 const cache={source:'mineru',complete:true,pages:[{number:1,logical:true}],results:{1:[]}};
 const q=createMineruQueue({dataDir:dir,filesDir:dir,library:()=>structuredClone(state),persist:s=>{state=s;writes++;},save:()=>{},runner:({onProgress})=>{emit=onProgress;return new Promise((yes,no)=>{resolve=yes;reject=no;});}});
 const tick=()=>new Promise(r=>setImmediate(r));
 try {
  q.enqueue(state.documents[0]);assert.equal(state.documents[0].ocrProgress,undefined);await tick();
  emit({stage:'initialization',label:'init'});
  emit({stage:'parsing',label:'parse'});
  assert.deepEqual(q.status(state.documents[0]),{status:'running',progress:{stage:'parsing',label:'parse'}});
  assert.deepEqual(state.documents[0].ocrProgress,{stage:'parsing',label:'parse'});
  const before=writes;for(let i=0;i<100;i++)emit({stage:'parsing',label:'parse',percent:i});assert.equal(writes,before);
  reject(Error('mock failure'));await tick();assert.equal(state.documents[0].ocrProgress,undefined);assert.equal(q.status(state.documents[0]).progress,undefined);
  const late=emit;late({stage:'conversion',label:'late'});assert.equal(state.documents[0].ocrProgress,undefined);
  q.enqueue(state.documents[0]);await tick();emit({stage:'conversion',label:'convert'});resolve(cache);await tick();
  assert.equal(state.documents[0].ocrStatus,'complete');assert.equal(state.documents[0].ocrProgress,undefined);
  emit({stage:'parsing',label:'late'});assert.equal(state.documents[0].ocrProgress,undefined);
  state.documents[0].ocrProgress={stage:'parsing',label:'stale'};q.recover();
  assert.equal(state.documents[0].ocrStatus,'failed');assert.equal(state.documents[0].ocrProgress,undefined);
  state.documents[0].ocrStatus='running';state.documents[0].ocrProgress={stage:'parsing',label:'stale'};q.recover();
  assert.equal(state.documents[0].ocrStatus,'pending');assert.equal(state.documents[0].ocrProgress,undefined);await tick();
  q.remove('progress');const count=writes;emit({stage:'parsing',label:'deleted'});assert.equal(writes,count);resolve(cache);await tick();
 } finally {await rm(dir,{recursive:true,force:true});}
});
test('automatic PDF/DOCX jobs, retry, restart, namespaces and deletion',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'folio-mineru-'));let child;
 const port=32181,base=`http://127.0.0.1:${port}/api`;
 async function start(){child=spawn(process.execPath,[path.join(root,'server.mjs')],{env:{...process.env,FOLIO_DATA_DIR:dir,FOLIO_PORT:String(port),FOLIO_MINERU_PYTHON:process.execPath,FOLIO_MINERU_RUNNER:path.join(root,'tests/mineru-mock.mjs')},stdio:['ignore','pipe','pipe']});await new Promise((resolve,reject)=>{let logs='';child.stderr.on('data',d=>logs+=d);child.stdout.on('data',d=>{if(String(d).includes('server ready'))resolve()});child.on('error',reject);child.on('exit',()=>reject(Error(logs)));});}
 async function stop(){const exited=once(child,'exit');child.kill();await exited;child=null;}
 async function req(route,method='GET',body){const r=await fetch(base+route,{method,headers:body instanceof FormData?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:body instanceof FormData?body:JSON.stringify(body)});return {status:r.status,data:r.status===204?null:await r.json()};}
 async function imported(name){const f=new FormData();const bytes=await readFile(path.join(root,'tests/fixtures',name));f.append('files',new Blob([bytes]),name);const r=await req('/import','POST',f);assert.deepEqual(r.data.errors,[]);const doc=r.data.documents[0];assert.equal(doc.ocrEngine,'mineru');assert.equal(doc.ocrStatus,'pending');assert.deepEqual(await readFile(path.join(dir,'files',doc.id+'.'+doc.type)),bytes);return doc;}
 async function until(id,wanted){for(let i=0;i<160;i++){const r=await req(`/documents/${id}/mineru`);if(r.data.status===wanted)return r.data;await new Promise(r=>setTimeout(r,25));}throw Error('Status timeout '+wanted);}
 try{
  await start();
  const pdf=await imported('reading-test.pdf'),url='/documents/'+pdf.id;
  assert.equal((await req(url+'/structure')).status,409);
  const failure=await until(pdf.id,'failed');assert.match(failure.error,/mock failure/);assert(failure.error.length<=1000);
  assert.equal((await req(url+'/structure-sources')).data.mineruStatus,'failed');
  await writeFile(path.join(dir,'mock-mode'),'slow');
  assert.equal((await req(url+'/mineru','POST',{})).status,202);
  await until(pdf.id,'running');
  assert.equal((await req(url+'/mineru','POST',{})).data.status,'running');
  const office=await imported('双语阅读测试.docx');
  assert.equal((await req('/documents/'+office.id+'/mineru')).data.status,'pending');
  await stop();await writeFile(path.join(dir,'mock-mode'),'good');await start();
  await until(pdf.id,'complete');await until(office.id,'complete');
  const paper=(await req(url+'/structure')).data;assert.equal(paper.source,'mineru');assert.equal(paper.blocks[0].text,'MinerU mock searchable text');
  const sources=(await req(url+'/structure-sources')).data;assert.equal(sources.mineru,true);assert.equal(sources.mineruStatus,'complete');
  const docx=(await req('/documents/'+office.id+'/structure')).data;assert.equal(docx.pages[0].logical,true);assert.equal(docx.pages[0].width,undefined);assert.equal(docx.blocks[0].rect,undefined);
  assert.equal((await req('/documents/'+office.id+'/crops','PUT',{blockId:'m-p1-b0',rect:[0,0,1,1]})).status,400);
  const state=(await req('/library')).data;assert(state.documents.every(d=>d.pages[0].text.includes('searchable') && d.ocrStatus==='complete' && d.textSource==='mineru'));
  assert.equal((await req(url+'/vision?source=mineru')).status,409);
  assert.equal((await req(url+'/mineru','POST',{})).data.status,'complete');
  await writeFile(path.join(dir,pdf.id+'.mineru.formulas.json'),'{}');await writeFile(path.join(dir,pdf.id+'.mineru.crops.json'),'{}');
  assert.equal((await req(url,'DELETE')).status,204);assert((await readdir(dir)).includes(pdf.id+'.mineru.json'));assert((await readdir(dir)).includes(pdf.id+'.mineru.formulas.json'));assert.equal((await req(url+'/structure')).status,404);
  await writeFile(path.join(dir,'mock-mode'),'slow');const deleted=await imported('reading-test.pdf');await until(deleted.id,'running');await req('/documents/'+deleted.id,'DELETE');
  await new Promise(r=>setTimeout(r,1500));assert.equal((await req('/documents/'+deleted.id+'/mineru')).status,404);assert(!(await readdir(dir)).some(n=>n.startsWith(deleted.id)));assert.deepEqual(await readdir(path.join(dir,'mineru-work')),[]);
  // Legacy completed MinerU cache becomes the default without changing engine metadata.
  await stop();const lib=JSON.parse(await readFile(path.join(dir,'library.json'),'utf8'));delete lib.documents[0].ocrEngine;await writeFile(path.join(dir,'library.json'),JSON.stringify(lib));await start();assert.equal((await req('/documents/'+office.id+'/structure')).data.source,'mineru');
 }finally{if(child)await stop();await rm(dir,{recursive:true,force:true});}
});

test('queue is sequential and ignores late success after deletion even if runner ignores abort',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'folio-queue-'));let release,active=0,max=0;
 let state={documents:['a','b'].map(id=>({id,type:'docx',pages:[{number:1,text:''}]}))};
 const result={source:'mineru',complete:true,pages:[{number:1,logical:true}],results:{1:[]}};
 const q=createMineruQueue({dataDir:dir,filesDir:dir,library:()=>structuredClone(state),persist:s=>{state=s},save:()=>{throw Error('deleted job published');},runner:async()=>{max=Math.max(max,++active);await new Promise(r=>{release=r});active--;return result;}});
 try{q.enqueue(state.documents[0]);q.enqueue(state.documents[1]);await new Promise(r=>setImmediate(r));assert.equal(state.documents[1].ocrStatus,'pending');state.documents=state.documents.filter(d=>d.id!=='a');q.remove('a');release();await new Promise(r=>setImmediate(r));assert.equal(max,1);state.documents=[];q.remove('b');release();await new Promise(r=>setImmediate(r));assert.deepEqual(await readdir(dir),[]);}finally{await rm(dir,{recursive:true,force:true});}
 assert.throws(()=>validateMineru({...result,pages:[{number:1,width:600,height:800}]},{type:'docx'}));
 assert.throws(()=>validateMineru({...result,results:{}},{type:'docx'}));
});
