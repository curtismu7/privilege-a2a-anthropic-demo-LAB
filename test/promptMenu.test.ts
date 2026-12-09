import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { renderPage } from '../src/main-agent/ui.js';

const page = renderPage();

// Superseded 2026-12-05 (criterion 21, spec docs/specs/2026-12-05-chat-agent-driver.md): the prompts no longer sit behind a closed toggle. The concierge
// greets the visitor, and the prompts are in view as Try one chips and the All prompts cards, each sending at once. Behaviour in a real DOM: web/src/chatAgentDriver.test.js.
test('the prompts are in view: the type box, then Try one chips, then the All prompts cards; no toggle', () => {
  const tryOne = page.indexOf('<div class="try-one" id="try-one"');
  const list = page.indexOf('<div class="prompts" id="prompts"');
  const form = page.indexOf('<form id="form">');
  assert.ok(form > 0 && tryOne > form && list > tryOne, 'the form, then Try one, then All prompts');
  assert.doesNotMatch(page.slice(list, page.indexOf('>', list)), /hidden/, 'the list is not hidden');
  assert.ok(!page.includes('prompt-toggle'), 'no toggle');
  assert.ok(!page.includes('setPrompts'), 'nothing opens or closes the list');
  assert.ok(page.includes('>Try one<') && page.includes('>All prompts<'), 'both lists say what they are');
});

test('a chip and a card both send through submit(); the How-to card sends nothing', () => {
  assert.ok(page.includes("button.addEventListener('click',()=>{if(button.dataset.help){bubble('agent',injectionHelp);if(window.__reviewAdapter)window.__reviewAdapter.help(injectionHelp);return}void submit("));
  for (const source of [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? '')) assert.doesNotThrow(() => new Function(source));
});

test('the chat never starts empty: the concierge greets on load and after Reset, and the old empty-chat placeholder is gone', () => {
  assert.ok(!page.includes('#messages:empty::before'), 'the greeting replaces the placeholder');
  assert.ok(page.includes("function greet(){"), 'one greeting function');
  const reset = page.slice(page.indexOf('function resetAll(){'), page.indexOf('function lock(on)'));
  assert.ok(reset.indexOf("messages.textContent=''") < reset.indexOf('greet()'), 'Reset clears, then greets');
});

test('the shared ShellBar owns one non-wrapping row and the phone sheet; lab CSS does not restyle its kit', () => {
  const css = readFileSync(new URL('../web/src/shell.css', import.meta.url), 'utf8');
  for (const selector of ['.shell-bar{', '.shell-bar {', '.top-menu', '.tbtn', '.seg', '.sheet', '.pop']) assert.ok(!css.includes(selector), selector);
  const kit = readFileSync(new URL('../web/src/top-menu/top-menu.css', import.meta.url), 'utf8');
  assert.match(kit, /\.shell-bar--std \.shell-bar__in\s*\{[^}]*flex-wrap:\s*nowrap/);
  const shared = readFileSync(new URL('../standalone-ui.css', import.meta.url), 'utf8');
  assert.match(shared, /\.sheet\s*\{[^}]*display:\s*grid/);
  assert.match(shared, /\.sheet__nav a\s*\{[^}]*min-height:\s*44px/);
});

test('the recorded take reads only a shared evidence answer, never the legacy greeting or an error turn', () => {
  const take = readFileSync(new URL('../video/take.py', import.meta.url), 'utf8');
  assert.ok(take.includes("return page.inner_text(f\"#{tab}-app [data-testid=turn-answer-text] >> nth=-1\").strip()"));
  assert.ok(!take.includes('#messages .message.agent'), 'the shared answer store omits the greeting and failed turns');
});
