import type Anthropic from '@anthropic-ai/sdk';

/** Delete only this visitor's conversation, including its vertical-specific histories. */
export function clearConversation(conversations: Map<string, Anthropic.MessageParam[]>, sessionId: string): number {
  let deleted = 0;
  for (const key of conversations.keys()) {
    if (key === sessionId || key.startsWith(`${sessionId}:`)) { conversations.delete(key); deleted += 1; }
  }
  return deleted;
}
