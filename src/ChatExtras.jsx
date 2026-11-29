import React, {useEffect, useRef, useState} from 'react';
import {Paperclip,Globe} from 'lucide-react';
import './chat-extras.css';

import {appFetch as fetch,STATIC_MODE} from './static-transport.js';
const ACCEPT = '.pdf,.docx,.txt,.md,.csv,.png,.jpg,.jpeg,.webp';
const EXTENSION = /\.(pdf|docx|txt|md|csv|png|jpe?g|webp)$/i;
const MAX_BYTES = 10 * 1024 * 1024;

export default function ChatExtras({files = [], onFilesChange, webSearch = false, onWebSearchChange, busy = false, onUploadingChange}) {
  busy=busy||STATIC_MODE;
  const fileInput=useRef(null);
  const [uploading, setUploading] = useState(false);
  const [errors, setErrors] = useState([]);

  const uploadController = useRef(null);
  const callbacks = useRef({onFilesChange, onUploadingChange, files});
  callbacks.current = {onFilesChange, onUploadingChange, files};

  useEffect(() => () => {
    uploadController.current?.abort();
    if (uploadController.current) callbacks.current.onUploadingChange?.(false);
  }, []);



  async function upload(event) {
    const selected = Array.from(event.target.files || []);
    event.target.value = '';
    if (busy || uploadController.current || !selected.length) return;
    const failures = [];
    const accepted = [];
    const available = Math.max(0, 4 - files.length);
    for (const file of selected) {
      if (!EXTENSION.test(file.name)) failures.push(`${file.name}：不支持此文件类型。`);
      else if (file.size > MAX_BYTES) failures.push(`${file.name}：文件超过 10 MB。`);
      else if (accepted.length >= available) failures.push(`${file.name}：最多上传 4 个文件，请先移除附件。`);
      else accepted.push(file);
    }
    setErrors(failures);
    if (!accepted.length) return;
    const controller = new AbortController();
    uploadController.current = controller;
    setUploading(true);
    callbacks.current.onUploadingChange?.(true);
    try {
      const body = new FormData();
      accepted.forEach((file) => body.append('files', file));
      const response = await fetch('/api/ai/attachments', {method: 'POST', body, signal: controller.signal, redirect: 'error'});
      const data = await response.json().catch(() => { throw new Error('上传服务返回了无法解析的响应。'); });
      if (controller.signal.aborted) return;
      const serverErrors = Array.isArray(data?.errors) ? data.errors.map((item) => `${item.filename || '文件'}：${item.message || '上传失败'}`) : [];
      if (!response.ok) throw new Error(serverErrors.join('；') || data?.error || `上传失败（${response.status}）。`);
      if (!Array.isArray(data?.attachments)) throw new Error('上传服务未返回有效附件。');
      const attachments = data.attachments.filter((item) => item && typeof item.id === 'string' && typeof item.filename === 'string');
      if (attachments.length !== data.attachments.length) serverErrors.push('部分附件返回格式无效，请重新上传。');
      const current = callbacks.current.files;
      callbacks.current.onFilesChange?.([...current, ...attachments.filter((item) => !current.some((file) => file.id === item.id))].slice(0, 4));
      setErrors([...failures, ...serverErrors]);
    } catch (cause) {
      if (!controller.signal.aborted) setErrors([...failures, cause instanceof Error ? cause.message : '上传失败，请重试。']);
    } finally {
      if (uploadController.current === controller) uploadController.current = null;
      if (!controller.signal.aborted) {
        setUploading(false);
        callbacks.current.onUploadingChange?.(false);
      }
    }
  }

  return <div className="chat-extras">
    <div className="chat-extras__tools"><button type="button" className="chat-extras__upload-button" aria-label="选择文件" title="选择文件" disabled={busy||uploading||files.length>=4} onClick={()=>fileInput.current?.click()}><Paperclip size={17}/></button><button type="button" className="chat-extras__search" aria-pressed={webSearch} disabled={busy} onClick={()=>onWebSearchChange?.(!webSearch)}><Globe size={15}/>联网搜索</button></div>
    <input ref={fileInput} hidden type="file" multiple accept={ACCEPT} disabled={busy || uploading || files.length >= 4} onChange={upload} aria-label="上传附件" />
    {uploading && <p role="status">正在上传并解析附件…</p>}
    {!!errors.length && <ul className="chat-extras__errors" role="alert">{errors.map((error, index) => <li key={index}>{error}</li>)}</ul>}
    {!!files.length && <ul className="chat-extras__files" aria-label="已上传文件">{files.map((file) => <li key={file.id}>
      <div><span>{file.filename}</span><button type="button" disabled={busy || uploading} onClick={() => onFilesChange?.(files.filter((item) => item.id !== file.id))} aria-label={`移除文件 ${file.filename}`}>移除</button></div>
      {Array.isArray(file.warnings) && file.warnings.map((warning, index) => <small className="chat-extras__warning" key={index}>{{truncated:'内容超过解析上限，仅提取部分文本。',scanned:'部分 PDF 页面无文字层，请先进行 OCR。',no_text:'未提取到文字；请先进行 OCR 或上传图片。',docx_parse_warning:'DOCX 部分内容可能无法完整提取，请核对。'}[warning]||String(warning)}</small>)}
    </li>)}</ul>}

  </div>;
}
