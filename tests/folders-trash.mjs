import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {fileURLToPath} from 'node:url';
import {createMineruQueue} from '../mineru.mjs';
import {visionSource} from '../vision.mjs';

const tick = () => new Promise(resolve => setImmediate(resolve));
const listen = async server => { server.listen(0, '127.0.0.1'); await once(server, 'listening'); return server.address().port; };

test('folders, recoverable cascades, active views, files, notes, matrix and stale vision writes', {timeout:30000}, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'folio-trash-'));
  let child, release, received;
  const mock = createServer(async (req, res) => {
    for await (const chunk of req) void chunk;
    received?.();
    await new Promise(resolve => { release = resolve; });
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({page:1,regions:[{type:'paragraph',rect:[0,0,100,100]}]})}}]}));
  });
  try {
    const mockPort = await listen(mock);
    const probe = createServer(); const port = await listen(probe); await new Promise(resolve => probe.close(resolve));
    const config = {baseUrl:`http://127.0.0.1:${mockPort}`,model:'test',apiKey:'test',visionEnabled:true};
    const source = visionSource(config);
    const docs = Array.from({length:3}, (_,i) => ({id:randomUUID(),title:`Doc ${i}`,filename:`doc${i}.pdf`,type:'pdf',pages:[{number:1,width:600,height:800,text:`evidence ${i}`}],createdAt:new Date().toISOString()}));
    const [a,b,c] = docs;
    const note = {id:randomUUID(),documentId:a.id,text:'keep',quote:'evidence',page:1};
    const row = {Finding:{value:'keep row',page:1}};
    await mkdir(path.join(dir,'files'));
    const preserved = new Map();
    for (const doc of docs) {
      for (const suffix of ['mineru.json','mineru.formulas.json','mineru.crops.json','formulas.json','crops.json','texts.json','local.llm.translations.json']) {
        const file = path.join(dir,`${doc.id}.${suffix}`), text = JSON.stringify({sentinel:suffix});
        preserved.set(file,text); await writeFile(file,text);
      }
      const file = path.join(dir,'files',`${doc.id}.pdf`); preserved.set(file,'original bytes'); await writeFile(file,'original bytes');
    }
    const visionFile = path.join(dir,`${a.id}.${source}.json`);
    const visionCache = JSON.stringify({source,pages:[{number:1,width:600,height:800}],results:{},complete:false});
    preserved.set(visionFile,visionCache); await writeFile(visionFile,visionCache);
    await writeFile(path.join(dir,'settings.json'),JSON.stringify(config));
    await writeFile(path.join(dir,'library.json'),JSON.stringify({documents:docs,notes:[note],matrixFields:['Finding'],matrix:{[a.id]:row,[c.id]:row}}));
    child = spawn(process.execPath,[fileURLToPath(new URL('../server.mjs',import.meta.url))],{env:{...process.env,FOLIO_DATA_DIR:dir,FOLIO_PORT:String(port)},stdio:['ignore','pipe','pipe']});
    await new Promise((resolve,reject) => { let logs=''; child.stderr.on('data',d=>logs+=d); child.stdout.on('data',d=>{if(String(d).includes('server ready'))resolve();}); child.once('error',reject); child.once('exit',()=>reject(Error(logs))); });
    const request = async (route,method='GET',body,expected=200) => {
      const response = await fetch(`http://127.0.0.1:${port}/api${route}`,{method,headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
      const text = await response.text(); assert.equal(response.status,expected,`${method} ${route}: ${text}`);
      return text && response.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text;
    };
    const raw = async () => JSON.parse(await readFile(path.join(dir,'library.json'),'utf8'));
    assert.deepEqual((await request('/library')).folders,[]);
    await request('/folders','POST',{name:'  '},400);
    const folder = await request('/folders','POST',{name:' Papers '},201);
    assert.equal(folder.name,'Papers'); assert.equal(folder.favorite,false); assert.ok(folder.createdAt);
    const renamed = await request(`/folders/${folder.id}`,'PATCH',{name:'Renamed',favorite:true});
    assert.equal(renamed.name,'Renamed'); assert.equal(renamed.favorite,true);
    await request(`/folders/${folder.id}`,'PATCH',{favorite:'true'},400);
    for (const doc of [a,b]) await request(`/documents/${doc.id}`,'PATCH',{folderIds:[folder.id]});
    await request(`/documents/${c.id}`,'PATCH',{folderIds:[folder.id]});
    assert.deepEqual((await request(`/documents/${c.id}`,'PATCH',{folderIds:[]})).folderIds,[]);
    await request(`/documents/${c.id}`,'PATCH',{folderIds:[randomUUID()]},404);
    await request(`/documents/${b.id}`,'DELETE',undefined,204);
    const started = new Promise(resolve=>{received=resolve;});
    const pending = request(`/documents/${a.id}/vision/pages/1?source=${source}`,'POST',{image:'data:image/jpeg;base64,/9j/2Q=='},409);
    pending.catch(() => {});
    await started;
    await request(`/folders/${folder.id}`,'DELETE',undefined,204);
    let view = await request('/library');
    assert.deepEqual(view.documents.map(d=>d.id),[c.id]); assert.deepEqual(view.notes,[]);
    assert.deepEqual(Object.keys(view.matrix),[c.id]); assert.equal(view.trash.documents.length,2); assert.equal(view.trash.folders.length,1);
    let state = await raw();
    assert.equal(state.documents.find(d=>d.id===a.id).deletedBatch,state.folders[0].deletedBatch);
    assert.notEqual(state.documents.find(d=>d.id===b.id).deletedBatch,state.folders[0].deletedBatch);
    for (const route of [`/files/${a.id}`, ...['structure','structure-sources','mineru','vision','texts','formulas','crops','translations?provider=model'].map(route=>`/documents/${a.id}/${route}`)]) await request(route,'GET',undefined,404);
    await request(`/notes/${note.id}`,'PATCH',{text:'lost'},404);
    await request(`/notes/${note.id}`,'DELETE',undefined,404);
    await request('/notes','POST',{documentId:a.id,text:'bad',page:1},404);
    await request(`/documents/${a.id}`,'PATCH',{title:'bad'},404);
    await request(`/documents/${c.id}`,'PATCH',{folderIds:[folder.id]},404);
    await request('/ai/chat','POST',{question:'test',documentIds:[a.id]},404);
    await request('/matrix','PUT',{matrixFields:['Finding'],matrix:{[a.id]:row}},404);
    assert.deepEqual((await request('/matrix','PUT',{matrixFields:['Finding'],matrix:{}})).matrix,{});
    assert.deepEqual((await raw()).matrix[a.id],row);
    await request(`/trash/folders/${folder.id}/restore`,'POST',{});
    release(); await pending;
    view = await request('/library'); assert.deepEqual(view.notes,[note]); assert.deepEqual(view.matrix[a.id],row);
    assert.deepEqual(view.trash.documents.map(d=>d.id),[b.id]);
    assert.deepEqual(view.documents.find(d=>d.id===a.id).folderIds,[folder.id]);
    // Restore a single child while its folder remains trashed: move it to root.
    await request(`/folders/${folder.id}`,'DELETE',undefined,204);
    assert.deepEqual((await request(`/trash/documents/${a.id}/restore`,'POST',{})).folderIds,[]);
    await request(`/trash/folders/${folder.id}/restore`,'POST',{});
    await request(`/trash/documents/${b.id}/restore`,'POST',{});
    await request(`/trash/documents/${b.id}/restore`,'POST',{},404);
    for (const doc of docs) await request(`/documents/${doc.id}`,'DELETE',undefined,204);
    const chat = await request('/ai/chat','POST',{question:'evidence',documentIds:[]});
    assert.deepEqual(chat.sources,[]); // No provider request: empty selection excludes trash.
    state = await raw(); assert.equal(state.documents.length,3); assert.deepEqual(state.notes,[note]); assert.deepEqual(state.matrix[a.id],row);
    for (const [file,text] of preserved) assert.equal(await readFile(file,'utf8'),text,file);
  } finally {
    release?.();
    if (child && child.exitCode === null) { const exited=once(child,'exit'); child.kill(); await exited; }
    await new Promise(resolve=>mock.close(resolve));
    await rm(dir,{recursive:true,force:true});
  }
});

