import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {act, createElement as h} from 'react';
import {createDom} from './helpers/dom.mjs';
import {importTs} from './helpers/import-ts.mjs';

const {getChampions, getFrontier, getPastRecord, getRecent, getWeeklyChallenge, puzzleTree, chapter} = await importTs(new URL('../src/ollb/api.ts', import.meta.url));
const {readRoute, replayHash} = await importTs(new URL('../src/ollb/navigation.ts', import.meta.url));
const {Overview} = await importTs(new URL('../src/ollb/Overview.tsx', import.meta.url));
const {RecentUploads} = await importTs(new URL('../src/ollb/RecentUploads.tsx', import.meta.url));
const {WeeklyChallenge} = await importTs(new URL('../src/ollb/WeeklyChallenge.tsx', import.meta.url));
const {default: Detail} = await importTs(new URL('../src/ollb/Detail.tsx', import.meta.url));
const {UserSolutionsProvider, useUserSolutions} = await importTs(new URL('../src/state/userSolutions.tsx', import.meta.url));

const puzzle = {id: 'P030b', name: 'Life-Sensing Potion', type: 'normal', collection: 'Campaign', group: 'Chapter III'};
const score = {G: 40, C: 77, A: 9, I: 13, T: true};
const row = {id: 123, puzzleId: puzzle.id, score, active: true, comment: 'comment', file: 'https://wrong.example/'};

test('share links keep the record ID and only the initiating tab returns to the source view', () => {
  const link = replayHash(puzzle.id, row.id);
  assert.equal(link, '#/puzzle/P030b?record=123');
  assert.deepEqual(readRoute(link, null), {
    puzzleId: puzzle.id, recordId: 123, invalid: false, internal: false, view: 'detail',
  });
  for (const ollb of ['overview', 'recent', 'weekly', 'detail']) {
    assert.equal(readRoute(link, {ollb}).view, ollb);
    assert.equal(readRoute(link, {ollb}).internal, true);
  }
  for (const hash of ['', '#', '#/']) assert.equal(readRoute(hash, null).view, 'overview');
  assert.equal(readRoute('#/recent', null).view, 'recent');
  assert.equal(readRoute('#/recent', null).invalid, false);
  assert.equal(readRoute('#/recent?record=1', null).invalid, true);
  assert.equal(readRoute('#/weekly', null).view, 'weekly');
  assert.equal(readRoute('#/weekly', null).invalid, false);
  assert.equal(readRoute('#/weekly?record=1', null).invalid, true);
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
  assert.match(dom.container.querySelector('header').textContent, /^LLM leaderboard/);
  assert.equal(dom.container.querySelector('header a'), null);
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
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({puzzle: null, records: [entry], nextBefore: null}));
  const dom = createDom(t);
  let target;
  await dom.render(h(RecentUploads, {puzzles: [puzzle], onPlay: hash => {target = hash;}}));
  assert.match(dom.container.querySelector('header').textContent, /^LLM leaderboard/);
  assert.equal(dom.container.querySelector('header a'), null);
  const link = dom.container.querySelector('td a');
  assert.equal(fetch.mock.calls[0].arguments[0], '/api/ollb/records/history');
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
  fetch.mock.mockImplementation(async () => Response.json({puzzle: null, records: [], nextBefore: null}));
  await act(async () => dom.container.querySelector('[aria-label="Refresh uploads"]').click());
  assert.equal(fetch.mock.callCount(), 2);
  assert.match(dom.container.textContent, /No uploads published yet/);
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
  const older = {...first, id: 101, active: false, comment: '<b>test</b>\nline 2'};
  const pending = Promise.withResolvers();
  const paths = [];
  t.mock.method(globalThis, 'fetch', async path => {
    paths.push(path);
    if (paths.length === 2) return pending.promise;
    return path.includes('?') ? Response.json({puzzle: null, records: [older], nextBefore: null})
      : Response.json({puzzle: null, records: [first], nextBefore: first.id});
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
  assert.equal(rows()[1].querySelector('td a').getAttribute('href'), '#/puzzle/P030b?record=101');
  assert.equal(rows()[1].cells[2].textContent, older.comment);
  assert.equal(rows()[1].querySelector('b'), null);
  assert.equal(dom.container.querySelector('footer'), null);
  assert.equal(intersect, null);
  dom.container.querySelector('.ollb-recent').scrollTop = 340;
  await act(async () => dom.container.querySelector('[aria-label="Refresh uploads"]').click());
  assert.equal(rows().length, 1);
  assert.equal(dom.container.querySelector('.ollb-recent').scrollTop, 0);
  const path = '/api/ollb/records/history';
  assert.deepEqual(paths, [path, path + '?before=123', path + '?before=123', path]);
});

test('recent pages reject repeated records and mismatched cursors', async t => {
  const entry = {...row, enteredAt: 1234};
  let page;
  t.mock.method(globalThis, 'fetch', async () => Response.json(page));
  page = {puzzle: null, records: [entry], nextBefore: null};
  await assert.rejects(getRecent([puzzle], undefined, entry.id), /Invalid recent/);
  page = {puzzle: puzzle.id, records: [entry], nextBefore: null};
  await assert.rejects(getRecent([puzzle]), /Invalid recent/);
  page = {puzzle: null, records: [entry], nextBefore: 999};
  await assert.rejects(getRecent([puzzle]), /Invalid recent/);
});

const weekly = {
  puzzleId: puzzle.id, order: 'ICGA', startsAt: 1798387200000, endsAt: 1798992000000,
  round: 6765206, randomness: 'ab'.repeat(32),
  rankings: [{rank: 1, id: 123, score}, {rank: 2, id: 43, score: {...score, I: 14, T: false}}],
};

test('weekly standings use server order, local puzzle metadata and shareable replay links', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(weekly));
  const {container, render} = createDom(t);
  const play = t.mock.fn();
  await render(h(WeeklyChallenge, {puzzles: [puzzle], onPlay: play}));
  assert.match(container.querySelector('header').textContent, /^LLM leaderboard/);
  assert.equal(fetch.mock.calls[0].arguments[0], '/api/ollb/challenges/weekly');
  assert.equal(container.querySelector('a[href="#/puzzle/P030b"]').textContent, 'P030b · Life-Sensing Potion');
  assert.deepEqual([...container.querySelectorAll('time')].map(el => Date.parse(el.dateTime)), [weekly.startsAt, weekly.endsAt]);
  assert.deepEqual([...container.querySelectorAll('thead th')].map(th => th.textContent),
    ['Rank', 'Score', 'Instructions', 'Cycles', 'Cost', 'Area']);
  const rows = container.querySelectorAll('tbody tr');
  assert.deepEqual([...rows[0].cells].map(td => td.textContent), ['1', '40g/77c/9a/13i/T', '13', '77', '40', '9']);
  const link = rows[1].querySelector('a');
  assert.equal(link.getAttribute('href'), '#/puzzle/P030b?record=43');
  await act(async () => link.click());
  assert.equal(play.mock.calls[0].arguments[0], link.hash);
  assert.equal(fetch.mock.callCount(), 1);
  fetch.mock.mockImplementation(async () => Response.json({...weekly, rankings: []}));
  await act(async () => container.querySelector('[aria-label="Refresh challenge"]').click());
  assert.match(container.textContent, /No qualifying solutions/);
  assert.ok(container.querySelector('a[href="#/puzzle/P030b"]'));
});

