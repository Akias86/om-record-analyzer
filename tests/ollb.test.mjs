import test from 'node:test';
import assert from 'node:assert/strict';
import {act, createElement as h} from 'react';
import {createDom} from './helpers/dom.mjs';
import {importTs} from './helpers/import-ts.mjs';

const {getChampions, getFrontier, getPastRecord, getRecent, puzzleTree, chapter} = await importTs(new URL('../src/ollb/api.ts', import.meta.url));
const {readRoute, replayHash} = await importTs(new URL('../src/ollb/navigation.ts', import.meta.url));
const {Overview} = await importTs(new URL('../src/ollb/Overview.tsx', import.meta.url));
const {RecentUploads} = await importTs(new URL('../src/ollb/RecentUploads.tsx', import.meta.url));
const {default: Detail} = await importTs(new URL('../src/ollb/Detail.tsx', import.meta.url));

const puzzle = {id: 'P030b', name: 'Life-Sensing Potion', type: 'normal', collection: 'Campaign', group: 'Chapter III'};
const score = {G: 40, C: 77, A: 9, I: 13, T: true};
const row = {id: 123, puzzleId: puzzle.id, score, active: true, comment: 'comment', file: 'https://wrong.example/'};

test('share links keep the record ID and only the initiating tab returns to the source view', () => {
  const link = replayHash(puzzle.id, row.id);
  assert.equal(link, '#/puzzle/P030b?record=123');
  assert.deepEqual(readRoute(link, null), {
    puzzleId: puzzle.id, recordId: 123, invalid: false, internal: false, view: 'detail',
  });
  for (const ollb of ['overview', 'recent', 'detail']) {
    assert.equal(readRoute(link, {ollb}).view, ollb);
    assert.equal(readRoute(link, {ollb}).internal, true);
  }
  for (const hash of ['', '#', '#/']) assert.equal(readRoute(hash, null).view, 'overview');
  assert.equal(readRoute('#/recent', null).view, 'recent');
  assert.equal(readRoute('#/recent', null).invalid, false);
  assert.equal(readRoute('#/recent?record=1', null).invalid, true);
  for (const query of ['record=0', 'record=1e2', 'record=9007199254740992', 'user=abc', 'record=1&record=2']) {
    assert.equal(readRoute('#/puzzle/P007?' + query, null).invalid, true);
  }
});

test('the sidebar uses distinct chapter IDs across collections and preserves polymer labels', () => {
  const other = {...puzzle, collection: 'Journal XCIX', id: 'P310', type: 'polymer', polymerType: 'POLYMER_SKEW'};
  const tree = puzzleTree([puzzle, {...puzzle, id:'P029'}, other]);
  assert.deepEqual(tree.map(c => c.displayName), ['Campaign', 'Journal XCIX']);
  assert.equal(tree[0].groups[0].puzzles.length, 2);
  assert.notEqual(tree[0].groups[0].id, tree[1].groups[0].id);
  assert.equal(tree[1].groups[0].id, chapter(other));
  assert.equal(tree[1].groups[0].puzzles[0].type, 'POLYMER_SKEW');
});

test('one request groups mixed chapters, preserves empty puzzles and links each winning cell', async t => {
  const ranked = (id, type, champions, records) => ({
    ...puzzle, id, type, records, manifolds: [{id: type === 'production' ? '@iV' : '@aV', champions}],
  });
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({puzzles: [
    ranked(puzzle.id, 'normal', {GC: 123, GA: 123, TC: 123, IG: null}, [row]),
    ranked('P008', 'polymer', {GC: null}, []),
    ranked('P076', 'production', {GC: 7, IG: 7, Sum: 7}, [{id: 7, score}]),
  ]}));
  const puzzles = await getChampions();
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(fetch.mock.calls[0].arguments[0], '/api/ollb/champions');
  const dom = createDom(t);
  let target;
  await dom.render(h(Overview, {puzzles, onPlay: hash => {target = hash;}}));
  assert.ok(dom.container.querySelector('a[href="#/recent"]'));
  const tables = dom.container.querySelectorAll('table');
  assert.equal(tables.length, 2);
  const columns = table => [...table.querySelectorAll('thead th')].slice(1).map(cell => cell.textContent);
  assert.deepEqual(columns(tables[0]), ['GC','GA','CG','CA','AG','AC','Sum']);
  assert.deepEqual(columns(tables[1]), ['GC','CG','IG','IC','Sum']);
  const normal = tables[0].querySelectorAll('td a');
  assert.equal(normal.length, 2);
  assert.equal(normal[0].textContent, '40g/77c/9a');
  assert.equal(normal[0].title, '40g/77c/9a · Record #123');
  assert.equal(normal[1].getAttribute('href'), '#/puzzle/P030b?record=123');
  assert.equal(tables[0].querySelectorAll('tbody tr')[1].querySelector('td').textContent, '—');
  for (const a of tables[1].querySelectorAll('td a')) assert.equal(a.textContent, '40g/77c/13i');
  await act(async () => normal[0].click());
  assert.equal(target, '#/puzzle/P030b?record=123');
});

