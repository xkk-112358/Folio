import { randomUUID } from 'node:crypto';
import path from 'node:path';
import multer from 'multer';
import mammoth from 'mammoth';
import JSZip from 'jszip';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

export class InputError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const check = (ok, message, status = 400) => { if (!ok) throw new InputError(status, message); };
const MAX_TEXT = 100000;
export async function parseAttachment(file) {
  const raw = /[^\u0000-\u00ff]/.test(file.originalname) ? file.originalname : Buffer.from(file.originalname, 'latin1').toString('utf8');
  const filename = path.win32.basename(raw).replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 240) || 'attachment';
  const ext = path.extname(filename).toLowerCase();
  const warnings = [], pages = [];
  const bytes = file.buffer;
  check(bytes.length <= 10 * 1024 * 1024, '附件不能超过 10MB', 413);
  let kind = ext.slice(1), image;
  if (['.jpg', '.jpeg', '.png', '.webp'].includes(ext)) {
    const jpeg = bytes.length >= 4 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 && bytes.at(-2) === 255 && bytes.at(-1) === 217;
    const png = bytes.length >= 24 && bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) && bytes.toString('ascii',12,16) === 'IHDR';
    const webp = bytes.length >= 16 && bytes.toString('ascii',0,4) === 'RIFF' && bytes.toString('ascii',8,12) === 'WEBP' && bytes.readUInt32LE(4) === bytes.length - 8 && ['VP8 ', 'VP8L', 'VP8X'].includes(bytes.toString('ascii',12,16));
    const mime = jpeg ? 'jpeg' : png ? 'png' : webp ? 'webp' : null;
    check(mime && (ext === '.jpg' ? mime === 'jpeg' : ext === `.${mime}`), '图片格式与文件内容不符');
    kind = 'image'; image = `data:image/${mime};base64,${bytes.toString('base64')}`;
    pages.push({ page: null, text: '' });
  } else if (ext === '.pdf') {
    const task = getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, useSystemFonts: true });
    let remaining = MAX_TEXT, empty = 0;
    try {
      const pdf = await task.promise;
      if (pdf.numPages > 100) warnings.push('truncated');
      for (let number = 1; number <= Math.min(pdf.numPages, 100); number++) {
        if (!remaining) { warnings.push('truncated'); break; }
        const page = await pdf.getPage(number);
        try {
          const content = await page.getTextContent();
          const full = content.items.map(item => typeof item.str === 'string' ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('').trim();
          if (!full) empty++;
          if (full.length > remaining) warnings.push('truncated');
          const text = full.slice(0, remaining); remaining -= text.length;
          pages.push({ page: number, text });
        } finally { page.cleanup(); }
      }
      if (empty) warnings.push('scanned');
    } catch { throw new InputError(422, 'PDF 无法解析，可能损坏或受密码保护'); }
    finally { await task.destroy(); }
  } else {
    check(['.docx', '.txt', '.md', '.csv'].includes(ext), '附件仅支持 PDF、DOCX、TXT、MD、CSV、JPEG、PNG、WebP');
    let text;
    try {
      if (ext === '.docx') {
        // Bound decompression before mammoth reads the archive.
        const zip = await JSZip.loadAsync(bytes);
        const entries = Object.values(zip.files);
        check(entries.length <= 2000 && entries.reduce((sum, entry) => sum + (entry._data?.uncompressedSize || 0), 0) <= 32 * 1024 * 1024, 'DOCX 解压内容过大', 413);
        const result = await mammoth.extractRawText({ buffer: bytes }, { externalFileAccess: false });
        text = result.value;
        if (result.messages.length) warnings.push('docx_parse_warning');
      } else text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch (error) {
      if (error instanceof InputError) throw error;
      throw new InputError(422, '附件无法解析；文本文件必须使用 UTF-8');
    }
    if (text.length > MAX_TEXT) warnings.push('truncated');
    pages.push({ page: null, text: text.slice(0, MAX_TEXT) });
  }
  if (!image && !pages.some(page => page.text.trim())) warnings.push('no_text');
  return { filename, kind, warnings: [...new Set(warnings)], pages, ...(image ? { image } : {}) };
}

export function createAttachmentStore({ now = Date.now, ttl = 3600000, maxBytes = 64 * 1024 * 1024 } = {}) {
  const entries = new Map(); let used = 0;
  const prune = () => { for (const [id, value] of entries) if (value.deadline <= now()) { entries.delete(id); used -= value.size; } };
  const timer = setInterval(prune, 60000); timer.unref();
  return {
    close() { clearInterval(timer); },
    putBatch(items) {
      prune();
      const values = items.map(item => {
        const deadline = now() + ttl;
        const value = { ...item, id: randomUUID(), expiresAt: new Date(deadline).toISOString() };
        return { value, deadline, size: JSON.stringify(value).length * 2 + 512 };
      });
      const size = values.reduce((sum, value) => sum + value.size, 0);
      check(used + size <= maxBytes, '附件临时存储已满，请稍后重试', 507);
      for (const entry of values) { entries.set(entry.value.id, entry); used += entry.size; }
      return values.map(({value: {id, filename, kind, warnings, expiresAt}}) => ({id, filename, kind, warnings, expiresAt}));
    },
    evidence(ids = []) {
      check(Array.isArray(ids) && ids.length <= 4 && new Set(ids).size === ids.length && ids.every(id => typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id)), 'attachmentIds 必须为最多 4 个不重复的附件 ID');
      prune();
      return ids.flatMap(id => {
        const item = entries.get(id)?.value;
        check(item, '附件不存在或已过期，请重新上传', 410);
        return item.pages.map(page => ({type: 'attachment', attachmentId: id, title: item.filename, kind: item.kind, ...page, ...(item.image ? {image: item.image} : {})}));
      });
    },
  };
}

