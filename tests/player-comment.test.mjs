import test from 'node:test';
import assert from 'node:assert/strict';
import {act, createElement as h} from 'react';
import {createDom} from './helpers/dom.mjs';
import {importTs} from './helpers/import-ts.mjs';

const {GifViewer} = await importTs(new URL('../src/components/pareto/GifViewer.tsx', import.meta.url));

const props = extra => ({
  open: true, url: null, title: '40g/77c', solutionUrl: null,
  puzzleId: 'P007', puzzleName: 'Stabilized Water', onClose() {},
  playerUrl: 'http://player.test/', ...extra,
});

function shimStorage(dom, t) {
  const orig = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {configurable: true, writable: true, value: dom.window.localStorage});
  t.after(() => { if (orig) Object.defineProperty(globalThis, 'localStorage', orig); else delete globalThis.localStorage; });
  // Astryx motion's microtask loop never converges under happy-dom.
  const cssOrig = Object.getOwnPropertyDescriptor(globalThis, 'CSS');
  Object.defineProperty(globalThis, 'CSS', {configurable: true, writable: true, value: {supports: () => false}});
  t.after(() => { if (cssOrig) Object.defineProperty(globalThis, 'CSS', cssOrig); else delete globalThis.CSS; });
  t.mock.method(dom.window.Animation.prototype, 'cancel', () => {});
  const roOrig = Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver');
  Object.defineProperty(globalThis, 'ResizeObserver', {configurable: true, writable: true, value: class {
    constructor(cb) { this.cb = cb; }
    observe(target) { this.cb([{target, contentRect: {width: 800, height: 600, top: 0, left: 0}}], this); }
    unobserve() {}
    disconnect() {}
  }});
  t.after(() => { if (roOrig) Object.defineProperty(globalThis, 'ResizeObserver', roOrig); else delete globalThis.ResizeObserver; });
  // Motion's interpolation loop never converges under happy-dom; take the
  // library's own reduced-motion path instead.
  dom.window.matchMedia = query => ({
    matches: query.includes('prefers-reduced-motion'), media: query, onchange: null,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
  });
  const mmOrig = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia');
  Object.defineProperty(globalThis, 'matchMedia', {configurable: true, writable: true, value: dom.window.matchMedia});
  t.after(() => { if (mmOrig) Object.defineProperty(globalThis, 'matchMedia', mmOrig); else delete globalThis.matchMedia; });
}

test('missing and blank comments render no comment row', async t => {
  const dom = createDom(t);
  shimStorage(dom, t);
  for (const comment of [undefined, null, '', '  \n ']) {
    await dom.render(h(GifViewer, props({comment})));
    assert.equal(dom.container.querySelector('.solution-player-comment'), null);
  }
});

test('comment renders collapsed with a one-line preview and expands on click', async t => {
  const dom = createDom(t);
  shimStorage(dom, t);
  await dom.render(h(GifViewer, props({comment: 'First line\nsecond line'})));
  const btn = dom.container.querySelector('.solution-player-comment');
  assert.ok(btn, 'comment row rendered');
  assert.equal(btn.getAttribute('aria-expanded'), 'false');
  assert.ok(dom.container.querySelector('.solution-player-comment-preview'), 'preview while collapsed');
  assert.equal(dom.container.querySelector('.solution-player-comment-full'), null);
  await act(async () => { btn.dispatchEvent(new dom.window.MouseEvent('click', {bubbles: true})); });
  assert.equal(btn.getAttribute('aria-expanded'), 'true');
  const full = dom.container.querySelector('.solution-player-comment-full');
  assert.ok(full, 'full text while expanded');
  assert.equal(full.textContent, 'First line\nsecond line');
  assert.equal(dom.container.querySelector('.solution-player-comment-preview'), null);
  await act(async () => { btn.dispatchEvent(new dom.window.MouseEvent('click', {bubbles: true})); });
  assert.equal(btn.getAttribute('aria-expanded'), 'false', 'clicking again collapses');
});
