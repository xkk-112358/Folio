import {createServer} from 'vite';
const id='11111111-1111-4111-8111-111111111111';
const pages=[{number:1,width:300,height:300,text:'Synthetic export fixture'}];
const paper={source:'local',pages,outline:[],references:[{id:'ref',type:'reference',number:1,page:1,text:'Synthetic reference'}],footnotes:[{id:'note',type:'footnote',number:1,page:1,text:'Synthetic footnote'}],blocks:[{id:'title',type:'title',page:1,text:'Synthetic export'},{id:'p',type:'paragraph',page:1,text:'Original text'},{id:'eq',type:'equation',page:1,text:'',latex:'old'},{id:'fig',type:'figure',page:1,text:'Synthetic graphic',rect:[30,30,100,60]},...Array.from({length:50},(_,i)=>({id:'long'+i,type:'paragraph',page:1,text:`Synthetic full text paragraph ${i}. `.repeat(8)}))]};
paper.blocks.push(
 {id:'oversized',type:'paragraph',page:1,text:'超长单段合成中文，分页必须保留完整行。 Inline formula $a^2+b^2=c^2$. '.repeat(180)},
 {id:'table',type:'table',page:1,text:'合成表格裁切',rect:[30,30,100,60]},
 {id:'end',type:'paragraph',page:1,text:'全文末尾校验 END-OF-SYNTHETIC-DOCUMENT 0123456789'}
);
paper.footnotes[0].text='末尾注释 FINAL-FOOTNOTE 中文保留';
// Entirely generated PDF; no document files or real APIs are used.
const stream='0.1 0.5 0.8 rg 30 210 100 60 re f';
const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << >> /Contents 4 0 R >>',`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`];
let pdf='%PDF-1.4\n';const offsets=[0];for(const [i,obj] of objects.entries()){offsets.push(Buffer.byteLength(pdf));pdf+=`${i+1} 0 obj\n${obj}\nendobj\n`}const xref=Buffer.byteLength(pdf);pdf+=`xref\n0 5\n0000000000 65535 f \n${offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')}trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
const edits={};
const port=Number(process.env.FOLIO_FIXTURE_PORT||5197);
const server=await createServer({configFile:false,root:'D:/new',server:{host:'127.0.0.1',port,strictPort:true},plugins:[{name:'reader-export-fixture',configureServer(server){server.middlewares.use((req,res,next)=>{
 if(!req.url.startsWith('/api/'))return next();const path=req.url.split('?')[0];res.setHeader('Content-Type','application/json');
 if(path.endsWith('/translation-edits')){const provider=new URL(req.url,'http://localhost').searchParams.get('provider');const saved=edits[provider]||={};if(req.method==='PUT'){let body='';req.on('data',chunk=>body+=chunk);req.on('end',()=>{const {blockId,text}=JSON.parse(body);if(text===null)delete saved[blockId];else saved[blockId]=text;res.end('{"ok":true}')});return}res.end(JSON.stringify(saved));return}
 if(req.method!=='GET'){res.statusCode=405;res.end('{"error":"Read-only synthetic fixture"}');return}
 if(path==='/api/files/'+id){res.setHeader('Content-Type','application/pdf');res.end(Buffer.from(pdf));return}
 let data;
 if(path==='/api/library')data={documents:[{id,title:'Synthetic export',filename:'synthetic.pdf',type:'pdf',pages,status:'未读',tags:[],createdAt:new Date().toISOString()}],folders:[],notes:[],matrixFields:[],matrix:{},trash:{documents:[],folders:[]}};
 else if(path==='/api/settings')data={visionEnabled:false,hasKey:false};
 else if(path.endsWith('/structure-sources'))data={local:true};
 else if(path.endsWith('/structure'))data=paper;
 else if(path.endsWith('/texts'))data={p:'Manual saved override'};
 else if(path.endsWith('/formulas'))data={eq:'x^2 + y^2 = z^2'};
 else if(path.endsWith('/crops'))data={fig:{rect:[30,30,100,60],rotation:90,beforeId:'p'}};
 else if(path.endsWith('/translations'))data={blocks:{title:{text:'合成译文导出'},p:{text:'已保存译文'},note:{text:'合成译文注释'}}};
 else if(path.endsWith('/graph'))data={graph:null};
 else {res.statusCode=404;data={error:'Unknown fixture endpoint'}}res.end(JSON.stringify(data));
 })}}]});
await server.listen();console.log(`Synthetic reader fixture: http://127.0.0.1:${port}`);
