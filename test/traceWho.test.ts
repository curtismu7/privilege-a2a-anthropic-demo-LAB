import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';

import { renderPage } from '../src/main-agent/ui.js';
import { AWS_TAB_CSS } from '../src/main-agent/awsTab.js';
import { BEDROCK_TAB_CSS } from '../src/main-agent/bedrockTab.js';
import { INJECTION_CSS } from '../src/main-agent/injectionUi.js';
import { REEL_CSS } from '../src/main-agent/reelUi.js';
import { WIRING_CSS } from '../src/main-agent/wiringDiagram.js';

const page = renderPage();

test('the trace panel gets the wider share of the page and the chat is narrower, not full width', () => {
  assert.match(page, /#panel-review\{[^}]*grid-template-columns:minmax\(0,2fr\) minmax\(0,3fr\)/);
  assert.match(page, /\.message\{max-width:40rem;/);
  assert.ok(!page.includes('grid-template-columns:minmax(0,1fr) 25rem'), 'the old fixed 25rem panel is gone');
});

test('desktop bounds its own scrolling grid tracks instead of growing under the run-observability drawer', () => {
  assert.match(page, /#panel-review\{flex:1;min-height:0;display:grid;grid-template-columns:minmax\(0,2fr\) minmax\(0,3fr\);grid-template-rows:auto minmax\(0,1fr\)/);
  assert.match(page, /#chat\{display:flex;flex-direction:column;min-width:0;min-height:0\}/);
  assert.match(page, /#tracePane\{display:flex;flex-direction:column;min-width:0;min-height:0;border-left:1px solid var\(--border\)/);
  assert.match(page, /#trace\{display:flex;flex-direction:column;/, 'trace evidence keeps its natural height rather than becoming another inner scroller');
  assert.match(page, /@media\(min-width:851px\)\{[^@]*#panel-review\{flex:none;grid-template-rows:auto auto\}/, 'whether the log dock is open or closed, full-height desktop trace flows below it rather than painting over it');
  assert.match(page, /@media\(min-width:851px\)\{[^@]*#chat\{height:calc\(100vh - 14rem\);overflow-y:auto\}/, 'the viewport-bounded desktop chat scrolls its own small-screen overflow, never over the log dock');
  assert.ok(!/#trace\{[^}]*(?:max-height|overflow:auto|overflow:hidden)/.test(page), 'no cap or inner scroll on trace evidence');
  assert.match(page, /\.run-obs-wrap\[open\] \.run-obs-body\{max-height:min\(40vh,28rem\);overflow:auto\}/, 'the lab-owned log mount scrolls its own overflow instead of the replaced details element');
});

test('the trace text is at least 1rem, with a 0.875rem detail line and no text under 13px', () => {
  assert.match(page, /\.trace\{[^}]*font-size:1rem/);
  assert.match(page, /\.trace-detail\{[^}]*font-size:max\(13px,\.875rem\)/);
  const css = page.slice(page.indexOf('<style id="lab-ui">'), page.indexOf('<style id="jsonpane-css">'));
  for (const size of css.matchAll(/font-size:max\(13px,([\d.]+)rem\)/g)) assert.ok(Number(size[1]) >= 0.8125, size[0]);
});

test('every lab and vendored run-observability text rule stays at 13px at the supported Small, Medium and Large sizes', () => {
  const labCss = [page.slice(page.indexOf('<style id="lab-ui">'), page.indexOf('</style>', page.indexOf('<style id="lab-ui">'))), AWS_TAB_CSS, BEDROCK_TAB_CSS, INJECTION_CSS, REEL_CSS, WIRING_CSS].join('\n');
  for (const root of [14, 16, 18]) {
    for (const match of labCss.matchAll(/font-size:([\d.]+)rem/g)) {
      assert.ok(Number(match[1]) * root >= 13, `${match[0]} at the ${root}px root is ${Number(match[1]) * root}px`);
    }
    for (const selector of ['.ro-chip', '.ro-tag', '.ro-legend', '.ro-what', '.ro-mark', '.ro-reason', '.ro-table th', '.ro-facts dt', '.ro-mono', '.ro-chain-label', '.ro-chain-link', '.ro-time .ro-expand', '.ro[data-narrow="true"] .ro-time .ro-expand']) {
      assert.ok(labCss.includes(`${selector}{font-size:max(13px,.8125rem)`) || labCss.includes(`${selector},`) || labCss.includes(`,${selector}{font-size:max(13px,.8125rem)`), `lab-owned Small-size floor overrides ${selector}`);
    }
  }
  const canonical = readFileSync(new URL('../web/src/run-observability/run-observability.css', import.meta.url), 'utf8');
  for (const declaration of canonical.matchAll(/font-size: 0\.8125rem/g)) assert.ok(declaration, 'the lab override contract still covers every vendored 0.8125rem declaration');
  assert.equal([...canonical.matchAll(/font-size: 0\.8125rem/g)].length, 13);
  assert.ok(canonical.includes('.ro-time .ro-expand { font-family: var(--font-mono); font-size: 0.8125rem;'), 'the regression still covers the vendored selector');
  const shellCss = readFileSync(new URL('../web/src/shell.css', import.meta.url), 'utf8');
  assert.match(shellCss, /--fs-xs: max\(13px, \.8125rem\)/);
  assert.match(shellCss, /--fs-sm: max\(13px, \.875rem\)/);
});

test('the closed injection heading wraps inside its own grid track while its OFF badge stays one line', () => {
  assert.match(INJECTION_CSS, /\.inj-head\{display:grid;grid-template-columns:max-content minmax\(0,1fr\) max-content;/, 'the heading cannot paint through a separately positioned badge');
  assert.match(INJECTION_CSS, /\.inj-head h3\{margin:0;min-width:0;white-space:normal;font-size:1rem;color:var\(--text\);overflow-wrap:anywhere\}/);
  assert.match(INJECTION_CSS, /#inj-sum\{white-space:nowrap\}/);
});

test('the panel names the custodian and the subagent it calls, in a header block and on every delegate row', () => {
  assert.ok(page.includes('<div id="who"'), 'the header block exists above the trace');
  assert.ok(page.indexOf('id="who"') < page.indexOf('id="trace"'), 'and sits above it');
  assert.ok(page.includes("whoCard('cust','Custodian'"), 'custodian card');
  assert.ok(page.includes("whoCard('sub','Subagent'"), 'subagent card');
  assert.ok(page.includes("chip('cust','Custodian')") && page.includes("chip('sub','Subagent')"), 'chips on the delegate row');
  assert.ok(page.includes('The custodian and the subagent it calls appear here'), 'says what to expect before any handoff');
});

test('on a narrow screen the evidence stacks under the chat and is never capped', () => {
  const m = page.match(/@media\(max-width:850px\)\{body\{[^}]*\}#panel-review\{([^}]*)/);
  assert.ok(m, 'the narrow rule exists');
  assert.match(m[1], /grid-template-columns:minmax\(0,1fr\)/);
  assert.ok(!page.includes('#tracePane{display:none}'), 'the panel is not hidden');
  assert.match(page, /@media\(max-width:850px\)[^{]*\{[^@]*#messages\{flex:0 1 auto;min-height:8rem\}/);
  assert.ok(!/(?:trace|trace-detail|reel__pre|json)[^\{]*\{[^}]*max-height/.test(page), 'only the transcript and dialogs may have viewport caps');
});

test('on a narrow screen the handoff scrolls the custodian and subagent block into view', () => {
  assert.ok(page.includes('function showHandoff()'));
  assert.ok(page.includes("renderWho();showHandoff()}"), 'called when a handoff starts');
  assert.ok(page.includes("scrollIntoView({behavior:window.matchMedia('(prefers-reduced-motion:reduce)').matches?'auto':'smooth'"), 'respects reduced motion');
});

test('the page script still parses with the new code', () => {
  for (const code of [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1])) assert.doesNotThrow(() => new Function(code));
});

test('each example prompt has a one-line description, keeps its teaching in About, and sends only the question', () => {
  const review = page.slice(page.indexOf('<main id="panel-review"'), page.indexOf('<section id="panel-aws"'));
  const buttons = [...review.matchAll(/<button type="button" data-q="([^"]+)"><span class="p-q">([^<]+)<\/span><span class="p-description">([^<]+)<\/span><\/button>/g)];
  assert.equal(buttons.length, 3);
  for (const [, q, shown, description] of buttons) { assert.equal(q, shown); assert.ok(description.length > 30); }
  assert.ok(!/Proves:|Shows:/.test(review));
  const about = page.slice(page.indexOf('id="panel-about"'));
  for (const phrase of ['A2A handoff', 'redacted', 'analyst, not the concierge']) assert.ok(about.includes(phrase), phrase);
  assert.ok(page.includes("submit(button.dataset.q||'',button.dataset.aws?'/aws-agent':'/chat')"));
  assert.ok(!page.includes("submit(button.textContent"));
});
