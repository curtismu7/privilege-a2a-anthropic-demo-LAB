import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { JSDOM } from 'jsdom';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

import { renderPage, RETURN_LINK_APP, RETURN_LINK_SOURCE } from '../src/main-agent/ui.js';
// @ts-expect-error: the vendored file is plain JavaScript with no type declarations
import { returnLinkFor } from '../src/vendor/return-link/returnTargets.js';

const dir = join(dirname(dirname(fileURLToPath(import.meta.url))), 'src', 'vendor', 'return-link');

test('the vendored returnTargets.js matches its pinned hash and the pin names the parent commit', () => {
  const text = readFileSync(join(dir, 'return-link.sha256'), 'utf8');
  assert.match(text.split('\n')[0] ?? '', /^# vendored byte for byte from curtismu7\/AI-DEMO-Standalone shared\/return-link at [0-9a-f]{7,40}/);
  const pins = text.split('\n').filter(l => l && !l.startsWith('#')).map(l => l.split(/\s+/));
  assert.deepEqual(pins.map(p => p[1]), ['returnTargets.js']);
  assert.equal(createHash('sha256').update(readFileSync(join(dir, 'returnTargets.js'))).digest('hex'), pins[0]?.[0]);
});

test('the page inlines the fixed return-link logic, gives its strip its own region, and ShellBar owns the Back link', () => {
  const html = renderPage();
  assert.ok(!/^export /m.test(RETURN_LINK_SOURCE));
  assert.ok(html.includes(RETURN_LINK_SOURCE));
  assert.match(html, /returnLinkFor\('privilege-a2a-anthropic-demo'\)/);
  assert.match(html, /return-link--strip/);
  assert.doesNotMatch(html, /return-link--header/);
  assert.match(html, /window\.dispatchEvent\(new CustomEvent\('paad:return-link'/);
  // Nothing in the inlined script can end the script element early or open an HTML comment, and all text is set with textContent.
  const script = returnLinkScript();
  for (const src of [RETURN_LINK_SOURCE, script]) {
    assert.ok(!/<\/script/i.test(src), 'no </script');
    assert.ok(!src.includes('<!--'), 'no <!--');
  }
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(script), 'textContent only');
  assert.ok(!/<\/script>[^]*<\/script>[^]*returnLinkFor[^]*<\/script>[^]*<\/script>/.test(html.slice(html.indexOf(RETURN_LINK_SOURCE))), 'the inlined logic sits inside one script element');
  const shell = readFileSync(new URL('../web/src/Shell.jsx', import.meta.url), 'utf8');
  assert.match(shell, /returnTo=\{returnTo \|\| undefined\}/);
  assert.match(shell, /useState\(initialReturn\)/);
});

function returnLinkScript(): string {
  const html = renderPage();
  const marker = '<script>(function(){' + RETURN_LINK_SOURCE;
  const start = html.indexOf(marker);
  assert.ok(start >= 0, 'the return-link script contains the exact vendored source');
  const codeStart = start + '<script>'.length;
  return html.slice(codeStart, html.indexOf('</script>', codeStart));
}

test('Back goes only to the fixed Customer Agent LAB target (proxy path or loopback), never to a URL from the address bar', () => {
  const at = (search: string, pathname = '/privilege-a2a/') => ({ hostname: '127.0.0.1', pathname, search });
  assert.equal(returnLinkFor(RETURN_LINK_APP, at('?from=customer-agent&uc=UC47&vertical=banking')).href, '/customer-agent/?returned=privilege-a2a-anthropic-demo&uc=UC47');
  assert.equal(returnLinkFor(RETURN_LINK_APP, at('?from=customer-agent&uc=UC46A', '/')).href, 'http://127.0.0.1:5603/?returned=privilege-a2a-anthropic-demo&uc=UC46A');
  assert.equal(returnLinkFor(RETURN_LINK_APP, at('?from=customer-agent&uc=UC47&next=https://evil.example/')).href, '/customer-agent/?returned=privilege-a2a-anthropic-demo&uc=UC47');
  for (const q of ['', '?from=elsewhere&uc=UC47', '?from=customer-agent&uc=%3Cb%3E', '?from=https://evil.example&uc=UC47']) assert.equal(returnLinkFor(RETURN_LINK_APP, at(q)), null, q);
});

test('?from=ai-demo-standalone: strip named for AI Demo Standalone, Back to its fixed proxy path', () => {
  const at2 = (search: string, pathname = '/privilege-a2a/') => ({ hostname: '127.0.0.1', pathname, search });
  const l = returnLinkFor(RETURN_LINK_APP, at2('?from=ai-demo-standalone&uc=UC12'));
  assert.equal(l?.label, 'AI Demo Standalone');
  assert.equal(l?.uc, 'UC12');
  assert.equal(l?.href, '/ai-demo-standalone/?returned=privilege-a2a-anthropic-demo&uc=UC12');
  const { body, assigned, returned } = runPageScript('?from=ai-demo-standalone&uc=UC12');
  const strip = body.children[1];
  assert.equal(strip?.children[0]?.textContent, 'Opened from AI Demo Standalone \u00b7 UC12');
  strip?.children[1]?.click?.();
  assert.deepEqual(assigned, ['/ai-demo-standalone/?returned=privilege-a2a-anthropic-demo&uc=UC12']);
  assert.equal(returned.length, 1);
  assert.deepEqual({ ...(returned[0] as object) }, { href: '/ai-demo-standalone/?returned=privilege-a2a-anthropic-demo&uc=UC12', label: 'AI Demo Standalone' });
});

// Runs the page's return-link script against a tiny fake DOM: the strip follows the ShellBar mount, and the event supplies ShellBar's Back link.
function runPageScript(search: string, pathname = '/privilege-a2a/') {
  const code = returnLinkScript();
  type El = { tag: string; children: El[]; attrs: Record<string, string>; className?: string; textContent?: string; type?: string; title?: string; click?: () => void; appendChild(c: El): El; setAttribute(k: string, v: string): void; addEventListener(e: string, f: () => void): void };
  const el = (tag: string): El => ({ tag, children: [], attrs: {}, appendChild(c) { this.children.push(c); return c; }, setAttribute(k, v) { this.attrs[k] = v; }, addEventListener(_e, f) { this.click = f; } });
  const body = el('body'); const shell = el('div'); const main = el('main'); body.children.push(shell, main);
  Object.assign(shell, { parentNode: body, get nextSibling() { return body.children[body.children.indexOf(shell) + 1]; } });
  const assigned: string[] = [];
  const returned: unknown[] = [];
  Object.assign(body, { insertBefore(c: El, ref?: El) { body.children.splice(ref ? body.children.indexOf(ref) : body.children.length, 0, c); return c; } });
  const document = { body, createElement: el, getElementById: (s: string) => (s === 'shell-bar-root' ? shell : null) };
  runInNewContext(code, { document, CustomEvent: class { constructor(readonly type: string, readonly options: { detail: unknown }) {} }, window: { location: { hostname: '127.0.0.1', pathname, search, assign: (u: string) => assigned.push(u) }, addEventListener: () => {}, dispatchEvent: (e: { type: string; options: { detail: unknown } }) => { if (e.type === 'paad:return-link') returned.push(e.options.detail); } }, URLSearchParams, Object });
  return { body, assigned, returned };
}

test('the strip follows ShellBar and navigates to the fixed target; Back is announced for the island', () => {
  const { body, assigned, returned } = runPageScript('?from=customer-agent&uc=UC47&vertical=banking');
  assert.equal(body.children[0]?.tag, 'div');
  const strip = body.children[1];
  assert.equal(strip?.className, 'return-link return-link--strip');
  assert.equal(strip?.attrs.role, 'note');
  assert.equal(strip?.children[0]?.textContent, 'Opened from Customer Agent LAB \u00b7 UC47 \u00b7 banking');
  const back = strip?.children[1];
  assert.equal(back?.textContent, '\u2190 Back to Customer Agent LAB');
  back?.click?.();
  assert.deepEqual(assigned, ['/customer-agent/?returned=privilege-a2a-anthropic-demo&uc=UC47']);
  assert.equal(returned.length, 1);
  assert.deepEqual({ ...(returned[0] as object) }, { href: '/customer-agent/?returned=privilege-a2a-anthropic-demo&uc=UC47', label: 'Customer Agent LAB' });
});

test('the late island can read the target retained by the early page script', () => {
  const dom = new JSDOM('<div id="shell-bar-root"></div>', { url: 'http://127.0.0.1:7891/?from=customer-agent&uc=UC47', runScripts: 'outside-only' });
  dom.window.eval(returnLinkScript());
  const read = new dom.window.CustomEvent('paad:return-link-read');
  dom.window.dispatchEvent(read);
  assert.deepEqual(JSON.parse(JSON.stringify((read as Event & { returnTo?: unknown }).returnTo)), { href: 'http://127.0.0.1:5603/?returned=privilege-a2a-anthropic-demo&uc=UC47', label: 'Customer Agent LAB' });
  dom.window.close();
});

test('the page script adds nothing without a known from', () => {
  for (const q of ['', '?from=elsewhere&uc=UC47', '?from=customer-agent&uc=a%20b']) {
    const { body, returned } = runPageScript(q);
    assert.equal(body.children.length, 2, q);
    assert.deepEqual(returned, [], q);
  }
});

test('served at its root (its own port) the page script sends Back to the direct URL', () => {
  const { body, assigned, returned } = runPageScript('?from=customer-agent&uc=UC46', '/');
  body.children[1]?.children[1]?.click?.();
  assert.deepEqual(assigned, ['http://127.0.0.1:5603/?returned=privilege-a2a-anthropic-demo&uc=UC46']);
  assert.equal((returned[0] as { href: string }).href, 'http://127.0.0.1:5603/?returned=privilege-a2a-anthropic-demo&uc=UC46');
});
