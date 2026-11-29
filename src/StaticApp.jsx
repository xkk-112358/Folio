import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import mammoth from 'mammoth';
import DOMPurify from 'dompurify';
import { BookOpen, Library, Search, Upload, Trash2, ArrowLeft, ArrowRight, Plus, Download, StickyNote, FileText, X, Shield, Table2 } from 'lucide-react';
import './style.css';
pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const DB_NAME = 'folio-static-v1';
const STORE = 'documents';
const FIELDS = ['研究问题', '研究方法', '数据集 / 样本', '主要结论', '局限性'];
const SEED_PAPERS = [
  'XGBoost.pdf',
  'Attention Is All You Need.pdf',
  'RAF_arXiv_2607.04587.pdf',
  'ISLES_025_SADL_尺寸自适应决策层.pdf',
  'ISLES_027_Ladle-ResEncL_病灶大小加权.pdf',
  'ISLES_028_双边不对称系统比较.pdf',
  'ISLES_030_残差编码nnUNet_小连通域过滤.pdf',
  'ISLES_051_流水线设计选择评估.pdf',
  'MI4MedFM_016_MedSAM卒中局限.pdf',
];

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function dbAction(mode, action) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, mode);
    const request = action(transaction.objectStore(STORE));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    transaction.oncomplete = () => db.close();
    transaction.onerror = () => { db.close(); reject(transaction.error); };
  });
}

const readAll = () => dbAction('readonly', store => store.getAll());
const saveDocument = document => dbAction('readwrite', store => store.put(document));
const deleteDocument = id => dbAction('readwrite', store => store.delete(id));

