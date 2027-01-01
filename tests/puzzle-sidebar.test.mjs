import test from 'node:test';
import assert from 'node:assert/strict';
import {act, createElement as h} from 'react';
import {createDom} from './helpers/dom.mjs';
import {importTs} from './helpers/import-ts.mjs';

const {default: Sidebar, PuzzleSidebar, SolutionUpload} = await importTs(new URL('../src/components/Sidebar.tsx', import.meta.url));
const {UserSolutionsProvider} = await importTs(new URL('../src/state/userSolutions.tsx', import.meta.url));
const collection = {id: 'campaign', displayName: 'Campaign'};
const group = {id: 'chapter1', displayName: 'Chapter I'};
const puzzles = [
  {id: 'P007', displayName: 'Stabilized Water', type: 'NORMAL'},
  {id: 'P204', displayName: "Saverio's Transformer", type: 'PRODUCTION'},
];
const tree = [{...collection, groups: [{...group, collectionId: collection.id, puzzles}]}];
const selected = {selectedPuzzleId: 'P007', expandCollectionId: collection.id, expandGroupId: group.id};

test('OLLB reuses the local upload footer with its supplied puzzle tree and no community requests', async t => {
  const {container, window, render} = createDom(t);
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json([]));
  const scroll = t.mock.method(window.HTMLElement.prototype, 'scrollIntoView', () => {});
  const clicks = [];
  const props = {...selected, onSelectPuzzle: id => clicks.push(id)};
  await render(h(UserSolutionsProvider, {ollb: []},
    h(PuzzleSidebar, {...props, tree, ollb: true, footer: h(SolutionUpload, props)})));
  assert.match(container.textContent, /OM Record AnalyzerOpus Magnum LLM Leaderboard/);
  assert.ok(container.querySelector('.sidebar-upload-panel input[type=file]'));
  assert.equal(container.querySelector('a[href="#/validator"]'), null);
  assert.equal(container.querySelector('a[href="/llm/"]'), null);
  const toggles = container.querySelectorAll('button[aria-expanded=true]');
  assert.equal(toggles.length, 2);
  assert.equal(toggles[0].textContent, 'Campaign');
  assert.equal(toggles[1].querySelector('.sidebar-count-pill').textContent, '2');
  const current = container.querySelector('[role=group] [role=group] #puzzle-P007 [aria-current=page]');
  assert.equal(current.textContent, 'Stabilized Water');
  assert.equal(scroll.mock.calls.at(-1).this.id, 'puzzle-P007');
  assert.equal(container.querySelector('#puzzle-P204 .sidebar-type-tag').textContent, 'PROD');
  await act(async () => current.click());
  await act(async () => toggles[1].click());
  assert.equal(toggles[1].getAttribute('aria-expanded'), 'false');

  const search = container.querySelector('input[type=search]');
  await act(async () => {
    search.focus();
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(search, 'p204');
    search.dispatchEvent(new window.Event('input', {bubbles: true}));
    search.dispatchEvent(new window.KeyboardEvent('keyup', {key: '4', bubbles: true}));
  });
  assert.equal(container.querySelector('#puzzle-P007'), null);
  const result = container.querySelector('.sidebar-search-results #puzzle-P204');
  assert.equal(result.title, 'Campaign / Chapter I');
  await act(async () => result.querySelector('button').click());
  assert.deepEqual(clicks, [null, 'P204']);
  assert.equal(fetch.mock.callCount(), 0);
});

test('the community sidebar keeps its own puzzle request, heading and upload footer', async t => {
  const {container, render} = createDom(t);
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    Response.json(puzzles.map(puzzle => ({...puzzle, group: {...group, collection}}))));
  await render(h(UserSolutionsProvider, null, h(Sidebar, {...selected, onSelectPuzzle: () => {}})));
  assert.equal(fetch.mock.calls[0].arguments[0], '/api/om/puzzles');
  assert.match(container.textContent, /OM Record AnalyzerOpus Magnum Leaderboard/);
  assert.ok(container.querySelector('.sidebar-upload-panel input[type=file]'));
  assert.ok(container.querySelector('a[href="/llm/"]'));
  assert.ok(container.querySelector('[role=group] [role=group] #puzzle-P007 [aria-current=page]'));
});
