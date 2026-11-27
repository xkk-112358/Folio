import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {parseAttachment, createAttachmentStore, braveSearch, validateSearch, composeEvidence} from '../ai-inputs.mjs';
const file = (name, data) => ({originalname: name, buffer: Buffer.from(data)});

test('local parsers: UTF8, truncation, signatures, PDF and DOCX', async () => {
  for (const ext of ['txt','md','csv']) assert.equal((await parseAttachment(file(`a.${ext}`, '中文 evidence'))).pages[0].text, '中文 evidence');
  assert.deepEqual((await parseAttachment(file('long.txt','x'.repeat(100001)))).warnings,['truncated']);
  await assert.rejects(parseAttachment(file('bad.txt',[255])), /UTF-8/);
  await assert.rejects(parseAttachment(file('bad.png','not an image')), /图片/);
  await assert.rejects(parseAttachment(file('bad.html','<script>')), /仅支持/);
  await assert.rejects(parseAttachment(file('big.txt',Buffer.alloc(10*1024*1024+1))), /10MB/);
  const image = await parseAttachment(file('a.jpg',[255,216,255,217]));
  assert.match(image.image,/^data:image\/jpeg;base64,/);
  const pdf = await parseAttachment(file('a.pdf',await readFile(new URL('./fixtures/reading-test.pdf',import.meta.url))));
  assert.ok(pdf.pages.length); assert.equal(pdf.pages[0].page,1);
  const docx = await parseAttachment(file('a.docx',await readFile(new URL('./fixtures/双语阅读测试.docx',import.meta.url))));
  assert.ok(docx.pages[0].text.length);
});

