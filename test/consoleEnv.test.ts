// Review finding 9 (PR #96): npm test must never reach a real console, even with the lab .env exported. Every test that spawns the main
// agent scrubs ^PRIVILEGE_ and ^INJECTION_ from the child's env through test/fixtures/consoleEnv.ts.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { withoutConsoleEnv } from './fixtures/consoleEnv.js';

const here = dirname(fileURLToPath(import.meta.url));

test('the scrub drops the console and toggle variables and keeps the rest', () => {
  const env = withoutConsoleEnv({ PRIVILEGE_ADMIN_URL: 'https://console.example', PRIVILEGE_TENANT_ID: 't', INJECTION_TOGGLE_KEY: 'k', PATH: '/bin', MAIN_AGENT_PORT: '1' });
  assert.deepEqual(env, { PATH: '/bin', MAIN_AGENT_PORT: '1' });
});

test('every test that spawns the main agent builds the child env with withoutConsoleEnv', () => {
  const spawners = readdirSync(here).filter(f => f.endsWith('.test.ts') && f !== 'consoleEnv.test.ts')
    .filter(f => /main-agent\/index\.ts/.test(readFileSync(join(here, f), 'utf8')) && /\bspawn\(/.test(readFileSync(join(here, f), 'utf8')));
  assert.ok(spawners.length >= 5, `found the spawn sites (${spawners.join(', ')})`);
  for (const f of spawners) {
    const src = readFileSync(join(here, f), 'utf8');
    const spawns = (src.match(/\bspawn\(process\.execPath/g) ?? []).length;
    const scrubs = (src.match(/withoutConsoleEnv\(/g) ?? []).length;
    assert.ok(scrubs >= spawns, `${f}: ${spawns} spawn(s), ${scrubs} withoutConsoleEnv(...)`);
    assert.doesNotMatch(src, /env:\s*\{\s*\.\.\.process\.env\b/, `${f}: a child env copies process.env unscrubbed`);
  }
});
