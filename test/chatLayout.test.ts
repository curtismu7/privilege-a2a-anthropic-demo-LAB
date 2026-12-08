// The chat column must stay usable on a laptop screen (owner report 2026-12-07: the greeting was cut off and the input was out of view).
import assert from 'node:assert/strict';
import test from 'node:test';
import { INJECTION_HTML } from '../src/main-agent/injectionUi.js';
import { renderPage } from '../src/main-agent/ui.js';

const html = renderPage();

test('the input sits directly under the messages, above the prompt lists and the injection panel', () => {
  assert.match(html, /<div id="messages" tabindex="0" role="region" aria-label="Conversation"><\/div><form id="form">/);
  assert.ok(html.indexOf('<form id="form">') < html.indexOf('<div class="prompts"'));
  assert.ok(html.indexOf('<form id="form">') < html.indexOf('id="inj-toggle"'));
});

test('the injection panel is closed until opened', () => {
  assert.match(INJECTION_HTML, /^<details class="inj" id="inj"/);
  assert.doesNotMatch(INJECTION_HTML.split('>')[0]!, /\sopen\b/);
});

test('the chat keeps the answer in view while the document carries the injection and evidence height', () => {
  assert.doesNotMatch(html, /#chat\{height:calc\(100vh - 14rem\);overflow-y:auto/);
  assert.match(html, /#messages\{flex:1 1 11rem;min-height:12rem;overflow:auto/);
  assert.match(html, /\.prompts\{[^}]*flex:none/);
  assert.match(html, /if\(pending.isConnected\)messages.scrollTop\+=pending.getBoundingClientRect\(\).top/);
});

test('the phone lays the two columns out without a fixed-height page', () => {
  assert.match(html, /@media\(max-width:850px\)\{body\{min-height:100vh/);
  assert.match(html, /@media\(max-width:850px\)\{body\{[^}]*\}#panel-review\{grid-template-columns:minmax\(0,1fr\)/);
});
