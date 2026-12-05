import test from 'node:test';
import assert from 'node:assert/strict';
import {importTs} from './helpers/import-ts.mjs';

const {computeUserFrontierByManifold, summarizeUserFrontierPuzzles} =
  await importTs(new URL('../src/lib/userFrontier.ts', import.meta.url));

const local = (id, height, width) => ({
  id, puzzleId: 'P007', puzzleType: 'NORMAL', solutionName: id,
  score: {
    cost: 40, cycles: 50, instructions: 8, overlap: false, trackless: true, looping: true,
    area: 20, height, width, boundingHex: 4, rate: null,
    areaINF: null, heightINF: null, widthINF: null, boundingHexINF: null,
  },
});

test('frontier ties drop a globally weaker score regardless of upload order', () => {
  const weak = local('weak', 4, 4);
  const tradeoff = local('tradeoff', 1, 6);
  const strong = local('strong', 3, 3);
  const duplicate = local('strong-copy', 3, 3);
  for (const items of [[weak, tradeoff, strong, duplicate], [duplicate, strong, tradeoff, weak]]) {
    const area = computeUserFrontierByManifold('NORMAL', [], items).get('VICTORY_AREA');
    assert.deepEqual([...area].sort(), ['strong', 'tradeoff']);
  }
  assert.equal(computeUserFrontierByManifold('NORMAL', [strong.score], [strong]).get('VICTORY_AREA').size, 0);
});

test('an empty leaderboard uses puzzle metadata and admits the first local score', async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = async url => {
    if (url.endsWith('/puzzles')) return Response.json([{id: 'P007', type: 'NORMAL'}]);
    assert.match(url, /\/P007\/records/);
    return Response.json([]);
  };
  const progress = [];
  try {
    const first = {...local('first', 3, 3), puzzleType: ''};
    const result = await summarizeUserFrontierPuzzles([first], new Set(['P007']), value => progress.push(value));
    assert.deepEqual(result.get('P007').map(record => record.id), ['first']);
    assert.ok(result.get('P007')[0].manifoldIds.includes('VICTORY_AREA'));
    assert.deepEqual(progress, [{done: 1, total: 1, cacheHits: 0}]);
  } finally {
    globalThis.fetch = previous;
  }
});
