import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const take = readFileSync(new URL('../video/take.py', import.meta.url), 'utf8');
const captions = readFileSync(new URL('../video/captions.md', import.meta.url), 'utf8');

test('video: captions are honest in Mock and use the current AI Gateway product name', () => {
  assert.doesNotMatch(captions, /Privilege gateway|replayed from two recorded live runs|This is a real run, not a mock/);
  assert.match(captions, /In Mock, every stand-in is simulated/);
});

test('video: an isolated rehearsal never reads private captures or a default tenant environment', () => {
  assert.doesNotMatch(take, /sample-part1-(?:bob|blocked)\.sse/);
  assert.match(take, /if \(REHEARSE or SAMPLE\) and not os\.environ\.get\("MASK_ENV"\)/);
  assert.match(take, /os\.environ\.get\("MASK_ENV",/);
  assert.match(take, /PUBLIC_IMAGES = \{\} if REHEARSE else public_images/);
  assert.match(take, /REHEARSE_SHOTS/);
});
