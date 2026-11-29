import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {getTranslationJob} from '../src/translation-jobs.js';

const candidates=['a','b','c'].map(id=>({id,type:'paragraph',text:`Synthetic source ${id}`}));
let sequence=0;
const scope=()=>({documentId:`synthetic-${++sequence}`,source:'local',provider:'model',settingsKey:'mock-settings',candidates});
const ok=blocks=>Response.json({blocks});
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function mock(t,handler){
 const original=globalThis.fetch,calls=[];
 globalThis.fetch=(url,options={})=>{
  const call={url,options,body:options.body?JSON.parse(options.body):null};calls.push(call);
  return handler(call,calls);
 };
 t.after(()=>{globalThis.fetch=original});
 return calls;
}
function gate(){let resolve;const promise=new Promise(r=>{resolve=r});return {promise,resolve}}

test('unsubscribing leaves a user-started job running through all blocks',async t=>{
 const pending=gate();
 const calls=mock(t,async call=>{
  if(!call.body)return ok({});
  if(call.body.blockId==='a')await pending.promise;
  return ok({[call.body.blockId]:{text:`译 ${call.body.blockId}`}});
 });
 const input=scope(),job=getTranslationJob(input),updates=[];
 const unsubscribe=job.subscribe(state=>updates.push(state));
 await job.load();assert.equal(calls.filter(c=>c.body).length,0);
 const run=job.start();assert.equal(job.state.status,'running');
 unsubscribe();const before=updates.length;
 pending.resolve();await run;
 assert.equal(updates.length,before);
 assert.equal(job.state.status,'complete');assert.equal(job.state.runDone,3);
 assert.equal(calls.filter(c=>c.body).length,3);
 assert.equal(getTranslationJob(JSON.parse(JSON.stringify(input))),job);
});

test('reentry attaches progress, does not duplicate POSTs, and can explicitly stop',async t=>{
 const pending=gate();let activeSignal;
 const calls=mock(t,async call=>{
  if(!call.body)return ok({});
  if(call.body.blockId==='b'){activeSignal=call.options.signal;await pending.promise}
  return ok({[call.body.blockId]:{text:`译 ${call.body.blockId}`}});
 });
 const input=scope(),job=getTranslationJob(input);
 await job.load();const run=job.start();await tick();
 assert.equal(job.state.runDone,1);
 const reentry=getTranslationJob({...input,candidates:structuredClone(candidates)}),updates=[];
 const off=reentry.subscribe(state=>updates.push(state));t.after(off);
 await reentry.load();await reentry.start();
 assert.equal(calls.filter(c=>c.body).length,2);
 assert.equal(reentry.state.status,'running');reentry.stop();
 assert.equal(activeSignal.aborted,true);assert.equal(reentry.state.status,'stopped');
 // Even a transport that ignores AbortSignal cannot publish its late response.
 pending.resolve();await run;
 assert.equal(reentry.state.runDone,1);assert.equal(reentry.state.blocks.b,undefined);
 assert.equal(updates.at(-1).status,'stopped');
 await reentry.start();assert.equal(job.state.status,'complete');
 assert.deepEqual(calls.filter(c=>c.body).map(c=>c.body.blockId),['a','b','b','c']);
});

test('force retry preserves completed set, old blocks and progress across detachment',async t=>{
 let fail=true;
 const calls=mock(t,async call=>{
  if(!call.body)return ok(Object.fromEntries(candidates.map(b=>[b.id,{text:`old ${b.id}`}])));
  assert.equal(call.body.force,true);
  if(call.body.blockId==='b'&&fail)return Response.json({error:'synthetic failure'},{status:502});
  return ok({[call.body.blockId]:{text:`new ${call.body.blockId}`}});
 });
 const input=scope(),job=getTranslationJob(input);
 await job.load();await job.start(true);
 assert.equal(job.state.status,'error');assert.equal(job.state.runDone,1);
 assert.equal(job.state.blocks.a.text,'new a');assert.equal(job.state.blocks.b.text,'old b');
 const reentry=getTranslationJob(input);await reentry.load();
 assert.equal(reentry.state.status,'error');assert.equal(reentry.state.force,true);
 fail=false;await reentry.start(true);
 assert.equal(job.state.status,'complete');assert.equal(job.state.runDone,3);
 assert.deepEqual(calls.filter(c=>c.body).map(c=>c.body.blockId),['a','b','b','c']);
 await job.start(true);
 assert.deepEqual(calls.filter(c=>c.body).slice(-3).map(c=>c.body.blockId),['a','b','c']);
});

