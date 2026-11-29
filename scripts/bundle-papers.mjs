import {readFile,writeFile,mkdir,copyFile,readdir,stat,access} from 'node:fs/promises';
import {createReadStream,createWriteStream} from 'node:fs';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import JSZip from 'jszip';
import {validateMineru} from '../mineru.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
const portable=path.resolve(process.argv[2]||'');
if(!process.argv[2]||!portable.startsWith(path.join(root,'releases')+path.sep))throw Error('指定 releases 下的 Folio 文件夹');
await access(path.join(portable,'launch.mjs'));
const dest=path.join(portable,'data');
try{if((await readdir(dest)).length)throw Error('目标已有数据，为避免覆盖，请使用干净体验包');}catch(error){if(error.code!=='ENOENT')throw error;}
const source=path.join(root,'data'),library=JSON.parse(await readFile(path.join(source,'library.json'),'utf8'));
const papers=[];
for(const doc of library.documents.filter(doc=>!doc.deletedAt)){
 const cacheFile=path.join(source,`${doc.id}.mineru.json`);let cache;
 try{cache=JSON.parse(await readFile(cacheFile,'utf8'));}catch(error){if(error.code==='ENOENT')continue;throw error;}
 validateMineru(cache,doc);await access(path.join(source,'files',`${doc.id}.${doc.type}`));
 const record={id:doc.id,title:doc.title,filename:doc.filename,type:doc.type,createdAt:doc.createdAt,status:'未读',tags:[],favorite:false,ocrEngine:'mineru',ocrStatus:'complete',textSource:'mineru',pages:cache.pages.map(p=>({...p,text:cache.results[p.number].map(b=>b.text+(b.latex&&b.latex!==b.text?'\n'+b.latex:'')).join('\n\n')}))};
 papers.push({record,cacheFile});
}
if(!papers.length)throw Error('没有可用的预解析论文');
await mkdir(path.join(dest,'files'),{recursive:true});
for(const {record:d,cacheFile} of papers){
 await copyFile(cacheFile,path.join(dest,`${d.id}.mineru.json`));
 await copyFile(path.join(source,'files',`${d.id}.${d.type}`),path.join(dest,'files',`${d.id}.${d.type}`));
 for(const suffix of ['mineru.crops.json','mineru.formulas.json','mineru.texts.json']){const name=`${d.id}.${suffix}`;try{await copyFile(path.join(source,name),path.join(dest,name));}catch(error){if(error.code!=='ENOENT')throw error;}}
}
await writeFile(path.join(dest,'library.json'),JSON.stringify({documents:papers.map(p=>p.record),notes:[],matrixFields:library.matrixFields,matrix:{}},null,2));
const help=path.join(portable,'使用说明.txt');
await writeFile(help,(await readFile(help,'utf8'))+'\n七、参赛预解析论文\n内置 '+papers.length+' 篇已解析论文，原文、文字、公式与图表直接读取本地缓存，无需安装 Python 或重新 OCR。新导入论文仍需自行配置解析环境。\n不含原作者的个人笔记、矩阵内容或 API 密钥。\n'+papers.map(p=>'· '+p.record.title).join('\n')+'\n');
const zip=new JSZip();
async function add(directory,relative='Folio'){
 for(const item of await readdir(directory,{withFileTypes:true})){
  const full=path.join(directory,item.name),name=relative+'/'+item.name;
  if(item.isSymbolicLink())throw Error('不打包符号链接');
  if(item.isDirectory())await add(full,name);
  else{async function* content(){yield* createReadStream(full);}zip.file(name,Readable.from(content()),{date:(await stat(full)).mtime});}
 }
}
await add(portable);
const output=path.join(path.dirname(path.dirname(portable)),`Folio-With-Papers-${Date.now()}.zip`);
await pipeline(zip.generateNodeStream({type:'nodebuffer',streamFiles:true,compression:'DEFLATE',compressionOptions:{level:1}}),createWriteStream(output,{flags:'wx'}));
console.log(JSON.stringify({folder:portable,zip:output,papers:papers.map(p=>p.record.title),bytes:(await stat(output)).size},null,2));
