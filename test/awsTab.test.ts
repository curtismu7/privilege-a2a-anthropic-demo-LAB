import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';

import { renderPage } from '../src/main-agent/ui.js';
import { AWS_HOW_HTML, AWS_PANEL_HTML, AWS_PROMPTS, AWS_TAB_CSS, AWS_TAB_SCRIPT } from '../src/main-agent/awsTab.js';

const page = renderPage();

test('the server panels belong to ShellBar navigation, with only review visible initially', () => {
  assert.match(page, /<main id="panel-review" role="tabpanel" aria-label="A2A with remote agents">/);
  assert.match(page, /<section id="panel-aws-legacy" class="aws" aria-hidden="true"/);
  assert.match(page, /<main id="panel-aws" role="tabpanel" aria-label="Custodian to AWS agent" hidden><h2 class="sr-only">Custodian to AWS agent<\/h2><div id="aws-root"><\/div><\/main>/);
  assert.match(page, /id="panel-bedrock"[^>]*aria-label="Gateway to Bedrock \(IAM\)"[^>]*hidden/);
  assert.match(page, /id="panel-about"[^>]*aria-label="About this demo"[^>]*hidden/);
  assert.ok(!page.includes('role="tablist"') && !page.includes('id="tab-'));
  assert.ok(page.indexOf('id="panel-review"') < page.indexOf('id="panel-aws"'));
});

test('the path runs custodian, main agent, Privilege gateway, AWS agent, in that order', () => {
  const order = ['aws-n-custodian', 'aws-n-main', 'aws-n-gateway', 'aws-n-aws'].map((id) => AWS_PANEL_HTML.indexOf(`id="${id}"`));
  assert.ok(order.every((at) => at > 0));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.equal([...AWS_PANEL_HTML.matchAll(/data-state="idle"/g)].length, 4);
});

test('every inline script in the page compiles, including the tab script', () => {
  const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1] ?? '');
  assert.ok(scripts.length >= 4);
  for (const source of scripts) assert.doesNotThrow(() => new Function(source));
  assert.doesNotThrow(() => new Function(AWS_TAB_SCRIPT));
});

test('the tab script keeps its newline escapes literal and builds no HTML from remote text', () => {
  assert.ok(AWS_TAB_SCRIPT.includes("indexOf('\\n\\n')"), 'the SSE frame split must survive as a backslash-n in the source');
  assert.ok(!/innerHTML|insertAdjacentHTML|document\.write/.test(AWS_TAB_SCRIPT));
  assert.ok(!AWS_TAB_SCRIPT.includes('${'), 'no template placeholder inside the script');
});

test('the text size and the theme are applied from the head before first paint, and the controls come from the shared top menu island', () => {
  const head = page.slice(0, page.indexOf('</head>'));
  assert.match(head, /localStorage\.getItem\('paad\.theme'\)[^<]*dataset\.theme=t/);
  assert.match(head, /\{S:'14px',M:'16px',L:'18px'\}\[localStorage\.getItem\('pa2a\.font'\)\][^<]*setProperty\('--fs',f\)/);
  assert.ok(!page.includes('id="font-select"') && !page.includes('id="theme-select"'), 'the old hand-written selects are gone; the vendored TopMenu renders them');
  assert.ok(head.includes('<script type="module" src="/web/assets/topmenu.js"></script>'));
});

test('the hidden controller and visible composer inputs have distinct ids, with matching legacy labels', () => {
  for (const tab of ['aws', 'bedrock']) {
    assert.ok(page.includes(`id="${tab}-controller-input" data-controller-input`));
    assert.ok(page.includes(`for="${tab}-controller-input"`));
    assert.ok(!page.includes(`for="${tab}-input"`));
  }
});

test('the suggested questions are buttons and the markup has no inline style', () => {
  for (const { q } of AWS_PROMPTS) {
    assert.ok(AWS_PANEL_HTML.includes(`<button type="button" data-q="${q}"><span class="p-q">${q}</span></button>`), q);
  }
  assert.ok(!/style=/.test(AWS_PANEL_HTML));
});

