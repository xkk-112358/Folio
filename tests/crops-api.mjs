import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm,mkdir} from 'node:fs/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import path from 'node:path';
import http from 'node:http';

// Run the actual routes and atomic save against an isolated data directory.
// Structure extraction is a deterministic fixture; real library data is never read.
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const temp=await mkdtemp(path.join(root,'tests','crop-test-'));
let server;
try {
 const source=await readFile(path.join(root,'server.mjs'),'utf8');
 await writeFile(path.join(temp,'server.mjs'),source.replace("app.listen(Number(process.env.FOLIO_PORT || 3001), '127.0.0.1', () => console.log('Literature server ready'));",'export default app;'));
 await writeFile(path.join(temp,'vision.mjs'),await readFile(path.join(root,'vision.mjs'),'utf8'));
 await writeFile(path.join(temp,'mineru.mjs'),await readFile(path.join(root,'mineru.mjs'),'utf8'));
 const paper={pages:[{number:1,width:600,height:800},{number:2,width:600,height:800}],blocks:[{id:'figure-1',type:'figure',page:1,rect:[10,20,100,80]},{id:'table-1',type:'table',page:1,rect:[10,120,100,80]},{id:'text-1',type:'paragraph',page:1,text:'Anchor'},{id:'text-2',type:'paragraph',page:2,text:'Other page'}]};
 await writeFile(path.join(temp,'paper-structure.mjs'),`export async function parsePaper(){return ${JSON.stringify(paper)}}`);
 await mkdir(path.join(temp,'data'));
 const id='12345678-1234-1234-1234-123456789abc';
 await writeFile(path.join(temp,'data','library.json'),JSON.stringify({documents:[{id,type:'pdf',pages:[{number:1},{number:2}]}],notes:[],matrix:{}}));
 const {default:app}=await import(pathToFileURL(path.join(temp,'server.mjs')));
 server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 const base=`http://127.0.0.1:${server.address().port}/api/documents/${id}`;
 function request(method,suffix,payload,raw){return new Promise((resolve,reject)=>{const req=http.request(base+suffix,{method,headers:{Host:'127.0.0.1:3001','Content-Type':'application/json'}},res=>{let text='';res.setEncoding('utf8');res.on('data',chunk=>text+=chunk);res.on('end',()=>{try{resolve({status:res.statusCode,data:text?JSON.parse(text):null})}catch(e){reject(e)}})});req.on('error',reject);req.end(raw??(payload?JSON.stringify(payload):undefined))})}
 const put=payload=>request('PUT','/crops',payload);
 assert.deepEqual((await request('GET','/crops')).data,{});
 for(const rect of [[-1,0,10,10],[590,0,20,10],[0,790,10,20],[0,0,0,10],[0,0,'10',10],[0,0,null,10],[0,0,10]])assert.equal((await put({blockId:'figure-1',rect})).status,400);
 // A literal overflowing JSON number parses to Infinity and must be rejected.
 const infinite=await request('PUT','/crops',null,'{"blockId":"figure-1","rect":[0,0,1e400,10]}');assert.equal(infinite.status,400);
 for(const beforeId of ['figure-1','missing','text-2',null,42])assert.equal((await put({blockId:'figure-1',rect:null,beforeId})).status,400);
 assert.equal((await put({blockId:'text-1',rect:[0,0,10,10]})).status,400);
 assert.equal((await put({blockId:'figure-1',rect:null,extra:true})).status,400);
 const saved={rect:[0,0,600,800],beforeId:'text-1'};
 assert.equal((await put({blockId:'figure-1',...saved})).status,200);
 assert.deepEqual((await request('GET','/crops')).data,{'figure-1':saved});
 assert.deepEqual(JSON.parse(await readFile(path.join(temp,'data',id+'.crops.json'),'utf8')),{'figure-1':saved});
 assert.equal((await put({blockId:'table-1',rect:[10,20,30,40]})).status,200);
 assert.equal((await put({blockId:'figure-1',rect:null,beforeId:'text-1'})).status,200);
 assert.deepEqual((await request('GET','/crops')).data['figure-1'],{rect:null,beforeId:'text-1'});
 for(const rotation of [-90,360,45,'90',null,true])assert.equal((await put({blockId:'figure-1',rect:null,rotation})).status,400);
 for(const rotation of [0,90,180,270]){
   const rotated={rect:[10,20,100,80],beforeId:'text-1',rotation};
   assert.equal((await put({blockId:'figure-1',...rotated})).status,200);
   assert.deepEqual((await request('GET','/crops')).data['figure-1'],rotated);
   assert.deepEqual(JSON.parse(await readFile(path.join(temp,'data',id+'.crops.json'),'utf8'))['figure-1'],rotated);
 }
 assert.equal((await put({blockId:'figure-1',rect:null,rotation:90})).status,200);
 assert.deepEqual((await request('GET','/crops')).data['figure-1'],{rect:null,rotation:90});
 assert.equal((await put({blockId:'figure-1',rect:null})).status,200);
 assert.equal((await request('GET','/crops')).data['figure-1'],undefined);
 assert.equal((await request('DELETE','')).status,204);
 await assert.rejects(readFile(path.join(temp,'data',id+'.crops.json')), {code:'ENOENT'});
 console.log('PASS: crop bounds / finite numbers / target types / field whitelist / beforeId / atomic persistence / reset / deletion cleanup');
} finally {
 if(server)await new Promise(resolve=>server.close(resolve));
 await rm(temp,{recursive:true,force:true});
}
