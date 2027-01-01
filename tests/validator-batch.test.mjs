import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import React, {act} from 'react';
import {createDom} from './helpers/dom.mjs';
import {importTs} from './helpers/import-ts.mjs';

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
    'Choose solution folder', 'Choose custom puzzle files', 'Choose custom solution files',
  ]);
  assert.equal(buttons[0].tabIndex, 0);
  assert.equal(buttons[1].tabIndex, 0);
  assert.ok(buttons[2].disabled || buttons[2].getAttribute('aria-disabled') === 'true');

  const drop = files => {
    const event = new dom.window.Event('drop', {bubbles: true, cancelable: true});
    Object.defineProperty(event, 'dataTransfer', {value: {files}});
    dom.container.querySelector('.tp-drop').dispatchEvent(event);
  };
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