test('PDF page limit and scanned warnings are explicit', async () => {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count 101 /Kids [${Array.from({length:101},(_,i)=>`${i+3} 0 R`).join(' ')}] >>`, ...Array.from({length:101},()=> '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << >> >>')];
  let pdf = '%PDF-1.4\n'; const offsets = [0];
  for (let i=0;i<objects.length;i++) { offsets.push(Buffer.byteLength(pdf)); pdf += `${i+1} 0 obj\n${objects[i]}\nendobj\n`; }
  const start = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length+1}\n0000000000 65535 f \n${offsets.slice(1).map(n=>`${String(n).padStart(10,'0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
  const parsed=await parseAttachment(file('scan.pdf',pdf));
  assert.equal(parsed.pages.length,100);assert.deepEqual(parsed.warnings,['truncated','scanned','no_text']);
});

test('store enforces expiration, capacity, batch atomicity and metadata privacy', async () => {
  let clock = 0; const store = createAttachmentStore({now:()=>clock, ttl:100, maxBytes:2500});
  try {
    const item = await parseAttachment(file('a.txt','evidence'));
    const [meta] = store.putBatch([item]);
    assert.deepEqual(Object.keys(meta).sort(),['expiresAt','filename','id','kind','warnings']);
    assert.equal(store.evidence([meta.id])[0].text,'evidence');
    assert.throws(()=>store.evidence([meta.id,meta.id]),/attachmentIds/);
    assert.throws(()=>store.putBatch([item,item,item,item]),/存储已满/);
    assert.equal(store.evidence([meta.id]).length,1);
    clock=100; assert.throws(()=>store.evidence([meta.id]),/过期/);
    assert.equal(store.putBatch([item]).length,1);
  } finally {store.close();}
});

test('explicit search, fixed endpoint, bounded safe results and sanitized failures', async () => {
  assert.equal(validateSearch({question:'do not send'}),null);
  for (const input of [{webSearch:'true'},{webSearch:true},{webSearch:true,question:' '}]) assert.throws(()=>validateSearch(input));
  assert.equal(validateSearch({webSearch:true,question:' query '}),'query');
  assert.equal(validateSearch({webSearch:true,question:'[第 2 页 · 区块 a]  attention\n methods'}),'attention methods');
  assert.equal(validateSearch({webSearch:true,question:'x'.repeat(1000)}).length,500);
  let calls=0;
  const fetchImpl=async (url, options)=>{
    calls++; assert.equal(url.origin,'https://api.search.brave.com'); assert.equal(url.searchParams.get('q'),'query');
    assert.equal(options.redirect,'error'); assert.equal(options.headers['X-Subscription-Token'],'fake'); assert.ok(options.signal);
    return Response.json({web:{results:[{url:'javascript:bad',description:'bad'}, {url:'https://user:pass@example.com',description:'bad'}, ...Array.from({length:9},()=>({url:'https://example.com',title:'T'.repeat(600),description:'s'.repeat(3000)}))]}});
  };
  const sources=await braveSearch('query','fake',{fetchImpl});
  assert.equal(calls,1);assert.equal(sources.length,5);assert.equal(sources[0].title.length,500);assert.equal(sources[0].text.length,2000); assert.equal(sources[0].page,undefined);
  await assert.rejects(braveSearch('query','',{fetchImpl}),/未配置/); assert.equal(calls,1);
  await assert.rejects(braveSearch('query','fake',{fetchImpl:async()=>new Response('',{status:429})}),/HTTP 429/);
  await assert.rejects(braveSearch('query','fake',{fetchImpl:async()=>{throw new Error('secret');}}),e=>!e.message.includes('secret') && e.status===502);
  await assert.rejects(braveSearch('query','fake',{fetchImpl:async()=>new Response('x'.repeat(1024*1024+1))}),/响应过大/);
  assert.deepEqual(await braveSearch('query','fake',{fetchImpl:async()=>Response.json({web:{results:[]}})}),[]);
  await assert.rejects(braveSearch('query','fake',{fetchImpl:async()=>{throw new DOMException('timeout','TimeoutError');}}),/超时/);
});

test('evidence labels and numbering match only sent sources and never expose images',()=>{
  const {sources,parts}=composeEvidence([
    {type:'attachment',attachmentId:'empty',title:'empty',page:null,text:''},
    {type:'web',title:'web',url:'https://example.com',text:'snippet'},
    {type:'attachment',attachmentId:'image',title:'picture',kind:'image',page:null,text:'',image:'data:image/jpeg;base64,/9j/2Q=='},
    {documentId:'doc',title:'paper',page:2,text:'body'}
  ],'question');
  assert.equal(sources.length,3); assert.ok(sources.every(s=>!('image' in s)));
  const text=parts.filter(p=>p.type==='text').map(p=>p.text).join('');
  assert.match(text,/\[1\] web，网页/);assert.match(text,/\[2\] picture，附件/);assert.match(text,/\[3\] paper，第 2 页/);
  assert.doesNotMatch(text,/null 页|undefined 页/);
  const huge=composeEvidence(Array.from({length:20},()=>({title:'x',kind:'txt',text:'x'.repeat(20000),page:null,type:'attachment'})),'q');
  assert.ok(huge.parts.slice(1).reduce((n,p)=>n+p.text.length,0)<=100000);
});

test('HTTP upload, settings, capabilities and chat use isolated data and fake model', async t => {
  const data=await mkdtemp(path.join(tmpdir(),'folio-attachments-'));
  let request, calls=0;
  const provider=createServer(async(req,res)=>{const chunks=[];for await(const chunk of req)chunks.push(chunk);request=JSON.parse(Buffer.concat(chunks));calls++;res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{content:'Evidence [1]'},finish_reason:'stop'}]}));});
  provider.listen(0,'127.0.0.1');await once(provider,'listening');
  const reserve=createServer();reserve.listen(0,'127.0.0.1');await once(reserve,'listening');const port=reserve.address().port;await new Promise(resolve=>reserve.close(resolve));
  const child=spawn(process.execPath,['server.mjs'],{cwd:new URL('..',import.meta.url),env:{...process.env,FOLIO_DATA_DIR:data,FOLIO_PORT:String(port),FOLIO_SEARCH_API_KEY:''},stdio:['ignore','pipe','pipe']});
  t.after(async()=>{child.kill();await once(child,'exit');await new Promise(resolve=>provider.close(resolve));await rm(data,{recursive:true,force:true});});
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('startup timeout')),15000);child.stdout.on('data',chunk=>{if(chunk.toString().includes('ready')){clearTimeout(timer);resolve();}});child.once('error',reject);});
  const api=async(route,body,method='POST')=>{const r=await fetch(`http://127.0.0.1:${port}/api/${route}`,body===undefined?{}:{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:r.status,value:await r.json()};};
  assert.equal((await api('ai/capabilities')).value.searchAvailable,false);
  const before=await readFile(path.join(data,'library.json'),'utf8');
  const upload=async(names)=>{const form=new FormData();for(const name of names)form.append('files',new Blob(['attachment evidence']),name);const r=await fetch(`http://127.0.0.1:${port}/api/ai/attachments`,{method:'POST',body:form});return {status:r.status,value:await r.json()};};
  const uploaded=await upload(['a.txt']);assert.equal(uploaded.status,201);assert.equal(calls,0);
  assert.equal(await readFile(path.join(data,'library.json'),'utf8'),before);
  assert.equal((await upload(['1.txt','2.txt','3.txt','4.txt','5.txt'])).status,400);
  const config={baseUrl:`http://127.0.0.1:${provider.address().port}/v1`,model:'fake',apiKey:'fake-model',searchApiKey:'fake-search'};
  const saved=await api('settings',config,'PUT');assert.equal(saved.value.hasSearchKey,true);assert.ok(!JSON.stringify(saved.value).includes('fake-search'));
  await api('settings',{...config,searchApiKey:''},'PUT');assert.equal((await api('ai/capabilities')).value.searchAvailable,true);
  const chat={question:'summarize',documentIds:[],attachmentIds:[uploaded.value.attachments[0].id]};
  const answer=await api('ai/chat',{...chat,webSearch:false});assert.equal(answer.status,200);assert.equal(calls,1);assert.equal(answer.value.sources[0].type,'attachment');assert.match(JSON.stringify(request.messages),/attachment evidence/);
  assert.equal((await api('ai/chat',{...chat,webSearch:'true'})).status,400);assert.equal(calls,1);
  assert.equal((await api('ai/chat',{...chat,attachmentIds:['00000000-0000-0000-0000-000000000000']})).status,410);
});
