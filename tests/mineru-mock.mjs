import {writeFileSync,readFileSync,existsSync} from 'node:fs';
import path from 'node:path';
const [original,work]=process.argv.slice(2);
const control=path.join(path.dirname(path.dirname(original)),'mock-mode');
const mode=existsSync(control)?readFileSync(control,'utf8'):'fail';
if(mode==='fail') { console.error('mock failure');process.exit(1); }
await new Promise(r=>setTimeout(r,mode==='slow'?1200:80));
const office=original.endsWith('.docx');
const pages=[office?{number:1,logical:true}:{number:1,width:595,height:842}];
writeFileSync(path.join(work,'cache.json'),JSON.stringify({source:'mineru',complete:true,pages,results:{1:[{id:'m-p1-b0',page:1,type:'paragraph',text:'MinerU mock searchable text',...(office?{coordinatePrecision:'none'}:{rect:[10,10,100,30]})}]}}));
