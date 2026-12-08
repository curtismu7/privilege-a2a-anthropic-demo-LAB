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
  let ended: boolean | undefined;
  dom.window.addEventListener('paad:run-end', event => { ended = (event as CustomEvent<{ ok: boolean }>).detail.ok; });
  (dom.window.document.querySelector('#bedrock-sc-own') as HTMLButtonElement).click();
  await new Promise(resolve => setTimeout(resolve, 25));
  const answer = dom.window.document.querySelector('#bedrock-answer')!.textContent;
  dom.window.close();
  assert.ok(answer, 'the simulated run displays its result');
  return ended;
}

test('Bedrock stream errors and empty answers are failed runs; guardrail blocks and ordinary answers complete', async () => {
  assert.equal(await outcome('event: error\ndata: {"error":"upstream request failed"}\n\n'), false);
  assert.equal(await outcome('event: done\ndata: {}\n\n'), false);
  assert.equal(await outcome('event: error\ndata: {"error":"Blocked by the configured guardrail","blocked":true}\n\n'), true);
  assert.equal(await outcome('event: error\ndata: {"error":"HTTP 502 simulated refusal","outcome":"refused"}\n\n'), true);
  assert.equal(await outcome('event: token\ndata: {"text":"Answer"}\n\nevent: done\ndata: {}\n\n'), true);
});