test('recent uploads link to the puzzle and replay and refresh only on request', async t => {
  const local = new Date(2027, 0, 2, 0, 4, 5);
  const entry = {...row, enteredAt: local.getTime()};
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({records: [entry], nextBefore: null}));
  const dom = createDom(t);
  let target;
  await dom.render(h(RecentUploads, {puzzles: [puzzle], onPlay: hash => {target = hash;}}));
  const link = dom.container.querySelector('td a');
  assert.equal(fetch.mock.calls[0].arguments[0], '/api/ollb/records/recent');
  assert.deepEqual([...dom.container.querySelectorAll('thead th')].map(th => th.textContent),
    ['Puzzle', 'Score', 'Comment', 'Published']);
  assert.equal(dom.container.querySelector('tbody tr').cells[2].textContent, entry.comment);
  assert.doesNotMatch(dom.container.textContent, /#123/);
  assert.equal(dom.container.querySelector('time').textContent, '2027/01/02 00:04:05');
  assert.equal(dom.container.querySelector('time').dateTime, local.toISOString());
  assert.equal(dom.container.querySelector('tbody th a').getAttribute('href'), '#/puzzle/P030b');
  assert.equal(link.textContent, '40g/77c/9a/13i/T');
  assert.equal(link.querySelector('svg'), null);
  assert.equal(link.getAttribute('href'), '#/puzzle/P030b?record=123');
  await act(async () => link.click());
  assert.equal(target, '#/puzzle/P030b?record=123');
  assert.equal(fetch.mock.callCount(), 1);
  fetch.mock.mockImplementation(async () => Response.json({records: [], nextBefore: null}));
  await act(async () => dom.container.querySelector('[aria-label="Refresh uploads"]').click());
  assert.equal(fetch.mock.callCount(), 2);
  assert.match(dom.container.textContent, /No uploads on the frontier/);
});

test('scrolling appends older uploads once, keeps rows on failure and stops at the last page', async t => {
  const dom = createDom(t);
  let intersect;
  dom.window.IntersectionObserver = class {
    constructor(callback) { this.callback = callback; }
    observe(target) { intersect = isIntersecting => this.callback([{target, isIntersecting}]); }
    disconnect() { intersect = null; }
  };
  const first = {...row, enteredAt: 1234};
  const older = {...first, id: 101, comment: '<b>test</b>\nline 2'};
  const pending = Promise.withResolvers();
  const paths = [];
  t.mock.method(globalThis, 'fetch', async path => {
    paths.push(path);
    if (paths.length === 2) return pending.promise;
    return path.includes('?') ? Response.json({records: [older], nextBefore: null})
      : Response.json({records: [first], nextBefore: first.id});
  });
  const rows = () => dom.container.querySelectorAll('tbody tr');
  await dom.render(h(RecentUploads, {puzzles: [puzzle]}));
  await act(async () => intersect(false));
  assert.equal(paths.length, 1);
  await act(async () => { intersect(true); intersect(true); });
  assert.equal(rows().length, 1);
  assert.equal(intersect, null);
  await act(async () => pending.resolve(new Response(null, {status: 503})));
  assert.equal(rows().length, 1);
  await act(async () => dom.container.querySelector('footer button').click());
  assert.equal(rows().length, 2);
  assert.equal(rows()[1].cells[2].textContent, older.comment);
  assert.equal(rows()[1].querySelector('b'), null);
  assert.equal(dom.container.querySelector('footer'), null);
  assert.equal(intersect, null);
  dom.container.querySelector('.ollb-recent').scrollTop = 340;
  await act(async () => dom.container.querySelector('[aria-label="Refresh uploads"]').click());
  assert.equal(rows().length, 1);
  assert.equal(dom.container.querySelector('.ollb-recent').scrollTop, 0);
  const path = '/api/ollb/records/recent';
  assert.deepEqual(paths, [path, path + '?before=123', path + '?before=123', path]);
});

