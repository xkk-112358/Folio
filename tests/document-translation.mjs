import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import http from 'node:http';
import { translateText, translateBlock, libreTranslateUrl, inputHash } from '../translation-engine.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temp = await mkdtemp(path.join(root, 'tests', 'document-translation-'));
const originalFetch = globalThis.fetch;
const oldData = process.env.FOLIO_DATA_DIR, oldPort = process.env.FOLIO_PORT;
const id = '12345678-1234-1234-1234-123456789abc';
let server, mode = 'ok', release, started;
const calls = [];
try {
  for (const url of ['https://example.com', 'http://localhost@evil.com', 'http://localhost/?q=1', 'http://localhost/#x', 'file:///tmp', 'http://u:p@localhost']) assert.throws(() => libreTranslateUrl(url));
  assert.equal(libreTranslateUrl('http://127.0.0.1:5000/'), 'http://127.0.0.1:5000');
  assert.equal(libreTranslateUrl('https://[::1]:5000'), 'https://[::1]:5000');
  const text = 'A $x+1$ and $$y=2$$ cite [1,2]. ' + 'Long text 😀 '.repeat(1000);
  const chunks = [];
  assert.equal(await translateText(text, async q => { chunks.push(q); return q; }), text);
  assert.ok(chunks.length > 1 && chunks.every(q => q.length <= 1800));
  assert.ok(chunks.every(q => !q.includes('$x+1$') && !q.includes('[1,2]')));
  for (const transform of [q => q.replace(/FOLIO_\w+_END/g, ''), q => q + q, () => '']) await assert.rejects(translateText('$x$ [1,2]', async q => transform(q)));
  for (const damage of [q => q.replace(/FOLIO_\w+_END/g, ''), q => q + q, q => q.replaceAll('FOLIO_', 'FOLIO '), q => q.match(/FOLIO_\w+_END/g).reverse().join(' ')]) {
    const input = {type:'paragraph',text:'Use $x$ and [1].'};
    const calls = [];
    const output = await translateBlock(input, 'model', {apiKey:'fake'}, {completion:async (_config, messages) => {
      const q = messages[1].content; calls.push(q);
      return q.includes('FOLIO_') ? damage(q) || '损坏译文' : q.replace('Use', '使用').replace('and', '以及');
    }});
    assert.equal(output.text, '使用 $x$ 以及 [1].');
    assert.equal(calls.length, 3);
  }
  await assert.rejects(translateText('Use $x$.', async q => q.includes('FOLIO_') ? 'missing token' : '', 1800, true), /无效正文/);
  const block = { id: 'p1', type: 'paragraph', text: 'First $x$second', rect: [1,2,3,4], runs: [{ text: 'First $x$', noteNumber: 2 }, { text: 'second' }] };
  const translated = await translateBlock(block, 'model', { apiKey: 'fake', model: 'mock' }, { completion: async (_c, messages) => messages[1].content });
  assert.deepEqual(translated, block);
  assert.equal(inputHash(block, 'model', { model: 'a', apiKey: 'one' }), inputHash(block, 'model', { model: 'a', apiKey: 'two' }));
  assert.notEqual(inputHash(block, 'model', { model: 'a' }), inputHash(block, 'model', { model: 'b' }));
  await assert.rejects(translateBlock(block, 'libretranslate', {}, { timeout: 1, fetchImpl: (_url, options) => new Promise((_, reject) => { const timer = setTimeout(() => reject(new Error('timeout')), 50); options.signal.addEventListener('abort', () => { clearTimeout(timer); reject(options.signal.reason); }); }) }), /超时/);

  process.env.FOLIO_DATA_DIR = temp; process.env.FOLIO_PORT = '3001';
  await writeFile(path.join(temp, 'library.json'), JSON.stringify({ documents: [{ id, type: 'pdf', filename: '原论文.pdf', ocrEngine: 'mineru', ocrStatus: 'complete', pages: [{ number: 1 }] }], notes: [], matrix: {}, matrixFields: [] }));
  const paper = { source: 'mineru', complete: true, pages: [{ number: 1 }], results: { 1: [block, { id: 'title', type: 'title', text: 'Title' }, { id: 'authors', type: 'authors', text: 'Author' }, { id: 'foot', type: 'footnote', text: 'Footnote', number: 1 }] } };
  await writeFile(path.join(temp, `${id}.mineru.json`), JSON.stringify(paper));
  await writeFile(path.join(temp, 'settings.json'), JSON.stringify({ baseUrl: 'http://127.0.0.1:1/v1', model: 'mock', apiKey: 'fake-model-key' }));
  globalThis.fetch = async (url, options) => {
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal);
    const payload = JSON.parse(options.body); calls.push({ url, payload });
    if (url.endsWith('/chat/completions')) assert.match(payload.messages[0].content, /简体中文.*不得混用繁体字/);
    if (mode === 'wait') { started?.(); await new Promise(resolve => { release = resolve; }); }
    if (mode === 'failure') throw new Error('fake-secret-do-not-expose');
    if (mode === 'bad') return Response.json({ translatedText: 42 });
    const model = url.endsWith('/chat/completions');
    assert.equal(url, model ? 'http://127.0.0.1:1/v1/chat/completions' : 'http://127.0.0.1:5000/translate');
    if (!model) { assert.equal(payload.target, 'zh'); assert.equal(payload.source, 'auto'); assert.equal(payload.format, payload.q.includes('<span translate="no">') ? 'html' : 'text'); }
    const answer = '译' + (model ? payload.messages[1].content : payload.q);
    return Response.json(model ? { choices: [{ finish_reason: 'stop', message: { content: answer } }] } : { translatedText: answer });
  };
  const source = await readFile(path.join(root, 'server.mjs'), 'utf8');
  const listen = "app.listen(Number(process.env.FOLIO_PORT || 3001), '127.0.0.1', () => console.log('Literature server ready'));";
  assert.ok(source.includes(listen));
  await writeFile(path.join(temp, 'server.mjs'), source.replace(listen, 'export default app;').replace(/from '(\.\/[^']+)'/g, (_, relative) => `from '${pathToFileURL(path.join(root, relative)).href}'`));
  const { default: app } = await import(pathToFileURL(path.join(temp, 'server.mjs')));
  server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  function request(method, route, payload) {
    return new Promise((resolve, reject) => {
      const req = http.request(`http://127.0.0.1:${server.address().port}${route}`, { method, headers: { Host: '127.0.0.1:3001', 'Content-Type': 'application/json' } }, res => {
        let text = ''; res.on('data', chunk => text += chunk); res.on('end', () => resolve({ status: res.statusCode, data: text ? JSON.parse(text) : null }));
      });
      req.on('error', reject); req.end(payload === undefined ? undefined : JSON.stringify(payload));
    });
  }
  const originalBytes = Buffer.from('%PDF-1.4\nsynthetic original\n\x00\xff\n%%EOF', 'latin1');
  await writeFile(path.join(temp, 'files', `${id}.pdf`), originalBytes);
  for (const query of ['', '?download=1']) {
    const downloaded = await new Promise((resolve, reject) => {
      http.get(`http://127.0.0.1:${server.address().port}/api/files/${id}${query}`, {headers:{Host:'127.0.0.1:3001'}}, res => {
        const chunks=[];res.on('data', chunk=>chunks.push(chunk));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,bytes:Buffer.concat(chunks)}));
      }).on('error',reject);
    });
    assert.equal(downloaded.status,200);
    assert.deepEqual(downloaded.bytes,originalBytes);
    assert.ok(downloaded.headers['content-disposition'].startsWith(query?'attachment;':'inline;'));
    assert.ok(downloaded.headers['content-disposition'].includes(encodeURIComponent('原论文.pdf')));
  }
  const route = `/api/documents/${id}/translations?source=mineru`;
  const get = (provider = 'libretranslate') => request('GET', route + '&provider=' + provider);
  const post = (blockId = 'p1', provider = 'libretranslate') => request('POST', route, { blockId, provider });
  const editRoute = `/api/documents/${id}/translation-edits?source=mineru&provider=libretranslate`;
  const getEdits = () => request('GET', editRoute);
  const putEdit = (blockId,text) => request('PUT',editRoute,{blockId,text});
  assert.deepEqual((await get()).data, { blocks: {} }); assert.equal(calls.length, 0);
  for (const payload of [{ blockId: 'p1', provider: 'bad' }, { blockId: '__proto__', provider: 'model' }, { blockId: 'p1', provider: 'model', text: 'untrusted' }, null]) assert.equal((await request('POST', route, payload)).status, 400);
  assert.equal((await post('authors')).status, 404); assert.equal(calls.length, 0);
  const settings = await request('PUT', '/api/settings', { libreTranslateApiKey: 'fake-libre-key', libreTranslateUrl: 'http://127.0.0.1:5000' });
  assert.equal(settings.status, 200); assert.equal(settings.data.model, 'mock'); assert.equal(settings.data.hasLibreTranslateKey, true); assert.ok(!JSON.stringify(settings.data).includes('fake-'));
  await request('PUT', '/api/settings', { libreTranslateApiKey: '' });
  assert.equal((await request('GET', '/api/settings')).data.hasLibreTranslateKey, true);
  assert.equal((await request('PUT', '/api/settings', { libreTranslateUrl: 'https://example.com' })).status, 400);
  const first = await post(); assert.equal(first.status, 200); assert.equal(first.data.blocks.p1.runs[0].noteNumber, 2); assert.match(first.data.blocks.p1.text, /\$x\$/);
  const callsBeforeEdit=calls.length;assert.equal((await putEdit('p1','人工修订译文')).status,200);assert.deepEqual((await getEdits()).data,{p1:'人工修订译文'});assert.equal(calls.length,callsBeforeEdit);
  const count = calls.length; assert.deepEqual(await post(), first); assert.deepEqual((await get()).data, first.data); assert.equal(calls.length, count);
  assert.equal((await putEdit('__proto__','bad')).status,400);assert.equal((await putEdit('p1',23)).status,400);assert.equal((await putEdit('authors','不能编辑')).status,404);
  assert.equal((await putEdit('p1','')).status,200);assert.deepEqual((await getEdits()).data,{p1:''});assert.equal((await putEdit('p1',null)).status,200);assert.deepEqual((await getEdits()).data,{});
  assert.equal((await request('POST', route, {blockId:'p1',provider:'libretranslate',force:'yes'})).status, 400);
  assert.equal((await request('POST', route, {blockId:'p1',provider:'libretranslate',force:true})).status, 200);
  assert.ok(calls.length > count);
  await putEdit('p1','保留人工译文');
  assert.deepEqual((await request('GET', editRoute.replace('provider=libretranslate','provider=model'))).data,{});
  await request('POST', route, {blockId:'p1',provider:'libretranslate',force:true});
  assert.deepEqual((await getEdits()).data,{p1:'保留人工译文'});
  mode = 'failure';
  assert.equal((await request('POST', route, {blockId:'p1',provider:'libretranslate',force:true})).status, 502);
  assert.deepEqual((await get()).data, first.data);
  mode = 'ok';
  assert.equal(calls[0].payload.api_key, 'fake-libre-key');
  assert.ok(!(await readFile(path.join(temp, `${id}.mineru.libretranslate.translations.json`), 'utf8')).includes('fake-libre-key'));
  await request('PUT', '/api/settings', { libreTranslateUrl: 'http://127.0.0.1:5001' });
  assert.deepEqual((await get()).data, { blocks: {} });
  await request('PUT', '/api/settings', { libreTranslateUrl: 'http://127.0.0.1:5000' });
  assert.deepEqual((await get()).data, first.data);
  assert.deepEqual((await get('model')).data, { blocks: {} }); assert.equal((await post('p1', 'model')).status, 200);
  await request('PUT', '/api/settings', { model: 'new-mock' }); assert.deepEqual((await get('model')).data, { blocks: {} });
  await request('PUT', `/api/documents/${id}/texts?source=mineru`, { blockId: 'p1', text: 'Revised $z$' });
  assert.deepEqual((await get()).data, { blocks: {} });
  assert.deepEqual((await getEdits()).data,{});
  const revision = await post(); assert.equal(revision.status, 200); assert.equal(revision.data.blocks.p1.text, '译Revised $z$'); assert.ok(!revision.data.blocks.p1.runs);
  mode = 'wait'; let signal = new Promise(resolve => { started = resolve; });
  const pending = post('title'); await signal;
  const duplicate = post('title');
  // Let both requests reach the route before releasing the shared provider promise.
  await request('GET', '/api/health');
  const beforeRelease = calls.length; mode = 'ok'; release();
  assert.deepEqual(await duplicate, await pending); assert.equal(calls.length, beforeRelease);
  mode = 'bad'; assert.equal((await post('foot')).status, 502);
  mode = 'failure'; const failed = await post('foot'); assert.equal(failed.status, 502); assert.ok(!JSON.stringify(failed).includes('fake-secret'));
  mode = 'wait'; signal = new Promise(resolve => { started = resolve; });
  const stale = post('foot'); await signal;
  paper.results[1].find(b => b.id === 'foot').text = 'Changed footnote';
  await writeFile(path.join(temp, `${id}.mineru.json`), JSON.stringify(paper));
  mode = 'ok'; release(); assert.equal((await stale).status, 409);
  mode = 'wait'; signal = new Promise(resolve => { started = resolve; });
  const deleted = post('foot'); await signal;
  assert.equal((await request('DELETE', `/api/documents/${id}`)).status, 204);
  mode = 'ok'; release(); assert.equal((await deleted).status, 404);
  assert.ok((await readdir(temp)).some(name => name.endsWith('.translations.json')));
  assert.equal((await get()).status, 404);
  assert.equal((await request('POST', `/api/trash/documents/${id}/restore`, {})).status, 200);
  assert.ok(Object.keys((await get()).data.blocks).length > 0);
  console.log('document-translation: all mock engine and API checks passed');
} finally {
  globalThis.fetch = originalFetch;
  if (server) await new Promise(resolve => server.close(resolve));
  if (oldData === undefined) delete process.env.FOLIO_DATA_DIR; else process.env.FOLIO_DATA_DIR = oldData;
  if (oldPort === undefined) delete process.env.FOLIO_PORT; else process.env.FOLIO_PORT = oldPort;
  await rm(temp, { recursive: true, force: true });
}
