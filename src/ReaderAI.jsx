import React, { useEffect, useRef, useState } from 'react';
import ChatMarkdown from './ChatMarkdown.jsx';
import ChatExtras from './ChatExtras.jsx';
import {Sparkles, X, BookOpen} from 'lucide-react';
import {ResizeHandle} from './reader-tools.jsx';
import './reader-ai.css';

import {appFetch as fetch,STATIC_MODE,STATIC_UNAVAILABLE} from './static-transport.js';
const PRESETS = [
  ['论文概要', '请概括这篇论文的研究问题、核心结论与主要贡献，并注明依据所在页码。'],
  ['方法与创新', '请解释这篇论文的方法、关键假设与创新点，并结合原文说明。'],
  ['实验与局限', '请分析这篇论文的实验设计、结果、局限性及可能的改进方向，并注明依据。'],
];
const IMAGE_LIMIT = 2 * 1024 * 1024;
const REQUEST_LIMIT = 12 * 1024 * 1024;
const text = (value, limit) => typeof value === 'string' ? value.slice(0, limit) : '';
const location = (item) => `第 ${item.page} 页${item.blockId ? ` · 区块 ${item.blockId}` : ''}`;
const sameAttachment = (a, b) => a.documentId === b.documentId && a.page === b.page && a.blockId === b.blockId && a.kind === b.kind && a.text === b.text && a.image === b.image;

function serializeAttachment(item, documentId) {
  if (item.documentId !== documentId) throw new Error('附件不属于当前文献。');
  const page = Number(item.page);
  if (!Number.isInteger(page) || page < 1) throw new Error('附件缺少有效页码。');
  const result = { documentId, page, kind: ['text', 'image', 'formula'].includes(item.kind) ? item.kind : 'text', text: text(item.text, 20000) };
  if (item.blockId != null) result.blockId = String(item.blockId).slice(0, 200);
  if (item.image) {
    if (typeof item.image !== 'string' || !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=\r\n]+$/.test(item.image)) throw new Error('图片附件需使用 PNG、JPEG 或 WebP 的 Base64 图片。');
    if (item.image.length > IMAGE_LIMIT) throw new Error('图片附件过大，请缩小选区后重试（每张编码后最多 2 MB）。');
    result.image = item.image;
  }
  return result;
}

function boundedHistory(messages) {
  let remaining = 24000;
  const result = [];
  for (const message of messages.slice(-12).reverse()) {
    if (!remaining) break;
    const content = message.content.slice(0, Math.min(8000, remaining));
    remaining -= content.length;
    result.unshift({ role: message.role, content });
  }
  return result;
}

