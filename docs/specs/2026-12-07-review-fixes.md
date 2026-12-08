# Final UI review fixes spec

**Status:** implementation and fresh verification complete on the repaired source, pending exact-committed-head reviews. The prior head `3b970db` results below are retained only as superseded history. Current verification: full production build and suite **474 Node + 8 shared-brand + 269 web = 751 tests**. Canonical Story draft PR #1150 (`bbaad755`) passed 148/148 and received a clean independent re-review; its accepted files and pin were re-vendored byte-for-byte and `scripts/story-checkPin.mjs` passes. Canonical TopMenu draft PR #1151 (`400a5646`) passed 54/54 component and 15/15 consistency checks; its component and pin are re-vendored byte-for-byte. Fresh isolated Chromium evidence on ports 7931–7934: functional 34/34, Reset/geometry 26/26, red completed refusals in light/dark, targeted setup/mode/Story checks 17/17 including one held Play/Pause/Resume request with no duplicate POST and continued advancement, and phone/overflow Mode plus Bedrock Reset checks 20/20. Canonical Shelf acceptance and owner live Real verification or a written waiver remain pending. **Owner:** curtismu7. **Tier:** 2.

## Goal

Repair the blocking regressions found by the clean review of PR #98, preserving the server-rendered TypeScript page, React islands, existing Real/injection behavior and all five `paad:*` events.

## Acceptance criteria

