import React from 'react';
import './reader-ai.css';
import './chat-extras.css';

function safeWebUrl(value) {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value)) return null;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : null;
  } catch { return null; }
}

export default function ChatSources({sources = [], onDocument}) {
  if (!Array.isArray(sources) || !sources.length) return null;
  return <div className="reader-ai__sources chat-sources" aria-label="回答来源">{sources.map((source, index) => {
    if (!source || typeof source !== 'object') return null;
    const type = source.type || source.kind;
    const isWeb = type === 'web' || !!source.url;
    const isAttachment = type === 'attachment' || !!source.attachmentId;
    const title = typeof source.title === 'string' ? source.title : '';
    const filename = typeof source.filename === 'string' ? source.filename : '';
    const page = Number(source.page);
    const pageLabel = Number.isInteger(page) && page > 0 ? `第 ${page} 页` : '';
    const label = `[${index + 1}] ${title || filename || (isWeb ? '网页来源' : isAttachment ? '上传附件' : '文献')}${pageLabel ? ` · ${pageLabel}` : ''}`;
    if (isAttachment) return <span key={index} className="chat-sources__label" title="上传附件">{label}</span>;
    if (isWeb) {
      const href = safeWebUrl(source.url);
      return href ? <a key={index} href={href} target="_blank" rel="noopener noreferrer">{label}</a> : <span key={index} className="chat-sources__label">{label}</span>;
    }
    return <button key={index} type="button" disabled={!onDocument} onClick={() => onDocument?.(source)} aria-label={`查看来源：${label}`}>{label}</button>;
  })}</div>;
}
