// The contract between the server-rendered page and the React pages (review of #102). The page script strings, the legacy server panels and
// the React pages are separate, and jsdom unit tests of each cannot see a button that exists but is hidden. This test reads the page as served
// and checks that everything Story points at, and everything TabPage moves into view, is where the visible page can reach it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { renderPage } from '../src/main-agent/ui.js';
import { STEPS } from '../web/src/storyScript.js';

const doc = new JSDOM(renderPage()).window.document;
const tabPage = readFileSync(new URL('../web/src/TabPage.jsx', import.meta.url), 'utf8');
const moved = new Set([...tabPage.matchAll(/controls: \[([^\]]*)\]/g)].flatMap((m) => [...(m[1] ?? '').matchAll(/"([^"]+)"/g)].map((x) => x[1] as string)));
const legacy = (el: Element) => el.closest('[id$="-legacy"]');

test('every control TabPage moves exists exactly once in the served page', () => {
  assert.ok(moved.size >= 8, 'the controls lists were found');
  for (const id of moved) assert.equal(doc.querySelectorAll(`#${id}`).length, 1, `#${id}`);
});

test('every id Story points at or presses is outside the hidden legacy panels, or is a control the page moves into view', () => {
  const ids = new Set<string>();
  for (const s of STEPS as Array<{ target?: unknown; prompt?: { press?: string } }>) {
    const t = s.target;
    if (typeof t === 'string') for (const m of t.matchAll(/#([A-Za-z][\w-]*)/g)) ids.add(m[1] as string);
    if (s.prompt?.press) for (const m of s.prompt.press.matchAll(/#([A-Za-z][\w-]*)/g)) ids.add(m[1] as string);
  }
  assert.ok(ids.size > 20, 'Story targets were found');
  for (const id of ids) {
    const el = doc.getElementById(id);
    if (!el) continue;   // built later by the page scripts (a run's own output)
    const inLegacy = legacy(el);
    if (!inLegacy) continue;
    const ok = [...moved].some((m) => m === id || doc.getElementById(m)?.contains(el));
    assert.ok(ok, `#${id} is inside the hidden #${inLegacy.id} and no control group moves it into view`);
  }
});

test('the Bedrock scenario buttons Story presses are inside a moved group', () => {
  for (const id of ['own', 'cross', 'wrong-ext', 'denied', 'fail-closed', 'fail-open']) {
    const el = doc.getElementById(`bedrock-sc-${id}`);
    assert.ok(el, id);
    assert.ok([...moved].some((m) => doc.getElementById(m)?.contains(el)), `bedrock-sc-${id}`);
  }
});
