import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {getDocument,OPS} from 'pdfjs-dist/legacy/build/pdf.mjs';

// Only inspect PDFs downloaded from the synthetic fixture by ego-browser.
for(const name of ['text','translation']){
 const path=new URL(`./artifacts/reader-export-${name}.pdf`,import.meta.url);
 const task=getDocument({data:new Uint8Array(await readFile(path)),useSystemFonts:true});
 const pdf=await task.promise;
 try{
  assert.ok(pdf.numPages>=5,'Long synthetic content must span multiple pages');
  for(let n=1;n<=pdf.numPages;n++){
   const page=await pdf.getPage(n),view=page.getViewport({scale:1});
   assert.ok(Math.abs(view.width-595.28)<1&&Math.abs(view.height-841.89)<1,'A4 page dimensions');
   const operators=await page.getOperatorList();
   const images=operators.fnArray.flatMap((op,i)=>op===OPS.paintImageXObject?[operators.argsArray[i]]:[]);
   assert.equal(images.length,1,'Each PDF page contains one bounded raster');
   assert.equal(images[0][1],1316);assert.ok(images[0][2]<=1974,'No full-document canvas');
   if(n===1||n===pdf.numPages||n===pdf.numPages-1){
    const viewport=page.getViewport({scale:1.5});
    const {canvas,context}=pdf.canvasFactory.create(Math.ceil(viewport.width),Math.ceil(viewport.height));
    await page.render({canvasContext:context,viewport}).promise;
    const pixels=context.getImageData(0,0,canvas.width,canvas.height).data;
    assert.ok(pixels.some((v,i)=>i%4!==3&&v<200),'Rendered page must not be blank');
    await writeFile(new URL(`./artifacts/reader-export-${name}-page-${n}.png`,import.meta.url),canvas.toBuffer('image/png'));
    pdf.canvasFactory.destroy({canvas,context});
   }
  }
  console.log(JSON.stringify({name,pages:pdf.numPages,width:595.28,height:841.89}));
 }finally{await task.destroy()}
}
