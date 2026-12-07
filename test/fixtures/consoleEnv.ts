// A child main agent spawned by a test must never reach a real Privilege console, even with the lab's .env exported in the shell:
// every test that spawns src/main-agent/index.ts passes its env through this (test/consoleEnv.test.ts checks each spawn site does).
export const CONSOLE_ENV = /^PRIVILEGE_|^INJECTION_/;

/** A copy of `env` without the admin console and toggle variables. */
export function withoutConsoleEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !CONSOLE_ENV.test(k)));
}
