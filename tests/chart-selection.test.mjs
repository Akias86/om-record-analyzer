import test from 'node:test';
import assert from 'node:assert/strict';
import {act, createElement as h} from 'react';
import {createDom} from './helpers/dom.mjs';
import {importTs} from './helpers/import-ts.mjs';

const {default: ParetoChart} = await importTs(new URL('../src/components/ParetoChart.tsx', import.meta.url));
const {USER_GREEN, USER_RED} = await importTs(new URL('../src/components/pareto/constants.ts', import.meta.url));

const score = {overlap: false, trackless: false, looping: true, cost: 40, cycles: 77, area: 9, instructions: 13, height: 3, width: 3, boundingHex: 3, rate: 13, areaINF: null, heightINF: null, widthINF: null, boundingHexINF: null};
const rec = (id, cost, cycles) => ({id, puzzle: {id: 'P007', type: 'NORMAL'}, score: {...score, cost, cycles}, smartFormattedScore: `${cost}g/${cycles}c`, smartFormattedCategories: null, gif: null, solution: null});
const sharedWith = records => ({
  records, recordsReady: true, loading: false, error: null, puzzleType: 'NORMAL',
  puzzleUserRecords: [], userFrontierByManifold: new Map(),
});
const chart = (puzzleId, records) => h(ParetoChart, {puzzleId, shared: sharedWith(records), onPlayRecord() {}, onPlayUserSolution() {}, playbackOpen: false});

// ResponsiveContainer measures 0×0 under happy-dom; feed it a fixed plot size.
class FixedSizeObserver {
  constructor(cb) { this.cb = cb; }
  observe(target) { this.cb([{target, contentRect: {width: 800, height: 600, top: 0, left: 0}}], this); }
  unobserve() {}
  disconnect() {}
}

function chartDom(t) {
  const dom = createDom(t);
  const shim = (key, value) => {
    const orig = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {configurable: true, value});
    t.after(() => { if (orig) Object.defineProperty(globalThis, key, orig); else delete globalThis[key]; });
  };
  shim('localStorage', dom.window.localStorage);
  shim('ResizeObserver', FixedSizeObserver);
  shim('CSS', dom.window.CSS ?? {supports: () => false});
  // happy-dom's Animation.cancel throws on detached Astryx segmented-control tracks.
  t.mock.method(dom.window.Animation.prototype, 'cancel', () => {});
  return dom;
}

test('point selection resets when the puzzle changes or the selected coordinate disappears', async t => {
  const dom = chartDom(t);
  dom.window.localStorage.setItem('om-chart:xMetric', 'cost');
  dom.window.localStorage.setItem('om-chart:yMetric', 'cycles');
  const modal = () => dom.window.document.querySelector('.point-records-list');
  const dialogText = () => dom.window.document.body.textContent;
  const clickFirstPoint = async () => {
    const circle = dom.container.querySelector('.recharts-scatter circle');
    await act(async () => circle.dispatchEvent(new dom.window.MouseEvent('click', {bubbles: true})));
  };

  await dom.render(chart('P007', [rec('a', 40, 77), rec('b', 40, 77), rec('c', 50, 54)]));
  await clickFirstPoint();
  assert.ok(modal(), 'clicking a shared coordinate opens the records modal');
  assert.match(dialogText(), /2 records at/);

  // Same coordinate on another puzzle must not inherit the open selection.
  await dom.render(chart('P008', [rec('d', 40, 77)]));
  assert.equal(modal(), null, 'puzzle change closes the modal');
  assert.equal(dom.container.querySelector('.pareto-chart-record-count').textContent, '1 record');

  // A vanished coordinate must clear the selection, not just hide the modal:
  // when the point returns the modal must not reopen on its own.
  await dom.render(chart('P008', [rec('d', 60, 40)]));
  await clickFirstPoint();
  assert.match(dialogText(), /1 record at/);
  await dom.render(chart('P008', []));
  assert.equal(modal(), null);
  assert.match(dom.container.textContent, /No records yet/);
  await dom.render(chart('P008', [rec('d', 60, 40)]));
  assert.equal(modal(), null, 'a stale selection must not resurrect the modal');
});

