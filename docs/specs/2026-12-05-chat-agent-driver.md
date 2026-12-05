# The concierge is a chat: spec

**Status:** built and verified locally 2026-12-05 (draft PR; merge on the owner's go). **Owner:** curtismu7. **Date:** 2026-12-05. **Tier:** 2 (colleagues and customers run this lab).

Written for: the builder and the independent reviewer of the `chat/agent-driver` PR. Source rules: AI-DEMO-Standalone `docs/CHAT-DRIVER-SWEEP.md` (wave 1 entry for this lab, sections 4 and 5) and `docs/specs/2026-11-29-final-ui-standard.md` §1 criterion 21 ("the agent is a chat") and 22.

## Goal
The A2A with remote agents tab opens on a chat, but the chat says nothing until you type, and its example prompts hide behind an "Example prompts" toggle that starts closed. Make the access-review concierge greet the visitor and put its prompts in view, each sending at once, without changing the engine or porting the page to React.

## What changes (`src/main-agent/ui.ts`, the page's own UI)
1. **Greeting.** Before the first turn, `#messages` holds one agent message (class `message agent greeting`) from the AirGuard Airlines access-review concierge: what it can do (who can see a system, one person's entitlements, whether a leaver still holds access), that it hands each data question to the analyst agent over A2A, and that Privilege decides each hop on its own key. It also says AirGuard Airlines is fictional (the line the old empty-chat placeholder carried). Two short lines, so it fits above the prompts at 1600x950. Not a turn for the recorded take either: `video/take.py` reads the answer as `.message.agent:not(.greeting)`, so a failed run is never read as the greeting. It is not a turn: no "Prompt n" divider, no trace card, nothing sent.
2. **Reset brings it back.** `resetAll` (the `paad:reset` event from the shared top menu) clears the conversation as today, then shows the greeting again.
3. **Try one.** A row of chips (`#try-one`, heading "Try one") with the three A2A questions, worded as the visitor asks them (the same text as the cards). A chip click calls `submit(text, '/chat')`, the one send path.
4. **All prompts.** The existing card list (`#prompts`, heading "All prompts") is shown, never hidden: the three A2A questions and the AWS agent question each with its "Proves:" line, then the "How to: let the blocked data through" card. No toggle, no `aria-expanded`, no Escape handler. A card sends at once through `submit` (the AWS card to `/aws-agent`); the How-to card adds the help text as an agent message and sends nothing.
5. **Locking.** While a run is in flight, `lock(true)` disables Send, every chip and every card; it re-enables when the run ends or on Reset (unchanged rule: one request at a time).

## Acceptance criteria (each a test in `test/`, written first)
1. The page source has the greeting in `#messages` before any run, as an agent message, naming the concierge, A2A, the analyst agent and Privilege. (`web/src/chatAgentDriver.test.js`, the page's own markup and chat script run in JSDOM; source checks in `test/promptMenu.test.ts`.)
2. After `paad:reset`, `#messages` holds exactly the greeting again and no "Prompt n" divider.
3. No `#prompt-toggle`, no `hidden` on `#prompts`, no `#messages:empty::before` placeholder.
4. A Try one chip and an All prompts card each call `fetch('/chat')` with `message` equal to the prompt text (the AWS card: `/aws-agent`); the How-to card adds the help text and calls no fetch.
5. During a run the chips and cards are disabled; afterwards they are enabled.
6. Existing tests keep passing: the three original cards byte for byte, the AWS 4th card, the How-to 5th card, `traceWho`'s card regex, Story's `#input`, `#messages .message` and `#chat` targets.

## Unhappy paths
- **Typed text the lab cannot act on** ("what's the weather"): the engine is not changed here. Record what Mock does (browser check) in the PR as an open item if it runs something instead of asking.
- **Reset mid-run:** the request is aborted (as today), the greeting comes back, prompts unlock.
- **A pick while busy:** disabled buttons do not fire; `submit` refuses anyway (`if(inflight)return`).
- **A failed run** (no model configured in Mock outside Story): the error shows as an agent error message as today; the greeting stays above it; prompts unlock.
- **Story:** Story's "last agent message" target must not pick the greeting as an answer before a run has happened. Its steps wait for `run-done` first, so after a run the newest message is the answer or the error; checked by the existing Story tests.
- **375 wide:** chips wrap, the card list scrolls inside its box, no sideways scroll.

## Out of scope
The engine (`/chat`, `/aws-agent`, heuristics, Story replay); a `caseFor`/question turn for unreadable text (a separate change, see the open item); React port or vendoring `agent-run`; the other tabs; the released video (it shows the old toggle and is not re-recorded).

## Protected
`paad:run-start`/`paad:run-end`/`paad:run-done` events, `submit`'s single path, the Mock/Real toggle, the How-to and AWS cards' behaviour, vendored shared files (top menu, story kit, run observability, reel, json pane, standalone-ui.css) untouched.

## Verification plan
Failing tests first, then the lab's gate (`npm ci && npm test && npm run build && scripts/check-ui-standard.sh`, as `.github/workflows/ci.yml` runs it) on the Air via `air-test`. Browser check (Playwright) of a worktree instance in Mock with no `.env` and an isolated HOME: 1600x950 and 375 wide, light and dark, console clean, no sideways scroll at 375, greeting, a chip and a card send, Reset brings the greeting back. The lab proxy routes to the shared container, so it cannot show the worktree instance. Draft PR; merge only on the owner's go.

## Superseded
`test/promptMenu.test.ts`'s 2026-11 cases ("the example prompts sit behind a toggle that starts closed", "an empty chat says where the prompts went") are rewritten to this behaviour; `docs/DEMO-DRIVER-GUIDE.md` no longer points at an "Example prompts" panel. The released video (`privilege-a2a-anthropic-demo-lab-video-2026-11-24`) still shows the toggle and is not re-recorded.

## Open item found while verifying (not changed here; fixed by `docs/specs/2026-12-05-mock-model-free.md`)
Typed text the lab cannot act on ("what's the weather") is not read back to a case and gets no question: in Mock the page posts `mode: "mock"`, and `/chat` uses the model-free heuristics only with a vertical profile, which this page never sends (`src/main-agent/index.ts`, `heuristic = ... && profile !== null`). So outside Story's two scripted questions every Mock question, typed or picked, takes the model path: with no model configured it ends in "Model not configured for MAIN_AGENT" (seen in the browser), and with a model key in `.env` it would send the text to that model (read from the code, not run: no key was used). That is a criterion 17 (mode honesty) and criterion 21 (text with nothing to act on asks) gap for a separate change with an engine entry point (`caseFor`, effort M).

## Evidence (2026-12-05)
- Tests first: `web/src/chatAgentDriver.test.js` 6 of 9 failing before the change (no greeting, no Try one, toggle present), `test/promptMenu.test.ts` + `test/promptRuns.test.ts` 4 failing; all passing after.
- Gate (local; the Air was unreachable, `air-test` exit 3): `npm test` 333 node tests pass, 145 web tests in 9 files pass; `npm run build` ok with both island assets; `scripts/check-ui-standard.sh` ok; `docker compose config -q` with no `.env` ok; `scripts/check-no-ai-attribution.sh` 0 and 0.
- Browser (Playwright, worktree server on 127.0.0.1:47613, Mock, no `.env`, isolated HOME; the lab proxy routes to the shared container and cannot show a worktree instance): 1600x950 and 375 wide, light and dark, no console errors, `scrollWidth` equal to the viewport at 375; greeting shown on load and alone after Reset; a chip, a card, the AWS card and the How-to card behave as above; Story "Play for me" runs Part 1's two scripted questions with no errors.
