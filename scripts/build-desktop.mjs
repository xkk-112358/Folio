import {readFile,writeFile,mkdir,cp,mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import JavaScriptObfuscator from 'javascript-obfuscator';
import {build,Platform,Arch} from 'electron-builder';
const root=fileURLToPath(new URL('../',import.meta.url));
const full=process.argv.includes('--full');
const parserDir=path.join(root,'releases','Folio-Parser-Patch-NVIDIA');
const releases=path.join(root,'releases');
await mkdir(releases,{recursive:true});
const stage=await mkdtemp(path.join(releases,'desktop-stage-'));
const appDir=path.join(stage,'app');await mkdir(appDir);
const pkg=JSON.parse(await readFile(path.join(root,'package.json'),'utf8'));
const modules=['server.mjs','ai-inputs.mjs','mineru.mjs','paper-structure.mjs','vision.mjs','translation-engine.mjs','document-graph.mjs'];
for(const name of modules){
 const source=await readFile(path.join(root,name),'utf8');
 const code=JavaScriptObfuscator.obfuscate(source,{target:'node',compact:true,identifierNamesGenerator:'hexadecimal',renameGlobals:false,stringArray:true,stringArrayThreshold:0.5,controlFlowFlattening:false,deadCodeInjection:false,sourceMap:false}).getObfuscatedCode();
 await writeFile(path.join(appDir,name),code);
}
await cp(path.join(root,'dist'),path.join(appDir,'dist'),{recursive:true});
await cp(path.join(root,'desktop'),path.join(appDir,'desktop'),{recursive:true});
for(const name of ['mineru_runner.py','mineru_convert.py'])await cp(path.join(root,name),path.join(appDir,name));
await cp(path.join(root,'desktop','python-environment.cjs'),path.join(appDir,'desktop','python-environment.cjs'));
await writeFile(path.join(appDir,'package.json'),JSON.stringify({name:pkg.name,version:pkg.version,description:'Folio 文献阅读与研究工作台',author:'Folio',type:'module',main:'desktop/main.cjs',dependencies:pkg.dependencies},null,2));
await cp(path.join(root,'package-lock.json'),path.join(appDir,'package-lock.json'));
await new Promise((resolve,reject)=>{const child=spawn('cmd.exe',['/d','/s','/c','npm ci --omit=dev --ignore-scripts'],{cwd:appDir,stdio:'inherit'});child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(Error('Dependency install failed '+code)));});
const smokeData=await mkdtemp(path.join(stage,'startup-check-'));
try{
 await new Promise((resolve,reject)=>{
  const child=spawn(process.execPath,[path.join(appDir,'server.mjs')],{cwd:appDir,env:{...process.env,FOLIO_DATA_DIR:smokeData,FOLIO_PORT:'0'},stdio:['ignore','pipe','pipe']});
  let output='',ready=false;
  const timer=setTimeout(()=>{child.kill();reject(Error('Packaged backend startup timed out: '+output))},30000);
  child.stdout.on('data',chunk=>{output=(output+chunk).slice(-8000);if(output.includes('Literature server ready')){ready=true;child.kill()}});
  child.stderr.on('data',chunk=>{output=(output+chunk).slice(-8000)});
  child.once('error',error=>{clearTimeout(timer);reject(error)});
  child.once('exit',()=>{clearTimeout(timer);if(ready)resolve();else reject(Error('Packaged backend startup failed: '+output))});
 });
 console.log('Packaged backend startup check passed');
}finally{await rm(smokeData,{recursive:true,force:true})}
const seed=path.join(stage,'seed-data');
await mkdir(path.join(seed,'files'),{recursive:true});
await writeFile(path.join(seed,'library.json'),JSON.stringify({documents:[],notes:[],matrixFields:['研究问题','研究方法','数据集 / 样本','主要结论','局限性'],matrix:{},folders:[]},null,2));
const electronVersion=JSON.parse(await readFile(path.join(root,'node_modules','electron','package.json'),'utf8')).version;
const artifacts=await build({targets:Platform.WINDOWS.createTarget(['nsis'],Arch.x64),projectDir:appDir,config:{appId:'com.folio.workbench',productName:'Folio',electronVersion,electronDist:path.join(root,'node_modules','electron','dist'),asar:true,npmRebuild:false,directories:{output:path.join(releases,`desktop-${new Date().toISOString().replace(/[:.]/g,'-')}`),buildResources:path.join(root,'desktop')},files:['**/*','!package-lock.json'],extraResources:[{from:path.join(parserDir,'mineru_runner.py'),to:'mineru/mineru_runner.py'},{from:path.join(root,'mineru_convert.py'),to:'mineru/mineru_convert.py'},{from:path.join(parserDir,'parser_worker.py'),to:'mineru/parser_worker.py'},{from:seed,to:'seed-data'},{from:path.join(root,'desktop-使用说明.txt'),to:'使用说明.txt'}],win:{target:'nsis',icon:path.join(root,'desktop','icon.ico'),signExecutable:false},nsis:{include:path.join(root,'desktop','installer.nsh'),installerIcon:path.join(root,'desktop','icon.ico'),uninstallerIcon:path.join(root,'desktop','icon.ico'),deleteAppDataOnUninstall:true,oneClick:false,perMachine:false,allowToChangeInstallationDirectory:true,createDesktopShortcut:true,createStartMenuShortcut:true,artifactName:full?'Folio-Full-Setup-${version}-x64.${ext}':'Folio-Setup-${version}-x64.${ext}'}}});
console.log(JSON.stringify({artifacts,stage},null,2));