test('OLLB uses the same local frontier markers in the plot and solution list, independent of filters', async t => {
  const {container, render, window} = chartDom(t);
  const shared = sharedWith([]);
  shared.puzzleUserRecords = [true, false].map((trackless, i) => ({
    id: String(i), solutionName: 'Local ' + i, score: {...score, cost: 40 + i, looping: null, trackless},
    fullScore: (40 + i) + 'g/77c/9a/13i' + (trackless ? '/T' : ''),
  }));
  shared.userFrontierByManifold.set('VICTORY_AREA', new Set(['0']));
  const play = t.mock.fn();
  await render(h(ParetoChart, {ollb: true, shared, puzzleId: 'P007', onPlayUserSolution: play}));
  const fills = selector => [...container.querySelectorAll(selector)].map(node => node.getAttribute('fill'));
  const cards = () => fills('.pareto-chart-user-diamond path');
  const plot = () => fills('.recharts-scatter path');
  assert.deepEqual(cards(), [USER_GREEN, USER_RED]);
  assert.deepEqual(plot().sort(), [USER_GREEN, USER_RED].sort());
  assert.match(container.textContent, /Yours \(frontier\)/);
  assert.equal(container.querySelector('.pareto-chart-user-chip'), null);
  await act(async () => container.querySelectorAll('.pareto-chart-filter-options button')[1].click());
  assert.deepEqual(cards(), [USER_GREEN, USER_RED]);
  assert.deepEqual(plot(), [USER_GREEN]);
  assert.match(container.textContent, /Your solutions · 1 \/ 2/);
  await act(async () => container.querySelector('.recharts-scatter path').dispatchEvent(new window.MouseEvent('click', {bubbles: true})));
  await act(async () => container.querySelectorAll('.pareto-chart-user-name')[1].click());
  assert.deepEqual(play.mock.calls.map(call => call.arguments[0]), shared.puzzleUserRecords);
});

test('OLLB plots its full frontier, replays shared points, and keeps settings isolated', async t => {
  const dom = chartDom(t);
  const {container, window} = dom;
  const storage = window.localStorage;
  const original = {
    xMetric: 'rate', yMetric: 'height', manifold: 'INFINITY_AREA',
    boolFilters: '{"looping":"true"}', controlsCollapsed: 'true',
  };
  for (const [key, value] of Object.entries(original)) storage.setItem('om-chart:' + key, value);
  const shared = sharedWith([false, true].map((trackless, index) => ({
    ...rec(String(index + 1), 40, 77),
    score: {...score, looping: null, trackless, area: 9 + index},
    solution: '/api/ollb/records/' + (index + 1) + '/file',
  })));
  let played;
  const render = playbackOpen => dom.render(h(ParetoChart, {
    ollb: true, puzzleId: 'P007', shared, playbackOpen, onPlayRecord: record => { played = record; },
  }));
  await render(false);
  const axes = [...container.querySelectorAll('select')];
  assert.deepEqual(axes.map(el => el.value), ['cost', 'cycles']);
  assert.deepEqual([...axes[0].options].map(el => el.value), ['cost', 'cycles', 'area', 'instructions', 'sum']);
  assert.doesNotMatch(container.textContent, /manifold|looping|overlap/i);
  assert.match(container.textContent, /Trackless/);
  assert.match(container.textContent, /2 records/);
  assert.ok(container.querySelector('#pareto-plot-clip'));
  assert.match(container.textContent, /2D boundary · 1 point/);
  const [normal, trackless] = container.querySelectorAll('.recharts-scatter circle');
  assert.equal(normal.getAttribute('fill'), 'var(--color-accent)');
  assert.equal(normal.getAttribute('stroke'), 'var(--card-bg)');
  assert.equal(trackless.getAttribute('fill'), 'var(--ollb-trackless)');
  const legend = container.querySelector('.recharts-wrapper rect[rx="6"]').parentElement.querySelectorAll('circle');
  assert.deepEqual([...legend].map(el => el.getAttribute('fill')),
    [trackless.getAttribute('fill'), normal.getAttribute('fill')]);
  const modal = () => window.document.querySelector('.point-records-list');
  await act(async () => container.querySelector('.recharts-scatter circle').dispatchEvent(new window.MouseEvent('click', {bubbles: true})));
  await act(async () => modal().querySelectorAll('button')[1].click());
  assert.equal(played, shared.records[1]);
  await render(true);
  assert.equal(modal(), null);
  await render(false);
  assert.ok(modal(), 'the record picker returns after playback');
  await dom.render(null);
  await render(false);
  await act(async () => container.querySelectorAll('.pareto-chart-filter-options button')[1].click());
  assert.equal(container.querySelector('.pareto-chart-record-count').textContent, '1 record');
  await act(async () => {
    const x = container.querySelector('select');
    x.value = 'sum';
    x.dispatchEvent(new window.Event('change', {bubbles: true}));
  });
  await dom.render(null);
  await render(false);
  assert.equal(container.querySelector('select').value, 'sum');
  assert.equal(storage.getItem('ollb-chart:xMetric'), 'sum');
  assert.equal(JSON.parse(storage.getItem('ollb-chart:boolFilters')).trackless, 'true');
  assert.equal(storage.getItem('ollb-chart:controlsCollapsed'), 'false');
  for (const [key, value] of Object.entries(original)) assert.equal(storage.getItem('om-chart:' + key), value);
});
