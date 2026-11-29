import test from 'node:test';
import assert from 'node:assert/strict';
import {parseRoute, formatRoute, routeHistoryMethod, clampRoutePages} from './routes.js';

test('translation view survives reload with its layout', () => {
  const route = parseRoute('#/reader/paper?view=translation&columns=2&mode=independent&left=2&right=4&active=1');
  assert.equal(route.view, 'translation');
  assert.deepEqual(parseRoute(formatRoute(route)), route);
});

test('graph reader view survives route reload', () => {
  const route = parseRoute('#/reader/paper?view=graph&columns=2&mode=independent&left=2&right=4&active=1');
  assert.equal(route.view, 'graph');
  assert.deepEqual(parseRoute(formatRoute(route)), route);
});

test('workspace routes persist independently, including the demo workspace', () => {
  for (const tab of ['library','matrix','notes','chat']) {
    const route = parseRoute(`#/${tab}?demo=1`);
    assert.equal(route.tab, tab);
    assert.equal(route.demo, true);
    assert.equal(formatRoute(route), `#/${tab}?demo=1`);
  }
});

test('reader reload round-trips document, view and independent pane state', () => {
  const route = parseRoute('#/reader/paper%20%E4%B8%80?view=text&page=12&columns=2&mode=independent&left=4&right=12&active=1&demo=1');
  assert.equal(route.selected, 'paper 一');
  assert.equal(route.view, 'text');
  assert.equal(route.page, 12);
  assert.deepEqual(route.panePages, [4,12]);
  assert.deepEqual(parseRoute(formatRoute(route)), route);
});

test('malformed paths and untrusted query values fall back safely', () => {
  for (const hash of ['', '#/', '#/unknown', '#/reader/', '#/reader/%ZZ', '#/reader/%00']) {
    assert.equal(parseRoute(hash).tab, 'library');
  }
  const route = parseRoute('#/reader/id?view=bad&page=-3&columns=8&mode=bad&left=1.5&right=Infinity&active=1&demo=true');
  assert.equal(route.view, 'original');
  assert.equal(route.page, 1);
  assert.equal(route.columns, 1);
  assert.equal(route.scrollMode, 'shared');
  assert.equal(route.activePane, 0);
  assert.equal(route.demo, false);
  assert.deepEqual(route.panePages, [1,2]);
  assert.equal(parseRoute('#/reader/id?page=9007199254740992').page, 1);
});

test('active pane is authoritative and page is a fallback for missing pane positions', () => {
  const route = parseRoute('#/reader/id?page=7&columns=2&mode=independent&active=1');
  assert.deepEqual(route.panePages, [1,7]);
  assert.equal(route.page, 7);
  assert.equal(parseRoute('#/reader/id?page=7&left=3').page, 3);
});

test('page bounds are applied after document metadata arrives', () => {
  const route = parseRoute('#/reader/id?page=90&columns=2&mode=independent&left=60&right=90&active=1');
  assert.deepEqual(route.panePages, [60,90]);
  const bounded = clampRoutePages(route, 8);
  assert.deepEqual(bounded.panePages, [8,8]);
  assert.equal(bounded.page, 8);
  assert.deepEqual(clampRoutePages(route, 0).panePages, [1,1]);
});

test('major navigation pushes history while scroll and pane state replace it', () => {
  const route = parseRoute('#/reader/id');
  for (const change of [{page: 4,panePages:[4,5]}, {columns:2}, {scrollMode:'independent'}, {activePane:1}]) {
    assert.equal(routeHistoryMethod(route, {...route,...change}), 'replaceState');
  }
  for (const change of [{tab:'notes'}, {selected:'another'}, {view:'text'}, {demo:true}]) {
    assert.equal(routeHistoryMethod(route, {...route,...change}), 'pushState');
  }
  assert.equal(routeHistoryMethod(route,route), 'replaceState');
});
