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

async function setSearch(container, window, value) {
  const search = container.querySelector('input[type=search]');
  await act(async () => {
    search.focus();
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(search, value);
    search.dispatchEvent(new window.Event('input', {bubbles: true}));
    search.dispatchEvent(new window.KeyboardEvent('keyup', {key: value.at(-1) ?? 'Backspace', bubbles: true}));
  });
}

test('the sidebar mounts branches on first expansion and searches unopened chapters', async t => {
  const {container, window, render} = createDom(t);
  const chapter2 = {id: 'chapter2', displayName: 'Chapter II', collectionId: collection.id,
    puzzles: [{id: 'P099', displayName: 'Unopened puzzle', type: 'NORMAL'}]};
  const catalog = [{...collection, groups: [...tree[0].groups, chapter2]}];
  await render(h(PuzzleSidebar, {tree: catalog, ollb: true, selectedPuzzleId: null, onSelectPuzzle: assert.fail}));
  const toggles = () => [...container.querySelectorAll('button[aria-expanded]')];
  const rows = () => [...container.querySelectorAll('[id^=puzzle-]')].map(el => el.id);
  assert.equal(toggles().length, 1);
  const [campaign] = toggles();
  assert.equal(campaign.getAttribute('aria-expanded'), 'false');
  assert.ok(window.document.getElementById(campaign.getAttribute('aria-controls')));
  assert.deepEqual(rows(), []);

  await act(async () => campaign.click());
  assert.equal(toggles().length, 3);
  assert.deepEqual(rows(), []);
  await act(async () => toggles()[1].click());
  assert.deepEqual(rows(), ['puzzle-P007', 'puzzle-P204']);
  const first = container.querySelector('#puzzle-P007');
  await act(async () => campaign.click());
  assert.ok(first.closest('[inert]'));
  await act(async () => campaign.click());
  assert.equal(container.querySelector('#puzzle-P007'), first);
  assert.equal(first.closest('[inert]'), null);

  await setSearch(container, window, 'unopened');
  assert.deepEqual(rows(), ['puzzle-P099']);
  assert.equal(container.querySelector('#puzzle-P099').title, 'Campaign / Chapter II');
  await setSearch(container, window, '');
  assert.deepEqual(rows(), ['puzzle-P007', 'puzzle-P204']);
  assert.deepEqual(toggles().map(el => el.getAttribute('aria-expanded')), ['true', 'true', 'false']);
});

test('opening a deep link reveals each new selection once, even after a sidebar toggle', async t => {
  const {container, window, render} = createDom(t);
  const scroll = t.mock.method(window.HTMLElement.prototype, 'scrollIntoView', () => {});
  const props = {tree, ollb: true, ...selected, onSelectPuzzle: assert.fail};
  await render(h(PuzzleSidebar, props));
  const groupToggle = container.querySelector('[role=group] button[aria-expanded]');
  await act(async () => groupToggle.click());
  await act(async () => groupToggle.click());
  await render(h(PuzzleSidebar, {...props, footer: 'Updated footer'}));
  assert.equal(scroll.mock.callCount(), 1);
  await render(h(PuzzleSidebar, {...props, selectedPuzzleId: 'P204'}));
  assert.deepEqual(scroll.mock.calls.map(call => call.this.id), ['puzzle-P007', 'puzzle-P204']);
  assert.equal(container.querySelector('#puzzle-P007 [aria-current]'), null);
  assert.ok(container.querySelector('#puzzle-P204 [aria-current=page]'));
});

test('OLLB sidebar links stay available during loading and select only the active view', async t => {
  const {container, window, render} = createDom(t);
  const navigate = t.mock.fn();
  const props = {tree, ollb: true, selectedPuzzleId: null, onSelectPuzzle: assert.fail, onNavigate: navigate};
  const links = () => [...container.querySelectorAll('.sidebar-top-content a')];
  await render(h(PuzzleSidebar, {...props, loading: true, ollbView: 'overview'}));
  assert.deepEqual(links().map(a => [a.textContent, a.getAttribute('href')]), [
    ['Overview', '#/'], ['Recent uploads', '#/recent'], ['Weekly challenge', '#/weekly'],
  ]);
  assert.equal(links()[0].getAttribute('aria-current'), 'page');
  const weekly = links()[2];
  await act(async () => weekly.click());
  assert.equal(navigate.mock.callCount(), 1);
  assert.equal(window.location.hash, '#/weekly');
  await act(async () => weekly.dispatchEvent(new window.MouseEvent('click', {bubbles: true, ctrlKey: true})));
  assert.equal(navigate.mock.callCount(), 1);
  for (const [ollbView, expected] of [['recent', ['#/recent']], ['weekly', ['#/weekly']], ['detail', []]]) {
    await render(h(PuzzleSidebar, {...props, ollbView}));
    assert.deepEqual(links().filter(a => a.getAttribute('aria-current') === 'page').map(a => a.hash), expected);
  }
});

test('OLLB reuses the local import footer with its supplied puzzle tree and no community requests', async t => {
  const {container, window, render} = createDom(t);
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json([]));
  const scroll = t.mock.method(window.HTMLElement.prototype, 'scrollIntoView', () => {});
  const clicks = [];
  const props = {...selected, onSelectPuzzle: id => clicks.push(id)};
  await render(h(UserSolutionsProvider, {ollb: []},
    h(PuzzleSidebar, {...props, tree, ollb: true, footer: h(SolutionUpload, {...props, onSubmitFrontier: assert.fail})})));
  assert.match(container.textContent, /OM Record AnalyzerLLM leaderboard/);
  assert.equal(container.querySelector('.sidebar-upload-panel button').textContent, 'Import .solution folder');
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

  await setSearch(container, window, 'p204');
  assert.equal(container.querySelector('#puzzle-P007'), null);
  assert.ok(container.querySelector('a[href="#/weekly"]'));
  const result = container.querySelector('.sidebar-search-results #puzzle-P204');
  assert.equal(result.title, 'Campaign / Chapter I');
  await act(async () => result.querySelector('button').click());
  assert.deepEqual(clicks, [null, 'P204']);
  assert.equal(fetch.mock.callCount(), 0);
});

test('the community sidebar keeps its own puzzle request, heading and import footer', async t => {
  const {container, render} = createDom(t);
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    Response.json(puzzles.map(puzzle => ({...puzzle, group: {...group, collection}}))));
  await render(h(UserSolutionsProvider, null, h(Sidebar, {...selected, onSelectPuzzle: () => {}})));
  assert.equal(fetch.mock.calls[0].arguments[0], '/api/om/puzzles');
  assert.match(container.textContent, /OM Record AnalyzerCommunity leaderboard/);
  assert.equal(container.querySelector('.sidebar-upload-panel button').textContent, 'Import .solution folder');
  assert.ok(container.querySelector('.sidebar-upload-panel input[type=file]'));
  assert.equal(container.querySelector('a[href="/llm/"]').textContent, 'LLM leaderboard');
  assert.equal(container.querySelector('a[href^="#/"]'), null);
  assert.ok(container.querySelector('[role=group] [role=group] #puzzle-P007 [aria-current=page]'));
});
