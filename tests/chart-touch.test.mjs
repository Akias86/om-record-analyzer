import test from 'node:test';
import assert from 'node:assert/strict';
import {act, createElement as h} from 'react';
import {createDom} from './helpers/dom.mjs';
import {importTs} from './helpers/import-ts.mjs';

const {pinchDomain} = await importTs(new URL('../src/components/pareto/ZoomHandler.tsx', import.meta.url));
const {default: ParetoChart} = await importTs(new URL('../src/components/ParetoChart.tsx', import.meta.url));

// --- pure pinch math ---

test('pinchDomain scales spans around the center', () => {
  const base = {x: [0, 100], y: [0, 200]};
  assert.deepEqual(pinchDomain(base, {x: 50, y: 100}, 0.5, null), {x: [25, 75], y: [50, 150]});
});

test('pinchDomain keeps an off-center anchor fixed', () => {
  const base = {x: [0, 100], y: [0, 100]};
  assert.deepEqual(pinchDomain(base, {x: 20, y: 80}, 0.5, null), {x: [10, 60], y: [40, 90]});
});

test('pinchDomain zooms out and clamps to the full bounds', () => {
  const base = {x: [40, 60], y: [80, 120]};
  const bounds = {x: [0, 100], y: [0, 200]};
  assert.deepEqual(pinchDomain(base, {x: 50, y: 100}, 10, bounds), bounds);
});

test('pinchDomain rejects invalid factors and degenerate clamps', () => {
  const base = {x: [0, 10], y: [0, 10]};
  assert.equal(pinchDomain(base, {x: 5, y: 5}, 0, null), null);
  assert.equal(pinchDomain(base, {x: 5, y: 5}, -1, null), null);
  assert.equal(pinchDomain(base, {x: 5, y: 5}, NaN, null), null);
  // An anchor far outside the base collapses onto a bound edge after clamping.
  assert.equal(pinchDomain(base, {x: 20, y: 5}, 0.5, {x: [0, 10], y: [0, 10]}), null);
});

// --- component-level gestures ---

const score = {overlap: false, trackless: false, looping: true, cost: 40, cycles: 77, area: 9, instructions: 13, height: 3, width: 3, boundingHex: 3, rate: 13, areaINF: null, heightINF: null, widthINF: null, boundingHexINF: null};
const rec = (id, cost, cycles) => ({id, puzzle: {id: 'P007', type: 'NORMAL'}, score: {...score, cost, cycles}, smartFormattedScore: `${cost}g/${cycles}c`, smartFormattedCategories: null, gif: null, solution: null});
const sharedWith = records => ({
  records, recordsReady: true, loading: false, error: null, puzzleType: 'NORMAL', metrics: [],
  puzzleUserRecords: [], userFrontierByManifold: new Map(),
});
const records = () => [rec('a', 40, 77), rec('b', 100, 200), rec('c', 60, 120)];

// ResponsiveContainer measures 0×0 under happy-dom; feed it a fixed plot size.
class FixedSizeObserver {
  constructor(cb) { this.cb = cb; }
  observe(target) { this.cb([{target, contentRect: {width: 800, height: 600, top: 0, left: 0}}], this); }
  unobserve() {}
  disconnect() {}
}

async function setup(t, narrow = false) {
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
  t.mock.method(dom.window.Animation.prototype, 'cancel', () => {});
  dom.window.localStorage.setItem('om-chart:xMetric', 'cost');
  dom.window.localStorage.setItem('om-chart:yMetric', 'cycles');
  if (narrow) {
    dom.window.matchMedia = query => ({
      matches: query.includes('767'), media: query, onchange: null,
      addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
    });
  }
  await dom.render(h(ParetoChart, {puzzleId: 'P007', shared: sharedWith(records()), onPlayRecord() {}, onPlayUserSolution() {}, playbackOpen: false}));
  // happy-dom's getScreenCTM is the identity and SVGPoint lacks matrixTransform:
  // with an identity CTM, client coords equal SVG coords, so return the point.
  const svg = dom.container.querySelector('.recharts-wrapper svg');
  const pointProto = Object.getPrototypeOf(svg.createSVGPoint());
  pointProto.matrixTransform = function () { return this; };
  const rect = dom.container.querySelector('rect[fill="transparent"]');
  assert.ok(rect, 'zoom rect rendered');
  const touch = (type, touches, changedTouches = touches) => act(async () => {
    rect.dispatchEvent(new dom.window.TouchEvent(type, {bubbles: true, cancelable: true, touches, changedTouches}));
  });
  const resetBtn = () => dom.container.querySelector('.pareto-chart-reset-btn');
  // recharts 3 paints ticks into a separate z-index layer, and happy-dom's
  // descendant selectors miss SVG subtrees: walk ancestors instead.
  const xTicks = () => [...dom.container.querySelectorAll('.recharts-cartesian-axis-tick-value')]
    .filter(n => {
      for (let p = n.parentNode; p; p = p.parentNode) {
        if ((p.getAttribute?.('class') ?? '').includes('recharts-xAxis-tick-labels')) return true;
      }
      return false;
    })
    .map(n => n.textContent).join(',');
  return {dom, rect, touch, resetBtn, xTicks};
}