// Keep writes ordered across unmount/remount, without tying them to request aborts.
const sessionWrites = new Map();
function writeSession(owner, value) {
  const next = (sessionWrites.get(owner) || Promise.resolve()).catch(() => {}).then(async () => {
    const response = await fetch(`/api/chat-sessions?owner=${encodeURIComponent(owner)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `保存失败（${response.status}）`);
    return data;
  });
  sessionWrites.set(owner, next);
  next.finally(() => { if (sessionWrites.get(owner) === next) sessionWrites.delete(owner); }).catch(() => {});
  return next;
}

export default function ReaderAI({ document, open, onClose, attachment, onPage, demo = false }) {
  const [width,setWidth]=useState(()=>{try{const value=Number(localStorage.getItem('folio-reader-ai-width'));return Number.isFinite(value)&&value>=300?Math.min(720,value):380}catch{return 380}});
  useEffect(()=>{try{localStorage.setItem('folio-reader-ai-width',String(width))}catch{}},[width]);
  const [question, setQuestion] = useState('');
  const [attachments, setAttachments] = useState([]);
  const [files, setFiles] = useState([]);
  const [webSearch, setWebSearch] = useState(false);
  const [uploading, setUploading] = useState(false);
  const uploadingRef = useRef(false);
  function onUploadingChange(value) {
    uploadingRef.current = value;
    setUploading(value);
  }
  const [messages, setMessages] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const controller = useRef(null);
  const consumed = useRef(null);
  const messageEnd = useRef(null);
  const documentId = document?.id;

  const [loaded, setLoaded] = useState(false);
  const storage = useRef(null);

  function persist(patch, target = storage.current) {
    if (!target?.ready) return Promise.resolve();
    target.session = { ...target.session, ...patch };
    if (target.demo || STATIC_MODE) return Promise.resolve();
    const value = { sessions: [target.session], activeId: target.session.id };
    return writeSession(target.owner, value).then(() => {
      if (storage.current === target && target.alive) setSaveError('');
    }).catch(cause => {
      if (storage.current === target && target.alive) setSaveError(`对话保存失败：${cause.message}`);
      throw cause;
    });
  }
  const [saveError, setSaveError] = useState('');
  function updateDraft(value) {
    setQuestion(value);
    persist({ draft: value }).catch(() => {});
  }
  function updateWebSearch(value) {
    setWebSearch(value);
    persist({ webSearch: value }).catch(() => {});
  }

  useEffect(() => {
    const target = { owner: `document:${documentId}`, demo, ready: false, alive: true, session: null };
    storage.current = target;
    setLoaded(false); setMessages([]); setQuestion(''); setAttachments([]); setFiles([]); setWebSearch(false); setError(''); setSaveError(''); setBusy(false);
    const loadController = new AbortController();
    async function load() {
      try {
        let data = { sessions: [], activeId: null };
        if (!demo && !STATIC_MODE) {
          await sessionWrites.get(target.owner)?.catch(() => {});
          const response = await fetch(`/api/chat-sessions?owner=${encodeURIComponent(target.owner)}`, { signal: loadController.signal });
          data = await response.json();
          if (!response.ok) throw new Error(data.error || `加载失败（${response.status}）`);
        }
        if (!target.alive) return;
        const session = data.sessions.find(item => item.id === data.activeId) || data.sessions[0];
        target.session = session ? { ...session, messages: session.messages.map(message => ({ ...message, content: message.content ?? message.text })) } : { id: crypto.randomUUID(), title: '文献问答', messages: [], scope: documentId, webSearch: false, draft: '' };
        target.ready = true;
        setMessages(target.session.messages); setQuestion(target.session.draft); setWebSearch(target.session.webSearch); setError(target.session.error || ''); setLoaded(true);
      } catch (cause) {
        if (target.alive) setError(`对话历史加载失败：${cause.message}。请重新打开文献后重试。`);
      }
    }
    if (documentId) load();
    return () => { target.alive = false; loadController.abort(); controller.current?.abort(); controller.current = null; };
  }, [documentId, demo]);

  useEffect(() => {
    if (!loaded || !attachment || busy || attachment.documentId !== documentId) return;
    const token = attachment.request ?? attachment;
    if (consumed.current === token) return;
    consumed.current = token;
    try {
      const item = serializeAttachment(attachment, documentId);
      if (attachments.some((existing) => sameAttachment(existing, item))) return;
      if (attachments.length >= 4) throw new Error('最多添加 4 个附件，请先移除一个附件。');
      setAttachments((current) => [...current, item]);
      const reference = `[${location(item)}]`;
      updateDraft(`${question.slice(0, Math.max(0, 4000 - reference.length - 1))}${question ? '\n' : ''}${reference}`);
      setError('');
    } catch (cause) { setError(cause.message); }
  }, [attachment, documentId, busy, attachments, loaded]);

  useEffect(() => { if (open) messageEnd.current?.scrollIntoView?.({ block: 'nearest' }); }, [messages, busy, open]);

  async function send() {
    if(STATIC_MODE){setError(STATIC_UNAVAILABLE);return;}
    if (!loaded || controller.current || busy || uploadingRef.current || uploading || !question.trim() || !documentId) return;
    const target = storage.current;
    if (messages.length > 998) { setError('此会话已达到 1000 条消息上限。'); return; }
    const requestController = new AbortController();
    controller.current = requestController;
    setBusy(true);
    setError('');
    const submittedQuestion = question.trim();
    try {
      const payload = JSON.stringify({ question: submittedQuestion.slice(0, 4000), documentIds: [documentId], contexts: attachments.map((item) => serializeAttachment(item, documentId)), attachmentIds: files.map((file) => file.id), webSearch, history: boundedHistory(messages) });
      if (new TextEncoder().encode(payload).byteLength >= REQUEST_LIMIT) throw new Error('请求超过 12 MB，请移除部分图片后重试。');
      let data;
      if (demo) {
        data = { answer: '这是演示回复，未调用 AI 服务。正式模式将在你点击发送后，根据当前文献、附件与对话历史回答问题。', sources: attachments.map(({ page }) => ({ page })) };
      } else {
        const response = await fetch('/api/ai/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload, signal: requestController.signal });
        data = await response.json().catch(() => { throw new Error('服务返回了无法解析的响应，请重试。'); });
        if (!response.ok) throw new Error(text(data?.error, 1000) || `请求失败（${response.status}），请重试。`);
        if (typeof data?.answer !== 'string' || !data.answer.trim()) throw new Error('服务未返回有效回答，请重试。');
      }
      const sources = Array.isArray(data.sources) ? data.sources.slice(0, 100) : [];
      const completed = [...target.session.messages, { role: 'user', content: submittedQuestion }, { role: 'assistant', content: data.answer, sources }];
      // Persist a completed response directly, even if navigation unmounted us.
      const saving = persist({ messages: completed, draft: '', title: target.session.messages.length ? target.session.title : submittedQuestion.slice(0, 200), error: '' }, target);
      if (target.alive && storage.current === target) {
        setMessages(completed); setQuestion(''); setAttachments([]); setFiles([]);
      }
      await saving.catch(() => {});
    } catch (cause) {
      if (target.alive && storage.current === target && !requestController.signal.aborted) setError(cause instanceof Error ? cause.message : '请求失败，请重试。');
    } finally {
      if (controller.current === requestController) controller.current = null;
      if (target.alive && storage.current === target && !requestController.signal.aborted) setBusy(false);
    }
  }

  if (!open) return null;
  if(STATIC_MODE)return <><ResizeHandle label="调整 AI 助手宽度" width={width} onResize={setWidth} reverse min={300} max={720}/><aside className="reader-ai" style={{'--ai-panel-width':`${width}px`}} aria-label="文献 AI 助手"><header className="reader-ai__header"><strong>文献 AI 助手</strong><button onClick={onClose} aria-label="关闭 AI 助手"><X size={17}/></button></header><div className="reader-ai__empty"><BookOpen size={28}/><h3>{document?.title}</h3><p>{STATIC_UNAVAILABLE}</p><p>可阅读原文、已有译文和图谱，或在笔记面板记录想法。</p></div><textarea disabled aria-label="向文献提问" placeholder="纯前端版不提供 AI 问答"/><button disabled>发送</button></aside></>;

  return <><ResizeHandle label="调整 AI 助手宽度" width={width} onResize={setWidth} reverse min={300} max={720}/><aside className="reader-ai" style={{'--ai-panel-width':`${width}px`}} aria-label="文献 AI 助手" data-testid="reader-ai">
    <header className="reader-ai__header">
      <span className="reader-ai__badge"><Sparkles size={20}/></span><div><strong>文献 AI 助手</strong><span className="reader-ai__subtitle">{document?.title || document?.name || '当前文献'}{demo ? ' · 演示模式' : ''}</span></div>
      <button type="button" aria-label="关闭 AI 助手" onClick={onClose}><X size={17}/></button>
    </header>
    <div className="reader-ai__presets" aria-label="问题预设">
      {PRESETS.map(([label, prompt]) => <button type="button" key={label} disabled={busy || !loaded} onClick={() => updateDraft(prompt)} aria-label={`填入${label}问题`}>{label}</button>)}
    </div>
    <div className="reader-ai__messages" role="log" aria-label="AI 对话历史" aria-live="polite" aria-busy={busy}>
      {!messages.length && <div className="reader-ai__empty"><BookOpen size={28}/><h3>让理解更进一步</h3><p>从论文概要开始，或选中一段文字、图片与公式，展开你的问题。</p><small>选择预设填写问题 · 点击发送获取回答</small></div>}
      {messages.map((message, index) => <article key={index} className={`reader-ai__message reader-ai__message--${message.role}`} aria-label={message.role === 'user' ? '我的问题' : 'AI 回答'}>
        <strong>{message.role === 'user' ? '你' : 'AI 助手'}</strong>
        <div className="reader-ai__content">{message.role === 'assistant' ? <ChatMarkdown>{message.content}</ChatMarkdown> : message.content}</div>
      </article>)}
      {busy && <p role="status">正在生成回答…</p>}
      <div ref={messageEnd} />
    </div>
    <div className="reader-ai__composer">
      {!!attachments.length && <ul className="reader-ai__attachments" aria-label="问题附件">
        {attachments.map((item, index) => <li key={index} className="reader-ai__attachment">
          <div className="reader-ai__attachment-heading"><button type="button" disabled={!onPage} onClick={() => onPage?.(item.page)} aria-label={`定位附件：${location(item)}`}>{location(item)}</button><button type="button" disabled={busy} aria-label={`移除附件 ${index + 1}`} onClick={() => { setAttachments((current) => current.filter((_, i) => i !== index)); setError(''); }}>移除</button></div>
          <span className="reader-ai__kind">{item.kind === 'image' ? '图片' : item.kind === 'formula' ? '公式' : '文字'}</span>
          {item.image && <img src={item.image} alt={`${location(item)}的附件预览`} />}
          {item.text && <p className="reader-ai__preview">{item.text.slice(0, 240)}{item.text.length > 240 ? '…' : ''}</p>}
        </li>)}
      </ul>}
      <div className="ai-input-box">
        <textarea id="reader-ai-question" data-testid="reader-ai-question" aria-label="向当前文献提问" maxLength={4000} value={question} disabled={busy || !loaded} onChange={(event) => updateDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229 && event.nativeEvent.keyCode !== 229) { event.preventDefault(); send(); } }} placeholder="输入问题…" rows={3} />
        <div className="ai-input-box__toolbar">
          {demo ? <span>演示模式 · 附件与联网服务未连接</span> : <ChatExtras key={documentId} files={files} onFilesChange={setFiles} webSearch={webSearch} onWebSearchChange={updateWebSearch} busy={busy || !loaded} onUploadingChange={onUploadingChange} />}
          <button type="button" className="reader-ai__send" data-testid="reader-ai-send" aria-label={busy ? '正在发送问题' : '发送问题'} disabled={!loaded || busy || uploading || !question.trim() || !documentId} onClick={send}>{busy ? '发送中…' : error ? '重试发送' : '发送'}</button>
        </div>
      </div>
      {error && <p className="reader-ai__error" role="alert">{error}</p>}
      {saveError && <p className="reader-ai__error" role="alert">{saveError}<button type="button" onClick={() => persist({}).catch(() => {})}>重试保存</button></p>}
    </div>
  </aside></>;
}
