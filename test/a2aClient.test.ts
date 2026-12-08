import assert from 'node:assert/strict';
import { createServer, type AddressInfo } from 'node:http';
import { once } from 'node:events';
import { test } from 'node:test';

import { buildWorkerClient } from '../src/main-agent/a2a-client.js';

test('A2A HTTP errors retain ordinary prose and status, while scrubbing complete and truncated credential echoes', async () => {
  for (const bearer of [
    'test-only-synthetic-credential-value.with-three.long-pieces',
    'test-only-synthetic-opaque-bearer-token-value',
    'credential-test-only-synthetic-bearer-value',
  ]) {
    for (const [name, fragmentOf] of [
      ['prefix', (value: string) => value.slice(0, 27)],
      ['interior', (value: string) => value.slice(5, 25)],
      ['suffix', (value: string) => value.slice(-23)],
      ['capped error', (value: string) => value],
      ['short fragment', (value: string) => value.slice(0, 7)],
    ] as const) {
      const segments = bearer.split('.');
      const secret = name === 'capped error' ? bearer : segments[0];
      const fragment = fragmentOf(secret);
      const collision = bearer.startsWith('test-only') ? 'credential' : 'bearer';
      const message = `Upstream validation failed; ${collision} can be masked when it is credential material; boundary ${fragment}`;
      let body = JSON.stringify({ error: { message: `${message}; unrelated Bearer other-secret-value` } });
      if (name === 'prefix') {
        // A complete bearer is unsafe beside punctuation and a Bearer label, not only as a standalone token.
        body = JSON.stringify({ error: { message: `api_key=${bearer}; key/${bearer}; Bearer+${bearer}; bare ${bearer}` } });
      }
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
          const message = (error as Error).message;
          assert.match(message, /HTTP 403/);
          assert.ok(!message.includes('other-secret-value'), 'every space-delimited Bearer value is masked');
          if (name !== 'prefix') assert.match(error.message, name === 'capped error' ? /"message":"x+/ : /Upstream validation failed/);
          else {
            assert.ok(error.message.split('[credential]').length - 1 >= 4, 'all four credential echoes, and any remaining credential-like fragments, are masked');
            assert.ok(!error.message.includes(bearer));
            assert.match(error.message, /api_key=\[credential\]; key\/\[credential\]; Bearer\+\[credential\]; bare \[credential\]/);
          }
          assert.match(error.message, /\[credential\]/);
          const visibleSecret = fragment.slice(-20);
          if (name === 'capped error') assert.ok(error.message.endsWith(visibleSecret) === false);
          if (name === 'capped error') assert.ok(error.message.includes('x'.repeat(100)));
          if (name !== 'short fragment') assert.ok(!error.message.includes(fragment), `${name}: ${bearer}: credential fragment ${fragment} must not appear in ${error.message}`);
          else {
            assert.equal(fragment.length <= 7, true, 'the short-fragment branch is exercised');
            assert.ok(!error.message.includes(`boundary ${fragment}`), `a short complete or truncated key is masked at its diagnostic boundary: ${error.message}`);
          }
          return true;
        });
      } finally {
        await new Promise<void>(resolve => stub.close(() => resolve()));
      }
    }
  }
});

test('A2A HTTP errors scrub labelled or field-adjacent truncated bearer fragments', async () => {
  const bearer = 'test-only-synthetic-opaque-bearer-token-value';
  const fragment = bearer.slice(0, 31);
  for (const diagnostic of [
    `api_key=${fragment}`,
    `Bearer ${fragment}`,
    `api_key=${fragment}.`,
    `Bearer ${fragment}~`,
    `boundary ${fragment}-`,
    `api_key=${fragment}=`,
    `key/${fragment}/`,
    `Bearer+${fragment}+`,
    `boundary ${bearer.slice(5, 25)}+`,
    `url=https://synthetic.invalid/path?api_key=${fragment}=`,
    `short edge=${bearer.slice(0, 7)}=`,
  ]) {
    const stub = createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: diagnostic }));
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
        assert.ok(!error.message.includes(fragment), `${diagnostic}: ${error.message}`);
        assert.match(error.message, /\[credential\]/);
        return true;
      });
    } finally {
      await new Promise<void>(resolve => stub.close(() => resolve()));
    }
  }
});

test('A2A HTTP errors preserve longer ordinary words that happen to occur inside a credential', async () => {
  const bearer = 'test-only-synthetic-opaque-bearer-token-value';
  const fragment = bearer.slice(0, 31);
  const stub = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: `The synthetic diagnostic remains ordinary prose; api_key=${fragment}` }));
    });
  });
  stub.listen(0, '127.0.0.1');
  await once(stub, 'listening');
  const port = (stub.address() as AddressInfo).port;
  try {
    const worker = await buildWorkerClient(`http://127.0.0.1:${port}`, bearer);
    await assert.rejects(worker.sendQuestion('Question', 'context'), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /The synthetic diagnostic remains ordinary prose/);
      assert.ok(!error.message.includes(fragment), error.message);
      return true;
    });
  } finally {
    await new Promise<void>(resolve => stub.close(() => resolve()));
  }
});

test('A2A HTTP errors scrub a complete credential shorter than eight characters', async () => {
  const stub = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'api_key=abcdefg; bare abcdefg; Bearer abcdefg' } }));
    });
  });
  stub.listen(0, '127.0.0.1');
  await once(stub, 'listening');
  const port = (stub.address() as AddressInfo).port;
  try {
    const worker = await buildWorkerClient(`http://127.0.0.1:${port}`, 'abcdefg');
    await assert.rejects(worker.sendQuestion('Question', 'context'), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal((error as Error & { status?: number }).status, 403);
      assert.ok(!error.message.includes('abcdefg'), error.message);
      assert.equal(error.message, 'HTTP 403: {"error":{"message":"api_key=[credential]; bare [credential]; [credential]"}}');
      return true;
    });
  } finally {
    await new Promise<void>(resolve => stub.close(() => resolve()));
  }
});
