import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import React, {act} from 'react';
import {createDom} from './helpers/dom.mjs';
import {importTs} from './helpers/import-ts.mjs';

function dropFiles(dom, zone, files) {
  const event = new dom.window.Event('drop', {bubbles: true, cancelable: true});
  Object.defineProperty(event, 'dataTransfer', {value: {files}});
  dom.container.querySelectorAll('.tp-drop')[zone].dispatchEvent(event);
}

test('a supplied batch catalog uses only exact IDs and the bundled verifier, without community requests', async t => {
  const {verifyBatch} = await importTs(new URL('../src/lib/verify/batch.ts', import.meta.url));
  const requests = [];
  t.mock.method(globalThis, 'fetch', async url => {
    if (url instanceof URL && url.pathname.endsWith('/libverify.wasm')) return new Response(await readFile(url));
    requests.push(url);
    if (url === '/puzzles/P007.puzzle') return new Response(await readFile(new URL('../public/puzzles/P007.puzzle', import.meta.url)));
    throw new Error(`unexpected request: ${url}`);
  });
  const bytes = await readFile(new URL('./fixtures/verify/looping.solution', import.meta.url));
  const inputs = ['P007', 'P030', 'missing'].map(puzzleId => ({puzzleId, bytes, victoryOnly: true}));
  const verify = catalog => verifyBatch(inputs, undefined, undefined, undefined, catalog);
  const empty = await verify(new Map());
  assert.ok(empty.every(r => r.puzzleId === null));
  assert.deepEqual(requests, []);
  const [valid, alias, missing] = await verify(new Map([
    ['P007', {id: 'P007', type: 'NORMAL'}],
    ['P030', {id: 'P030b', type: 'NORMAL'}],
  ]));
  assert.equal(valid.passed, true, valid.error);
  assert.equal(valid.puzzleType, 'NORMAL');
  assert.equal(valid.score.cycles, 143);
  assert.equal(valid.score.rate, null);
  assert.equal(valid.score.looping, null);
  assert.equal(alias.puzzleId, null);
  assert.equal(missing.puzzleId, null);
  assert.deepEqual(requests, ['/puzzles/P007.puzzle']);
});

test('the Validator has native file-picker buttons and releases its batch guard after a read error', async t => {
  const dom = createDom(t);
  const {default: Validator} = await importTs(new URL('../src/test/TestPage.tsx', import.meta.url));
  const previous = globalThis.fetch;
  globalThis.fetch = async () => Response.json([]);
  t.after(() => { globalThis.fetch = previous; });
  await dom.render(React.createElement(Validator));

  const buttons = [...dom.container.querySelectorAll('.tp-drop button')];
  assert.deepEqual(buttons.map(button => button.textContent.trim()), [
    'Choose folder', 'Choose puzzles', 'Choose solutions',
  ]);
  assert.equal(buttons[0].tabIndex, 0);
  assert.equal(buttons[1].tabIndex, 0);
  assert.ok(buttons[2].disabled || buttons[2].getAttribute('aria-disabled') === 'true');

  const drop = files => dropFiles(dom, 0, files);
  let failRead, overlappingReads = 0;
  const first = {
    name: 'first.solution',
    arrayBuffer: () => new Promise((_, reject) => { failRead = reject; }),
  };
  const second = {
    name: 'second.solution',
    arrayBuffer: async () => { overlappingReads++; return new ArrayBuffer(0); },
  };
  await act(async () => drop([first]));
  assert.ok(failRead);
  await act(async () => drop([second]));
  assert.equal(overlappingReads, 0);
  await act(async () => failRead(new Error('file was removed')));
  assert.match(dom.container.querySelector('[role=alert]').textContent, /Could not finish verification/);
  await act(async () => drop([second]));
  assert.equal(overlappingReads, 1);
  assert.equal(dom.container.querySelector('[role=alert]'), null);
});

test('validator details use the original row index and reset only for the selected batch', async t => {
  const dom = createDom(t);
  const css = Object.getOwnPropertyDescriptor(globalThis, 'CSS');
  Object.defineProperty(globalThis, 'CSS', {value: dom.window.CSS, configurable: true});
  t.after(() => { if (css) Object.defineProperty(globalThis, 'CSS', css); else delete globalThis.CSS; });
  const {default: Validator} = await importTs(new URL('../src/test/TestPage.tsx', import.meta.url));
  const puzzle = await readFile(new URL('../public/puzzles/P007.puzzle', import.meta.url));
  const bytes = await readFile(new URL('./fixtures/verify/looping.solution', import.meta.url));
  t.mock.method(globalThis, 'fetch', async url => {
    if (url instanceof URL && url.pathname.endsWith('/libverify.wasm')) return new Response(await readFile(url));
    if (url === '/api/om/puzzles') return Response.json([]);
    if (url === '/puzzles/P007.puzzle') return new Response(puzzle);
    throw new Error(`unexpected request: ${url}`);
  });
  const {loadVerifier} = await importTs(new URL('../src/lib/verify/verifier.ts', import.meta.url));
  await loadVerifier();
  await dom.render(React.createElement(Validator));
  const drop = (zone, ...files) => act(async () => dropFiles(dom, zone, files));
  const skipped = new File(['P001'], 'unknown.solution');
  const solution = new File([bytes], 'valid.solution');
  await drop(1, new File([puzzle], 'P007.puzzle'));
  await drop(2, skipped, solution);
  assert.deepEqual([...dom.container.querySelectorAll('.tp-stat-num')].map(el => el.textContent), ['2', '1', '0']);
  const rows = dom.container.querySelectorAll('.tp-row');
  assert.equal(rows.length, 1);
  await act(async () => rows[0].click());
  const detail = () => dom.window.document.querySelector('.tp-detail-body');
  assert.match(detail().textContent, /P007/);
  await drop(0, solution);
  assert.equal(dom.container.querySelectorAll('.tp-row').length, 2);
  assert.match(detail().textContent, /P007/);
  const empty = new File([new Uint8Array([7, 0, 0, 0, 4]), 'P007', new Uint8Array(9)], 'empty.solution');
  await drop(2, skipped, empty);
  assert.equal(detail(), null);
  const failed = dom.container.querySelectorAll('.tp-row')[1];
  assert.match(failed.textContent, /Failed/);
  assert.equal(failed.tabIndex, 0);
  await act(async () => failed.dispatchEvent(new dom.window.KeyboardEvent('keydown', {key: 'Enter', bubbles: true})));
  assert.match(detail().textContent, /Verification failed/);
  assert.match(detail().textContent, /Instructions-/);
});