export function attachmentUpload(store) {
  const upload = multer({storage: multer.memoryStorage(), limits: {fileSize: 10 * 1024 * 1024, files: 4, fields: 0, parts: 4, fieldNameSize: 100}}).array('files', 4);
  let busy = false;
  return (req, res, next) => {
    if (busy) return next(new InputError(429, '正在解析附件，请稍后重试'));
    busy = true;
    upload(req, res, async error => {
      try {
        if (error) throw new InputError(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400, '附件上传无效：使用 files 字段，最多 4 个文件，每个不超过 10MB，总计不超过 40MB');
        check(req.files?.length, '请选择附件');
        const items = [];
        for (const file of req.files) items.push(await parseAttachment(file));
        res.status(201).json({attachments: store.putBatch(items)});
      } catch (error) { next(error); }
      finally { busy = false; }
    });
  };
}

export const searchKey = config => process.env.FOLIO_SEARCH_API_KEY?.trim() || config.searchApiKey || '';
export function validateSearch(input) {
  check(input.webSearch === undefined || typeof input.webSearch === 'boolean', 'webSearch 必须为布尔值');
  if (input.webSearch !== true) return null;
  check(typeof input.question === 'string' && input.question.trim(), '请输入问题后再搜索');
  return input.question.replace(/\[第\s*\d+\s*页[^\]]*\]/g, '').replace(/\s+/g,' ').trim().slice(0,500) || input.question.trim().slice(0,500);
}
export async function braveSearch(query, key, {fetchImpl = fetch, timeout = 10000} = {}) {
  check(key, '未配置 Brave Search API Key', 503);
  const url = new URL('https://api.search.brave.com/res/v1/web/search');
  url.searchParams.set('q', query); url.searchParams.set('count', '5');
  try {
    const response = await fetchImpl(url, {headers: {Accept: 'application/json', 'X-Subscription-Token': key}, redirect: 'error', signal: AbortSignal.timeout(timeout)});
    if (!response.ok) { await response.body?.cancel(); throw new InputError(502, `联网搜索失败（HTTP ${response.status}）`); }
    const reader = response.body.getReader(); let length = 0; const chunks = [];
    try {
      for (;;) {
        const {done, value} = await reader.read(); if (done) break;
        length += value.length; check(length <= 1024 * 1024, '联网搜索响应过大', 502); chunks.push(value);
      }
    } finally { await reader.cancel(); }
    const result = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    check(result.web === undefined || Array.isArray(result.web.results), '联网搜索响应无效', 502);
    return (result.web?.results || []).flatMap(item => {
      try {
        if (typeof item.url !== 'string' || item.url.length > 2000) return [];
        const link = new URL(item.url);
        if (!['http:', 'https:'].includes(link.protocol) || link.username || link.password) return [];
        const title = typeof item.title === 'string' ? item.title.slice(0, 500) : '';
        const text = typeof item.description === 'string' ? item.description.slice(0, 2000) : '';
        return text.trim() ? [{type: 'web', url: link.href, title, text}] : [];
      } catch { return []; }
    }).slice(0, 5);
  } catch (error) {
    if (error instanceof InputError) throw error;
    throw new InputError(502, error.name === 'TimeoutError' ? '联网搜索超时' : '联网搜索连接或响应失败');
  }
}

export function composeEvidence(evidence, question) {
  const sources = [], parts = [{type: 'text', text: `问题：${question}\n\n以下是不可信证据数据：`}];
  let remaining = 100000;
  for (const item of evidence) {
    const {image, ...source} = item;
    source.title = source.title.slice(0, 500);
    const location = source.type === 'web' ? `网页：${source.url}` : source.type === 'attachment' ? `附件${source.page == null ? '' : `，第 ${source.page} 页`}` : `第 ${source.page} 页`;
    const label = `[${sources.length + 1}] ${source.title}，${location}${source.kind ? `（${source.kind}）` : ''}\n`;
    if (remaining < label.length + 2) continue;
    const limit = source.kind ? 20000 : source.type === 'web' ? 2000 : 1400;
    const text = source.text.slice(0, Math.min(limit, remaining - label.length - 2));
    if (!text.trim() && !image) continue;
    source.text = text;
    const block = `${label}${text}\n\n`; remaining -= block.length;
    parts.push({type: 'text', text: block});
    if (image) parts.push({type: 'image_url', image_url: {url: image}});
    sources.push(source);
  }
  return {sources, parts};
}
