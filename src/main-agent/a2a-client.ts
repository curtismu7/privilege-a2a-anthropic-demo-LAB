import { randomUUID } from 'node:crypto';
import type { Message, Task } from '@a2a-js/sdk';
import { analystCard } from '../agent-card.js';
import { toolOutputsFrom } from './scopeFilter.js';
import type { Client } from '@a2a-js/sdk/client';
import {
  ClientFactory,
  ClientFactoryOptions,
  JsonRpcTransportFactory,
} from '@a2a-js/sdk/client';

function scrubCredential(bearer: string, value: string): string {
  // Compare whole credential-like tokens, not arbitrary substrings. When ordinary prose is exactly
  // identical to credential material, security takes precedence over diagnostic fidelity.
  return value.replace(/[A-Za-z0-9_~+/=-]{8,}/g, candidate => {
    // Exact standalone echoes include a token truncated at the 1000-character error cap. Avoid
    // arbitrary substring matching: diagnostic prose is security-sanitized, not reversible text.
    return bearer.includes(candidate) ? '[credential]' : candidate;
  });
}

function authenticatedFetch(bearer: string): typeof fetch {
  return async (input, init) => {
    const headers = new Headers(init?.headers);
    if (bearer) headers.set('Authorization', `Bearer ${bearer}`);
    const response = await fetch(input, { ...init, headers });
    if (!response.ok) {
      // Preserve the HTTP status the gateway returned: the SDK otherwise reduces it to an error string.
      // Cap first, then sanitize complete tokens: a standalone partial echo at the cap is still masked.
      const detail = scrubCredential(bearer, (await response.text()).slice(0, 1000));
      throw Object.assign(new Error(`HTTP ${response.status}: ${detail}`), { status: response.status });
    }
    return response;
  };
}

/** The worker's reply text plus the raw MCP tool outputs it was built from. */
export interface WorkerAnswer {
  text: string;
  toolOutputs: string[];
}

export interface WorkerClient {
  sendQuestion(question: string, contextId: string, metadata?: Record<string, unknown>): Promise<WorkerAnswer>;
}

function textFromParts(parts: Message['parts'] | undefined): string {
  return (parts ?? [])
    .flatMap(part => part.kind === 'text' ? [part.text] : [])
    .join('\n')
    .trim();
}

function taskAnswer(task: Task): string {
  const message = task.status.message;
  const answer = textFromParts(message?.parts);
  if (task.status.state === 'failed') {
    throw new Error(answer || 'The worker A2A task failed');
  }
  return answer;
}

export async function buildWorkerClient(baseUrl: string, bearer: string): Promise<WorkerClient> {
  const base = baseUrl.replace(/\/+$/, '');
  const card = analystCard(`${base}/jsonrpc`);
  const transport = new JsonRpcTransportFactory({ fetchImpl: authenticatedFetch(bearer) });
  const factory = new ClientFactory(
    ClientFactoryOptions.createFrom(ClientFactoryOptions.default, { transports: [transport] }),
  );
  const client: Client = await factory.createFromAgentCard(card);

  return {
    async sendQuestion(question, contextId, metadata) {
      const result = await client.sendMessage({
        message: {
          kind: 'message',
          messageId: randomUUID(),
          contextId,
          role: 'user',
          parts: [{ kind: 'text', text: question }],
          ...(metadata ? { metadata } : {}),
        },
        configuration: { blocking: true },
      });
      if ('status' in result) return { text: taskAnswer(result), toolOutputs: toolOutputsFrom(result.status.message?.metadata) };
      return { text: textFromParts(result.parts) || 'The worker returned an empty A2A message.', toolOutputs: toolOutputsFrom(result.metadata) };
    },
  };
}
