import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';

import { renderPage } from '../src/main-agent/ui.js';

const page = renderPage();

test('a pending answer uses the shared dancing Ping mark and a seconds counter', () => {
  assert.ok(page.includes("spin.className='ping-spinner'"), 'the pending bubble builds the shared spinner markup');
  assert.ok(page.includes("setAttribute('data-testid','ping-spinner')"));
  assert.ok(page.includes("img.src='/branding/ping-logo.png'"), 'the local logo replaces the old base64 copy');
  assert.ok(page.includes("'Working '+n+'s'"), 'seconds counter');
  assert.ok(page.includes('a model call can take 10 to 30 seconds'), 'slow-model hint');
  assert.ok(!page.includes('data:image/png;base64,') && !page.includes('Waiting for response'));
});

test('the shared CSS stops the mark under reduced motion and the timer stops when the run ends', () => {
  const css = readFileSync(new URL('../web/src/chat-agent/ping-spinner.css', import.meta.url), 'utf8');
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.match(css, /\.ping-spinner__mark,\s*\.ping-spinner__ring\s*\{\s*animation:\s*none/);
  assert.match(page, /finally\{clearInterval\(wait\);if\(inflight===ctl\)\{inflight=null;lock\(false\)/);
});

test('the page script still parses', () => {
  const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.ok(scripts.length > 0);
  for (const code of scripts) assert.doesNotThrow(() => new Function(code));
});