function StaticApp() {
  const [documents, setDocuments] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('全部文献');
  const [tab, setTab] = useState('library');
  const [page, setPage] = useState(1);
  const [noteDraft, setNoteDraft] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const input = useRef(null);
  const selected = documents.find(item => item.id === selectedId);

  async function reload() {
    setDocuments((await readAll()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
    setLoading(false);
  }
  useEffect(() => {
    let cancelled = false;
    async function initialize() {
      try {
        const existing = await readAll();
        const known = new Set(existing.map(document => document.filename));
        for (const filename of SEED_PAPERS) {
          if (known.has(filename)) continue;
          const response = await fetch(`/static-papers/${encodeURIComponent(filename)}`);
          if (!response.ok) throw new Error(`无法读取预置文献：${filename}`);
          const file = new File([await response.blob()], filename, { type: 'application/pdf' });
          const task = pdfjs.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false });
          const pdf = await task.promise;
          const pageCount = pdf.numPages;
          const pages = await Promise.all(Array.from({ length: Math.min(pageCount, 100) }, async (_, index) => {
            const content = await (await pdf.getPage(index + 1)).getTextContent();
            return { number: index + 1, text: content.items.map(item => item.str).join(' ') };
          }));
          await task.destroy();
          await saveDocument({ id: crypto.randomUUID(), title: filename.replace(/\\.pdf$/i, ''), filename, type: 'pdf', file, status: '未读', tags: [], pages, pageCount, notes: [], matrix: {}, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
        }
        if (!cancelled) await reload();
      } catch {
        if (!cancelled) { setNotice('无法初始化本地文献库，请检查浏览器存储权限或静态文件部署路径。'); setLoading(false); }
      }
    }
    initialize();
    return () => { cancelled = true; };
  }, []);

  async function importFiles(files) {
    for (const file of [...files]) {
      if (!/\.(pdf|docx)$/i.test(file.name)) { setNotice(`${file.name}：仅支持 PDF 和 DOCX。`); continue; }
      try {
        const document = { id: crypto.randomUUID(), title: file.name.replace(/\.(pdf|docx)$/i, ''), filename: file.name, type: /\.pdf$/i.test(file.name) ? 'pdf' : 'docx', file, status: '未读', tags: [], pages: [], notes: [], matrix: {}, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
        if (document.type === 'pdf') {
          const pdfTask = pdfjs.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false });
          const pdf = await pdfTask.promise;
          document.pageCount = pdf.numPages;
          document.pages = await Promise.all(Array.from({ length: Math.min(pdf.numPages, 100) }, async (_, index) => {
            const content = await (await pdf.getPage(index + 1)).getTextContent();
            return { number: index + 1, text: content.items.map(item => item.str).join(' ') };
          }));
          await pdfTask.destroy();
        } else {
          const arrayBuffer = await file.arrayBuffer();
          const [result, html] = await Promise.all([mammoth.extractRawText({ arrayBuffer }), mammoth.convertToHtml({ arrayBuffer })]);
          document.pages = [{ number: 1, text: result.value }];
          document.html = html.value;
        }
        await saveDocument(document);
        setNotice(`${file.name} 已保存在此浏览器中。`);
      } catch (error) { setNotice(`${file.name} 导入失败：${error.message}`); }
    }
    await reload();
    if (input.current) input.current.value = '';
  }

  async function updateDocument(patch, document = selected) {
    const updated = { ...document, ...patch, updatedAt: new Date().toISOString() };
    await saveDocument(updated);
    await reload();
  }

  async function updateMatrix(document, field, value) {
    const updated = { ...document, matrix: { ...document.matrix, [field]: value }, updatedAt: new Date().toISOString() };
    setDocuments(items => items.map(item => item.id === document.id ? updated : item));
    await saveDocument(updated);
  }

  async function removeDocument(document) {
    if (!window.confirm(`从此浏览器中永久删除“${document.title}”及其笔记吗？`)) return;
    await deleteDocument(document.id);
    if (selectedId === document.id) setSelectedId(null);
    await reload();
  }

  const filtered = useMemo(() => documents.filter(document => (status === '全部文献' || document.status === status) && `${document.title} ${document.filename} ${document.tags.join(' ')} ${document.pages.map(item => item.text).join(' ')}`.toLowerCase().includes(query.toLowerCase())), [documents, status, query]);

  async function saveNote(event) {
    event.preventDefault();
    if (!noteDraft.trim()) return;
    await updateDocument({ notes: [...selected.notes, { id: crypto.randomUUID(), text: noteDraft.trim(), page, createdAt: new Date().toISOString() }] });
    setNoteDraft('');
  }

  function downloadOriginal(document) {
    const url = URL.createObjectURL(document.file);
    const link = Object.assign(window.document.createElement('a'), { href: url, download: document.filename });
    link.click();
    URL.revokeObjectURL(url);
  }

  return <div className="app static-app">
    <aside className="sidebar" aria-label="工作空间导航">
      <a className="brand" href="#"><span className="brand-icon"><BookOpen size={23} /></span>folio<span className="brand-dot">.</span></a>
      <div className="workspace"><span className="avatar">本</span><div>本地研究空间<small>仅此浏览器可见</small></div></div>
      <div className="nav-label">工作台</div>
      <nav>{[['library', Library, '文献库'], ['matrix', Table2, '文献矩阵'], ['notes', StickyNote, '我的笔记']].map(([id, Icon, label]) => <button key={id} className={tab === id ? 'active' : ''} onClick={() => setTab(id)}><Icon size={19} />{label}<span className="count">{id === 'library' ? documents.length : ''}</span></button>)}</nav>
      <div className="sidebar-bottom"><div className="local-status"><span className="status-dot" /><div>纯静态版本<small>文件仅保存在此设备</small></div><Shield size={17} /></div><div className="profile"><span className="profile-avatar">F</span><div>Folio 静态版<small>离线文献工作台</small></div></div></div>
    </aside>
    <main>
      <header className="topbar"><div className="breadcrumb">Folio <span>/</span> <strong>{tab === 'library' ? '文献库' : tab === 'matrix' ? '文献矩阵' : selected ? selected.title : '我的笔记'}</strong></div><div className="top-actions"><span className="local-pill"><span className="status-dot" />数据保存在本地</span></div></header>
      {tab === 'library' && !selected && <section className="content">
        <div className="page-heading"><div><div className="eyebrow">STATIC EDITION · BROWSER STORAGE</div><h1>本地文献库<span className="heading-dot">.</span></h1><p>导入文件、阅读原文、记录笔记。所有内容保存在当前浏览器。</p></div><button className="primary" onClick={() => input.current?.click()}><Upload size={17} />导入文献</button></div>
        <div className="demo-banner">静态版不连接服务器：AI、联网搜索、MinerU OCR、自动翻译和跨设备同步不可用。请定期导出原文件和笔记。</div>
        <div className="library-toolbar"><div className="tabs">{['全部文献', '未读', '阅读中', '已读'].map(value => <button key={value} className={status === value ? 'selected' : ''} onClick={() => setStatus(value)}>{value}</button>)}</div><label className="search"><Search size={16} /><input aria-label="搜索文献" placeholder="搜索标题、标签或正文…" value={query} onChange={event => setQuery(event.target.value)} /></label></div>
        {loading ? <p role="status">正在读取本地文献库…</p> : filtered.length ? <div className="document-grid">{filtered.map(document => <article className="doc-card" key={document.id}><div className="card-top"><span className={`file-icon ${document.type === 'docx' ? 'docx' : ''}`}><FileText size={17} /><small>{document.type.toUpperCase()}</small></span><div className="card-controls"><select aria-label={`${document.title} 阅读状态`} value={document.status} onChange={event => updateDocument({ status: event.target.value }, document)}><option>未读</option><option>阅读中</option><option>已读</option></select><button className="icon-button" title="删除文献" aria-label={`删除 ${document.title}`} onClick={() => removeDocument(document)}><Trash2 size={15} /></button></div></div><button className="doc-title" onClick={() => { setSelectedId(document.id); setPage(1); if (document.status === '未读') updateDocument({ status: '阅读中' }, document); }}>{document.title}</button><div className="doc-meta">{document.filename} · {document.type === 'pdf' ? `${document.pageCount} 页` : 'DOCX'}</div><div className="tag-list">{document.tags.map(tag => <span key={tag}>{tag}</span>)}</div><div className="card-footer"><span>{document.notes.length} 条笔记</span><button onClick={() => { setSelectedId(document.id); setPage(1); }}>打开文献 <ArrowRight size={14} /></button></div></article>)}</div> : <div className="empty-state"><span className="empty-icon"><Library size={29} /></span><h3>{query ? '没有匹配的文献' : '从本地导入第一篇文献'}</h3><p>支持 PDF 和 DOCX。文件只留在这个浏览器，不会上传。</p><button className="primary" onClick={() => input.current?.click()}><Plus size={16} />选择文件</button></div>}
      </section>}
      {tab === 'library' && selected && <section className="static-reader"><div className="reader-toolbar"><button className="quiet" onClick={() => setSelectedId(null)}><ArrowLeft size={16} />文献库</button><h3>{selected.title}</h3><button className="secondary" onClick={() => downloadOriginal(selected)}><Download size={15} />下载原文件</button><button className="secondary" onClick={() => updateDocument({ status: selected.status === '已读' ? '阅读中' : '已读' })}>{selected.status}</button></div><div className="static-reader-content"><div className="reading-area"><div className="page-controls"><button className="icon-button" disabled={page <= 1} onClick={() => setPage(value => value - 1)} aria-label="上一页"><ArrowLeft size={16} /></button><span>第 {page} / {selected.type === 'pdf' ? selected.pageCount : 1} 页</span><button className="icon-button" disabled={page >= (selected.type === 'pdf' ? selected.pageCount : 1)} onClick={() => setPage(value => value + 1)} aria-label="下一页"><ArrowRight size={16} /></button></div>{selected.type === 'pdf' ? <StaticPdfPage key={`${selected.id}-${page}`} file={selected.file} page={page} /> : <div className="word-content" dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(selected.html || `<pre>${escapeHtml(selected.pages[0]?.text || '')}</pre>`) }} />}</div><aside className="note-panel"><div className="note-heading"><h3><StickyNote size={18} />阅读笔记</h3><span>{selected.notes.length}</span></div><form className="note-composer" onSubmit={saveNote}><div className="note-hint"><p>记录对这篇文献的想法。</p></div><textarea aria-label="笔记内容" placeholder="写下你的思考…" value={noteDraft} onChange={event => setNoteDraft(event.target.value)} /><button className="primary" disabled={!noteDraft.trim()}><Plus size={15} />保存笔记</button></form><div className="note-list">{selected.notes.map(note => <article className="note-card" key={note.id}><div><span className="quiet">第 {note.page} 页</span><button className="icon-button" aria-label="删除笔记" onClick={() => updateDocument({ notes: selected.notes.filter(item => item.id !== note.id) })}><X size={14} /></button></div><p>{note.text}</p></article>)}</div><label className="metadata-editor">研究标签<input aria-label="研究标签" placeholder="用逗号分隔" value={selected.tags.join(', ')} onChange={event => updateDocument({ tags: [...new Set(event.target.value.split(/[,，]/).map(value => value.trim()).filter(Boolean))] })} /></label></aside></div></section>}
      {tab === 'matrix' && <section className="content"><div className="page-heading"><div><div className="eyebrow">LOCAL COMPARISON</div><h1>文献矩阵<span className="heading-dot">.</span></h1><p>手动填写研究维度，数据仅保存在此浏览器。</p></div><button className="secondary" onClick={() => exportCsv(documents)}><Download size={16} />导出 CSV</button></div><div className="matrix-wrap"><table><thead><tr><th>文献</th>{FIELDS.map(field => <th key={field}>{field}</th>)}</tr></thead><tbody>{documents.map(document => <tr key={document.id}><td><button onClick={() => { setTab('library'); setSelectedId(document.id); }}>{document.title}</button><small>{document.filename}</small></td>{FIELDS.map(field => <td key={field}><textarea className="matrix-cell-input" aria-label={`${document.title} ${field}`} defaultValue={document.matrix[field] || ''} onBlur={event => { if (event.target.value !== (document.matrix[field] || '')) updateMatrix(document, field, event.target.value); }} placeholder="手动填写…" /></td>)}</tr>)}</tbody></table>{!documents.length && <div className="empty-state"><h3>文献矩阵还是空的</h3><p>先导入文献，再手动整理比较维度。</p></div>}</div></section>}
      {tab === 'notes' && <section className="content"><div className="page-heading"><div><div className="eyebrow">THOUGHTS WORTH KEEPING</div><h1>我的笔记<span className="heading-dot">.</span></h1><p>{documents.reduce((sum, item) => sum + item.notes.length, 0)} 条本地笔记</p></div></div><div className="all-notes">{documents.flatMap(document => document.notes.map(note => ({ ...note, title: document.title, documentId: document.id }))).map(note => <article className="note-card" key={note.id}><div className="note-origin"><button onClick={() => { setTab('library'); setSelectedId(note.documentId); setPage(note.page); }}>{note.title} · 第 {note.page} 页</button></div><p>{note.text}</p><small>{new Date(note.createdAt).toLocaleString()}</small></article>)}</div></section>}
      {notice && <div className="toast" role="status"><span>{notice}</span><button onClick={() => setNotice('')} aria-label="关闭提示"><X size={15} /></button></div>}
      <input ref={input} type="file" accept=".pdf,.docx,application/pdf" multiple hidden onChange={event => importFiles(event.target.files)} />
    </main>
  </div>;
}

