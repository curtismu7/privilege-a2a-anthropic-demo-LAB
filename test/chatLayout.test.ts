// The chat column must stay usable on a laptop screen (owner report 2026-12-07: the greeting was cut off and the input was out of view).
import assert from 'node:assert/strict';
import test from 'node:test';
import { INJECTION_HTML } from '../src/main-agent/injectionUi.js';
import { renderPage } from '../src/main-agent/ui.js';

const html = renderPage();

test('the input sits directly under the messages, above the prompt lists and the injection panel', () => {
  assert.match(html, /<div id="messages"><\/div><form id="form">/);
});

test('the injection panel is closed until opened', () => {
  assert.match(INJECTION_HTML, /^<details class="inj" id="inj"/);
  assert.doesNotMatch(INJECTION_HTML.split('>')[0]!, /\sopen\b/);
});

test('the page scrolls instead of squeezing the chat into the window', () => {
  assert.doesNotMatch(html, /body\{margin:0;height:100vh/);
  assert.match(html, /main\{flex:none;height:max\(46rem,/);
  assert.match(html, /#messages\{flex:1 1 11rem;min-height:12rem/);
});
