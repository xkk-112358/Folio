'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');

function pdfArguments(argv, cwd) {
  return argv.filter(value => typeof value === 'string' && !value.startsWith('-') && path.extname(value).toLowerCase() === '.pdf').map(value => path.resolve(cwd, value));
}

async function openPdf(filename, dataDir, origin) {
  const handle = await fs.open(filename, 'r');
  let bytes;
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 30 * 1024 * 1024) throw new Error('请选择不超过 30 MB 的 PDF 文件。');
    bytes = await handle.readFile();
    if (bytes.length > 30 * 1024 * 1024) throw new Error('PDF 文件超过 30 MB。');
  } finally { await handle.close(); }
  if (!bytes.subarray(0, 1024).includes(Buffer.from('%PDF-'))) throw new Error('文件不是有效的 PDF。');
  const fingerprint = createHash('sha256').update(bytes).digest('hex');
  const response = await fetch(`${origin}/api/library`);
  if (!response.ok) throw new Error('无法读取文献库，请稍后重试。');
  const library = await response.json();
  for (const document of library.documents) {
    if (document.type !== 'pdf' || !/^[a-f0-9-]{36}$/i.test(document.id)) continue;
    const stored = path.join(dataDir, 'files', `${document.id}.pdf`);
    try {
      const stat = await fs.stat(stored);
      if (stat.size !== bytes.length) continue;
      if (createHash('sha256').update(await fs.readFile(stored)).digest('hex') === fingerprint) return document.id;
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  const form = new FormData();
  form.append('files', new Blob([bytes], { type: 'application/pdf' }), path.basename(filename));
  const imported = await fetch(`${origin}/api/import`, { method: 'POST', body: form });
  const result = await imported.json();
  if (!imported.ok || !result.documents?.length) throw new Error(result.errors?.[0]?.message || result.error || 'PDF 导入失败。');
  return result.documents[0].id;
}

module.exports = { pdfArguments, openPdf };
