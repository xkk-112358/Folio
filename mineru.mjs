import {spawn} from 'node:child_process';
import {mkdirSync, readFileSync, existsSync, readdirSync, lstatSync, rmdirSync, unlinkSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';

const root = path.dirname(fileURLToPath(import.meta.url));
function removeTree(directory) {
  if (!existsSync(directory)) return;
  for (const name of readdirSync(directory)) {
    const file=path.join(directory,name), info=lstatSync(file);
    if (info.isDirectory() && !info.isSymbolicLink()) removeTree(file);
    else unlinkSync(file);
  }
  rmdirSync(directory);
}
export function validateMineru(cache, doc) {
  if (cache?.source !== 'mineru' || cache.complete !== true || !Array.isArray(cache.pages) || !cache.pages.length || !cache.results) throw Error('MinerU 返回的缓存无效');
  if (doc.type === 'pdf' && cache.pages.length !== doc.pages.length) throw Error('MinerU 页数与原始 PDF 不一致');
  const ids = new Set();
  for (const [i, p] of cache.pages.entries()) {
    if (p.number !== i + 1 || !Array.isArray(cache.results[p.number])) throw Error('MinerU 页面结果不完整');
    if (doc.type === 'pdf' && ![p.width, p.height].every(n => Number.isFinite(n) && n > 0)) throw Error('MinerU 页面尺寸无效');
    if (doc.type === 'docx' && (p.width !== undefined || p.height !== undefined || p.logical !== true)) throw Error('DOCX 必须使用无尺寸逻辑页');
    for (const b of cache.results[p.number]) {
      if (typeof b.id !== 'string' || ids.has(b.id) || b.page !== p.number || typeof b.text !== 'string' || typeof b.type !== 'string') throw Error('MinerU 内容块无效');
      ids.add(b.id);
      if (doc.type === 'docx' && (b.rect !== undefined || b.pageWidth !== undefined || b.pageHeight !== undefined)) throw Error('DOCX 不支持 PDF 坐标');
      if (b.rect !== undefined) {
        const [x,y,w,h] = b.rect;
        if (!Array.isArray(b.rect) || b.rect.length !== 4 || !b.rect.every(Number.isFinite) || x < 0 || y < 0 || w <= 0 || h <= 0 || x+w > p.width+0.001 || y+h > p.height+0.001) throw Error('MinerU 内容块坐标无效');
      }
    }
  }
  return cache;
}

const progressStages = new Set(['initialization','parsing','conversion']);
function normalizeProgress(value) {
  if (!value || !progressStages.has(value.stage) || typeof value.label !== 'string') return null;
  const label = value.label.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,160);
  if (!label) return null;
  const progress = {stage:value.stage,label};
  if (typeof value.percent === 'number' && Number.isFinite(value.percent) && value.percent >= 0 && value.percent <= 100) progress.percent = value.percent;
  return progress;
}

export function runMineru({original, work, signal, onProgress}) {
  mkdirSync(work, {recursive:true});
  return new Promise((resolve,reject) => {
    // Explicit runner override is useful for offline tests and custom Python installations.
    const script = process.env.FOLIO_MINERU_RUNNER || path.join(root,'mineru_runner.py');
    const useLauncher = process.platform === 'win32' && !process.env.FOLIO_MINERU_PYTHON;
    const command = process.env.FOLIO_MINERU_PYTHON || (useLauncher ? 'py' : 'python3.13');
    const args = [...(useLauncher ? ['-3.13'] : []),script,original,work];
    const child = spawn(command,args, {windowsHide:true, signal, env:{...process.env,PYTHONUTF8:'1',FOLIO_MINERU_PARENT_PID:String(process.pid)},stdio:['pipe','pipe','pipe']});
    let logs = '', failure;
    const capture = chunk => { logs = (logs + chunk.toString()).slice(-8192); };
    // Decode split UTF-8 characters and cap partial lines even for noisy subprocesses.
    let line = '', dropping = false, lastProgress = '';
    const consume = text => {
      for (const part of text.split(/(?<=\n)/)) {
        if (!dropping) {
          if (line.length + part.length > 4096) { line = ''; dropping = true; }
          else line += part;
        }
        if (!part.endsWith('\n')) continue;
        if (!dropping && line.startsWith('FOLIO_PROGRESS ')) {
          let progress;
          try { progress = normalizeProgress(JSON.parse(line.slice(15))); } catch { /* ordinary/malformed log */ }
          const key = JSON.stringify(progress);
          if (progress && key !== lastProgress) { lastProgress = key; onProgress?.(progress); }
        }
        line = ''; dropping = false;
      }
    };
    child.stdout.setEncoding('utf8');
    child.stdout.on('data',chunk => { capture(chunk); consume(chunk); });
    child.stdout.on('end',() => { if (line && !dropping) consume('\n'); });
    child.stderr.on('data',capture);
    const timer = setTimeout(() => { failure = Error('MinerU 处理超过 2 小时，请重试'); child.kill(); }, 2*60*60*1000);
    child.on('error', error => { failure = error; });
    child.on('close', code => {
      clearTimeout(timer);
      if (failure || code !== 0) return reject(Error((failure?.message || `MinerU 退出码 ${code}: ${logs}`).replace(/[\u0000-\u001f\u007f]/g,' ').slice(-1000)));
      try { resolve(JSON.parse(readFileSync(path.join(work,'cache.json'),'utf8'))); } catch { reject(Error('MinerU 未生成有效结果')); }
    });
  });
}

