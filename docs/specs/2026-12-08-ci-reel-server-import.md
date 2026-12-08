# CI reel server-import spec

**Status:** built — full committed-tree verification pending  **Owner:** Curt

## Goal
Finish PR #98's unit-test child without starting the main-agent listener. The standalone status helper must retain the reviewed nested-error behavior while the reel unit test no longer initializes the whole server.

## Acceptance criteria (each one a runnable check)
1. `tsx --test test/reel.test.ts` exits successfully after all assertions and prints no main-agent startup lines under Node 26.
2. `npm test` completes all Node, shared-brand and web tests; `npm run build` succeeds.
3. Both main-agent error call sites still use the unchanged `httpStatusOf` implementation; nested `{ errors: { status } }` and error-array behavior remain 429 and the first available status, respectively.
4. The full suite passes on PR #98's pushed replacement head through GitHub Actions before any readiness claim.

## Unhappy paths (each needs a check too)
- The helper import must not start a listener, load service configuration, touch `.env` or make a network call.
- An error with no HTTP status still returns `undefined`; ordinary server initialization remains the `npm run main` path.
- A failed reproduction, incomplete suite or declined independent review blocks replacing the PR head.

## Out of scope
- UI, Story, vendor bytes, provider/tenant/AWS behavior, product run semantics and the earlier reviewed 133-file patch beyond moving this helper and correcting its import.
- Merge, deployment, release, submodule-pin changes and live verification.