test('the introduction prompt comes first, sends only its question and keeps the proof in About', () => {
  const first = AWS_PROMPTS[0];
  assert.equal(first?.q, 'Introduce yourself: which agent are you, and where do you run?');
  assert.match(first?.proves ?? '', /talks to the agent hosted in AWS \(Bedrock AgentCore\) through Privilege/);
  assert.match(first?.proves ?? '', /local stand-in answers and says so/, 'About remains honest about the simulated case');
  const buttons = [...AWS_PANEL_HTML.matchAll(/<button type="button"[^>]*data-q="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(buttons[0], first?.q, 'it is the first suggested question');
  assert.equal(buttons.length, AWS_PROMPTS.length);
  assert.ok(!AWS_PANEL_HTML.includes('Proves:'), 'teaching moved out of the prompt card');
  assert.ok(page.slice(page.indexOf('id="panel-about"')).includes(first.proves));
  assert.ok(AWS_TAB_SCRIPT.includes("run(b.getAttribute('data-q')||'')"), 'the caption text is never sent as the question');
  assert.ok(!AWS_TAB_SCRIPT.includes("run(b.textContent"));
});

test('the tab text stays at 13px or more at every supported root size', () => {
  assert.doesNotMatch(AWS_TAB_CSS, /font-size\s*:\s*(?:12px|0\.75rem)\b/, 'a 12px rule must fail this guard');
  for (const root of [14, 16, 18]) {
    const sizes = [...AWS_TAB_CSS.matchAll(/font-size:max\(13px,([\d.]+)rem\)/g)].map((m) => Math.max(13, Number(m[1]) * root));
    assert.ok(sizes.length > 0);
    assert.ok(Math.min(...sizes) >= 13, `smallest is ${Math.min(...sizes)}px at the ${root}px root`);
  }
});

test('the page says what is simulated and what the tab cannot verify', () => {
  assert.match(AWS_HOW_HTML, /cannot read it from Privilege/);
  assert.match(AWS_HOW_HTML, /Simulated runs/);
  assert.match(page.slice(page.indexOf('id="panel-about"')), /Simulated runs/);
  assert.ok(!page.slice(page.indexOf('id="panel-aws"'), page.indexOf('id="panel-bedrock"')).includes('id="aws-how"'), 'the explainer is in About, not the working view');
});

test('the secrets-hub explainer is an off-by-default toggle, labelled display only, that shows a note and a chip', () => {
  assert.match(AWS_PANEL_HTML, /<input type="checkbox" id="aws-hub"(?![^>]*checked)/);
  assert.match(AWS_PANEL_HTML, /id="aws-hub-note"[^>]*hidden/);
  assert.match(AWS_PANEL_HTML, /id="aws-hub-chip" hidden/);
  assert.match(AWS_PANEL_HTML, /This run does not use a hub/);
  assert.ok(AWS_TAB_SCRIPT.includes("getElementById('aws-hub')"));
});

test('the refused-call button still sends refusal:true; mode facts moved from the old banner to the mode pop-up', () => {
  assert.match(AWS_PANEL_HTML, /id="aws-refuse"/);
  assert.ok(AWS_TAB_SCRIPT.includes('refusal:true'));
  assert.ok(!page.includes('class="banner"') && !page.includes('status-strip'));
  const shell = readFileSync(new URL('../web/src/Shell.jsx', import.meta.url), 'utf8');
  assert.match(shell, /nothing leaves this machine/);
  assert.match(shell, /configured AI Gateway/);
  assert.match(shell, /direct-provider configurations do not/);
});

test('the card step renders a readable Agent Card panel from the card summary, with text nodes only', () => {
  assert.ok(AWS_TAB_SCRIPT.includes('function cardBlock(c)'));
  assert.ok(AWS_TAB_SCRIPT.includes("row('securitySchemes',c.security)"));
  assert.ok(AWS_TAB_SCRIPT.includes("'not declared'"));
  assert.ok(AWS_TAB_CSS.includes('.aws__card'));
});
