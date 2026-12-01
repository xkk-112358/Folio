'use strict';
const releasesUrl = 'https://github.com/xkk-112358/Folio/releases/latest';
const apiUrl = 'https://api.github.com/repos/xkk-112358/Folio/releases/latest';

function versionParts(value) {
  const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:\+[0-9A-Za-z.-]+)?$/.exec(value);
  if (!match) throw new Error('版本号格式无效');
  return match.slice(1, 4).map(BigInt);
}
function newerVersion(latest, current) {
  const remote = versionParts(latest), local = versionParts(current);
  for (let i = 0; i < 3; i++) {
    if (remote[i] !== local[i]) return remote[i] > local[i];
  }
  return false;
}
async function checkUpdate(current, request = fetch) {
  const response = await request(apiUrl, {headers: {Accept: 'application/vnd.github+json', 'User-Agent': 'Folio/' + current}, signal: AbortSignal.timeout(10000), redirect: 'error'});
  if (response.status === 404) throw new Error('无法公开访问 GitHub Release：请确认仓库为公开仓库，且已发布非草稿的正式 Release。私有仓库不能使用匿名更新检查。');
  if (response.status === 403 || response.status === 429) {
    const limited = response.headers?.get('x-ratelimit-remaining') === '0' || response.status === 429;
    if (!limited) throw new Error('GitHub 拒绝了更新请求（HTTP 403），请检查仓库公开访问权限或网络访问策略。');
    const page = await request(releasesUrl, {method: 'HEAD', headers: {'User-Agent': 'Folio/' + current}, signal: AbortSignal.timeout(10000), redirect: 'manual'});
    if (![301, 302, 303, 307, 308].includes(page.status)) throw new Error('GitHub 接口已限流，且公开 Release 页面暂时无法读取，请稍后重试。');
    const location = page.headers.get('location');
    if (!location) throw new Error('GitHub Release 未返回版本跳转');
    const destination = new URL(location, releasesUrl);
    const prefix = '/xkk-112358/Folio/releases/tag/';
    if (destination.origin !== 'https://github.com' || destination.username || destination.password || destination.search || destination.hash || !destination.pathname.startsWith(prefix)) throw new Error('GitHub Release 版本跳转无效');
    const latest = decodeURIComponent(destination.pathname.slice(prefix.length));
    return {available: newerVersion(latest, current), current, latest};
  }
  if (!response.ok) throw new Error('GitHub 暂时不可用（HTTP ' + response.status + '），请稍后重试');
  const release = await response.json();
  if (release.draft || release.prerelease) return {available: false, current, noRelease: true};
  if (typeof release.tag_name !== 'string') throw new Error('GitHub 返回的版本信息无效');
  return {available: newerVersion(release.tag_name, current), current, latest: release.tag_name, title: typeof release.name === 'string' ? release.name.slice(0, 200) : '', notes: typeof release.body === 'string' ? release.body.slice(0, 6000) : ''};
}
module.exports = {checkUpdate, newerVersion, releasesUrl};