test('legacy migration, shared folders and atomic membership validation', {timeout:30000}, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'folio-memberships-'));
  let child;
  try {
    const probe = createServer(), port = await listen(probe); await new Promise(resolve => probe.close(resolve));
    const [first, second, trashed] = Array.from({length:3}, (_,i) => ({id:randomUUID(),name:`Folder ${i}`}));
    trashed.deletedAt = 'previous'; trashed.deletedBatch = randomUUID();
    const docs = Array.from({length:5}, () => ({id:randomUUID(),type:'pdf',pages:[]}));
    const [legacy, mixed, empty, missing, deleted] = docs;
    legacy.folderId = first.id;
    mixed.folderIds = [second.id, trashed.id, second.id]; mixed.folderId = first.id;
    empty.folderId = null;
    deleted.folderId = trashed.id; deleted.deletedAt = 'previous'; deleted.deletedBatch = randomUUID();
    const file = path.join(dir,'library.json');
    await writeFile(file,JSON.stringify({documents:docs,folders:[first,second,trashed],notes:[],matrixFields:['Finding'],matrix:{}}));
    child = spawn(process.execPath,[fileURLToPath(new URL('../server.mjs',import.meta.url))],{env:{...process.env,FOLIO_DATA_DIR:dir,FOLIO_PORT:String(port)},stdio:['ignore','pipe','pipe']});
    await new Promise((resolve,reject) => { let logs=''; child.stderr.on('data',d=>logs+=d); child.stdout.on('data',d=>{if(String(d).includes('server ready'))resolve();}); child.once('error',reject); child.once('exit',()=>reject(Error(logs))); });
    const request = async (route,method='GET',body,expected=200) => {
      const response = await fetch(`http://127.0.0.1:${port}/api${route}`,{method,headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
      const text = await response.text(); assert.equal(response.status,expected,`${method} ${route}: ${text}`);
      return text && response.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text;
    };
    const raw = async () => JSON.parse(await readFile(file,'utf8'));
    const membership = async doc => (await raw()).documents.find(item=>item.id===doc.id).folderIds;
    let view = await request('/library');
    assert.deepEqual(view.documents.map(doc=>doc.folderIds),[[first.id],[second.id,trashed.id,first.id],[],[]]);
    assert.deepEqual(view.trash.documents[0].folderIds,[trashed.id]);
    assert.ok([...view.documents,...view.trash.documents].every(doc=>!Object.hasOwn(doc,'folderId')));
    // The next normal write persists normalization without losing either legacy or array memberships.
    await request(`/folders/${first.id}`,'PATCH',{favorite:true});
    assert.ok((await raw()).documents.every(doc=>!Object.hasOwn(doc,'folderId')));
    assert.deepEqual(await membership(mixed),[second.id,trashed.id,first.id]);
    const rejectUnchanged = async (route,body,status=400) => {
      const before = await readFile(file,'utf8');
      await request(route,'PATCH',body,status);
      assert.equal(await readFile(file,'utf8'),before);
    };
    for (const body of [{folderId:first.id},{folderIds:null},{folderIds:first.id},{folderIds:[first.id,first.id]},{folderIds:[null]},{folderIds:['-'.repeat(36)]}]) {
      await rejectUnchanged(`/documents/${empty.id}`,body);
    }
    for (const id of [randomUUID(),trashed.id]) await rejectUnchanged(`/documents/${empty.id}`,{folderIds:[first.id,id]},404);
    const route = `/folders/${first.id}/documents`;
    for (const body of [{},{add:[]},{add:null,remove:[]},{add:[],remove:'bad'},{add:[empty.id,empty.id],remove:[]},{add:[],remove:[legacy.id,legacy.id]},{add:[empty.id],remove:[empty.id]},{add:[],remove:[],extra:true},{add:[empty.id,42],remove:[]}]) {
      await rejectUnchanged(route,body);
    }
    for (const id of [randomUUID(),deleted.id]) {
      await rejectUnchanged(route,{add:[empty.id,id],remove:[legacy.id]},404);
      await rejectUnchanged(route,{add:[empty.id],remove:[legacy.id,id]},404);
    }
    await rejectUnchanged(`/folders/${trashed.id}/documents`,{add:[empty.id],remove:[]},404);
    await request(route,'PATCH',{add:[empty.id],remove:[mixed.id]});
    assert.deepEqual(await membership(empty),[first.id]);
    assert.deepEqual(await membership(mixed),[second.id,trashed.id]);
    await request(route,'PATCH',{add:[empty.id,mixed.id],remove:[missing.id]});
    assert.deepEqual(await membership(empty),[first.id]); // Adding existing / removing absent memberships is idempotent.
    assert.deepEqual(await membership(mixed),[second.id,trashed.id,first.id]);
    await request(route,'PATCH',{add:[],remove:[]});
    await request(`/folders/${first.id}`,'DELETE',undefined,204);
    view = await request('/library');
    assert.ok(view.documents.some(doc=>doc.id===mixed.id));
    assert.deepEqual(await membership(mixed),[second.id,trashed.id,first.id]);
    assert.ok(view.trash.documents.some(doc=>doc.id===legacy.id));
    // A trashed membership cannot protect a document when its final active folder is deleted.
    await request(`/folders/${second.id}`,'DELETE',undefined,204);
    view = await request('/library'); assert.ok(view.trash.documents.some(doc=>doc.id===mixed.id));
    await request(`/trash/folders/${first.id}/restore`,'POST',{});
    view = await request('/library');
    assert.ok(view.documents.some(doc=>doc.id===legacy.id));
    assert.ok(view.trash.documents.some(doc=>doc.id===mixed.id)); // Different deletion batch.
    await request(`/trash/folders/${second.id}/restore`,'POST',{});
    assert.deepEqual(await membership(mixed),[second.id,trashed.id,first.id]);
    await request(`/documents/${mixed.id}`,'DELETE',undefined,204);
    const restored = await request(`/trash/documents/${mixed.id}/restore`,'POST',{});
    assert.deepEqual(restored.folderIds,[second.id,first.id]);
    await request(`/trash/folders/${trashed.id}/restore`,'POST',{});
    view = await request('/library'); assert.ok(view.trash.documents.some(doc=>doc.id===deleted.id));
    const replaced = await request(`/documents/${mixed.id}`,'PATCH',{folderIds:[second.id]});
    assert.deepEqual(replaced.folderIds,[second.id]);
  } finally {
    if (child && child.exitCode === null) { const exited=once(child,'exit'); child.kill(); await exited; }
    await rm(dir,{recursive:true,force:true});
  }
});

