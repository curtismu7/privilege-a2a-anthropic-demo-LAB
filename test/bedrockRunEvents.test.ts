import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';

import { BEDROCK_DATA_SCRIPT, BEDROCK_TAB_SCRIPT } from '../src/main-agent/bedrockTab.js';
import { renderPage } from '../src/main-agent/ui.js';

async function outcome(body: string): Promise<boolean | undefined> {
  const dom = new JSDOM(renderPage(), { url: 'http://127.0.0.1/', runScripts: 'outside-only' });
  Object.assign(dom.window, {
    fetch: async () => new Response(body, { status: 200 }),
    AbortController, TextDecoder,
  });
  dom.window.eval(`${BEDROCK_DATA_SCRIPT}${BEDROCK_TAB_SCRIPT}`);
  dom.window.eval("function verdict(text,tone){var v=document.getElementById('run-verdict');v.textContent=text;v.dataset.tone=tone||'info'}");
  let ended: boolean | undefined;
  dom.window.addEventListener('paad:run-end', event => { ended = (event as CustomEvent<{ ok: boolean }>).detail.ok; });
  (dom.window.document.querySelector('#bedrock-sc-own') as HTMLButtonElement).click();
  await new Promise(resolve => setTimeout(resolve, 25));
  const answer = dom.window.document.querySelector('#bedrock-answer')!.textContent;
  const verdict = dom.window.document.querySelector('#run-verdict')!.textContent;
  const tone = (dom.window.document.querySelector('#run-verdict') as HTMLElement).dataset.tone;
  dom.window.close();
  assert.ok(answer, 'the simulated run displays its result');
  if (body.includes('outcome')) {
    assert.equal(verdict, 'Run complete. Read the refusal and its evidence.');
    assert.equal(tone, 'deny');
  }
  return ended;
}

test('Bedrock stream errors and empty answers are failed runs; guardrail blocks and ordinary answers complete', async () => {
  assert.equal(await outcome('event: error\ndata: {"error":"upstream request failed"}\n\n'), false);
  assert.equal(await outcome('event: done\ndata: {}\n\n'), false);
  assert.equal(await outcome('event: error\ndata: {"error":"Blocked by the configured guardrail","blocked":true}\n\n'), true);
  assert.equal(await outcome('event: error\ndata: {"error":"HTTP 502 simulated refusal","outcome":"refused"}\n\n'), true);
  assert.equal(await outcome('event: error\ndata: {"error":"Blocked by the configured guardrail","outcome":"blocked"}\n\n'), true);
  assert.equal(await outcome('event: token\ndata: {"text":"Answer"}\n\nevent: done\ndata: {}\n\n'), true);
});

test('Bedrock Reset aborts a request without reporting success or a completion', async () => {
  const dom = new JSDOM(renderPage(), { url: 'http://127.0.0.1/', runScripts: 'outside-only' });
  let reject!: (error: Error) => void;
  Object.assign(dom.window, {
    fetch: () => new Promise((_, no) => { reject = no; }),
    AbortController, TextDecoder,
  });
  dom.window.eval(`${BEDROCK_DATA_SCRIPT}${BEDROCK_TAB_SCRIPT}`);
  dom.window.eval("function verdict(text,tone){var v=document.getElementById('run-verdict');v.textContent=text;v.dataset.tone=tone||'info'}");
  const events: { name: string; ok?: boolean }[] = [];
  for (const name of ['paad:run-start', 'paad:run-end', 'paad:run-done']) {
    dom.window.addEventListener(name, event => { events.push({ name, ok: (event as CustomEvent<{ ok: boolean }>).detail?.ok }); });
  }
  (dom.window.document.querySelector('#bedrock-sc-own') as HTMLButtonElement).click();
  await new Promise(resolve => setTimeout(resolve, 10));
  dom.window.dispatchEvent(new dom.window.Event('paad:reset'));
  reject(new Error('aborted'));
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(events, [{ name: 'paad:run-start', ok: undefined }, { name: 'paad:run-end', ok: false }]);
  assert.equal(dom.window.document.querySelector('#run-verdict')!.textContent, 'Ready for a question.');
  dom.window.close();
});
