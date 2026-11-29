import {readFile,writeFile,mkdir,copyFile,access,readdir,rename} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {build} from 'vite';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const data=path.join(root,'data'), publicDir=path.join(root,'public');
const outputName=process.argv[2]||'sites-frontend-dist';
if(!/^sites-frontend-dist(?:-[\w-]+)?$/.test(outputName))throw Error('无效的静态输出目录');
const out=path.join(root,outputName);
const read=async name=>JSON.parse(await readFile(path.join(data,name),'utf8'));
const optional=async name=>{try{return await read(name)}catch(e){if(e.code==='ENOENT')return {};throw e}};
const pick=(value,keys)=>Object.fromEntries(keys.filter(k=>value[k]!==undefined).map(k=>[k,value[k]]));
const lib=await read('library.json');
const folders=lib.folders.filter(f=>!f.deletedAt).map(f=>pick(f,['id','name','favorite','createdAt']));
const folderIds=new Set(folders.map(f=>f.id));
const documents=lib.documents.filter(d=>!d.deletedAt).map(d=>({...pick(d,['id','title','filename','type','author','authors','year','tags','status','favorite','createdAt']),pages:d.pages.map(p=>pick(p,['number','width','height','text'])),folderIds:(d.folderIds||[]).filter(id=>folderIds.has(id)),staticUrl:`./static-papers/${encodeURIComponent(d.filename)}`}));
const ids=new Set(documents.map(d=>d.id));
const library={documents,folders,notes:lib.notes.filter(n=>!n.deletedAt&&ids.has(n.documentId)).map(n=>pick(n,['id','documentId','page','quote','text','color','kind','category','globalHighlight','occurrence','createdAt'])),matrixFields:lib.matrixFields,matrix:Object.fromEntries(Object.entries(lib.matrix||{}).filter(([id])=>ids.has(id)).map(([id,row])=>[id,Object.fromEntries(lib.matrixFields.filter(f=>row[f]).map(f=>[f,pick(row[f],['value','page'])]))]))};
const resources={};
for(const doc of documents){
 if(doc.type!=='pdf'||path.basename(doc.filename)!==doc.filename||! /^[\w-]+$/.test(doc.id))throw Error('不支持的文献路径：'+doc.id);
 const cache=await optional(`${doc.id}.mineru.json`);
 const blockKeys=['id','page','type','text','level','number','rect','pageWidth','pageHeight','spanning','rotation','coordinatePrecision','captionId','latex','runs','authors'];
 const blocks=cache.complete?cache.pages.flatMap(p=>cache.results[p.number]||[]).map(b=>pick(b,blockKeys)):doc.pages.filter(p=>p.text?.trim()).map(p=>({id:`static-page-${p.number}`,page:p.number,type:'paragraph',text:p.text}));
 const source=cache.complete?'mineru':'local';
 if(cache.complete){doc.ocrEngine='mineru';doc.ocrStatus='complete'}
 const paper={source,pages:doc.pages.map(p=>pick(p,['number','width','height'])),blocks,outline:blocks.filter(b=>['title','heading','authors'].includes(b.type)),references:blocks.filter(b=>b.type==='reference'),footnotes:blocks.filter(b=>b.type==='footnote')};
 const r={structure:blocks.length?paper:null,texts:{},crops:{},formulas:{},translations:{},translationEdits:{}};
 const blockIds=new Set(blocks.map(b=>b.id));
 for(const kind of ['texts','crops','formulas']){
  const values=await optional(`${doc.id}${source==='local'?'':'.'+source}.${kind}.json`);
  r[kind]=Object.fromEntries(Object.entries(values).filter(([id])=>blockIds.has(id)).map(([id,v])=>[id,kind==='crops'?pick(v,['rect','beforeId','rotation']):v]));
 }
 for(const provider of ['model','libretranslate']){
  const values=await optional(`${doc.id}.${source}.${provider}.translations.json`);
  r.translations[provider]=Object.fromEntries(Object.entries(values).filter(([id,v])=>blockIds.has(id)&&typeof v.block?.text==='string').map(([id,v])=>[id,pick(v.block,['text','runs'])]));
  const edits=await optional(`${doc.id}.${source}.${provider}.translation-edits.json`);
  r.translationEdits[provider]=Object.fromEntries(Object.entries(edits).filter(([id,v])=>blockIds.has(id)&&typeof v.text==='string').map(([id,v])=>[id,v.text]));
 }
 const graph=(await optional(`${doc.id}.graph.json`)).graph;
 r.graph=graph?{...pick(graph,['title','generatedAt','truncated']),nodes:graph.nodes.map(n=>pick(n,['id','parentId','label','summary','page']))}:null;
 resources[doc.id]=r;
}
const payload={library,resources};
payload.revision=createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0,16);
await mkdir(publicDir,{recursive:true});
await writeFile(path.join(publicDir,'static-library.json'),JSON.stringify(payload));
// Never empty an existing directory: preserve it and build into a new clean target.
try{await access(out);await rename(out,`${out}.previous-${Date.now()}`)}catch(e){if(e.code!=='ENOENT')throw e}
await build({root,configFile:false,logLevel:'warn',base:'./',publicDir:false,build:{outDir:out,emptyOutDir:false,rollupOptions:{input:path.join(root,'static.html')}}});
await rename(path.join(out,'static.html'),path.join(out,'index.html'));
await copyFile(path.join(publicDir,'static-library.json'),path.join(out,'static-library.json'));
await mkdir(path.join(out,'static-papers'));
for(const doc of documents){
 const original=path.join(data,'files',`${doc.id}.pdf`), bundled=path.join(publicDir,'static-papers',doc.filename);
 let source=original;try{await access(original)}catch{source=bundled}
 await copyFile(source,path.join(out,'static-papers',doc.filename));
}
console.log(JSON.stringify({output:out,documents:documents.length,folders:folders.length,notes:library.notes.length,pdfs:(await readdir(path.join(out,'static-papers'))).length,graphs:Object.values(resources).filter(r=>r.graph).length,translationBlocks:Object.values(resources).reduce((n,r)=>n+Object.values(r.translations).reduce((a,b)=>a+Object.keys(b).length,0),0)},null,2));
