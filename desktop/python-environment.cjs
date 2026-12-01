'use strict';
const {spawn} = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');

function run(command,args,log,timeout=60000,onOutput=()=>{},isolated=false){
 return new Promise((resolve,reject)=>{
  const env={...process.env,PYTHONUTF8:'1'};
  if(isolated)env.PYTHONNOUSERSITE='1';
  else delete env.PYTHONNOUSERSITE;
  const child=spawn(command,args,{windowsHide:true,env});
  let output='';
  const timer=setTimeout(()=>{child.kill();reject(Error('Python environment command timed out'))},timeout);
  for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>{const text=chunk.toString();output=(output+text).slice(-16000);log(text);onOutput(text)});
  child.once('error',error=>{clearTimeout(timer);reject(error)});
  child.once('close',code=>{clearTimeout(timer);code===0?resolve(output.trim()):reject(Error('Python environment command failed: '+code))});
 });
}
const identity='import json,sys,struct; print(json.dumps({"exe":sys.executable,"version":list(sys.version_info[:2]),"bits":struct.calcsize("P")*8}))';
const dependencies='import importlib.metadata as m; import torch,torchvision,fast_langdetect; from mineru.cli.common import do_parse; assert m.version("mineru")=="3.4.5"; assert m.version("fast-langdetect")=="0.2.5"; assert tuple(map(int,torch.__version__.split("+")[0].split(".")[:2]))>=(2,6); print("FOLIO_PYTHON_READY")';
const torchReady='import torch,torchvision; assert tuple(map(int,torch.__version__.split("+")[0].split(".")[:2]))>=(2,6); print("FOLIO_TORCH_READY")';
const mineruReady='import importlib.metadata as m,fast_langdetect; from mineru.cli.common import do_parse; assert m.version("mineru")=="3.4.5"; assert m.version("fast-langdetect")=="0.2.5"; print("FOLIO_MINERU_READY")';
const gpuCheck='import torch,torchvision; assert torch.cuda.is_available(); x=torch.ones((32,32),device="cuda"); (x@x).sum().item(); torchvision.ops.nms(torch.tensor([[0.,0.,8.,8.]],device="cuda"),torch.ones(1,device="cuda"),0.5); torch.cuda.synchronize()';
const compatible=value=>value.bits===64&&value.version[0]===3&&value.version[1]>=10&&value.version[1]<=13;
async function inspectPython({dataDirectory,configuredPython}){
 const directory=path.join(dataDirectory,'parser-environment');
 await fs.mkdir(directory,{recursive:true});
 const log=()=>{};
 async function identify(command,args=[]){try{const output=await run(command,[...args,'-I','-X','utf8','-c',identity],log,60000,()=>{},true);const info=JSON.parse(output.split(/\r?\n/).at(-1));return compatible(info)?info:null}catch{return null}}
 async function inspectDependencies(exe){
  const torch=await packageVersion(exe,'torch');
  const torchvision=await packageVersion(exe,'torchvision');
  const mineru=await packageVersion(exe,'mineru');
  const fastLangdetect=await packageVersion(exe,'fast-langdetect');
  const torchImportable=Boolean(torch&&torchvision&&await commandWorks(exe,'import torch,torchvision'));
  const mineruImportable=Boolean(mineru&&fastLangdetect&&await commandWorks(exe,'import fast_langdetect; from mineru.cli.common import do_parse'));
  return {torch,torchvision,mineru,fastLangdetect,torchImportable,mineruImportable};
 }
 async function commandWorks(exe,script){try{await run(exe,['-X','utf8','-c',script],log);return true}catch{return false}}
 async function packageVersion(exe,name){
  try{return await run(exe,['-X','utf8','-c',`import importlib.metadata as m; print(m.version('${name}'))`],log)}catch{return null}
 }
 async function ready(exe){
  const found=await inspectDependencies(exe);
  if(!found.torch||!found.torchvision||!found.mineru||!found.fastLangdetect||!found.torchImportable||!found.mineruImportable)return false;
  const version=found.torch.split('+')[0].split('.').map(Number);
  return found.mineru==='3.4.5'&&found.fastLangdetect==='0.2.5'&&(version[0]>2||version[0]===2&&version[1]>=6);
 }
 const candidates=[];
 if(configuredPython)candidates.push([configuredPython,[]]);
 for(const version of ['3.13','3.12','3.11','3.10'])candidates.push(['py',['-'+version]]);
 candidates.push(['python',[]]);
 const detected=[];
 for(const [command,args] of candidates){const info=await identify(command,args);if(info&&!detected.some(item=>item.exe.toLowerCase()===info.exe.toLowerCase()))detected.push(info)}
 let python=null,version=null;
 if(configuredPython){const selected=await identify(configuredPython);if(selected){python=selected.exe;version=selected.version;if(!detected.some(item=>item.exe.toLowerCase()===selected.exe.toLowerCase()))detected.unshift(selected)}}
 if(python){
  for(const info of detected)if(info.exe.toLowerCase()===python.toLowerCase()){if(await ready(info.exe)){python=info.exe;version=info.version}break}
 }else{
  for(const info of detected){if(!python){python=info.exe;version=info.version}if(await ready(info.exe)){python=info.exe;version=info.version;break}}
 }
 const found=python?await inspectDependencies(python):{torch:null,torchvision:null,mineru:null,fastLangdetect:null,torchImportable:false,mineruImportable:false};
 const meetsTorch=version=>{if(!version)return false;const parts=version.split('+')[0].split('.').map(Number);return parts[0]>2||parts[0]===2&&parts[1]>=6};
 const torch=Boolean(found.torchImportable&&found.torch&&found.torchvision&&meetsTorch(found.torch));
 const mineru=Boolean(found.mineruImportable&&found.mineru==='3.4.5'&&found.fastLangdetect==='0.2.5');
 let gpu={available:false,name:null,cuda:null};
 try{const report=await run('nvidia-smi.exe',['--query-gpu=name,driver_version','--format=csv,noheader'],log);gpu={available:true,name:report.split(',')[0]?.trim()||null,cuda:null};const cudaReport=await run('nvidia-smi.exe',[],log);const match=/(?:CUDA UMD|CUDA) Version:\s*(\d+)\.(\d+)/.exec(cudaReport);if(match)gpu.cuda=match[1]+'.'+match[2]}catch{}
 const readyState=python?await ready(python):false;
 const compatiblePython=detected.map(item=>({python:item.exe,version:item.version}));
 const message=readyState?'Python、PyTorch 与 MinerU 已就绪':!python?'未检测到 64 位 Python 3.10–3.13':!found.torch&&!found.mineru?'未检测到 PyTorch 与 MinerU':!torch?`检测到 PyTorch ${found.torch||'组件不完整'}，但版本或导入状态不兼容`:!mineru?`检测到 MinerU ${found.mineru||'组件不完整'}，但版本或导入状态不兼容`:'解析模块导入失败，请检查依赖安装';
 return {ready:readyState,python,version,compatiblePython,gpu,mineru,torch,torchVersion:found.torch,torchvisionVersion:found.torchvision,mineruVersion:found.mineru,fastLangdetectVersion:found.fastLangdetect,dependenciesImportable:found.torchImportable&&found.mineruImportable,message};
}
async function selectPython({dataDirectory,configuredPython,onProgress=()=>{}}){
 const directory=path.join(dataDirectory,'parser-environment');
 await fs.mkdir(directory,{recursive:true});
 const logfile=path.join(directory,'setup.log');
 let logs=Promise.resolve();
 const log=text=>{logs=logs.then(()=>fs.appendFile(logfile,text)).catch(()=>{})};
 const progress=(stage,label,value)=>onProgress({stage,label,progress:value});
 async function ready(exe){try{await run(exe,['-c',dependencies],log);return true}catch{return false}}
 async function has(exe,script){try{await run(exe,['-c',script],log);return true}catch{return false}}
 try{
  let targetPython=configuredPython;
  if(targetPython){
   const output=await run(targetPython,['-I','-X','utf8','-c',identity],log);
   const info=JSON.parse(output.split(/\r?\n/).at(-1));
   if(!compatible(info))throw Error('所选 Python 必须为 64 位 Python 3.10–3.13');
   targetPython=info.exe;
  }else{
   const info=await inspectPython({dataDirectory});
   targetPython=info.python;
  }
  if(!targetPython){
   progress('python','正在下载 Python 3.13 安装程序',2);
   const installer=path.join(directory,'python-3.13.0-amd64.exe');
   const quoted=installer.replaceAll("'","''");
   const script="$installer='"+quoted+"'; $ProgressPreference='SilentlyContinue'; Invoke-WebRequest -UseBasicParsing -Uri 'https://www.python.org/ftp/python/3.13.0/python-3.13.0-amd64.exe' -OutFile $installer; $signature=Get-AuthenticodeSignature $installer; if($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'Python Software Foundation'){exit 2}";
   const child=spawn('powershell.exe',['-NoProfile','-Command',script],{windowsHide:true});
   await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',code=>code===0?resolve():reject(Error('Python download/signature verification failed')))});
   const target=path.join(directory,'python');
   await run(installer,['/quiet','InstallAllUsers=0','Include_launcher=0','Include_test=0','PrependPath=0','TargetDir='+target],log,300000);
   targetPython=path.join(target,'python.exe');
  }
  let gpu=false,report='';
  const hasTorch=await has(targetPython,torchReady);
  const hasMineru=await has(targetPython,mineruReady);
  if(await ready(targetPython)){progress('complete','解析环境已就绪',100);return targetPython}
  progress('gpu','正在检测 NVIDIA 驱动',8);
  try{report=await run('nvidia-smi.exe',[],log)}catch{}
  const match=/(?:CUDA UMD|CUDA) Version:\s*(\d+)\.(\d+)/.exec(report);
  const cuda=match?Number(match[1])+Number(match[2])/10:0;
  const profiles=[];
  if(cuda>=12.8)profiles.push(['2.7.1','0.22.1','cu128']);
  if(cuda>=12.4)profiles.push(['2.6.0','0.21.0','cu124']);
  if(!hasTorch)for(const [torch,vision,index] of profiles){try{
   progress('torch',`正在下载 PyTorch ${torch}（CUDA）`,12);
   await run(targetPython,['-I','-m','pip','install','--progress-bar','on','--no-cache-dir','torch=='+torch,'torchvision=='+vision,'--index-url','https://download.pytorch.org/whl/'+index],log,3600000,text=>{const match=/\b(\d{1,3})%/.exec(text);if(match)progress('torch',`正在下载 PyTorch ${torch}（CUDA）`,12+Math.min(1,Number(match[1])/100)*45)});
   await run(targetPython,['-I','-c',gpuCheck],log);
   gpu=true;break;
  }catch(error){log(String(error.message||error)+'\n')}}
  if(!hasTorch&&!gpu){progress('torch','正在下载 PyTorch CPU 版本',40);await run(targetPython,['-I','-m','pip','install','--progress-bar','on','--no-cache-dir','torch==2.11.0','torchvision==0.26.0','--index-url','https://download.pytorch.org/whl/cpu'],log,3600000,text=>{const match=/\b(\d{1,3})%/.exec(text);if(match)progress('torch',`正在下载 PyTorch CPU 版本`,40+Math.min(1,Number(match[1])/100)*20)})}
  if(!hasMineru){progress('mineru','正在下载 MinerU 及解析依赖',70);await run(targetPython,['-I','-m','pip','install','--progress-bar','on','--no-cache-dir','mineru[pipeline]==3.4.5','fast-langdetect==0.2.5','numpy<2.4','pandas>=1.3','py-cpuinfo'],log,3600000,text=>{const match=/\b(\d{1,3})%/.exec(text);if(match)progress('mineru','正在下载 MinerU 及解析依赖',70+Math.min(1,Number(match[1])/100)*25)})}
  if(await ready(targetPython)){progress('complete','解析环境已就绪',100);return targetPython}
  throw Error('解析依赖安装后验证失败');
 }catch(error){
  log(String(error.message||error)+'\n');
  throw Error('解析环境准备失败，请检查网络、磁盘空间和诊断日志：'+logfile);
 }finally{await logs}
}
module.exports={selectPython,inspectPython,compatible};
