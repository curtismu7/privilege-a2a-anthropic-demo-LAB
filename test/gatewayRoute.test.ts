import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gatewayRoute } from '../src/config.js';
import { simulatedRunFor } from '../src/storyReplay.js';

test('only an https route off this machine counts as a gateway route', () => {
  assert.equal(gatewayRoute('https://gateway.example/workeragent/a2a'), true);
  for (const url of ['http://127.0.0.1:6882/a2a', 'http://worker-1:6882/a2a', 'https://localhost:8443/a2a', 'https://127.0.0.1/mcp', '', 'not a url']) assert.equal(gatewayRoute(url), false, url);
});

test('every call and reply of the simulated Mock run says it goes through the gateway; model notes do not', () => {
  for (const id of ['resource', 'bob'] as const) {
    const traces = simulatedRunFor(id, 'q').steps.filter(s => s.event === 'trace').map(s => s.payload);
    for (const t of traces) assert.equal(t.via, t.from === t.to ? undefined : 'gateway', `${id}: ${String(t.text)}`);
  }
});