test('recent pages reject repeated records and mismatched cursors', async t => {
  const entry = {...row, enteredAt: 1234};
  let page;
  t.mock.method(globalThis, 'fetch', async () => Response.json(page));
  page = {records: [entry], nextBefore: null};
  await assert.rejects(getRecent([puzzle], undefined, entry.id), /Invalid recent/);
  page = {records: [entry], nextBefore: 999};
  await assert.rejects(getRecent([puzzle]), /Invalid recent/);
});

test('frontier includes non-winners and uses server categories and local proxy URLs', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    puzzle: puzzle.id, manifolds: [{id:'@aV', champions:{GC:123, TC:123, Sum:123, IC:null},
      records:[row, {...row, id:124, score:{...score, G:60, C:50}}]}],
  }));
  const records = await getFrontier(puzzle);
  assert.equal(records.length, 2);
  assert.deepEqual(records[0].categoryIds, ['GC','TC','Sum']);
  assert.deepEqual(records[1].categoryIds, []);
  assert.equal(records[0].score.looping, null);
  assert.equal(records[0].smartFormattedScore, '40g/77c/9a/13i/T');
  assert.equal(records[0].fullFormattedScore, '40g/77c/9a/13i/T');
  assert.equal(records[0].solution, '/api/ollb/records/123/file');
  assert.equal(records[1].score.cost, 60);
  const dom = createDom(t);
  let target;
  await dom.render(h(Detail, {puzzle, records, loading: false, onPlay: hash => {target = hash;}}));
  const rows = dom.container.querySelectorAll('.records-table-row');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].querySelector('.records-table-td-rank').textContent, '1');
  assert.equal(rows[0].title.split('\n')[0], '40g/77c/9a/13i/T');
  assert.equal(rows[0].querySelector('.records-table-td-cat').textContent, 'GC · TC · Sum');
  assert.equal(rows[1].querySelector('.records-table-td-num').textContent, '60');
  await act(async () => rows[1].click());
  assert.equal(target, '#/puzzle/P030b?record=124');
});

test('production replays keep the full ZLBB score order and omit T for tracked solutions', async t => {
  const production = {...puzzle, id: 'P076', type: 'production'};
  const entry = {...row, puzzleId: production.id, score: {...score, T: false}, active: false};
  t.mock.method(globalThis, 'fetch', async () => Response.json({puzzle: production.id, records: [entry]}));
  const past = await getPastRecord(production, entry.id);
  assert.equal(past.fullFormattedScore, '40g/77c/9a/13i');
});

test('an old share plays only an exact puzzle and record match, including the largest safe ID', async t => {
  let entry = {...row, active: false};
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({puzzle: puzzle.id, records: entry ? [entry] : []}));
  const past = await getPastRecord(puzzle, 123);
  assert.equal(past.active, false);
  assert.equal(past.solution, '/api/ollb/records/123/file');
  assert.equal(fetch.mock.calls[0].arguments[0], '/api/ollb/puzzles/P030b/history?before=124&limit=1');
  for (entry of [{...row, id:122}, {...row, puzzleId:'P007'}, null]) {
    assert.equal(await getPastRecord(puzzle, 123), null);
  }
  entry = {...row, id:Number.MAX_SAFE_INTEGER};
  assert.ok(await getPastRecord(puzzle, entry.id));
  assert.equal(fetch.mock.calls.at(-1).arguments[0], '/api/ollb/puzzles/P030b/history?limit=1');
});

test('navigation drops stale replies and re-entering a puzzle loads the frontier once', async t => {
  const {useRequest} = await importTs(new URL('../src/ollb/useRequest.ts', import.meta.url));
  const dom = createDom(t);
  const first = Promise.withResolvers();
  const calls = [];
  const load = signal => {
    calls.push(signal);
    return calls.length === 1 ? first.promise : Promise.resolve('current');
  };
  const Screen = ({enabled}) => useRequest(enabled ? load : null).data ?? 'loading';
  const render = enabled => dom.render(h(Screen, {enabled}));
  await render(true);
  await render(false);
  assert.ok(calls[0].aborted);
  await render(true);
  await act(async () => first.resolve('stale'));
  assert.equal(dom.container.textContent, 'current');
  await render(true);
  assert.equal(calls.length, 2);
  await render(false);
  assert.equal(dom.container.textContent, 'loading');
  await render(true);
  assert.equal(calls.length, 3);
});
