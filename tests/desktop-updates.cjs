const {test} = require('node:test');
const assert = require('node:assert/strict');
const {newerVersion, checkUpdate} = require('../desktop/updates.cjs');

test('compare numeric release versions instead of strings', () => {
  assert.equal(newerVersion('v0.1.0', '0.1.0'), false);
  assert.equal(newerVersion('v0.0.9', '0.1.0'), false);
  assert.equal(newerVersion('v0.1.1', '0.1.0'), true);
  assert.equal(newerVersion('v0.10.0', '0.9.0'), true);
  assert.equal(newerVersion('v1.0.0', '0.99.99'), true);
  assert.throws(() => newerVersion('v0.2.0-beta.1', '0.1.0'));
  assert.throws(() => newerVersion('invalid', '0.1.0'));
});
test('use a bounded official GitHub request', async () => {
  const result = await checkUpdate('0.1.0', async (url, options) => {
    assert.equal(url, 'https://api.github.com/repos/xkk-112358/Folio/releases/latest');
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    return {ok: true, json: async () => ({tag_name: 'v0.1.1', name:'阅读体验改进', body:'## 更新内容\n- 修复阅读问题'})};
  });
  assert.equal(result.available, true);
  assert.equal(result.title, '阅读体验改进');
  assert.match(result.notes, /修复阅读问题/);
});
test('no release or prerelease does not suggest an update', async () => {
  await assert.rejects(checkUpdate('0.1.0', async () => ({status: 404})), /无法公开访问/);
  await assert.rejects(checkUpdate('0.1.0', async () => ({status: 403, headers: new Headers({'x-ratelimit-remaining':'0'})})), /公开 Release 页面暂时无法读取/);
  assert.equal((await checkUpdate('0.1.0', async () => ({ok: true, json: async () => ({prerelease: true, tag_name: 'v0.2.0-beta'})}))).available, false);
});
test('rate limits fall back to the public release redirect', async () => {
  for (const status of [403, 429]) {
    const calls = [];
    const result = await checkUpdate('0.1.0', async (url, options) => {
      calls.push(url);
      if (calls.length === 1) return {status, headers: new Headers({'x-ratelimit-remaining':'0'})};
      assert.equal(options.method, 'HEAD');
      assert.equal(options.redirect, 'manual');
      return {status: 302, headers: new Headers({location: '/xkk-112358/Folio/releases/tag/v0.1.1'})};
    });
    assert.equal(calls[1], 'https://github.com/xkk-112358/Folio/releases/latest');
    assert.equal(result.latest, 'v0.1.1');
    assert.equal(result.available, true);
  }
});
test('fallback rejects foreign redirects and invalid versions', async () => {
  for (const location of ['https://example.com/releases/tag/v9.0.0', '/another/repo/releases/tag/v9.0.0', '/xkk-112358/Folio/releases/tag/v0.2.0-beta']) {
    let count = 0;
    await assert.rejects(checkUpdate('0.1.0', async () => ++count === 1 ? {status: 429} : {status: 302, headers: new Headers({location})}));
  }
});
test('network and invalid responses fail safely', async () => {
  await assert.rejects(checkUpdate('0.1.0', async () => ({status: 403, ok: false})), /403/);
  await assert.rejects(checkUpdate('0.1.0', async () => {throw Error('offline')}), /offline/);
  await assert.rejects(checkUpdate('0.1.0', async () => ({ok: true, json: async () => ({})})), /版本信息无效/);
});
