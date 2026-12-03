import test from 'node:test';
import assert from 'node:assert/strict';
import {importTs} from './helpers/import-ts.mjs';

const {isIOSDevice} = await importTs(new URL('../src/components/Sidebar.tsx', import.meta.url));

test('isIOSDevice detects iPhone/iPad/iPod and iPadOS desktop mode only', () => {
  assert.equal(isIOSDevice({userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15', platform: 'iPhone', maxTouchPoints: 5}), true);
  assert.equal(isIOSDevice({userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15', platform: 'iPad', maxTouchPoints: 5}), true);
  assert.equal(isIOSDevice({userAgent: 'Mozilla/5.0 (iPod touch; CPU iPhone OS 15_0 like Mac OS X)', platform: 'iPod', maxTouchPoints: 5}), true);
  // iPadOS Safari defaults to a desktop Mac UA; touch points give it away.
  assert.equal(isIOSDevice({userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15', platform: 'MacIntel', maxTouchPoints: 5}), true);
  assert.equal(isIOSDevice({userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36', platform: 'MacIntel', maxTouchPoints: 0}), false);
  assert.equal(isIOSDevice({userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36', platform: 'Linux armv8l', maxTouchPoints: 5}), false);
  assert.equal(isIOSDevice({userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', platform: 'Win32', maxTouchPoints: 0}), false);
});
