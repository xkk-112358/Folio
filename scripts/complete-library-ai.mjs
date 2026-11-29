import {translatableTypes} from '../translation-engine.mjs';
const base='http://127.0.0.1:3001/api';
async function request(path,body){const response=await fetch(base+path,{...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(300000)});const data=await response.json();if(!response.ok)throw Error(data.error||`HTTP ${response.status}`);return data;}
const config=await request('/settings');
if(!config.hasKey)throw Error('模型 API 密钥尚未配置');
const library=await request('/library');
let failures=0;
for(const doc of library.documents){
 const path='/documents/'+encodeURIComponent(doc.id);
 try{
  const source=doc.ocrEngine==='mineru'?'mineru':'local',query='?source='+source;
  const paper=await request(path+'/structure'+query);
  const cached=await request(path+'/translations'+query+'&provider=model');
  const blocks=paper.blocks.filter(b=>translatableTypes.has(b.type));
  const missing=blocks.filter(b=>!Object.hasOwn(cached.blocks,b.id));
  console.log(JSON.stringify({title:doc.title,total:blocks.length,missing:missing.length}));
  let cursor=0,done=0;
  await Promise.all(Array.from({length:2},async()=>{while(cursor<missing.length){const block=missing[cursor++];try{await request(path+'/translations'+query,{blockId:block.id,provider:'model'});done++;if(done%10===0||done===missing.length)console.log(JSON.stringify({title:doc.title,translated:done,of:missing.length}));}catch(error){failures++;console.log(JSON.stringify({title:doc.title,block:block.id,error:error.message}));}}}));
  let graph=await request(path+'/graph');
  if(!graph.graph){graph=await request(path+'/graph',{});console.log(JSON.stringify({title:doc.title,graphNodes:graph.graph?.nodes?.length}));}
  const verified=await request(path+'/translations'+query+'&provider=model');
  const remaining=blocks.filter(b=>!Object.hasOwn(verified.blocks,b.id)).length;
  if(remaining||!graph.graph)failures++;
  console.log(JSON.stringify({title:doc.title,remaining,graph:!!graph.graph}));
 }catch(error){failures++;console.log(JSON.stringify({title:doc.title,error:error.message}));}
}
console.log(JSON.stringify({finished:true,failures}));
if(failures)process.exitCode=1;
