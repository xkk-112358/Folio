'use strict';

const { app, BrowserWindow, dialog, shell, utilityProcess, ipcMain } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const net = require('node:net');
const http = require('node:http');
const { setTimeout: delay } = require('node:timers/promises');

let window = null;
let backend = null;
let quitting = false;
let failed = false;
let origin = null;
let backendOutput = '';
const { pdfArguments, openPdf } = require('./open-pdf.cjs');
const pendingPdfs = pdfArguments(process.argv.slice(1), process.cwd());
let openingPdfs = false;
let readerReady = false;
let parserSetup = {status:'unchecked',message:'尚未检测'};
let parserSetupPromise = null;
let parserPython = null;
const parserSetupFile = () => path.join(app.getPath('userData'),'parser-environment','python.json');
const parserToken = require('node:crypto').randomBytes(32).toString('hex');
async function configureParser(python){const response=await fetch(`${origin}/api/parser/configure`,{method:'POST',headers:{'Content-Type':'application/json','X-Folio-Parser-Token':parserToken},body:JSON.stringify({python})});if(!response.ok)throw Error('无法启用 MinerU 解析队列');}
async function detectParser(){
  const {inspectPython}=require('./python-environment.cjs');
  parserSetup={status:'checking',message:'正在检测 Python、GPU、PyTorch 与 MinerU'};
  try{
    const result=await inspectPython({dataDirectory:app.getPath('userData'),configuredPython:parserPython});
    parserSetup={...result,status:result.ready?'ready':'missing'};
    if(result.python){parserPython=result.python;await fs.mkdir(path.dirname(parserSetupFile()),{recursive:true});await fs.writeFile(parserSetupFile(),JSON.stringify({python:parserPython}));}
    if(result.ready)await configureParser(parserPython);
  }catch(error){parserSetup={status:'failed',message:error.message};}
  return parserSetup;
}
async function prepareParser(python){
  if(parserSetupPromise)return parserSetupPromise;
  parserSetupPromise=(async()=>{
    parserSetup={...parserSetup,status:'installing',message:'正在安装解析依赖',progress:0};
    const {selectPython}=require('./python-environment.cjs');
    try{
      parserPython=await selectPython({dataDirectory:app.getPath('userData'),configuredPython:python||parserPython,onProgress:value=>{parserSetup={...parserSetup,...value,status:'installing'};window?.webContents.send('folio:parser-progress',parserSetup)}});
      await fs.mkdir(path.dirname(parserSetupFile()),{recursive:true});
      await fs.writeFile(parserSetupFile(),JSON.stringify({python:parserPython}));
      await configureParser(parserPython);
      parserSetup={status:'ready',ready:true,python:parserPython,message:'解析环境已就绪',progress:100};
    }catch(error){parserSetup={...parserSetup,status:'failed',message:error.message};}
    finally{window?.webContents.send('folio:parser-progress',parserSetup);parserSetupPromise=null;}
    return parserSetup;
  })();
  return parserSetupPromise;
}

async function drainPdfs() {
  if (openingPdfs || !readerReady || quitting || failed) return;
  openingPdfs = true;
  try {
    while (pendingPdfs.length && window && !quitting) {
      const filename = pendingPdfs.shift();
      try {
        const id = await openPdf(filename, path.join(app.getPath('userData'), 'data'), origin);
        if (!window || quitting) return;
        await window.loadURL(`${origin}/?desktopOpen=${Date.now()}-${encodeURIComponent(id)}#/reader/${encodeURIComponent(id)}?view=original&page=1&columns=1&mode=shared&left=1&right=2&active=0`);
        if (window.isMinimized()) window.restore();
        window.show();
        window.focus();
      } catch (error) {
        if (window && !quitting) await dialog.showMessageBox(window, { type: 'error', title: '无法打开 PDF', message: path.basename(filename), detail: error.message });
      }
    }
  } finally { openingPdfs = false; }
}

