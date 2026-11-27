import {readFile,writeFile,mkdir,cp,readdir,mkdtemp} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import JavaScriptObfuscator from 'javascript-obfuscator';
import {build,Platform,Arch} from 'electron-builder';
const root=fileURLToPath(new URL('../',import.meta.url));
const releases=path.join(root,'releases');
await mkdir(releases,{recursive:true});
const stage=await mkdtemp(path.join(releases,'desktop-stage-'));
const appDir=path.join(stage,'app');await mkdir(appDir);
const pkg=JSON.parse(await readFile(path.join(root,'package.json'),'utf8'));
const modules=['server.mjs','ai-inputs.mjs','mineru.mjs','paper-structure.mjs','vision.mjs'];
for(const name of modules){
 const source=await readFile(path.join(root,name),'utf8');
 const code=JavaScriptObfuscator.obfuscate(source,{target:'node',compact:true,identifierNamesGenerator:'hexadecimal',renameGlobals:false,stringArray:true,stringArrayThreshold:0.5,controlFlowFlattening:false,deadCodeInjection:false,sourceMap:false}).getObfuscatedCode();
 await writeFile(path.join(appDir,name),code);
}
await cp(path.join(root,'dist'),path.join(appDir,'dist'),{recursive:true});
await cp(path.join(root,'desktop'),path.join(appDir,'desktop'),{recursive:true});
for(const name of ['mineru_runner.py','mineru_convert.py'])await cp(path.join(root,name),path.join(appDir,name));
await writeFile(path.join(appDir,'package.json'),JSON.stringify({name:pkg.name,version:pkg.version,description:'Folio 文献阅读与研究工作台',author:'Folio',type:'module',main:'desktop/main.cjs',dependencies:pkg.dependencies},null,2));
await cp(path.join(root,'package-lock.json'),path.join(appDir,'package-lock.json'));
await new Promise((resolve,reject)=>{const child=spawn('cmd.exe',['/d','/s','/c','npm ci --omit=dev --ignore-scripts'],{cwd:appDir,stdio:'inherit'});child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(Error('Dependency install failed '+code)));});
const seed=path.join(stage,'seed-data');
const portable=path.join(releases,'Folio-Windows-x64-2026-11-27T09-27-51-556Z-NZNGZd','Folio','data');
const library=JSON.parse(await readFile(path.join(portable,'library.json'),'utf8'));
if(library.notes.length||Object.keys(library.matrix).length||library.documents.length!==8)throw Error('Seed data not clean');
await mkdir(path.join(seed,'files'),{recursive:true});
await cp(path.join(portable,'library.json'),path.join(seed,'library.json'));
for(const doc of library.documents){
 for(const name of await readdir(portable))if(name.startsWith(doc.id+'.')&&/^.+\.mineru(?:\.(?:crops|formulas|texts))?\.json$/.test(name))await cp(path.join(portable,name),path.join(seed,name));
 await cp(path.join(portable,'files',doc.id+'.'+doc.type),path.join(seed,'files',doc.id+'.'+doc.type));
}
const electronVersion=JSON.parse(await readFile(path.join(root,'node_modules','electron','package.json'),'utf8')).version;
const artifacts=await build({targets:Platform.WINDOWS.createTarget(['nsis'],Arch.x64),projectDir:appDir,config:{appId:'com.folio.workbench',productName:'Folio',electronVersion,asar:true,npmRebuild:false,directories:{output:path.join(releases,'desktop'),buildResources:path.join(root,'desktop')},files:['**/*','!package-lock.json'],extraResources:[{from:seed,to:'seed-data'},{from:path.join(root,'desktop-使用说明.txt'),to:'使用说明.txt'}],win:{target:'nsis',icon:path.join(root,'desktop','icon.ico'),signExecutable:false},nsis:{installerIcon:path.join(root,'desktop','icon.ico'),uninstallerIcon:path.join(root,'desktop','icon.ico'),deleteAppDataOnUninstall:true,oneClick:false,perMachine:false,allowToChangeInstallationDirectory:true,createDesktopShortcut:true,createStartMenuShortcut:true,artifactName:'Folio-Setup-${version}-x64.${ext}'}}});
console.log(JSON.stringify({artifacts,stage},null,2));
