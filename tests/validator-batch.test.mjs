import test from 'node:test';
import assert from 'node:assert/strict';
import React, {act} from 'react';
import {createDom} from './helpers/dom.mjs';
import {importTs} from './helpers/import-ts.mjs';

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