test('one finger box-zooms, pans when zoomed, and double-tap resets', async t => {
  const {rect, touch, resetBtn, xTicks} = await setup(t);
  assert.equal(rect.style.touchAction, 'none', 'plot rect opts out of browser touch gestures');
  assert.equal(resetBtn(), null);

  const a = {identifier: 0, clientX: 200, clientY: 150};
  await touch('touchstart', [a]);
  await touch('touchmove', [{...a, clientX: 500, clientY: 400}]);
  await touch('touchend', [], [{...a, clientX: 500, clientY: 400}]);
  assert.ok(resetBtn(), 'a one-finger drag on the full domain box-zooms');

  const ticksBefore = xTicks();
  const p = {identifier: 1, clientX: 400, clientY: 300};
  await touch('touchstart', [p]);
  await touch('touchmove', [{...p, clientX: 200}]);
  await touch('touchend', [], [{...p, clientX: 200}]);
  assert.ok(resetBtn(), 'panning keeps the zoom');
  assert.notEqual(xTicks(), ticksBefore, 'a one-finger drag while zoomed pans the domain');

  const q = {identifier: 2, clientX: 300, clientY: 250};
  await touch('touchstart', [q]);
  await touch('touchend', [], [q]);
  assert.ok(resetBtn(), 'a single tap does not reset');
  await touch('touchstart', [q]);
  await touch('touchend', [], [q]);
  assert.equal(resetBtn(), null, 'double-tap on the empty plot resets zoom');
});

test('two-finger pinch zooms in and pinching back out resets', async t => {
  const {touch, resetBtn} = await setup(t);
  const a = {identifier: 0, clientX: 350, clientY: 300};
  const b = {identifier: 1, clientX: 450, clientY: 300};
  await touch('touchstart', [a, b]);
  await touch('touchmove', [{...a, clientX: 250}, {...b, clientX: 550}]);
  await touch('touchend', [], [{...a, clientX: 250}, {...b, clientX: 550}]);
  assert.ok(resetBtn(), 'spreading two fingers zooms in');

  const c = {identifier: 2, clientX: 200, clientY: 300};
  const d = {identifier: 3, clientX: 600, clientY: 300};
  await touch('touchstart', [c, d]);
  await touch('touchmove', [{...c, clientX: 398}, {...d, clientX: 402}]);
  await touch('touchend', [], [{...c, clientX: 398}, {...d, clientX: 402}]);
  assert.equal(resetBtn(), null, 'pinching back beyond the full domain resets');
});

test('a second finger upgrades a live drag to pinch', async t => {
  const {touch, resetBtn} = await setup(t);
  const a = {identifier: 0, clientX: 350, clientY: 300};
  const b = {identifier: 1, clientX: 450, clientY: 300};
  await touch('touchstart', [a]);
  await touch('touchstart', [a, b]);
  await touch('touchmove', [{...a, clientX: 250}, {...b, clientX: 550}]);
  await touch('touchend', [], [{...a, clientX: 250}, {...b, clientX: 550}]);
  assert.ok(resetBtn(), 'the upgraded pinch zooms instead of leaving a stale selection');
});

test('narrow workspaces move the legend below the plot as an HTML row', async t => {
  const {dom} = await setup(t, true);
  assert.ok(dom.container.querySelector('.pareto-chart-legend-row'), 'HTML legend row renders below the plot');
  assert.equal(dom.container.querySelector('.recharts-wrapper rect[rx="6"]'), null, 'the in-plot SVG legend is dropped');
});

test('mouse box zoom still works after the touch refactor', async t => {
  const {dom, rect, resetBtn} = await setup(t);
  await act(async () => rect.dispatchEvent(new dom.window.MouseEvent('mousedown', {bubbles: true, cancelable: true, button: 0, clientX: 200, clientY: 150})));
  await act(async () => dom.window.dispatchEvent(new dom.window.MouseEvent('mousemove', {clientX: 500, clientY: 400})));
  await act(async () => dom.window.dispatchEvent(new dom.window.MouseEvent('mouseup', {clientX: 500, clientY: 400})));
  assert.ok(resetBtn(), 'left-drag box zoom is unchanged');
});

test('hook order survives loading -> ready -> loading transitions', async t => {
  const dom = createDom(t);
  const shim = (key, value) => {
    const orig = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {configurable: true, writable: true, value});
    t.after(() => { if (orig) Object.defineProperty(globalThis, key, orig); else delete globalThis[key]; });
  };
  shim('localStorage', dom.window.localStorage);
  shim('ResizeObserver', FixedSizeObserver);
  shim('CSS', dom.window.CSS ?? {supports: () => false});
  shim('Node', dom.window.Node);
  dom.window.localStorage.setItem('om-chart:xMetric', 'cost');
  dom.window.localStorage.setItem('om-chart:yMetric', 'cycles');
  const props = shared => ({puzzleId: 'P007', shared, onPlayRecord() {}, onPlayUserSolution() {}, playbackOpen: false});
  await dom.render(h(ParetoChart, props({...sharedWith([]), loading: true, recordsReady: false})));
  assert.ok(dom.container.querySelector('.pareto-chart-state-wrap'), 'loading spinner first');
  await dom.render(h(ParetoChart, props(sharedWith(records()))));
  assert.ok(dom.container.querySelector('rect[fill="transparent"]'), 'plot renders once ready');
  await dom.render(h(ParetoChart, props({...sharedWith([]), loading: true, recordsReady: false})));
  assert.ok(dom.container.querySelector('.pareto-chart-state-wrap'), 'back to spinner without hook crash');
});
