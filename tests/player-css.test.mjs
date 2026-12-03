import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// The player opens straight from the Records table, so its base chrome must
// ship in GifViewer.css (player chunk), never in the lazy chart chunk's CSS.
test('player base styles live in the player chunk CSS', () => {
  const player = readFileSync(new URL('../src/components/pareto/GifViewer.css', import.meta.url), 'utf8')
  const chart = readFileSync(new URL('../src/components/ParetoChart.css', import.meta.url), 'utf8')
  assert.match(player, /\.gif-viewer-backdrop \{[^}]*position: fixed/)
  assert.doesNotMatch(chart, /\.gif-viewer-/)
})