async function exists(file) {
  try {
    await fs.access(file);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function seedSource(root) {
  const packaged = path.join(process.resourcesPath, 'seed-data');
  if (app.isPackaged || await exists(path.join(packaged, 'library.json'))) return packaged;

  // Resolve from the application root, never the launcher's working directory.
  const releases = path.join(root, 'releases');
  const entries = await fs.readdir(releases, { withFileTypes: true });
  for (const entry of entries.sort((a, b) => b.name.localeCompare(a.name))) {
    if (!entry.isDirectory() || !entry.name.startsWith('Folio-')) continue;
    for (const relative of ['Folio/data', 'data']) {
      const candidate = path.join(releases, entry.name, relative);
      if (await exists(path.join(candidate, 'library.json'))) return candidate;
    }
  }
  throw new Error('No release seed data found. Expected resources/seed-data or releases/Folio-*/Folio/data.');
}

async function initializeData(root, destination) {
  if (await exists(path.join(destination, 'library.json'))) return;
  // Never merge a fresh library into unidentified existing user files.
  if (await exists(destination) && (await fs.readdir(destination)).length) {
    throw new Error(`The data directory has files but no library.json. Restore the library before restarting Folio: ${destination}`);
  }
  const source = await seedSource(root);
  JSON.parse(await fs.readFile(path.join(source, 'library.json'), 'utf8'));
  const parent = path.dirname(destination);
  await fs.mkdir(parent, { recursive: true });
  const staging = await fs.mkdtemp(path.join(parent, '.folio-seed-'));
  const stagedData = path.join(staging, 'data');
  try {
    await fs.cp(source, stagedData, { recursive: true, errorOnExist: true, force: false });
    await fs.mkdir(path.join(stagedData, 'files'), { recursive: true });
    // The final directory is published atomically, so interrupted copies are never used.
    if (await exists(path.join(destination, 'library.json'))) return;
    if (await exists(destination)) await fs.rmdir(destination); // Only succeeds when empty.
    await fs.rename(stagedData, destination);
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
}

function availablePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(error => error ? reject(error) : resolve(port));
    });
  });
}

function healthCheck(url) {
  return new Promise(resolve => {
    let settled = false;
    const finish = value => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      resolve(value);
    };
    const request = http.get(`${url}/api/health`, { agent: false }, response => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', chunk => {
        body += chunk;
        if (body.length > 8192) request.destroy();
      });
      response.on('error', () => finish(false));
      response.on('end', () => {
        try {
          finish(response.statusCode === 200 && JSON.parse(body).application === 'folio-workbench');
        } catch {
          finish(false);
        }
      });
    });
    const deadline = setTimeout(() => {
      request.destroy();
      finish(false);
    }, 1500);
    request.on('error', () => finish(false));
    request.on('close', () => finish(false));
  });
}

function fail(error) {
  if (quitting || failed) return;
  failed = true;
  dialog.showErrorBox('Folio 启动或运行失败', `${error.message || error}${backendOutput ? `\n\nBackend output:\n${backendOutput}` : ''}`);
  app.quit();
}

function isInternal(url) {
  try { return new URL(url).origin === origin; } catch { return false; }
}

function openExternal(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return;
    if (parsed.username || parsed.password) return;
    void shell.openExternal(parsed.href).catch(() => {});
  } catch { /* Reject malformed URLs and untrusted schemes. */ }
}

function createWindow() {
  const next = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 960,
    minHeight: 640,
    show: false,
    title: 'Folio',
    icon: path.join(__dirname, 'icon.ico'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      devTools: !app.isPackaged,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      navigateOnDragDrop: false,
    },
  });
  window = next;
  const contents = next.webContents;
  contents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  contents.session.setPermissionCheckHandler(() => false);
  contents.setWindowOpenHandler(({ url }) => {
    if (!isInternal(url)) openExternal(url);
    return { action: 'deny' };
  });
  const navigation = (event, url) => {
    if (isInternal(url)) return;
    event.preventDefault();
    openExternal(url);
  };
  contents.on('will-navigate', navigation);
  contents.on('will-redirect', navigation);
  contents.on('will-frame-navigate', event => {
    if (!isInternal(event.url)) event.preventDefault();
  });
  contents.on('will-attach-webview', event => event.preventDefault());
  contents.on('render-process-gone', (_event, details) => fail(new Error(`The Folio window stopped (${details.reason}). Please restart Folio.`)));
  next.once('ready-to-show', () => {
    if (!quitting && !failed) {
      next.show();
      if (app.isPackaged) void checkForUpdates();
    }
  });
  next.on('closed', () => { if (window === next) window = null; });
  void next.loadURL(origin).then(() => { readerReady = true; void drainPdfs(); }).catch(fail);
}

