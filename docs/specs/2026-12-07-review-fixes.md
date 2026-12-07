# Final UI review fixes spec

**Status:** implementation, 2026-12-07. **Owner:** curtismu7. **Tier:** 2.

## Goal

Repair the blocking regressions found by the clean review of PR #98, preserving the server-rendered TypeScript page, React islands, existing Real/injection behavior and all five `paad:*` events.

## Acceptance criteria

1. The built Docker layout contains every runtime asset imported or served by the main agent: the exact root `standalone-ui.css` and the shared branding logo. A runtime-layout test fails on the previous tree.
2. A completed or failed Mock turn never becomes history in a following Real model request. Existing helper-model API history behavior remains unchanged. A full loopback-stub test reproduces Mock then Real.
3. The chat bounds only its transcript scroll region on desktop; narrow layouts remain usable. The input label is visually hidden and present to assistive technology; every panel label resolves to a rendered nav element.
4. Reset cannot overwrite its Ready verdict after aborting a run, and an SSE `error` frame is a failed run with a deny verdict, not Run complete.
5. A known return target survives shell hydration and produces the ShellBar Back link; About starts at `h2`, keeping exactly one page `h1`; verdict classes and styles match. Setup is clickable while Real is locked and from the mode information shown at the shell; visitor-facing gateway names are accurate.
6. Each fix has a failing-first test, then the complete test, browser, Story/take and handoff gates run again.

## Unhappy paths

- No runtime asset is resolved from a developer-only source path in the image.
- Aborted requests and upstream error streams do not report false success or stale status.
- A visit without `from` adds no Back link; a late-arriving return event is retained.
- Direct provider configurations are not described as gateway calls.

## Out of scope

No vendored edits, Real provider changes, injection toggle/key changes, new dependencies, live services, deployment or merge.

## 2026-12-07 exact-head review: two additional regressions

1. With the observability drawer closed, a tall desktop trace must flow below the drawer, never paint over it. Only the chat transcript is height-bounded; the trace remains uncapped without an inner scroller. Browser geometry checks both closed and open drawers after several synthetic runs.
2. Injection runs set the shared verdict to in progress, success or failure, including an SSE `error` frame, a turn whose `result.outcome` is `error`, or a stream with no turns. Blocked, leaked and model-refused turns remain completed outcomes. Aborted Reset leaves the Ready verdict. Test the rendered injection script with loopback Responses and all existing event emissions; do not alter injection requests, key settings or re-arm.
3. At 1280×720 and large text, the bounded desktop chat scrolls its own overflow above the observability dock in closed and open states. Trace remains uncapped; phone stays in document flow.
4. `/chat/reset` has the same configured BFF-secret check as `/chat`; a rejected call cannot delete history. With no configured secret, Mock reset remains available.

## Conflict recorded

Handoff step 4 asks the Real line to say that model calls always use the AI Gateway, while requiring the same line to be true and the app supports direct providers. The UI will use truthful general wording and preserve gateway-specific facts in the appropriate route/status views.