test('MinerU cancel retains caches, skips trash recovery and discards late results after restore', async () => {
  const dir=await mkdtemp(path.join(tmpdir(),'folio-trash-queue-'));
  let state={documents:[{id:randomUUID(),type:'docx',pages:[],ocrEngine:'mineru',ocrStatus:'pending'}]};
  const id=state.documents[0].id, cache=path.join(dir,`${id}.mineru.json`);
  let calls=0, publish=0, resolve, emit, signal;
  const output={source:'mineru',complete:true,pages:[{number:1,logical:true}],results:{1:[]}};
  const q=createMineruQueue({dataDir:dir,filesDir:dir,library:()=>structuredClone(state),persist:value=>{state=value;},save:()=>{publish++;},runner:args=>{calls++;emit=args.onProgress;signal=args.signal;return new Promise(done=>{resolve=done;});}});
  try {
    await writeFile(cache,'preserved cache');
    q.enqueue(state.documents[0]); await tick();
    state.documents[0].deletedAt='deleted'; q.cancel(id);
    assert.equal(signal.aborted,true);
    const before=structuredClone(state); emit({stage:'parsing',label:'late'}); assert.deepEqual(state,before);
    assert.equal(q.enqueue(state.documents[0]).status,'cancelled');
    q.recover(); await tick(); assert.equal(calls,1);
    delete state.documents[0].deletedAt;
    q.enqueue(state.documents[0]); resolve(output); await tick();
    assert.equal(publish,0); assert.equal(calls,2);
    resolve(output); await tick(); assert.equal(publish,1); assert.equal(state.documents[0].ocrStatus,'complete');
    assert.equal(await readFile(cache,'utf8'),'preserved cache');
    // Queued cancellation never invokes the runner.
    q.enqueue(state.documents[0]); state.documents[0].deletedAt='again'; q.cancel(id); await tick(); assert.equal(calls,2);
  } finally { await rm(dir,{recursive:true,force:true}); }
});
