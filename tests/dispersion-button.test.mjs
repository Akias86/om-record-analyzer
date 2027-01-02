import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement as h} from 'react';
import {createDom} from './helpers/dom.mjs';
import {importTs} from './helpers/import-ts.mjs';

const {DispersionButton} = await importTs(new URL('../src/components/DispersionButton.tsx', import.meta.url));

test('DispersionButton renders an accessible link and falls back cleanly without WebGL2', async t => {
  const {container, render} = createDom(t);
  await render(h(DispersionButton, {href: '/llm/', label: 'LLM leaderboard'}));
  const link = container.querySelector('a[href="/llm/"]');
  assert.ok(link);
  assert.equal(link.textContent, 'LLM leaderboard');
  assert.ok(link.classList.contains('dispersion-btn--lg'));
  assert.equal(link.querySelector('canvas').dataset.ready, undefined);
  assert.ok(link.querySelector('.dispersion-btn-fallback'));
  assert.equal(link.querySelector('.dispersion-btn-backdrop').getAttribute('aria-hidden'), 'true');
});

test('DispersionButton sizes the canvas margin for compact header placement', async t => {
  const {container, render} = createDom(t);
  await render(h(DispersionButton, {href: '/llm/', label: 'LLM leaderboard', size: 'sm'}));
  const link = container.querySelector('a[href="/llm/"]');
  assert.ok(link.classList.contains('dispersion-btn--sm'));
  const canvas = link.querySelector('canvas');
  assert.equal(canvas.style.inset, '-19px');
  assert.equal(canvas.style.width, 'calc(100% + 38px)');
});
