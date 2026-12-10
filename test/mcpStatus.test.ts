import assert from 'node:assert/strict';
import { test } from 'node:test';
import { StreamableHTTPError } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { mcpStatusOf } from '../src/main-agent/httpStatus.js';

test('the HTTP status of a failed MCP call is read from the SDK error, and nothing else is invented', () => {
  assert.equal(mcpStatusOf(new StreamableHTTPError(403, 'forbidden')), 403);
  assert.equal(mcpStatusOf(new StreamableHTTPError(undefined as unknown as number, 'x')), undefined);
  assert.equal(mcpStatusOf(Object.assign(new Error('rpc'), { code: -32602 })), undefined);
  assert.equal(mcpStatusOf(new Error('socket closed')), undefined);
});
