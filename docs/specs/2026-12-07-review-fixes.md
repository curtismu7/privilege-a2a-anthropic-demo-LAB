# Final UI review fixes spec

**Status:** implemented; targeted regressions and the full 703-test suite pass, with final browser/Story/take and exact-head independent review pending, 2026-12-07. **Owner:** curtismu7. **Tier:** 2.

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

## 2026-12-07 independent re-review: shell and stream edge cases

1. Story `switchTab` uses the existing `paad:navigate` command, not a hidden desktop link. The page bridge selects the panel; its `paad:tab` announcement synchronizes the React shell. A React + real page-script regression proves selection with all `nav-*` links hidden; a real-browser phone walk proves it reaches the selected panel.
2. A chat stream with usable text filtered away, or an AWS stream with no answer, emits `paad:run-end {ok:false}`, displays a stopped/no-response message and never claims a usable answer.
3. Blank or rejected AWS form submissions leave the typed input untouched and do not create a run or erase evidence.
4. Shared Reset aborts AWS fetch, clears its response/trace/flow/reel and restores an empty state, without an aborted run stealing the ready state.
5. An injection stream error after a turn attaches a visible error; a failed toggle read clears stale countdown state and coalesced reads do not overlap. A reader cancelled independently of Reset is a failed run, not silent success.
6. Long unbroken evidence is wrapped and measured horizontally at desktop/mobile widths; vendor bytes and evidence-document-flow rules are unchanged.

## 2026-12-07 clean-Claude re-review: mode and completion edges

1. Coalesce only toggle reads for the same mode. A mode change starts a fresh read and rejects the earlier response, so simulated state can never choose a Real toggle write and Real state is not exposed in Mock. Regression: `test/injectionStreamUi.test.ts` holds both mode reads and resolves the obsolete one first.
2. Clear old AWS evidence before setting the new run's custodian `acting` and main-agent `working` states. Those states remain until evidence advances the flow. Regression: `test/awsStreamUi.test.ts` holds the request and measures node state/word pairs before resolving a result.
3. Treat whitespace-only chat text as no usable answer, matching AWS. The pending message becomes an error, the verdict is denied and `paad:run-end` reports `{ok:false}`. Regression: `test/chatStreamUi.test.ts`.
4. Measure extreme evidence content by both scroll width and its rendered text range at 1280/375, normal/large text; inspect viewport screenshots. Do not call a page-width assertion sufficient when glyphs extend beyond a clipped pane.

## Conflict recorded

Handoff step 4 asks the Real line to say that model calls always use the AI Gateway, while requiring the same line to be true and the app supports direct providers. The UI will use truthful general wording and preserve gateway-specific facts in the appropriate route/status views.
