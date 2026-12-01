import {resolvePdfDestination} from './pdf-links.js';

const normalize=text=>String(text||'').normalize('NFKC').toLowerCase().replace(/[\s.．…⋯:：–—-]+/g,'');
export function recognizeToc(blocks){
 const entries=new Map();
 const pages=Map.groupBy(blocks,b=>b.page);
 for(const group of pages.values()){
  let context=false;
  const candidates=group.map(block=>{
   const text=String(block.text||'').trim();
   const match=text.match(/^(.*?)\s+(\d+|[ivxlcdm]+)\s*$/i);
   return {block,text,match,strong:!!match&&/[.．…⋯]\s*$/.test(match[1])};
  });
  for(let i=0;i<candidates.length;i++){
   const {block,text,match,strong}=candidates[i];
   if(/^(?:目\s*录|contents|table\s+of\s+contents)\s*[:：]?$/i.test(text)){context=true;continue}
   if(block.type==='heading'&&!strong){context=false;continue}
   if(!['paragraph','heading'].includes(block.type))continue;
   if(!match){if(context&&/[。！？.!?;；]$/.test(text))context=false;continue}
   if(!context&&!(strong&&(candidates[i-1]?.strong||candidates[i+1]?.strong)))continue;
   const title=match[1].replace(/[\s.．…⋯]+$/g,'').trim();
   const numbered=title.match(/^(\d+(?:\.\d+)*)(?:\.?\s|$)/);
   const level=numbered?numbered[1].split('.').length:/^第.+章/.test(title)?1:/^第.+节/.test(title)?2:Number.isInteger(block.level)&&block.level>0?block.level:1;
   if(title)entries.set(block.id,{title,label:match[2],level});
  }
 }
 return entries;
}

export function mapTocTargets(entries,blocks,labels=[],bookmarks=[]){
 const mapped=new Map();
 for(const [id,entry] of entries){
  const native=bookmarks.filter(b=>normalize(b.title)===normalize(entry.title));
  const headings=blocks.filter(b=>b.id!==id&&!entries.has(b.id)&&['heading','title'].includes(b.type)&&normalize(b.text)===normalize(entry.title));
  const labelPages=labels.flatMap((label,i)=>String(label)===entry.label?[i+1]:[]);
  let target;
  if(native.length===1)target={page:native[0].page};
  else if(headings.length===1)target={page:headings[0].page,id:headings[0].id};
  else if(labelPages.length===1)target={page:labelPages[0]};
  mapped.set(id,{...entry,level:native.length===1&&native[0].level?native[0].level:entry.level,target});
 }
 return mapped;
}

export async function pdfTocMetadata(pdf){
 const [labels,outline]=await Promise.all([pdf.getPageLabels().catch(()=>null),pdf.getOutline().catch(()=>null)]);
 const bookmarks=[];
 async function visit(items,level=1){for(const item of items||[]){if(item.dest){const target=await resolvePdfDestination(pdf,item.dest);if(target)bookmarks.push({title:item.title,page:target.page,level})}await visit(item.items,level+1)}}
 await visit(outline);
 return {labels:labels||[],bookmarks};
}