test('switching weeks and opting into plain-text authors never leaves a stale leaderboard', async t => {
  const {container, render} = createDom(t);
  const paths = [];
  const pending = Promise.withResolvers();
  const entry = {...weekly.rankings[0], author: '<b>test</b>'};
  const production = {...puzzle, id: 'P076', type: 'production'};
  const previous = {...weekly, puzzleId: production.id, order: 'TGCI', rankings: [entry]};
  t.mock.method(globalThis, 'fetch', async (path, {signal}) => {
    paths.push({path, signal});
    if (paths.length === 1) return pending.promise;
    if (paths.length === 2) return new Response(null, {status: 404});
    if (paths.length === 3) return new Response(null, {status: 503, headers: {'Retry-After': '5'}});
    return Response.json(previous);
  });
  await render(h(WeeklyChallenge, {puzzles: [puzzle, production]}));
  const last = [...container.querySelectorAll('[role=radio]')].find(button => button.textContent === 'Last week');
  await act(async () => last.click());
  assert.equal(paths[0].signal.aborted, true);
  await act(async () => pending.resolve(Response.json(weekly)));
  assert.match(container.textContent, /No challenge last week/);
  assert.equal(container.querySelector('table'), null);
  const toggle = container.querySelector('[role=switch]');
  await act(async () => toggle.click());
  assert.match(container.textContent, /Retry in 5 seconds/);
  await act(async () => [...container.querySelectorAll('button')].find(b => b.textContent === 'Retry').click());
  assert.match(container.textContent, /Trackless only/);
  assert.equal(container.querySelector('bdi').textContent, entry.author);
  assert.equal(container.querySelector('tbody b'), null);
  assert.deepEqual([...container.querySelectorAll('thead th')].map(th => th.textContent),
    ['Rank', 'Score', 'Author', 'Cost', 'Cycles', 'Instructions']);
  await act(async () => toggle.click());
  assert.doesNotMatch(container.textContent, /<b>test/);
  const url = '/api/ollb/challenges/weekly?week=previous';
  assert.deepEqual(paths.slice(1).map(p => p.path), [url, url + '&showAuthor=true', url + '&showAuthor=true', url]);
});

