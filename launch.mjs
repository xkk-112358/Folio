import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, accessSync, constants} from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import net from 'node:net';
const root=path.dirname(fileURLToPath(import.meta.url));
process.chdir(root);
const checkOnly=process.argv.includes('--check');
function openBrowser(url){
  if(process.env.FOLIO_NO_BROWSER==='1')return;
  const child=spawn('cmd.exe',['/d','/c','start','',url],{windowsHide:true,stdio:'ignore'});
  child.on('error',()=>console.log(`请在浏览器中打开 ${url}`));
}
async function ready(url){try{const r=await fetch(url+'/api/health',{signal:AbortSignal.timeout(1000)});const data=await r.json();return r.ok&&data.application==='folio-workbench';}catch{return false}}
async function available(port){return new Promise(resolve=>{const probe=net.createServer();probe.once('error',()=>resolve(false));probe.listen(port,'127.0.0.1',()=>probe.close(()=>resolve(true)));});}
async function main(){
  const [major,minor]=process.versions.node.split('.').map(Number);
  if(major<22||(major===22&&minor<13))throw Error('需要 Node.js 22.13 或更新版本，推荐使用体验包自带的 Node.js 24。');
  if(!existsSync(path.join(root,'node_modules','express','package.json')))throw Error('缺少运行依赖。请解压完整体验包；开发目录请先运行 npm ci。');
  if(!existsSync(path.join(root,'dist','index.html')))throw Error('缺少网页构建文件。请解压完整体验包；开发目录请先运行 npm run build。');
  const dataDir=process.env.FOLIO_DATA_DIR?path.resolve(process.env.FOLIO_DATA_DIR):path.join(root,'data');
  mkdirSync(dataDir,{recursive:true});accessSync(dataDir,constants.W_OK);
  console.log('Folio 文献工作台');
  console.log(`数据保存在：${dataDir}`);
  console.log('翻译和问答需在设置中配置自己的模型。MinerU 解析另需 Python、CUDA 和模型环境。');
  if(checkOnly){console.log('启动检查通过。');return;}
  let port=Number(process.env.FOLIO_PORT||3001);
  if(!Number.isInteger(port)||port<1024||port>65535)throw Error('FOLIO_PORT 必须为 1024–65535 的整数。');
  for(let attempt=0;attempt<20&&port<=65535;attempt++,port++){
    const url=`http://127.0.0.1:${port}`;
    if(await ready(url)){console.log(`Folio 已运行：${url}`);openBrowser(url);return;}
    if(!await available(port))continue;
    const server=spawn(process.execPath,[path.join(root,'server.mjs')],{cwd:root,env:{...process.env,FOLIO_PORT:String(port),FOLIO_DATA_DIR:dataDir},stdio:'inherit'});
    let exited=false,spawnError;
    server.on('error',error=>{spawnError=error;exited=true;});
    server.on('exit',code=>{exited=true;if(code)process.exitCode=code;});
    const stop=()=>{if(!exited)server.kill();};
    process.once('SIGINT',stop);process.once('SIGTERM',stop);process.once('exit',stop);
    for(let i=0;i<80&&!exited;i++){
      if(await ready(url)){console.log(`已启动：${url}\n关闭此窗口即可停止服务。`);openBrowser(url);return;}
      await new Promise(resolve=>setTimeout(resolve,250));
    }
    stop();throw spawnError||Error('启动失败或超时，请查看上方错误；数据不会被删除。');
  }
  throw Error('未找到可用端口，请关闭旧服务或设置 FOLIO_PORT。');
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
