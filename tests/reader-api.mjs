import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';

const root = new URL('../', import.meta.url);
const id = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const image = 'data:image/jpeg;base64,/9j/2Q==';
const listen = async server => { server.listen(0, '127.0.0.1'); await once(server, 'listening'); return server.address().port; };

test('reader text persistence and grounded multimodal chat with isolated provider', { timeout: 30000 }, async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'folio-reader-api-'));
  const calls = [];
  const provider = createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    calls.push(JSON.parse(raw));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: 'Mock answer [1]' } }] }));
  });
  const providerPort = await listen(provider);
  let child;
  t.after(async () => {
    if (child && child.exitCode === null) { const exited = once(child, 'exit'); child.kill(); await exited; }
    await new Promise(resolve => provider.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });
  const pages = Array.from({ length: 5 }, (_, i) => ({ number: i + 1, width: 600, height: 800, text: `English research page ${i + 1}. ${'Methods results and conclusions. '.repeat(100)}` }));
  const types = ['title', 'authors', 'heading', 'paragraph', 'caption', 'reference', 'equation', 'figure', 'footnote'];
  const blocks = types.map(type => ({ id: type, type, page: 1, text: `Original ${type}` }));
  const state = { documents: [{ id, title: 'English paper', type: 'pdf', pages, ocrEngine: 'mineru', ocrStatus: 'complete' }, { id: other, title: 'Scanned paper', type: 'pdf', pages: [{ number: 1, text: '' }] }], notes: [], matrix: {}, matrixFields: [] };
  await writeFile(path.join(dir, 'library.json'), JSON.stringify(state));
  await writeFile(path.join(dir, `${id}.mineru.json`), JSON.stringify({ source: 'mineru', complete: true, pages, results: Object.fromEntries(pages.map(p => [p.number, p.number === 1 ? blocks : []])) }));
  await writeFile(path.join(dir, 'settings.json'), JSON.stringify({ baseUrl: `http://127.0.0.1:${providerPort}`, model: 'mock', apiKey: 'test-only', visionEnabled: false }));
  const reserve = createServer();
  const port = await listen(reserve); await new Promise(resolve => reserve.close(resolve));
  const start = async () => {
    child = spawn(process.execPath, ['server.mjs'], { cwd: root, env: { ...process.env, FOLIO_DATA_DIR: dir, FOLIO_PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
    await new Promise((resolve, reject) => {
      child.stdout.on('data', data => { if (data.toString().includes('Literature server ready')) resolve(); });
      child.once('error', reject); child.once('exit', code => reject(new Error(`Server exited ${code}`)));
    });
  };
  await start();
  const request = async (route, method = 'GET', data) => {
    const response = await fetch(`http://127.0.0.1:${port}/api${route}`, { method, headers: { 'Content-Type': 'application/json' }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
    return { status: response.status, data: response.status === 204 ? null : await response.json() };
  };
  const texts = `/documents/${id}/texts`;
  await t.test('all editable types persist exactly, restore with null and survive restart', async () => {
    assert.deepEqual((await request(texts)).data, {});
    for (const blockId of types.slice(0, 6)) {
      const result = await request(texts, 'PUT', { blockId, text: '  edited\n text  ' });
      assert.equal(result.status, 200); assert.equal(result.data[blockId], '  edited\n text  ');
    }
    assert.equal((await request(texts, 'PUT', { blockId: 'paragraph', text: '' })).data.paragraph, '');
    assert.equal((await request(texts, 'PUT', { blockId: 'title', text: null })).data.title, undefined);
    const exited = once(child, 'exit'); child.kill(); await exited; await start();
    assert.equal((await request(texts)).data.paragraph, '');
    assert.equal((await request(texts)).data.authors, '  edited\n text  ');
    assert.equal(JSON.parse(await readFile(path.join(dir, `${id}.mineru.json`))).results[1][0].text, 'Original title');
  });
  await t.test('text validation and source isolation', async () => {
    for (const blockId of ['equation', 'figure', 'footnote', 'missing', '__proto__', 'constructor', 'prototype']) assert.equal((await request(texts, 'PUT', { blockId, text: 'x' })).status, 400);
    for (const text of [42, {}, 'x'.repeat(20001)]) assert.equal((await request(texts, 'PUT', { blockId: 'paragraph', text })).status, 400);
    assert.equal((await request(texts, 'PUT', { blockId: 'paragraph' })).status, 400);
    assert.equal((await request(texts + '?source=obsolete')).status, 409);
    assert.deepEqual((await request(texts + '?source=local')).data, {});
    assert.equal((await request(texts, 'PUT', { blockId: 'paragraph', text: 'x'.repeat(20000) })).status, 200);
  });
  const chat = data => request('/ai/chat', 'POST', { question: '总结这篇论文', documentIds: [id], ...data });
  await t.test('legacy requests sample English evidence and report only sent text', async () => {
    const result = await chat({}); assert.equal(result.status, 200);
    assert.deepEqual(result.data.sources.map(s => s.page), [1, 3, 5]);
    const sent = calls.at(-1).messages.at(-1).content;
    assert.equal(typeof sent, 'string');
    for (const source of result.data.sources) { assert.ok(sent.includes(source.text)); assert.ok(source.text.length <= 1400); }
  });
  await t.test('contexts work without retrieval; images and history retain ordering', async () => {
    const history = [{ role: 'user', content: 'Earlier question' }, { role: 'assistant', content: 'Earlier answer' }];
    const result = await chat({ documentIds: [other], history, contexts: [{ documentId: other, page: 1, blockId: 'figure-1', kind: 'image', text: '', image }] });
    assert.equal(result.status, 200); assert.equal(result.data.sources.length, 1);
    assert.equal(result.data.sources[0].image, undefined);
    const messages = calls.at(-1).messages;
    assert.deepEqual(messages.slice(1, 3), history);
    assert.match(messages[0].content, /不得编造/);
    assert.equal(messages.at(-1).content.filter(p => p.type === 'image_url').length, 1);
    assert.equal(messages.at(-1).content.at(-1).image_url.url, image);
    const text = 'Exact edited formula x^2';
    const textResult = await chat({ documentIds: [other], contexts: [{ documentId: other, page: 1, kind: 'formula', text }] });
    assert.equal(textResult.data.sources[0].text, text);
    assert.equal(typeof calls.at(-1).messages.at(-1).content, 'string');
  });
  await t.test('invalid contexts/history and oversized bodies never reach provider', async () => {
    const context = { documentId: id, page: 1, kind: 'text', text: 'Evidence' };
    const invalid = [
      { contexts: null }, { contexts: Array(5).fill(context) },
      ...[{ documentId: other }, { page: 99 }, { kind: 'system' }, { text: 42 }, { text: 'x'.repeat(20001) }, { blockId: '__proto__' }, { image: 'https://example.com/a.jpg' }, { image: 'data:image/jpeg;base64,AAAA' }].map(patch => ({ contexts: [{ ...context, ...patch }] })),
      { history: null }, { history: Array(13).fill({ role: 'user', content: 'x' }) },
      { history: [{ role: 'system', content: 'x' }] }, { history: [{ role: 'user', content: [] }] },
      { history: Array(3).fill({ role: 'assistant', content: 'x'.repeat(15000) }) }
    ];
    const before = calls.length;
    for (const data of invalid) assert.equal((await chat(data)).status, 400, JSON.stringify(data).slice(0, 100));
    assert.equal((await chat({ contexts: [{ ...context, image: 'x'.repeat(13 * 1024 * 1024) }] })).status, 413);
    assert.equal(calls.length, before);
    const empty = await chat({ documentIds: [other] }); assert.deepEqual(empty.data.sources, []); assert.equal(calls.length, before);
  });
  await t.test('deletion cleans text overrides for every source', async () => {
    for (const suffix of ['texts', 'vision-test.texts', 'retired-source.texts']) await writeFile(path.join(dir, `${id}.${suffix}.json`), '{}');
    assert.equal((await request(`/documents/${id}`, 'DELETE')).status, 204);
    assert.ok(!(await readdir(dir)).some(name => name.startsWith(id) && name.endsWith('.texts.json')));
    assert.equal((await request(texts)).status, 404);
  });
});
