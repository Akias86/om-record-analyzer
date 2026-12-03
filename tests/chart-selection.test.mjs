import test from 'node:test';
import assert from 'node:assert/strict';
import {act, createElement as h} from 'react';
import {createDom} from './helpers/dom.mjs';
import {importTs} from './helpers/import-ts.mjs';

const {default: ParetoChart} = await importTs(new URL('../src/components/ParetoChart.tsx', import.meta.url));

const score = {overlap: false, trackless: false, looping: true, cost: 40, cycles: 77, area: 9, instructions: 13, height: 3, width: 3, boundingHex: 3, rate: 13, areaINF: null, heightINF: null, widthINF: null, boundingHexINF: null};
const rec = (id, cost, cycles) => ({id, puzzle: {id: 'P007', type: 'NORMAL'}, score: {...score, cost, cycles}, smartFormattedScore: `${cost}g/${cycles}c`, smartFormattedCategories: null, gif: null, solution: null});
const sharedWith = records => ({
  records, recordsReady: true, loading: false, error: null, puzzleType: 'NORMAL', metrics: [],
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

test('point selection resets when the puzzle changes or the selected coordinate disappears', async t => {
  const dom = createDom(t);
  const shim = (key, value) => {
    const orig = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {configurable: true, value});
    t.after(() => { if (orig) Object.defineProperty(globalThis, key, orig); else delete globalThis[key]; });
  };
  shim('localStorage', dom.window.localStorage);
  shim('ResizeObserver', FixedSizeObserver);
  shim('CSS', dom.window.CSS ?? {supports: () => false});
  shim('Node', dom.window.Node);
  // happy-dom's Animation.cancel throws on detached Astryx segmented-control tracks.
  t.mock.method(dom.window.Animation.prototype, 'cancel', () => {});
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

  // A vanished coordinate must clear the selection, not just hide the modal:
  // when the point returns the modal must not reopen on its own.
  await dom.render(chart('P008', [rec('d', 60, 40)]));
  await clickFirstPoint();
  assert.match(dialogText(), /1 record at/);
  await dom.render(chart('P008', []));
  assert.equal(modal(), null);
  await dom.render(chart('P008', [rec('d', 60, 40)]));
  assert.equal(modal(), null, 'a stale selection must not resurrect the modal');
});