export function createMineruQueue({dataDir, filesDir, library, persist, save, runner=runMineru, available=()=>true}) {
  const queue = [], jobs = new Map();
  const workRoot = path.join(dataDir,'mineru-work');
  let busy = false;
  const cachePath = id => path.join(dataDir,`${id}.mineru.json`);
  const kick = () => { if(!available())return; for(const doc of library().documents)if(!doc.deletedAt&&doc.ocrEngine==='mineru'&&['pending','running'].includes(doc.ocrStatus)&&!jobs.has(doc.id))enqueue(doc);setImmediate(()=>void drain()); };
  const read = id => { try { return JSON.parse(readFileSync(cachePath(id),'utf8')); } catch { return null; } };
  const status = doc => {
    if (doc.ocrEngine === 'mineru' && ['pending','running','failed'].includes(doc.ocrStatus)) return {status:doc.ocrStatus,...(doc.ocrError ? {error:doc.ocrError} : {}),...(doc.ocrStatus === 'running' && normalizeProgress(doc.ocrProgress) ? {progress:normalizeProgress(doc.ocrProgress)} : {})};
    if (read(doc.id)?.complete) return {status:'complete'};
    return {status:'failed',error:doc.ocrError || '尚无 MinerU 解析结果，请重试'};
  };
  const update = (id, fn) => {
    const state = library(), doc = state.documents.find(d=>d.id===id);
    if (!doc || doc.deletedAt) return false;
    fn(doc); persist(state); return true;
  };
  async function drain() {
    if (busy || !available()) return;
    busy = true;
    try {
      while (queue.length) {
        const job = queue.shift(), {id} = job;
        if (jobs.get(id) !== job) continue;
        const doc = library().documents.find(d=>d.id===id);
        if (!doc || doc.deletedAt) { jobs.delete(id); continue; }
        try {
          update(id,d=>{d.ocrStatus='running';delete d.ocrError;delete d.ocrProgress;});
          let lastProgress, lastUpdate = 0, acceptingProgress = true;
          const onProgress = value => {
            const progress = normalizeProgress(value);
            if (!acceptingProgress || !progress || jobs.get(id) !== job || job.controller.signal.aborted) return;
            const now = Date.now();
            if (JSON.stringify(progress) === JSON.stringify(lastProgress)) return;
            // Stage transitions are immediate; percentage/log bursts write at most once per second.
            if (progress.stage === lastProgress?.stage && now - lastUpdate < 1000) return;
            lastProgress = progress; lastUpdate = now;
            update(id,d=>{d.ocrProgress=progress;});
          };
          let output;
          try {
            output = await runner({original:path.join(filesDir,`${id}.${doc.type}`), work:job.work, signal:job.controller.signal, doc, onProgress});
          } finally { acceptingProgress = false; }
          const cache = validateMineru(output,doc);
          if (jobs.get(id) !== job || !library().documents.some(d=>d.id===id && !d.deletedAt)) continue;
          // No await between existence check, cache publication and library transaction.
          save(cachePath(id),cache);
          update(id,d=>{
            d.pages=cache.pages.map(p=>({...p,text:cache.results[p.number].map(b=>b.text + (b.latex && b.latex!==b.text ? '\n'+b.latex : '')).join('\n\n')}));
            d.ocrEngine='mineru';d.ocrStatus='complete';d.textSource='mineru';delete d.ocrError;delete d.ocrProgress;
          });
        } catch (error) {
          if (jobs.get(id) === job) update(id,d=>{d.ocrStatus='failed';d.ocrError=String(error.message || error).slice(0,1000);delete d.ocrProgress;});
        } finally {
          try { removeTree(job.work); } catch { /* retried on startup */ }
          if (jobs.get(id) === job) jobs.delete(id);
        }
      }
    } finally { busy=false; }
  }
  function enqueue(doc) {
    if (!library().documents.some(d=>d.id===doc.id && !d.deletedAt)) return {status:'cancelled'};
    if (jobs.has(doc.id)) return status(library().documents.find(d=>d.id===doc.id) || doc);
    update(doc.id,d=>{d.ocrEngine='mineru';d.ocrStatus='pending';delete d.ocrError;delete d.ocrProgress;});
    const job={id:doc.id,work:path.join(workRoot,`${doc.id}-${randomUUID()}`),controller:new AbortController()};
    jobs.set(doc.id,job);queue.push(job);setImmediate(()=>void drain());
    return {status:'pending'};
  }
  function cancel(id) {
    const job=jobs.get(id);jobs.delete(id);job?.controller.abort();
  }
  function remove(id) {
    cancel(id);
    // The active work directory is removed after the runner has actually exited.
    for (const suffix of ['mineru.json','mineru.formulas.json','mineru.crops.json']) {
      const file=path.join(dataDir,`${id}.${suffix}`);
      if (existsSync(file)) unlinkSync(file);
    }
  }
  function recover() {
    // Each server instance owns one local library and one sequential worker.
    if (existsSync(workRoot)) removeTree(workRoot);
    for (const doc of library().documents) {
      if (doc.deletedAt || doc.ocrEngine !== 'mineru') continue;
      if (['pending','running'].includes(doc.ocrStatus)) enqueue(doc);
      else if (doc.ocrStatus === 'complete' && !read(doc.id)?.complete) update(doc.id,d=>{d.ocrStatus='failed';d.ocrError='MinerU 缓存缺失，请重试';delete d.ocrProgress;});
    }
  }
  return {enqueue,status,cancel,remove,recover,kick};
}
