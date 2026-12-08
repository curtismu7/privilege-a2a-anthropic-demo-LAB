import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { clearConversation } from '../src/main-agent/conversations.js';
import { INJECTION_HTML } from '../src/main-agent/injectionUi.js';
import { renderPage } from '../src/main-agent/ui.js';

const page = renderPage();
const shared = readFileSync(new URL('../standalone-ui.css', import.meta.url), 'utf8');

test('the served page inlines the exact current shared stylesheet, followed by separate lab CSS', () => {
  const marker = '<style id="shared-ui">';
  assert.ok(page.includes(marker), 'the shared block has its own id');
  const served = page.split(marker)[1]?.split('</style>')[0]?.replace(/^>/, '');
  assert.equal(served, shared, 'no hand-pasted token or base-rule copy');
  assert.ok(page.includes('<style id="lab-ui">'), 'lab rules follow the shared bytes in their own block');
  assert.ok(page.indexOf('id="shared-ui"') < page.indexOf('id="lab-ui"'));
  assert.ok(page.indexOf('id="shared-ui"') < page.indexOf('href="/web/assets/topmenu.css"'), 'kit CSS follows the shared foundation');
  assert.ok(page.indexOf('href="/web/assets/topmenu.css"') < page.indexOf('id="lab-ui"'), 'lab integration CSS follows the kit');
  assert.equal(page.match(/<style id="shared-ui">/g)?.length, 1);
});

test('the old inline palette and simulation banner are gone, including the served JSON pane; status has one persistent live region', () => {
  const lab = page.slice(page.indexOf('<style id="lab-ui">'), page.indexOf('</head>'));
  assert.doesNotMatch(lab, /--(?:bg|surface|panel|card|th-bg|control-bg|muted)\s*:|background:#10131b|#8976ef|#9888ff|#171b25|#232937/);
  const json = page.slice(page.indexOf('<style id="jsonpane-css">'), page.indexOf('</style>', page.indexOf('<style id="jsonpane-css">')));
  assert.equal(json, `<style id="jsonpane-css">\n${readFileSync(new URL('../web/src/components/JsonPane.css', import.meta.url), 'utf8')}\n`, 'classic and React panes serve the same unmodified shared kit');
  assert.doesNotMatch(json, /font-size:\s*(?:11px|12px|\.7[0-9]*rem|\.8[0-4]*rem)|font-style:\s*italic|border-left:\s*[23]px/);
  assert.ok(json.includes('var(--text-body)') && json.includes('var(--status-info)'), 'the JSON pane uses the shared theme, not a dark-only palette');
  assert.doesNotMatch(page, /class="banner"|status-strip \.banner/);
  assert.match(page, /id="run-verdict" class="run-verdict" role="status"/);
});

test('ShellBar owns the whole header and the page retains its h1 and three panel owners', () => {
  assert.match(page, /^<div id="shell-bar-root"><\/div>/m);
  assert.doesNotMatch(page, /<header class="shell-bar">|role="tablist"/);
  assert.match(page, /<h1 class="page-title">A2A with remote agents<\/h1>/);
  for (const tab of ['review', 'aws', 'bedrock', 'about']) assert.match(page, new RegExp(`id="panel-${tab}"[^>]*aria-label="[^"]+"`));
});

test('the page uses the shared PingSpinner markup rather than an inlined base64 copy', () => {
  assert.match(page, /setAttribute\('data-testid','ping-spinner'\)/);
  assert.match(page, /\/branding\/ping-logo\.png/);
  assert.doesNotMatch(page, /data:image\/png;base64/);
});

test('one primary button in the standard working view: Send, not the injection alternatives', () => {
  assert.equal(page.match(/<button[^>]*class="[^"]*primary[^"]*"/g)?.length, 1);
  assert.match(page, /<button id="send" class="btn primary"/);
  assert.match(INJECTION_HTML, /<button type="button" id="inj-run"/);
  assert.doesNotMatch(INJECTION_HTML, /<button[^>]*class="primary"/);
});

test('teaching text lives in About rather than the default demo view; the page has one h1', () => {
  assert.match(page, /id="panel-about"/);
  assert.match(page, /id="about-content"/);
  assert.doesNotMatch(page.slice(page.indexOf('<main id="panel-review"'), page.indexOf('<section id="panel-aws"')), /Proves:|Shows:/);
  assert.equal(page.match(/<h1[ >]/g)?.length, 1);
  assert.match(page, /<h2>About this demo<\/h2>/);
});

test('the document owns page overflow, so the transcript and expanded evidence never squeeze each other; the hidden input label does not display', () => {
  const lab = page.slice(page.indexOf('<style id="lab-ui">'), page.indexOf('<style id="jsonpane-css">'));
  assert.doesNotMatch(lab, /body\{[^}]*(?<!min-)height:100vh;/);
  assert.match(lab, /@media\(max-width:850px\)\{body\{min-height:100vh\}/);
  assert.match(lab, /\.sr-only\{[^}]*position:absolute[^}]*width:1px[^}]*height:1px[^}]*clip-path:inset\(50%\)/);
});

test('the verdict has both an id and its styling class, so tone styling can apply', () => {
  assert.match(page, /<p id="run-verdict" class="run-verdict" role="status">/);
  for (const tone of ['ok', 'deny', 'info']) assert.match(page, new RegExp(`\\.run-verdict\\[data-tone=${tone}\\]`));
});

test('Reset asks the server to clear this conversation as well as clearing the page', () => {
  const reset = page.slice(page.indexOf('function resetAll(){'), page.indexOf('function lock(on)'));
  assert.match(reset, /fetch\('\/chat\/reset'|fetch\('\/conversations\/reset'/);
  assert.match(reset, /sessionId/);
});

test('server Reset deletes the selected conversation and its vertical histories, never another visitor', () => {
  const turn = { role: 'user' as const, content: 'a previous turn' };
  const conversations = new Map([
    ['selected', [turn]],
    ['selected:airlines', [turn]],
    ['selected-longer', [turn]],
    ['another', [turn]],
  ]);
  assert.equal(clearConversation(conversations, 'selected'), 2);
  assert.deepEqual([...conversations.keys()], ['selected-longer', 'another']);
  assert.equal(clearConversation(conversations, 'not-started'), 0);
  assert.deepEqual([...conversations.keys()], ['selected-longer', 'another']);
});
