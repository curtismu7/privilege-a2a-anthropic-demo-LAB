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
  // Replace labelled and complete values first: they may be preceded by =, /, + or a Bearer label.
  // The NUL marker stays outside the candidate alphabet until all replacements are done.
  const labelled = value.replace(/\bBearer[\s]+[A-Za-z0-9._~+/=-]+/gi, '\0');
  const exact = bearer ? labelled.split(bearer).join('\0') : labelled;
  return exact.replace(/[A-Za-z0-9._~+/=-]+/g, candidate => {
    // Remove trailing diagnostic punctuation before finding a field label. Otherwise the last
    // separator can be the suffix itself, leaving an empty token and an unmasked fragment.
    const trailing = candidate.match(/[._~+=/-]+$/)?.[0] ?? '';
    const withoutTrailing = candidate.slice(0, candidate.length - trailing.length);
    // A field label may share the fragment's token (api_key=<prefix>, key/<prefix>).
    const separator = Math.max(withoutTrailing.lastIndexOf('='), withoutTrailing.lastIndexOf('/'), withoutTrailing.lastIndexOf('+'));
    const label = withoutTrailing.slice(0, separator + 1);
    const token = withoutTrailing.slice(separator + 1);
    // Leading diagnostic punctuation may touch a truncated fragment too.
    const fragment = token.replace(/^[._~-]+/g, '');
    const leading = token.slice(0, token.indexOf(fragment));
    // An upstream error cut at the response cap may leave just a short edge of a longer key.
    // A complete short key was already replaced above; do not redact every character it contains.
    const truncatedEdge = fragment.length > 0 && bearer.length >= 8 && (bearer.startsWith(fragment) || bearer.endsWith(fragment));
    // With no field/Bearer label, an ordinary lowercase interior word is not identifiable as key material.
    // A short edge fragment remains credential evidence, even when it happens to spell a word.
    // Hyphenated, dotted, numeric and labelled fragments still follow the credential-match rules.
    const ordinaryWord = label === '' && fragment.length >= 8 && /^[a-z]+$/.test(fragment) && !truncatedEdge;
    return !ordinaryWord && fragment !== '' && bearer.includes(fragment) && (fragment.length >= 8 || truncatedEdge)
      ? `${label}${leading}\0${trailing}`
      : candidate;
  }).replaceAll('\0', '[credential]');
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