test('weekly responses reject unknown puzzles, broken draws and invalid replay rows', async t => {
  let payload;
  t.mock.method(globalThis, 'fetch', async () => Response.json(payload));
  const first = weekly.rankings[0];
  for (const override of [
    {puzzleId: 'P999'}, {endsAt: weekly.startsAt}, {startsAt: 9e15}, {order: 'IIGA'}, {order: 'CGI'},
    {order: 'TICGA'}, {round: 0}, {randomness: 'bad'}, {rankings: [{...first, rank: 0}]},
    {rankings: [first, {...first, rank: 2}]}, {rankings: [{...first, id: 1.5}]},
    {rankings: [{...first, score: {...score, C: -1}}]},
  ]) {
    payload = {...weekly, ...override};
    await assert.rejects(getWeeklyChallenge([puzzle]), /Invalid OLLB/);
  }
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
  await dom.render(h(UserSolutionsProvider, {ollb: [puzzle]},
    h(Detail, {puzzle, records, loading: false, onPlay: hash => {target = hash;}})));
  const rows = dom.container.querySelectorAll('.records-table-row');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].querySelector('.records-table-td-rank').textContent, '1');
  assert.equal(rows[0].title.split('\n')[0], '40g/77c/9a/13i/T');
  assert.equal(rows[0].querySelector('.records-table-td-cat').textContent, 'GC · TC · Sum');
  assert.equal(rows[1].querySelector('.records-table-td-num').textContent, '60');
  await act(async () => rows[1].click());
  assert.equal(target, '#/puzzle/P030b?record=124');
});

test('OLLB imports local solutions with the shared verifier and compares against only the OLLB frontier', async t => {
  const dom = createDom(t);
  const water = {...puzzle, id: 'P007', name: 'Stabilized Water'};
  const requests = [];
  t.mock.method(globalThis, 'fetch', async url => {
    if (url instanceof URL && url.pathname.endsWith('/libverify.wasm')) return new Response(await readFile(url));
    requests.push(url);
    if (url === '/puzzles/P007.puzzle') return new Response(await readFile(new URL('../public/puzzles/P007.puzzle', import.meta.url)));
    if (url === '/api/ollb/puzzles/P007/frontier') {
      return Response.json({puzzle: water.id, manifolds: [{id: '@aV', records: [], champions: {}}]});
    }
    throw new Error('Unexpected request ' + url);
  });
  let state;
  function Probe() {
    state = useUserSolutions();
    return null;
  }
  await dom.render(h(UserSolutionsProvider, {ollb: [water]}, h(Probe)));
  const file = new File([await readFile(new URL('fixtures/verify/looping.solution', import.meta.url))], 'water.solution');
  await act(async () => state.addFiles([file, new File(['invalid'], 'broken.solution')]));
  assert.equal(state.records.length, 1);
  assert.equal(state.skipped, 1);
  const [verified] = state.records;
  assert.equal(verified.fullScore, '40g/143c/12a/6i/T');
  assert.equal(verified.score.looping, null);
  assert.equal(verified.score.rate, null);
  assert.deepEqual(state.frontierSummary.records[0].manifoldIds, ['VICTORY_AREA']);
  assert.deepEqual(requests, ['/puzzles/P007.puzzle', '/api/ollb/puzzles/P007/frontier']);
  await act(async () => state.addFiles([file]));
  assert.equal(state.duplicated, 1);
  assert.equal(state.records.length, 1);

  const {loadVerifier} = await importTs(new URL('../src/lib/verify/verifier.ts', import.meta.url));
  const verifier = await loadVerifier();
  const create = t.mock.method(verifier, 'create');
  const slow = Buffer.from(await file.arrayBuffer());
  slow.writeUInt32LE(6520, 107); // 23 periods of 6521 cycles, then the final delivery.
  slow.writeUInt32LE(17, 102);
  const upload = () => act(async () => state.addFiles([new File([slow], 'draft.solution')]));
  await upload();
  assert.equal(state.skipped, 1);
  assert.equal(create.mock.callCount(), 1);
  await upload();
  assert.equal(state.skipped, 1);
  assert.equal(create.mock.callCount(), 1);
  slow.writeUInt32LE(16, 102);
  await upload();
  assert.equal(create.mock.callCount(), 2);
  assert.ok(state.records.some(record => record.score.cycles === 150000));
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
  assert.equal(fetch.mock.calls[0].arguments[0], '/api/ollb/records/history?puzzle_id=P030b&before=124&limit=1');
  for (entry of [{...row, id:122}, {...row, puzzleId:'P007'}, null]) {
    assert.equal(await getPastRecord(puzzle, 123), null);
  }
  entry = {...row, id:Number.MAX_SAFE_INTEGER};
  assert.ok(await getPastRecord(puzzle, entry.id));
  assert.equal(fetch.mock.calls.at(-1).arguments[0], '/api/ollb/records/history?puzzle_id=P030b&limit=1');
});