1. The built Docker layout contains every runtime asset imported or served by the main agent: the exact root `standalone-ui.css` and the shared branding logo. A runtime-layout test fails on the previous tree.
2. A completed or failed Mock turn never becomes history in a following Real model request. Existing helper-model API history behavior remains unchanged. A full loopback-stub test reproduces Mock then Real.
3. The chat bounds only its transcript scroll region on desktop; narrow layouts remain usable. The input label is visually hidden and present to assistive technology; every panel label resolves to a rendered nav element.
4. Reset cannot overwrite its Ready verdict after aborting a run, and an SSE `error` frame is a failed run with a deny verdict, not Run complete.
5. A known return target survives shell hydration and produces the ShellBar Back link; About starts at `h2`, keeping exactly one page `h1`; verdict classes and styles match. Setup is clickable while Real is locked and from the mode information shown at the shell; visitor-facing gateway names are accurate.
6. Each behavior repair has a failing-first regression test (or an explicit existing-behavior verification for Reset's preserved cancellation contract), then the complete test and current-source browser gates run again. Unattended Story/take evidence from the superseded head is not relabelled as current-head proof.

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

## 2026-12-07 follow-up review: request completion and toggle ordering

1. An intentional `HTTP 401` AWS refusal has a red stopped response and its existing refused/stopped flow, but emits `paad:run-end {ok:true}`. The actual Story host resolves successfully; a failure outside that exact refused result remains a failed run. `test/awsStreamUi.test.ts` reproduces the stalled Story before the repair.
2. A refusal in chat's structured trace for an expected HTTP 400/401/403/429 gateway result is a completed request with a red stopped response, so a gateway-blocked demo does not stop Story. The UI does not infer a refusal from error-message text or treat an unqualified error as completed. `test/chatStreamUi.test.ts` covers this outcome.
3. A `paad:mode` change immediately invalidates the previous mode's pending toggle read, before the replacement setup request returns. Invalidate pre-write reads when a flip that will issue a request begins, not only after a failed write. An obsolete read settling late cannot become the current cache entry or overwrite newer returned state; the follow-up read remains single and the failed write is never retried. A same-mode read coalesces with identity-owned cleanup. `test/injectionStreamUi.test.ts` exercises immediate invalidation and both delayed-response orderings. There is no change to the server's injection or re-arm behavior.
4. Real's mode-pop-up wording distinguishes locally routed `/a2a` hops from those configured through the AI Gateway. It does not claim every direct-provider setup routes A2A through the gateway.

## 2026-12-07 refusal status and Reset-dialog repairs

1. Preserve the HTTP status at the A2A transport boundary and in `/chat` provider/A2A refusal traces. Expected 400/401/403/429 refusals are visibly red completed runs; transport, 5xx, stream and empty-response failures remain failed runs. The decision uses structured status, not an error-message guess.
2. AWS refusal buttons and ordinary questions use the same status classification. Story's `paad:run-end`/`paad:run-done` semantics stay intact.
3. Start over closes an open evidence-dialog backdrop on chat, AWS or Bedrock and clears the relevant evidence. No vendored Reel change.
4. Desktop chat retains at least 12 rem of transcript and does not shrink its prompt cards. Real-browser geometry, not CSS assertion alone, is the acceptance evidence.
5. `test/refusalRun.test.ts`, `test/refusalTrace.test.ts` and `test/resetReelDialog.test.ts` exercise loopback Real/stub integrations and the actual Reset dialogs. At that earlier checkpoint the focused selection passed 35/35 and the full suite passed 458 Node + 8 brand + 267 web = 733 tests; these are superseded counts, not evidence for the current head.

## 2026-12-07 structured simulator outcomes and review follow-up

1. Fatal chat outcomes are latched: a recovered answer, a subsequent refusal or a refusal button/card cannot erase a transport, 5xx, stream or empty-response failure. Bedrock guardrail blocks and structured simulator refusal outcomes are completed runs; unlabelled SSE errors and empty answers remain failed runs. Both single-object and list-form `obs` evidence are classified; a non-empty list completes an error only when every row has the same `blocked` or `refused` outcome, so mixed evidence cannot erase a failure. The exact `runObs` `mcp` + `content_blocked`/`blocked by security policy` shape covers the Real worker's relay, whose `obs` is stripped; an explicit 500/502 takes precedence, and ordinary `denied` wording or an unavailable auxiliary trace remains failed. Deny styling stays visibly red even when Story completes that intentional block.
2. A2A HTTP error text preserves status but masks each standalone credential-like token of at least eight characters that occurs verbatim in the bearer, before traces or provider tool results receive it for at most 1000 characters. Prefix, interior, suffix, complete opaque and a 20-character standalone fragment left at the cap have loopback regressions; the original interior-echo regression failed before the fix. This is a security-first bounded diagnostic sanitizer, not a reversible or universal secret detector: ordinary prose identical to credential material is masked too; fragments under eight characters, encoded/character-split echoes and credentials embedded in a larger token are not claimed. A redacted echo therefore need not preserve colliding words, but unrelated refusal detail remains. The original reviewer confirmed the bounded contract.
3. The simulator's existing trace `obs.outcome` and terminal Bedrock `outcome` (`refused`/`blocked`) carry intentional results to the own-UI glue. The Mock blocked replay carries the same Privilege/gateway blocked evidence its observability tests already require, with no change to the shared readers or their vendored bytes. Story sees a completed blocked demonstration, not a failed request. Success is never inferred from error text or an HTTP status alone; arbitrary SSE errors and real 5xx/transport failures remain failures. Failing-first coverage is in `test/chatStreamUi.test.ts`, `test/bedrockRunEvents.test.ts`, `test/bedrockRoute.test.ts`, `test/mockModelFree.test.ts` and `test/a2aClient.test.ts`.
4. Evidence for the superseded head `3b970db`: **473 Node + 8 shared-brand + 267 web = 748 tests**, including the production build; **27/27** A2A/chat/AWS/refusal regressions and **169/169** broad Real/provider/record checks. On rebuilt isolated `review14` Mock containers: actual blocked runs emit `paad:run-start`, `paad:run-end {ok:true}` and `paad:run-done`; computed deny colours differ from ordinary trace cards in both themes and match the detail text, with zero browser errors. Functional browser **34/34**, geometry/Reset **26/26** and phone Story/Reset **10/10** pass against the rebuilt source, with representative blocked, extreme-content, injection and phone captures inspected. Dark/light Story each complete **50 bubbles + 11 slides**, reach `done`, and report zero warnings, problems, flags or console errors. Unattended Play reaches `done` in 560 seconds with hold, pause, resume and manual takeover passing. Take rehearsal reports `ok: true`, `refusal_ok: true` and `mask_leaks: 0`. The superseded `df1191e` evidence remains in separate logs. The functional harness initially double-clicked an already-open injection details panel; its retry opens it only when closed, then all 34 checks pass. Two Python harnesses emit a route-handler cancellation during teardown after their successful JSON summary; it is not an application error. The scoped independent reviewer has no findings on the bounded sanitizer, Real fallback or fatal-latching repair; exact-new-head full-diff reviews still follow.

## 2026-12-07 exact-head follow-up: phone/overflow Mode and Bedrock Reset

1. The shared phone/overflow sheet now exposes the same controlled Mock/Real selector after nav and before Demo | Story. Unavailable Real retains its lock icon, plain tooltip and refusal to switch; selecting a different mode invokes the lab's real POST flow, while selecting the current mode does not repeat it. The repair landed canonically in draft #1151 (`400a5646`) with a failing-first reference regression, a matching reference mock/pin and superseded documentation corrected. The lab's vendored `TopMenu.jsx` is byte-identical to that canonical commit; its only integration coverage is in `web/src/Shell.test.jsx`.
2. Bedrock Reset already guards its run-end event with `ok: !failed && !ctl.signal.aborted`; no production behavior change is needed. The previous `{ok:true}` suggestion would have reported deliberate cancellation as success. A regression instead pins the existing contract: one start, one `{ok:false}` end, no completion record and the Reset Ready verdict. An actual held browser `/bedrock` request is aborted with `net::ERR_ABORTED`, has the same events, clears the response and restores Ready. All 20 phone/overflow/locked-Real/setup/Bedrock browser checks pass with inspected light/dark screenshots; no model, AWS or tenant is called.
3. The independent second full-diff review of `c2ef99d` reported no findings. Fresh reviews of the new exact committed patch remain required because it includes this canonical re-vendor and its regressions.

## Conflict recorded

Handoff step 4 asks the Real line to say that model calls always use the AI Gateway, while requiring the same line to be true and the app supports direct providers. The UI will use truthful general wording and preserve gateway-specific facts in the appropriate route/status views.
