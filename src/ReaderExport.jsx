import React,{useEffect,useRef,useState} from 'react';
import {readerSnapshot,prepareReaderExport,markdownArtifact,pdfArtifact} from './reader-export.js';
import katexCssUrl from 'katex/dist/katex.min.css?url';

export default function ReaderExport({paper,crops,effectiveBlock,translationMode,documentId,documentType,acquirePdf,ready}){
 const [busy,setBusy]=useState(false);
 const controller=useRef(null),active=useRef(true),working=useRef(false);
 useEffect(()=>{active.current=true;return()=>{active.current=false;controller.current?.abort()}},[]);
 async function prepare(format){
  if(working.current)return;working.current=true;setBusy(true);controller.current=new AbortController();
  try{
   const snapshot=readerSnapshot({paper,crops,effectiveBlock,translationMode});
   const result=await prepareReaderExport(snapshot,{documentId,documentType,acquirePdf});
   if(!active.current)return;
   const artifact=format==='md'?await markdownArtifact(result):await pdfArtifact(result,katexCssUrl,{signal:controller.current.signal});
   if(!active.current)return;
   const url=URL.createObjectURL(artifact.blob),a=document.createElement('a');
   try{a.href=url;a.download=artifact.filename;document.body.append(a);a.click()}
   finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000)}
  }catch(e){if(active.current)window.alert('导出失败：'+e.message)}finally{working.current=false;if(active.current)setBusy(false)}
 }
 return <div className="reader-export" style={{display:'flex',gap:8}}><button className="secondary" disabled={!ready||busy} onClick={()=>prepare('md')}>导出为.md</button><button className="secondary" disabled={!ready||busy} onClick={()=>prepare('pdf')}>导出为.pdf</button></div>;
}
