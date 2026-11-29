const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const {EventEmitter}=require('node:events');
const source=fs.readFileSync(require('node:path').join(__dirname,'../desktop/main.cjs'),'utf8');
function setup({response=0,installed=true}={}){
  let handler,spawns=[],quits=0,dialogs=0;
  const frame={url:'http://127.0.0.1:4444/'};
  const contents={mainFrame:frame};
  const app={isPackaged:true,requestSingleInstanceLock:()=>false,quit:()=>quits++,getPath:()=> 'C:/Folio/Folio.exe'};
  const electron={app,ipcMain:{handle:(_name,fn)=>handler=fn},dialog:{showMessageBox:async()=>{dialogs++;return {response}}}};
  const context=vm.createContext({require:name=>name==='./open-pdf.cjs'?require('../desktop/open-pdf.cjs'):name==='electron'?electron:name==='node:fs/promises'?{access:async()=>{if(!installed)throw Object.assign(Error(),{code:'ENOENT'})}}:name==='node:child_process'?{spawn:(exe,args,options)=>{spawns.push({exe,args,options});const p=new EventEmitter();p.unref=()=>{};queueMicrotask(()=>p.emit('spawn'));return p}}:require(name),URL,setTimeout,clearTimeout,process,__dirname:__dirname});
  vm.runInContext(source,context);
  context.testWindow={webContents:contents};
  vm.runInContext("window=testWindow;origin='http://127.0.0.1:4444'",context);
  quits=0;
  return {run:()=>handler({sender:contents,senderFrame:frame}),unauthorized:()=>handler({sender:{},senderFrame:frame}),state:()=>({spawns,quits,dialogs})};
}
test('first launch creates files directory when installer omits empty directories',async()=>{
 const path=require('node:path'),fsp=require('node:fs/promises');
 const temp=await fsp.mkdtemp(path.join(require('node:os').tmpdir(),'folio-first-launch-'));
 try{
  const resources=path.join(temp,'resources');await fsp.mkdir(path.join(resources,'seed-data'),{recursive:true});
  await fsp.writeFile(path.join(resources,'seed-data','library.json'),JSON.stringify({documents:[],notes:[],matrix:{}}));
  const app={isPackaged:true,requestSingleInstanceLock:()=>false,quit:()=>{}};
  const context=vm.createContext({require:name=>name==='electron'?{app,ipcMain:{handle:()=>{}}}:name==='./open-pdf.cjs'?require('../desktop/open-pdf.cjs'):require(name),process:{argv:[],cwd:()=>temp,resourcesPath:resources},URL,setTimeout,clearTimeout,__dirname});
  vm.runInContext(source,context);context.destination=path.join(temp,'user-data');
  await vm.runInContext('initializeData("",destination)',context);
  assert.ok((await fsp.stat(path.join(context.destination,'files'))).isDirectory());
  assert.deepEqual(JSON.parse(await fsp.readFile(path.join(context.destination,'library.json'),'utf8')).documents,[]);
 }finally{await fsp.rm(temp,{recursive:true,force:true})}
});
test('cancel preserves data and does not spawn uninstaller',async()=>{const s=setup();assert.equal((await s.run()).cancelled,true);assert.equal(s.state().spawns.length,0);assert.equal(s.state().quits,0)});
test('confirmation launches fixed uninstaller with cleanup flag',async()=>{const s=setup({response:1});assert.equal((await s.run()).started,true);assert.equal(s.state().spawns.length,1);assert.equal(s.state().spawns[0].args[0],'--delete-app-data');assert.equal(s.state().spawns[0].options.shell,false);assert.equal(s.state().quits,1)});
test('unpacked version returns actionable error',async()=>{const s=setup({installed:false});assert.ok((await s.run()).error);assert.equal(s.state().dialogs,0);assert.equal(s.state().spawns.length,0)});
test('untrusted renderer cannot launch uninstall',async()=>{const s=setup({response:1});await assert.rejects(s.unauthorized());assert.equal(s.state().dialogs,0)});
