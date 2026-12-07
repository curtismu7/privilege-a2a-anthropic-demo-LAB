import assert from 'node:assert/strict';
import { test } from 'node:test';

import { renderPage } from '../src/main-agent/ui.js';
import { AWS_INTRO, AWS_TAB_SCRIPT } from '../src/main-agent/awsTab.js';

const page = renderPage();
const promptsBlock = page.slice(page.indexOf('<div class="prompts"'), page.indexOf('</section>', page.indexOf('<div class="prompts"')));

// The questions and their order are unchanged. Their descriptions are now concise; the teaching moved intact to About.
const ORIGINAL_THREE = [
  'Review access on passenger-records-db',
  'List all entitlements for Carol Nguyen',
  'Is Erin Walsh offboarding, and what access does she still hold?',
];

test('the three existing A2A with remote agents prompts keep their questions, order and first place', () => {
  const at = ORIGINAL_THREE.map((q) => promptsBlock.indexOf(`data-q="${q}"`));
  assert.ok(at.every((i) => i >= 0), 'each original question is present');
  assert.deepEqual([...at].sort((a, b) => a - b), at, 'in the original order');
  assert.equal(at[0], promptsBlock.indexOf('data-q='), 'and they are still the first buttons');
});

test('a 4th prompt, just for the AWS agent, follows the three', () => {
  const buttons = [...promptsBlock.matchAll(/<button type="button"[^>]*>/g)];
  assert.equal(buttons.length, 5, 'three questions, the AWS question, and the how-to card');
  const fourth = promptsBlock.slice(buttons[3]?.index ?? 0);
  assert.match(fourth, /^<button type="button" class="p-aws" data-aws="1"/);
  assert.ok(fourth.includes(`data-q="${AWS_INTRO.q}"`), 'it asks the AWS introduction question');
  assert.ok(fourth.includes('Meet the agent hosted in AWS and see where it runs.'), 'its one-line description identifies the AWS agent');
  assert.ok(page.includes(AWS_INTRO.proves), 'the complete honest proof remains in About');
  assert.ok(page.includes('It runs here; the Custodian to AWS agent tab shows the same path hop by hop.'));
  assert.ok(!fourth.includes('This opens the Custodian to AWS agent tab'), 'it no longer says it jumps to another tab');
  assert.ok(!fourth.includes('Proves:'), 'teaching stays off the demo view');
});

test('the prompt list is one bounded column, so every card remains reachable by scrolling', () => {
  const rule = page.match(/\.prompts\{([^}]*)\}/)?.[1] ?? '';
  assert.match(rule, /flex-direction:column/);
  assert.match(rule, /min-height:5rem/);
  assert.match(rule, /overflow:auto/);
});

test('the 4th prompt runs in place against /aws-agent, never against the main agent chat, and does not switch tabs', () => {
  assert.ok(page.includes("void submit(button.dataset.q||'',button.dataset.aws?'/aws-agent':'/chat')"));
  assert.ok(page.includes("fetch(endpoint||'/chat'"));
  assert.ok(!page.includes('aws-ask'), 'nothing asks the AWS tab to take over any more');
  assert.ok(!AWS_TAB_SCRIPT.includes('aws-ask'));
});

test('the prompt cards keep their natural height and the list scrolls, so no card is clipped or overlapped', () => {
  assert.match(page, /\.prompts button,\.aws__prompts button\{text-align:left;display:block;/);
  assert.doesNotMatch(page, /\.prompts button[^}]*(?:max-height|overflow:hidden)/);
});

test('the AWS question is defined once, so the two tabs cannot drift apart', () => {
  assert.equal(page.split(AWS_INTRO.q).length - 1 >= 2, true, 'it appears on the A2A with remote agents button and on the AWS tab');
  assert.doesNotThrow(() => new Function(AWS_TAB_SCRIPT));
  for (const source of [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? '')) assert.doesNotThrow(() => new Function(source));
});