let updateCheckPromise = null;
async function checkForUpdates(manual = false) {
  if (updateCheckPromise) return updateCheckPromise;
  updateCheckPromise = (async () => {
    const {checkUpdate} = require('./updates.cjs');
    try {
      const result = await checkUpdate(app.getVersion());
      if (!window || quitting) return;
      if (result.available || manual) window.webContents.send('folio:update-result', result);
      return result;
    } catch (error) {
      const result = {error: error.message, current: app.getVersion()};
      if (manual && window && !quitting) window.webContents.send('folio:update-result', result);
      return result;
    }
  })();
  try { return await updateCheckPromise; } finally { updateCheckPromise = null; }
}
ipcMain.handle('folio:check-updates', async event => {
  if (!trustedFrame(event)) throw Error('不允许的更新检查请求');
  return checkForUpdates(true);
});
ipcMain.handle('folio:open-release', async event => {
  if (!trustedFrame(event)) throw Error('不允许的更新页面请求');
  await shell.openExternal(require('./updates.cjs').releasesUrl);
});

function trustedFrame(event){return window&&event.sender===window.webContents&&event.senderFrame===window.webContents.mainFrame&&isInternal(event.senderFrame.url)}
ipcMain.handle('folio:parser-status',async event=>{if(!trustedFrame(event))throw Error('不允许的解析环境请求');if(parserSetup.status==='unchecked')return detectParser();return parserSetup});
ipcMain.handle('folio:parser-install',async(event,python)=>{if(!trustedFrame(event))throw Error('不允许的解析环境请求');void prepareParser(typeof python==='string'?python:null);return {started:true}});
ipcMain.handle('folio:parser-pick-python',async event=>{if(!trustedFrame(event))throw Error('不允许的解析环境请求');const result=await dialog.showOpenDialog(window,{title:'选择 Python 安装目录',properties:['openDirectory']});if(result.canceled)return null;const candidate=path.join(result.filePaths[0],'python.exe');const {inspectPython,compatible}=require('./python-environment.cjs');const checked=await inspectPython({dataDirectory:app.getPath('userData'),configuredPython:candidate});if(!checked.compatiblePython.some(item=>item.python.toLowerCase()===candidate.toLowerCase())){parserSetup={status:'failed',message:'所选目录未找到 64 位 Python 3.10–3.13，请重新选择。'};window?.webContents.send('folio:parser-progress',parserSetup);return parserSetup}parserSetup=checked.ready?{...checked,status:'ready'}:{...checked,status:'missing'};parserPython=candidate;await fs.mkdir(path.dirname(parserSetupFile()),{recursive:true});await fs.writeFile(parserSetupFile(),JSON.stringify({python:parserPython}));if(checked.ready)await configureParser(parserPython);window?.webContents.send('folio:parser-progress',parserSetup);return parserSetup});
let uninstallPending = false;
ipcMain.handle('folio:uninstall', async event => {
  if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || !isInternal(event.senderFrame.url)) throw new Error('不允许的卸载请求');
  if (uninstallPending) return { cancelled: true };
  uninstallPending = true;
  try {
    const uninstaller = path.join(path.dirname(app.getPath('exe')), 'Uninstall Folio.exe');
    if (!app.isPackaged || !await exists(uninstaller)) return { error: '当前为免安装或开发版本，请先通过安装包安装 Folio。' };
    const result = await dialog.showMessageBox(window, {
      type: 'warning', title: '完全卸载 Folio', message: '永久卸载 Folio 并删除全部本机应用数据？',
      detail: '将删除软件本体、快捷方式、Folio 的安装注册表项，以及本机文献副本、笔记、翻译、模型密钥和缓存。操作无法撤销，请先备份。导入前的原始文件不会删除。',
      buttons: ['取消', '完全卸载'], defaultId: 0, cancelId: 0, noLink: true,
    });
    if (result.response !== 1) return { cancelled: true };
    await new Promise((resolve, reject) => {
      const child = spawn(uninstaller, ['--delete-app-data'], { detached: true, stdio: 'ignore', shell: false });
      child.once('error', reject);
      child.once('spawn', () => { child.unref(); resolve(); });
    });
    app.quit();
    return { started: true };
  } catch (error) {
    return { error: `无法启动卸载程序：${error.message}` };
  } finally {
    uninstallPending = false;
  }
});

