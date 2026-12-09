import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderPage } from '../src/main-agent/ui.js';
import { WIRING_HTML } from '../src/main-agent/wiringDiagram.js';

const page = renderPage();

test('About carries the wiring diagram, collapsed, off the default demo view', () => {
  const about = page.slice(page.indexOf('id="panel-about"'));
  const at = about.indexOf('data-testid="wiring-diagram"');
  assert.ok(at >= 0, 'diagram moved with its teaching text');
  assert.ok(!/<details class="wire"[^>]*open/.test(about), 'collapsed by default');
  assert.ok(!page.slice(page.indexOf('<main id="panel-review"'), page.indexOf('<section id="panel-aws-legacy"')).includes('data-testid="wiring-diagram"'));
});

test('all four hops go through a numbered gateway box, with the routes on them', () => {
  const badges = [...WIRING_HTML.matchAll(/wire__badge" aria-hidden="true">(\d)</g)].map((m) => m[1]);
  assert.deepEqual(badges, ['1', '4', '2', '3']);
  for (const path of ['/analyst-agent/a2a', '/lab-a2a-full/mcp', '/llm/google']) assert.ok(WIRING_HTML.includes(path), path);
});

test('names both agents, the MCP server and the no-provider-keys point, and one card per hop', () => {
  for (const text of ['Main agent', 'Worker agent', 'MCP server', 'no tools of its own', 'The agents hold no provider keys']) {
    assert.ok(WIRING_HTML.includes(text), text);
  }
  assert.equal([...WIRING_HTML.matchAll(/class="wire__hop"/g)].length, 4);
});

test('arrows are hidden from assistive tech and the markup has no inline style', () => {
  const links = [...WIRING_HTML.matchAll(/<span class="wire__link[^"]*"([^>]*)>/g)];
  assert.equal(links.length, 9, 'five along the top, four down to the models');
  for (const [, attrs] of links) assert.match(attrs, /aria-hidden="true"/);
  assert.ok(!/style=/.test(WIRING_HTML));
});

test('every diagram label and arrow tag stays at 13px or more at every supported root size', () => {
  const css = page.slice(page.indexOf('.wire{'), page.indexOf('<style id="jsonpane-css">'));
  for (const root of [14, 16, 18]) {
    const clamped = css.replace(/font-size:max\(13px,([\d.]+)rem\)/g, (_, rem) => `font-size:${Math.max(13, Number(rem) * root)}px`);
    const sizes = [...clamped.matchAll(/font-size:([\d.]+)(rem|px)/g)].map((m) => (m[2] === 'rem' ? Number(m[1]) * root : Number(m[1])));
    assert.ok(sizes.length > 0);
    assert.ok(Math.min(...sizes) >= 13, `smallest is ${Math.min(...sizes)}px at the ${root}px root`);
  }
});
