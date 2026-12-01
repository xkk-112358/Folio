import {mkdir,writeFile,readFile,access} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import JSZip from 'jszip';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const target=path.join(root,'releases','python-runtime');
await mkdir(target,{recursive:true});
const run=(cmd,args)=>new Promise((resolve,reject)=>{const child=spawn(cmd,args,{stdio:'inherit',windowsHide:true,env:{...process.env,PYTHONNOUSERSITE:'1',PYTHONUTF8:'1'}});child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(Error('Runtime command failed: '+code)))});
try{await access(path.join(target,'python.exe'))}catch{
 const response=await fetch('https://www.python.org/ftp/python/3.13.0/python-3.13.0-embed-amd64.zip');
 if(!response.ok)throw Error('Python download failed '+response.status);
 const zip=await JSZip.loadAsync(await response.arrayBuffer());
 for(const entry of Object.values(zip.files)){const output=path.resolve(target,entry.name);if(!output.startsWith(target+path.sep))throw Error('Invalid archive path');if(entry.dir)await mkdir(output,{recursive:true});else{await mkdir(path.dirname(output),{recursive:true});await writeFile(output,await entry.async('nodebuffer'))}}
}
await mkdir(path.join(target,'Lib','site-packages'),{recursive:true});
await writeFile(path.join(target,'python313._pth'),'python313.zip\n.\nLib/site-packages\nimport site\n');
await writeFile(path.join(target,'Lib','site-packages','sitecustomize.py'),'import site, sys\nuser = site.getusersitepackages()\nsys.path[:] = [p for p in sys.path if p != user]\nsite.ENABLE_USER_SITE = False\n');
const packages=path.join(target,'Lib','site-packages');
const marker=path.join(target,'folio-runtime-ready.json');
try{await access(marker)}catch{
 const pip=['-3.13','-m','pip','--python',path.join(target,'python.exe'),'install','--no-cache-dir'];
 await run('py',[...pip,'torch==2.7.1+cu128','torchvision==0.22.1+cu128','--index-url','https://download.pytorch.org/whl/cu128']);
 await run('py',[...pip,'mineru[pipeline]==3.4.5','fast-langdetect==0.2.5','torch==2.7.1+cu128','torchvision==0.22.1+cu128','--extra-index-url','https://download.pytorch.org/whl/cu128']);
 await run(path.join(target,'python.exe'),['-c','import torch, torchvision, fast_langdetect; from mineru.cli.common import do_parse; print("Bundled Python parser imports passed", torch.__version__)']);
 await writeFile(marker,JSON.stringify({python:'3.13.0',mineru:'3.4.5',torch:'2.7.1+cu128'}));
}
console.log('Bundled Python runtime ready: '+target);
