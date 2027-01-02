import test from 'node:test';
import assert from 'node:assert/strict';
import {act, createElement as h} from 'react';
import {createDom} from './helpers/dom.mjs';
import {importTs} from './helpers/import-ts.mjs';

const {fetchRecords, fetchRecordsWithStatus, getPuzzleTree, getPuzzleMap, getPuzzleMeta} =
  await importTs(new URL('../src/api/om.ts', import.meta.url));
const {usePuzzleRecords} = await importTs(new URL('../src/state/usePuzzleRecords.ts', import.meta.url));
const {UserSolutionsProvider} = await importTs(new URL('../src/state/userSolutions.tsx', import.meta.url));

test('puzzle records load independently of the metrics endpoint and ignore late replies', async t => {
  const dom = createDom(t);
  const first = Promise.withResolvers();
  const requests = [];
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(url);
    if (url.includes('/P007/')) return first.promise;
    if (url.includes('/P008/')) return Response.json([{id: 'gold', puzzle: {id: 'P008', type: 'NORMAL'}}]);
    return new Response(null, {status: 503});
  });
  function Screen({id}) {
    const {records, recordsReady, error} = usePuzzleRecords(id);
    return error ?? (recordsReady ? records[0].id : 'loading');
  }
  const open = id => dom.render(h(UserSolutionsProvider, null, h(Screen, {id})));
  await open('P007');
  assert.equal(dom.container.textContent, 'loading');
  await open('P008');
  assert.equal(dom.container.textContent, 'gold');
  await act(async () => first.resolve(Response.json([{id: 'water', puzzle: {id: 'P007'}}])));
  assert.equal(dom.container.textContent, 'gold');
  await open('P009');
  assert.equal(dom.container.textContent, 'API error: 503');
  assert.deepEqual(requests, ['P007', 'P008', 'P009'].map(id => `/api/om/puzzle/${id}/records?includeFrontier=true`));
});

test('sidebar and metadata share one directory after a failed request, with aliases only in the lookup', async t => {
  const group = {id: 'I', displayName: 'Chapter I', collection: {id: 'campaign', displayName: 'Campaign'}};
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json([
    {id: 'P007', group, altIds: ['old', 'P008']}, {id: 'P008', group},
    {id: 'P009', group: {...group, collection: {id: 'journal', displayName: 'Journal'}}},
  ]));
  fetch.mock.mockImplementationOnce(async () => new Response(null, {status: 503}));
  await assert.rejects(getPuzzleTree(), /503/);
  const tree = await getPuzzleTree();
  assert.deepEqual(tree[0].groups[0].puzzles.map(p => p.id), ['P007', 'P008']);
  assert.equal(tree[1].groups[0].collectionId, 'journal');
  assert.deepEqual(tree[1].groups[0].puzzles.map(p => p.id), ['P009']);
  assert.equal((await getPuzzleMap()).get('old').id, 'P007');
  assert.equal(await getPuzzleMeta('old'), undefined);
  assert.equal((await getPuzzleMeta('P008')).id, 'P008');
  assert.equal(fetch.mock.callCount(), 2);
});

test('failed leaderboard requests release deduplication without an unhandled cleanup rejection', async () => {
  const previous = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return calls === 1 ? new Response(null, {status: 503}) : Response.json([]);
  };
  try {
    const results = await Promise.allSettled([fetchRecords('failure-test'), fetchRecords('failure-test')]);
    assert.ok(results.every(result => result.status === 'rejected' && /503/.test(result.reason.message)));
    assert.equal(calls, 1);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(await fetchRecords('failure-test'), []);
    assert.equal(calls, 2);
  } finally { globalThis.fetch = previous; }
});

test('concurrent fresh and cached requests keep separate in-flight results', async () => {
  const previous = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, options) => {
    const nth = seen.push(options?.headers?.['X-OM-Bypass-Cache'] ?? null);
    await new Promise(resolve => setTimeout(resolve, 10));
    return Response.json([], {headers: {'x-om-cache': nth === 1 ? 'miss' : 'hit'}});
  };
  try {
    const [fresh, cached] = await Promise.all([
      fetchRecordsWithStatus('dedup-test', {useCache: false}),
      fetchRecordsWithStatus('dedup-test'),
    ]);
    assert.equal(seen.length, 2);
    assert.deepEqual(seen, ['1', null]);
    assert.equal(fresh.cache, 'miss');
    assert.equal(cached.cache, 'hit');
    // Same-mode concurrent requests still share one network call.
    await Promise.all([fetchRecordsWithStatus('dedup-test'), fetchRecordsWithStatus('dedup-test')]);
    assert.equal(seen.length, 3);
  } finally { globalThis.fetch = previous; }
});