function StaticPdfPage({ file, page }) {
  const canvasRef = useRef(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    let task;
    (async () => {
      try {
        task = pdfjs.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false });
        const pdf = await task.promise;
        const pdfPage = await pdf.getPage(page);
        if (cancelled) return;
        const viewport = pdfPage.getViewport({ scale: Math.min(1.5, (window.innerWidth - 360) / pdfPage.getViewport({ scale: 1 }).width) });
        const canvas = canvasRef.current;
        const ratio = window.devicePixelRatio || 1;
        canvas.width = viewport.width * ratio;
        canvas.height = viewport.height * ratio;
        canvas.style.width = `${viewport.width}px`;
        canvas.style.height = `${viewport.height}px`;
        await pdfPage.render({ canvasContext: canvas.getContext('2d'), canvas, viewport, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : null }).promise;
      } catch (cause) { if (!cancelled) setError(cause.message); }
    })();
    return () => { cancelled = true; task?.destroy(); };
  }, [file, page]);
  return <div className="static-pdf"><canvas ref={canvasRef} />{error && <p role="alert">PDF 渲染失败：{error}</p>}</div>;
}

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function exportCsv(documents) {
  const quote = value => `"${String(value ?? '').replace(/^[=+@\-\t\r]/, "'$&").replaceAll('"', '""')}"`;
  const rows = [['文献', ...FIELDS], ...documents.map(document => [document.title, ...FIELDS.map(field => document.matrix[field] || '')])];
  const url = URL.createObjectURL(new Blob(['\uFEFF' + rows.map(row => row.map(quote).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  const link = Object.assign(window.document.createElement('a'), { href: url, download: 'Folio-静态文献矩阵.csv' });
  link.click();
  URL.revokeObjectURL(url);
}

createRoot(document.getElementById('root')).render(<StaticApp />);