async function start() {
  const root = app.getAppPath();
  const data = path.join(app.getPath('userData'), 'data');
  await initializeData(root, data);
  if (quitting) return;
  const port = await availablePort();
  if (quitting) return;
  origin = `http://127.0.0.1:${port}`;
  const env = { ...process.env, FOLIO_DATA_DIR: data, FOLIO_PORT: String(port), NODE_ENV: 'production' };
  if(app.isPackaged)env.FOLIO_DESKTOP_PACKAGED='1';
  if (app.isPackaged && !env.FOLIO_MINERU_RUNNER) env.FOLIO_MINERU_RUNNER = path.join(process.resourcesPath, 'mineru', 'mineru_runner.py');
  if (app.isPackaged) {
    const pythonState=parserSetupFile();
    try{parserPython=JSON.parse(await fs.readFile(pythonState,'utf8')).python;env.FOLIO_MINERU_PYTHON=parserPython}catch{}
    env.FOLIO_MINERU_STATE=pythonState;
    env.FOLIO_PARSER_TOKEN=parserToken;
    env.FOLIO_MINERU_RUNNER = path.join(process.resourcesPath, 'mineru', 'mineru_runner.py');
    env.MINERU_MODEL_SOURCE = 'modelscope';
  }
  delete env.NODE_OPTIONS;
  delete env.ELECTRON_RUN_AS_NODE;
  // Utility processes use Electron's Node runtime without spawning a console window.
  const child = utilityProcess.fork(path.join(root, 'server.mjs'), [], {
    env,
    cwd: app.getPath('userData'),
    stdio: 'pipe',
    serviceName: 'Folio backend',
  });
  backend = child;
  for (const stream of [child.stdout, child.stderr]) {
    if (stream) stream.on('data', chunk => { backendOutput = (backendOutput + chunk.toString()).slice(-6000); });
  }
  child.once('exit', code => {
    if (backend === child) backend = null;
    if (!quitting) fail(new Error(`The Folio backend stopped unexpectedly (exit ${code}). Please restart Folio.`));
  });
  const deadline = Date.now() + 60000;
  while (!quitting && !failed && backend === child && Date.now() < deadline) {
    if (await healthCheck(origin)) {
      if (!quitting && !failed && backend === child) { createWindow(); if(app.isPackaged)void detectParser().then(value=>window?.webContents.send('folio:parser-progress',value)); }
      return;
    }
    await delay(200);
  }
  if (!quitting && !failed) throw new Error('The Folio backend did not become ready within 60 seconds.');
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv, workingDirectory) => {
    if (quitting || failed) return;
    pendingPdfs.push(...pdfArguments(argv.slice(1), workingDirectory));
    void drainPdfs();
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', event => {
    quitting = true;
    if (!backend) return;
    event.preventDefault();
    const child = backend;
    const timer = setTimeout(() => app.exit(0), 3000);
    child.once('exit', () => {
      clearTimeout(timer);
      app.quit();
    });
    child.kill();
  });
  app.on('will-quit', () => { if (backend) backend.kill(); });
  void app.whenReady().then(start).catch(fail);
}