test('navigation drops stale replies and re-entering a puzzle loads the frontier once', async t => {
  const {useRequest} = await importTs(new URL('../src/state/useRequest.ts', import.meta.url));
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

test('frontier review rechecks local scores and excludes unavailable or matched puzzles without posting', async t => {
  const dom = createDom(t);
  const css = Object.getOwnPropertyDescriptor(globalThis, 'CSS');
  Object.defineProperty(globalThis, 'CSS', {value: dom.window.CSS, configurable: true});
  t.after(() => { if (css) Object.defineProperty(globalThis, 'CSS', css); else delete globalThis.CSS; });
  const {default: SubmissionDialog} = await importTs(new URL('../src/ollb/SubmissionDialog.tsx', import.meta.url));
  const water = {...puzzle, id: 'P007', name: 'Stabilized Water'};
  const puzzles = [water];
  let answer = 'empty';
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push(init?.method ?? 'GET');
    if (url instanceof URL) return new Response(await readFile(url));
    if (url === '/puzzles/P007.puzzle') return new Response(await readFile(new URL('../public/puzzles/P007.puzzle', import.meta.url)));
    assert.equal(url, '/api/ollb/puzzles/P007/frontier');
    const records = answer === 'matched' ? [{...row, puzzleId:'P007', score:{G:40,C:143,A:12,I:6,T:true}}] : [];
    return Response.json({puzzle:'P007', manifolds:answer === 'missing' ? [] : [{id:'@aV', records, champions:{}}]});
  });
  let state;
  function Probe() { state = useUserSolutions(); return null; }
  const render = open => dom.render(h(UserSolutionsProvider, {ollb:puzzles},
    h(Probe), open && h(SubmissionDialog, {puzzles, onClose:assert.fail, onSubmitted:assert.fail})));
  await render(false);
  const file = new File([await readFile(new URL('fixtures/verify/looping.solution', import.meta.url))], 'review.solution');
  await act(async () => state.addFiles([file]));
  assert.equal(state.frontierSummary.greenCount, 1);
  await render(true);
  const dialog = () => dom.window.document.querySelector('dialog');
  assert.match(dialog().textContent, /Submit 1 solution/);
  assert.match(dialog().textContent, /40g\/143c\/12a\/6i\/T/);
  const comment = dialog().querySelector('tbody input[type=text]');
  assert.equal(comment.readOnly, false);
  assert.match(dialog().querySelector('tbody').textContent, /Comment for P007/);
  const checkboxes = dialog().querySelectorAll('input[type=checkbox]');
  assert.equal(checkboxes.length, 2);
  await act(async () => checkboxes[1].click());
  assert.match(dialog().textContent, /Submit 0 solutions/);
  assert.equal(comment.readOnly, true);
  assert.equal(comment.getAttribute('aria-disabled'), 'true');
  await render(false);
  answer = 'missing';
  await render(true);
  assert.match(dialog().textContent, /Could not check/);
  assert.equal(dialog().querySelector('input[type=checkbox]'), null);
  await render(false);
  answer = 'matched';
  await render(true);
  assert.match(dialog().textContent, /No local solutions improve/);
  assert.equal(state.frontierSummary.greenCount, 0);
  assert.ok(calls.every(method => method === 'GET'));
});
