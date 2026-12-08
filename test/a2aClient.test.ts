import assert from 'node:assert/strict';
import { createServer, type AddressInfo } from 'node:http';
import { once } from 'node:events';
import { test } from 'node:test';

import { buildWorkerClient } from '../src/main-agent/a2a-client.js';

test('an A2A HTTP error preserves its status without exposing the bearer or JWT segments the upstream echoes', async () => {
  const bearer = 'test-only-synthetic-credential-value.with-three.long-pieces';
  const stub = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      const seenBearer = /Bearer ([^\s"]+)/.exec(String(req.headers.authorization))?.[1] ?? bearer;
      const segments = seenBearer.split('.');
      const echo = segments.length === 3 ? segments[2].slice(0, 12) : seenBearer;
      res.end(JSON.stringify({ error: { message: `refused ${echo}` } }));
    });
  });
  stub.listen(0, '127.0.0.1');
  await once(stub, 'listening');
  const port = (stub.address() as AddressInfo).port;
  try {
    const worker = await buildWorkerClient(`http://127.0.0.1:${port}`, bearer);
    await assert.rejects(worker.sendQuestion('Question', 'context'), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal((error as Error & { status?: number }).status, 403);
      assert.match(error.message, /\[credential\]/);
      for (const piece of bearer.split('.')) assert.ok(!error.message.includes(piece));
      return true;
    });
  } finally {
    await new Promise<void>(resolve => stub.close(() => resolve()));
  }
});
