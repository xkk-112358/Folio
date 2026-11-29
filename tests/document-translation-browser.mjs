import {mkdtemp,writeFile,mkdir,copyFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import {visionSource} from '../vision.mjs';
const dir=await mkdtemp(path.join(tmpdir(),'folio-document-translation-'));
let calls=0;
const provider=http.createServer(async(req,res)=>{
  if(req.url==='/stats'){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({calls}));}
  let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw);calls++;
  res.setHeader('Content-Type','application/json');
  if(req.url==='/translate')res.end(JSON.stringify({translatedText:'本地译文 '+body.q}));
  else res.end(JSON.stringify({choices:[{finish_reason:'stop',message:{content:'模型译文 '+body.messages.at(-1).content}}]}));
});
await new Promise(resolve=>provider.listen(0,'127.0.0.1',resolve));
const providerUrl=`http://127.0.0.1:${provider.address().port}`;
const config={baseUrl:providerUrl+'/v1',model:'mock-layout',apiKey:'fixture-only',visionEnabled:true,libreTranslateUrl:providerUrl};
const source=visionSource(config),id='12345678-1234-1234-1234-123456789abc';
await mkdir(path.join(dir,'files'));
await copyFile('tests/fixtures/reading-test.pdf',path.join(dir,'files',id+'.pdf'));
const pages=[{number:1,width:595,height:842,text:'Synthetic paper'}];
const blocks=[{id:'title',type:'title',text:'Translation acceptance fixture',page:1,rect:[50,30,450,40]},{id:'p1',type:'paragraph',text:'Attention uses $x+y$ and citation [1].',page:1,rect:[50,90,230,60]},{id:'heading',type:'heading',level:1,text:'Method',page:1,rect:[50,180,200,30]},{id:'equation',type:'equation',text:'',latex:'E=mc^2',page:1,rect:[50,220,220,40]},{id:'ref1',type:'reference',number:1,text:'[1] Alpha Author. Research, 2024.',page:1,rect:[50,350,230,60]}];
await writeFile(path.join(dir,'settings.json'),JSON.stringify(config));
await writeFile(path.join(dir,'library.json'),JSON.stringify({documents:[{id,title:'Translation fixture',filename:'fixture.pdf',type:'pdf',pages,status:'未读',tags:[],createdAt:new Date().toISOString()}],notes:[],matrix:{},matrixFields:[]}));
await writeFile(path.join(dir,id+'.'+source+'.json'),JSON.stringify({source,pages,complete:true,results:{1:blocks}}));
const child=spawn(process.execPath,['server.mjs'],{env:{...process.env,FOLIO_PORT:'3019',FOLIO_DATA_DIR:dir},stdio:'inherit'});
console.log(JSON.stringify({dir,providerUrl,source,id}));
process.on('SIGTERM',()=>{child.kill();provider.close()});
