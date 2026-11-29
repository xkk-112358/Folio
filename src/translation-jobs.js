// Jobs outlive reader subscriptions. Only start() may send translation POSTs.
import {appFetch as fetch,STATIC_MODE,STATIC_UNAVAILABLE} from './static-transport.js';
const jobs=new Map();
const EMPTY=Object.freeze({});

export function translatedBlock(value){
 if(!value||Array.isArray(value)||typeof value!=='object'||typeof value.text!=='string'||!value.text.trim())throw Error('译文数据格式无效');
 if(value.runs!=null&&(!Array.isArray(value.runs)||value.runs.some(run=>!run||typeof run!=='object'||(run.text!=null&&typeof run.text!=='string'))))throw Error('译文 runs 格式无效');
 return {text:value.text,runs:value.runs};
}
export async function responseData(response){
 const data=await response.json();
 if(!response.ok)throw Error(data.error||`请求失败（${response.status}）`);
 return data;
}
export function getTranslationJob({documentId,source,provider,settingsKey,candidates}){
 // Keep the full content identity: IDs alone cannot distinguish changed source blocks.
 const key=JSON.stringify([documentId,source,provider,settingsKey,candidates]);
 if(jobs.has(key))return jobs.get(key);
 const blocksSnapshot=candidates.map(block=>({id:block.id}));
 const endpoint=`/api/documents/${encodeURIComponent(documentId)}/translations?source=${encodeURIComponent(source)}&provider=${provider}`;
 const listeners=new Set();
 const job={state:{blocks:EMPTY,status:'loading',error:''},controller:null,run:null,running:false,ready:false,loading:null,
  subscribe(listener){listeners.add(listener);return()=>listeners.delete(listener)},
  publish(status,error=''){
   job.state={blocks:job.state.blocks,status,error,force:job.run?.force,runDone:job.run?.completed.size||0};
   for(const listener of listeners)listener(job.state);
  },
  load(retry=false){
   if(job.loading)return job.loading;
   if(job.ready||(!retry&&job.state.status==='cache-error'))return Promise.resolve();
   job.publish('loading');
   job.loading=(async()=>{
    try{
     const data=await responseData(await fetch(endpoint));
     if(!data?.blocks||Array.isArray(data.blocks)||typeof data.blocks!=='object')throw Error('翻译缓存格式无效');
     const blocks={};
     for(const block of blocksSnapshot)if(Object.hasOwn(data.blocks,block.id))blocks[block.id]=translatedBlock(data.blocks[block.id]);
     job.state={...job.state,blocks};job.ready=true;job.publish('ready');
    }catch(error){job.publish('cache-error',error.message)}
    finally{job.loading=null}
   })();
   return job.loading;
  },
  async start(force=false){
   if(STATIC_MODE){job.publish('error',STATIC_UNAVAILABLE);return;}
   force=force===true;
   if(!job.ready||job.running)return;
   if(!job.run||job.run.force!==force||job.run.complete)job.run={force,completed:new Set(),complete:false};
   const run=job.run,controller=new AbortController();
   job.controller=controller;job.running=true;job.publish('running');
   const valid=()=>job.controller===controller&&!controller.signal.aborted;
   try{
    for(const block of blocksSnapshot){
     if(!valid())return;
     if(force?run.completed.has(block.id):Object.hasOwn(job.state.blocks,block.id))continue;
     const data=await responseData(await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({blockId:block.id,provider,...(force?{force:true}:{})}),signal:controller.signal}));
     const translated=translatedBlock(data.blocks?.[block.id]);
     if(!valid())return;
     job.state={...job.state,blocks:{...job.state.blocks,[block.id]:translated}};
     run.completed.add(block.id);job.publish('running');
    }
    if(valid()){run.complete=true;job.running=false;job.publish('complete')}
   }catch(error){if(valid()){job.running=false;job.publish('error',error.message)}}
   finally{if(job.controller===controller)job.running=false}
  },
  stop(){
   if(!job.running)return;
   job.controller.abort();job.running=false;job.publish('stopped');
  }
 };
 jobs.set(key,job);
 return job;
}
