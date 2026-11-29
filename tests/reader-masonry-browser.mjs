import {createServer} from 'vite';
// Standalone UI with fetch intercepted in memory. No application server/data directory.
// Generate six vector-only PDF pages in memory; no user documents or disk writes.
const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R 5 0 R 7 0 R 9 0 R 11 0 R 13 0 R] /Count 6 >>'];
for(let i=0;i<6;i++){const stream='0.2 0.5 0.3 rg 40 40 200 700 re f';objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << >> /Contents ${4+i*2} 0 R >>`,`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`)}
let pdf='%PDF-1.4\n',offsets=[0];objects.forEach((value,i)=>{offsets.push(Buffer.byteLength(pdf));pdf+=`${i+1} 0 obj\n${value}\nendobj\n`});const xref=Buffer.byteLength(pdf);pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.slice(1).map(n=>`${String(n).padStart(10,'0')} 00000 n \n`).join('')+`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
const server=await createServer({configFile:false,root:'D:/new',server:{host:'127.0.0.1',port:5197,strictPort:true},plugins:[{name:'synthetic-reader',configureServer(server){server.middlewares.use('/api/files/synthetic',(_req,res)=>{res.setHeader('Content-Type','application/pdf');res.end(pdf)});server.middlewares.use('/__reader_fixture',(_req,res)=>{res.setHeader('Content-Type','text/html');res.end('<div id="root"></div><script type="module" src="/tests/reader-masonry-fixture.jsx"></script>')})}}]});
await server.listen();console.log('Synthetic reader: http://127.0.0.1:5197/__reader_fixture');
