import assert from 'node:assert/strict';
import { createServer, type AddressInfo } from 'node:http';
import { once } from 'node:events';
import { test } from 'node:test';

import { buildWorkerClient } from '../src/main-agent/a2a-client.js';

test('A2A HTTP errors retain ordinary prose and status, while scrubbing complete and truncated credential echoes', async () => {
  for (const bearer of [
    'test-only-synthetic-credential-value.with-three.long-pieces',
    'test-only-synthetic-opaque-bearer-token-value',
  ]) {
    for (const [name, fragmentOf] of [
      ['prefix', (value: string) => value.slice(0, 27)],
      ['interior', (value: string) => value.slice(5, 25)],
      ['suffix', (value: string) => value.slice(-23)],
      ['capped error', (value: string) => value],
    ] as const) {
      const segments = bearer.split('.');
      const secret = name === 'capped error' ? bearer : segments[0];
      const fragment = fragmentOf(secret);
      const collision = bearer.startsWith('test-only') ? 'credential' : 'bearer';
      const message = `Upstream validation failed; ${collision} can be masked when it is credential material; boundary ${fragment}`;
      let body = JSON.stringify({ error: { message } });
      if (name === 'capped error') {
        const suffix = ` ${fragment.slice(-20)}"}}`;
        const opening = JSON.stringify({ error: { message: '' } }).slice(0, -3);
        const padding = 980 - opening.length - 1;
        assert.ok(padding >= 0);
        body = `${opening}${'x'.repeat(padding)}${suffix}`;
        assert.equal(body.indexOf(fragment.slice(-20)), 980);
        assert.equal(body.length, 1003);
      }
      const stub = createServer((req, res) => {
        req.resume();
        req.on('end', () => {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(body);
        });
      });
      stub.listen(0, '127.0.0.1');
      await once(stub, 'listening');
      const port = (stub.address() as AddressInfo).port;
      try {
        const worker = await buildWorkerClient(`http://127.0.0.1:${port}`, bearer);
        await assert.rejects(worker.sendQuestion('Question', 'context'), (error: unknown) => {
          assert.ok(error instanceof Error, `${bearer}: ${name}`);
          assert.equal((error as Error & { status?: number }).status, 403);
          assert.match(error.message, /HTTP 403/);
          assert.match(error.message, name === 'capped error' ? /"message":"x+/ : /Upstream validation failed/);
          assert.match(error.message, /\[credential\]/);
          const visibleSecret = fragment.slice(-20);
          if (name === 'capped error') assert.ok(error.message.endsWith(visibleSecret) === false);
          if (name === 'capped error') assert.ok(error.message.includes('x'.repeat(100)));
          assert.ok(!error.message.includes(visibleSecret), `${name}: credential material must not appear in the thrown error`);
          return true;
        });
      } finally {
        await new Promise<void>(resolve => stub.close(() => resolve()));
      }
    }
  }
});
