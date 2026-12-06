import assert from 'node:assert/strict';
import { test } from 'node:test';

import { systemPromptFor } from '../src/main-agent/prompts.js';

// The concierge once added "no additional instructions were embedded" to a
// reply the analyst never said. Both prompts must forbid unsourced claims.
const RULE = 'Do not add claims about the records that the';
const SCOPE = 'Do not say a list is the only, full, or latest set unless the analyst said so';

test('default and vertical concierge prompts both forbid unsourced claims about records', () => {
  assert.ok(systemPromptFor(null).includes(RULE));
  assert.ok(systemPromptFor(null).includes(SCOPE));
  const profile = {
    vertical: 'walbuy', tools: ['sensitive_order_history'], agentName: 'Walbuy agent',
    specialistName: 'Purchase History Specialist', subtaskHint: 'review the order history',
  };
  assert.ok(systemPromptFor(profile).includes(RULE));
  assert.ok(systemPromptFor(profile).includes(SCOPE));
});

test('tool choice is auto on every turn (forced tool use is a 400 on the 5.5 models)', async () => {
  const { MAIN_TOOL_CHOICE } = await import('../src/main-agent/prompts.js');
  assert.deepEqual(MAIN_TOOL_CHOICE, { type: 'auto', disable_parallel_tool_use: true });
});

test('a first turn that answers in text is delegated as asked, with or without a vertical profile', async () => {
  const { delegateAnyway } = await import('../src/main-agent/prompts.js');
  const text = [{ type: 'text', text: 'Here is my guess.' }];
  const tool = [{ type: 'tool_use', id: 't', name: 'delegate_to_analyst', input: {} }];
  assert.equal(delegateAnyway(0, 'end_turn', text), true);
  assert.equal(delegateAnyway(0, 'max_tokens', text), true);
  assert.equal(delegateAnyway(0, 'tool_use', tool), false);
  assert.equal(delegateAnyway(1, 'end_turn', text), false, 'after a delegation the agent may answer');
  assert.equal(delegateAnyway(0, 'refusal', []), false, 'a refusal is not rewritten into a delegation');
});
