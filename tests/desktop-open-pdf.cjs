const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const http=require('node:http');
const {pdfArguments,openPdf}=require('../desktop/open-pdf.cjs');
test('PDF arguments preserve spaces, Chinese and relative paths',()=>{
  assert.deepEqual(pdfArguments(['Folio.exe','--flag=x.pdf','中文 paper.PDF','skip.txt'],'C:/docs'),[path.resolve('C:/docs','中文 paper.PDF')]);
});
test('imports new PDFs, reuses matching content and rejects invalid files',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'folio-open-test-'));
  const id='11111111-1111-1111-1111-111111111111';
  let imports=0,documents=[];
  const server=http.createServer(async(req,res)=>{
    res.setHeader('content-type','application/json');
    if(req.url==='/api/library')return res.end(JSON.stringify({documents}));
    if(req.url==='/api/import'){for await(const chunk of req){}imports++;return res.end(JSON.stringify({documents:[{id}],errors:[]}))}
    res.writeHead(404).end('{}');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin=`http://127.0.0.1:${server.address().port}`;
  try{
    await fs.mkdir(path.join(root,'files'));
    const input=path.join(root,'中文 paper.PDF');const bytes=Buffer.from('%PDF-1.7\nfixture');await fs.writeFile(input,bytes);
    assert.equal(await openPdf(input,root,origin),id);assert.equal(imports,1);
    documents=[{id,type:'pdf'}];await fs.writeFile(path.join(root,'files',id+'.pdf'),bytes);
    assert.equal(await openPdf(input,root,origin),id);assert.equal(imports,1);
    await fs.writeFile(input,'not a PDF');await assert.rejects(openPdf(input,root,origin),/有效/);assert.equal(imports,1);
    const large=await fs.open(input,'w');await large.truncate(30*1024*1024+1);await large.close();
    await assert.rejects(openPdf(input,root,origin),/30 MB/);
    await assert.rejects(openPdf(path.join(root,'missing.pdf'),root,origin),/ENOENT/);
  }finally{await new Promise(resolve=>server.close(resolve));await fs.rm(root,{recursive:true,force:true})}
});