test('force stop and immediate resume ignore the old in-flight result',async t=>{
 const pending=gate();let first=true;
 const calls=mock(t,async call=>{
  if(!call.body)return ok({});
  if(call.body.blockId==='b'&&first){first=false;await pending.promise;return ok({b:{text:'stale'}})}
  return ok({[call.body.blockId]:{text:'fresh'}});
 });
 const job=getTranslationJob(scope());await job.load();const old=job.start(true);await tick();
 job.stop();const resumed=job.start(true);pending.resolve();await Promise.all([old,resumed]);
 assert.equal(job.state.blocks.b.text,'fresh');assert.equal(job.state.status,'complete');
 assert.deepEqual(calls.filter(c=>c.body).map(c=>c.body.blockId),['a','b','b','c']);
});

test('document, source, provider, settings and candidate content isolate jobs',async t=>{
 const pending=gate();
 const calls=mock(t,async call=>{
  if(!call.body)return ok({});
  await pending.promise;return ok({[call.body.blockId]:{text:'original job only'}});
 });
 const input=scope(),original=getTranslationJob(input);await original.load();
 const running=original.start();
 const variants=[{documentId:'another-synthetic-document'},{source:'mineru'},{provider:'libretranslate'},{settingsKey:'changed'},
  {candidates:candidates.map(b=>b.id==='a'?{...b,text:'Changed source'}:b)},
  {candidates:candidates.map(b=>b.id==='a'?{...b,runs:[{text:b.text,noteNumber:1}]}:b)}];
 const others=variants.map(change=>getTranslationJob({...input,...change}));
 for(const job of others){assert.notEqual(job,original);await job.load();assert.equal(job.state.status,'ready')}
 assert.equal(calls.filter(c=>c.body).length,1);
 pending.resolve();await running;
 for(const job of others)assert.deepEqual(job.state.blocks,{});
 assert.equal(original.state.runDone,3);
});

test('cache errors are retryable without POSTs; only literal true forces a run',async t=>{
 let bad=true;
 const calls=mock(t,async call=>{
  if(!call.body)return bad?ok({a:{text:''}}):ok({a:{text:'cached'}});
  return ok({[call.body.blockId]:{text:'translated'}});
 });
 const job=getTranslationJob({...scope(),candidates:candidates.slice(0,1)});
 await job.load();assert.equal(job.state.status,'cache-error');await job.start(true);
 assert.equal(calls.filter(c=>c.body).length,0);
 bad=false;await job.load(true);assert.equal(job.state.status,'ready');
 await job.start({type:'click'});assert.equal(calls.filter(c=>c.body).length,0);
 await job.start(true);assert.equal(calls.filter(c=>c.body).length,1);
});

test('hook retains memoized manual-edit overlay and cleanup only aborts edit reads',async()=>{
 const source=await readFile(new URL('../src/DocumentTranslation.jsx',import.meta.url),'utf8');
 assert.match(source,/const mergedBlocks=useMemo\(/);
 assert.match(source,/text,runs:undefined/);
 assert.match(source,/unsubscribe\(\);current.controller.abort\(\)/);
 assert.doesNotMatch(source,/if\(!open&&running\)stop\(\)/);
 assert.doesNotMatch(source,/stop\(\);setProvider/);
 assert.match(source,/blocks.set\(block.id,\{\.\.\.block,text\}\)/);
});
