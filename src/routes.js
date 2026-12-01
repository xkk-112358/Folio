const tabs = new Set(['library', 'matrix', 'notes', 'chat', 'parser']);
const positive = (value, fallback) => /^\d+$/.test(String(value)) && Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : fallback;

export function parseRoute(hash = '') {
  const [path, query = ''] = hash.replace(/^#\/?/, '').split('?');
  const params = new URLSearchParams(query);
  const base = {tab: 'library', selected: null, demo: params.get('demo') === '1', view: 'original', page: 1, columns: 1, scrollMode: 'shared', activePane: 0, panePages: [1, 2]};
  if (tabs.has(path)) return {...base, tab: path};
  const match = /^reader\/([^/]+)$/.exec(path);
  if (!match) return base;
  let id;
  try { id = decodeURIComponent(match[1]); } catch { return base; }
  if (!id.trim() || /[\u0000-\u001f\u007f]/.test(id)) return base;
  const columns = params.get('columns') === '2' ? 2 : 1;
  const scrollMode = params.get('mode') === 'independent' ? 'independent' : 'shared';
  const activePane = columns === 2 && scrollMode === 'independent' && params.get('active') === '1' ? 1 : 0;
  const page = positive(params.get('page'), 1);
  const panePages = [positive(params.get('left'), activePane === 0 ? page : 1), positive(params.get('right'), activePane === 1 ? page : 2)];
  return {...base, tab: 'reader', selected: id, view: ['text','translation','graph'].includes(params.get('view')) ? params.get('view') : 'original', columns, scrollMode, activePane, panePages, page: panePages[activePane]};
}

export function formatRoute(route) {
  const params = new URLSearchParams();
  const reader = route.tab === 'reader' && route.selected;
  if (reader) {
    params.set('view', route.view);
    params.set('page', route.page);
    params.set('columns', route.columns);
    params.set('mode', route.scrollMode);
    params.set('left', route.panePages[0]);
    params.set('right', route.panePages[1]);
    params.set('active', route.activePane);
  }
  if (route.demo) params.set('demo', '1');
  const path = reader ? `reader/${encodeURIComponent(route.selected)}` : tabs.has(route.tab) ? route.tab : 'library';
  return `#/${path}${params.size ? '?' + params : ''}`;
}

export function routeHistoryMethod(previous, next) {
  return previous.tab !== next.tab || previous.selected !== next.selected || previous.demo !== next.demo || (next.tab === 'reader' && previous.view !== next.view) ? 'pushState' : 'replaceState';
}

export function clampRoutePages(route, count) {
  const max = Math.max(1, count || 1);
  const panePages = route.panePages.map(page => Math.min(max, Math.max(1, page)));
  return {...route, panePages, page: panePages[route.activePane]};
}
