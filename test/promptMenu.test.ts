import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { renderPage } from '../src/main-agent/ui.js';

const page = renderPage();

// Superseded 2026-12-05 (criterion 21, spec docs/specs/2026-12-05-chat-agent-driver.md): the prompts no longer sit behind a closed toggle. The concierge
// greets the visitor, and the prompts are in view as Try one chips and the All prompts cards, each sending at once. Behaviour in a real DOM: web/src/chatAgentDriver.test.js.
test('the prompts are in view: Try one chips, then the All prompts cards, then the type box; no toggle', () => {
  const tryOne = page.indexOf('<div class="try-one" id="try-one"');
  const list = page.indexOf('<div class="prompts" id="prompts"');
  const form = page.indexOf('<form id="form">');
  assert.ok(tryOne > 0 && list > tryOne && form > list, 'Try one, then All prompts, then the form');
  assert.doesNotMatch(page.slice(list, page.indexOf('>', list)), /hidden/, 'the list is not hidden');
  assert.ok(!page.includes('prompt-toggle'), 'no toggle');
  assert.ok(!page.includes('setPrompts'), 'nothing opens or closes the list');
  assert.ok(page.includes('>Try one<') && page.includes('>All prompts<'), 'both lists say what they are');
});

test('a chip and a card both send through submit(); the How-to card sends nothing', () => {
  assert.ok(page.includes("button.addEventListener('click',()=>{if(button.dataset.help){bubble('agent',injectionHelp);return}void submit("));
  for (const source of [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? '')) assert.doesNotThrow(() => new Function(source));
});

test('the chat never starts empty: the concierge greets on load and after Reset, and the old empty-chat placeholder is gone', () => {
  assert.ok(!page.includes('#messages:empty::before'), 'the greeting replaces the placeholder');
  assert.ok(page.includes("function greet(){"), 'one greeting function');
  const reset = page.slice(page.indexOf('function resetAll(){'), page.indexOf('function lock(on)'));
  assert.ok(reset.indexOf("messages.textContent=''") < reset.indexOf('greet()'), 'Reset clears, then greets');
});

test('the shell bar wraps at 600px and the top menu may shrink to the screen, so a 360px phone does not scroll sideways', () => {
  const css = readFileSync(new URL('../web/src/shell.css', import.meta.url), 'utf8');
  assert.match(css, /\.shell-bar \{[^}]*flex-wrap: wrap/);
  assert.match(css, /\.shell-bar \.top-menu \{ max-width: 100%; \}/);
  assert.match(css, /@media \(max-width: 600px\)/);
  assert.match(readFileSync(new URL('../web/src/top-menu/top-menu.css', import.meta.url), 'utf8'), /\.top-menu__row \{[^}]*flex-wrap: wrap/);
});

test('the recorded take never reads the greeting as an answer: a failed run leaves an error message, not a second agent message', () => {
  const take = readFileSync(new URL('../video/take.py', import.meta.url), 'utf8');
  assert.ok(take.includes('#messages .message.agent:not(.greeting) >> nth=-1'));
  assert.ok(!/#messages \.message\.agent(?!:not\(\.greeting\))/.test(take), 'every answer read skips the greeting');
});
