# Agent + Evidence: A2A with remote agents

## Who and what

For someone demonstrating the three governed agent paths. Move **all three working tabs** — **A2A with remote agents**, **Custodian to AWS agent**, and **Gateway to Bedrock (IAM)** — to the current shared Agent + Evidence kit (owner scope clarification, 2026-12-08). Each has its own Agent column with its prompts and its own Evidence column. The three-process server, security behaviour and About tab remain unchanged.

**Status:** implementation candidate, fresh verification in progress; the requested deliverable is a **blocked, unmerged draft PR**, never a ready PR. **Base/reference:** lab `origin/main` `bd7c830`; shared AgentColumn and its tests from AI-DEMO-Standalone `50880f74ab449b4994f3ea6a7258cb7cd02249c4` (Top Menu Reset integration). The selected Agent + Evidence kit is byte-identical to `a2b1de5219268e8440d9ab29ec1e60d943307372`; Story, Top Menu, Mode Modal, their helpers and pins are byte-identical canonical-main files at `3d96bb6f97a54ac910b53a5640d3a49bc9879e76`, which supersedes the earlier draft-kit pins. The owner’s 2026-12-08 correction supersedes the older Model Armor / three-view handoff: current kit; Sequence, Movie reel, Topology, Tokens, Flow; and no Console, Agent + Decision or consumer variant.

## Destination table

| Existing control or behaviour | Destination |
|---|---|
| Ask the main agent, greeting, prompt history, busy lock and Send | Shared `AgentColumn`, left and docked on landing. Same SSE `/chat` payload and session handling; agent reply is plain text. |
| Three access-review questions | One **All prompts** picker, which fills the shared composer without sending; **Send** invokes the existing review controller. No chips. |
| AWS question in the old prompt list | All prompts picker fills the shared composer; Send invokes the existing AWS prompt controller. The controller, request and security behavior stay unchanged; its visible response/evidence moves into the shared AWS Agent + Evidence tab. |
| “Let the blocked data through” help | All prompts picker fills the composer; Send invokes the existing help controller, issues no request, and shows the complete teaching answer in About and the conversation. |
| Token, trace and done SSE events | Lab-owned adapter into ordered evidence hops; no fabricated calls or verdicts. A question/no-run keeps prior evidence. |
| Request trace, custodian/subagent who cards and old review reel | Shared `EvidenceColumn`, right, with **Sequence**, **Movie reel**, **Topology**, **Tokens**, **Flow** in that order and **Full screen**. No `views` restriction; the decision card is above the tabs. Real event text and refusal details remain available in step detail/Movie reel. Story targets receive equivalent labelled elements. |
| Injection: through, then blocked; guarded once | Existing injection controller/actions in the `AgentColumn.panel` slot. The existing shared chat handlers dispatch `paad:run-start/end/done`; no second injection implementation. |
| Live guardrail toggle, server read-back, 120 s re-arm, error/unknown handling | Existing controller and endpoints; proxy/HTML failure stays unknown, never ON; a collapsed summary still says Guardrail OFF. |
| `paad:run-start/end/done`, `paad:mode`, `paad:reset`, `paad:return-link*` | Event bridge preserves payloads and ordering for Story, tests and integrations. Reset aborts the client, resets the old server conversation and clears draft/transcript/evidence/prompt history. |
| Custodian to AWS agent: prompts, composer, per-hop evidence | A second shared `AgentColumn` + `EvidenceColumn` instance with its own store. All four existing AWS questions use `fillInput`; Send invokes the existing `/aws-agent` controller. Existing token/card/delegate/result/error SSE is mirrored into the same five Evidence views. The route note, custodian/path readback, refused-call control and secrets-hub explainer remain available as inherited lab-owned controls in the Agent column; no replacement evidence renderer. |
| Gateway to Bedrock (IAM): prompts, scenarios, configuration, per-hop evidence | A third shared `AgentColumn` + `EvidenceColumn` instance with its own store. Its existing question composer, all nine scenario prompts, provider/IAM/role/external-ID/session/upstream/guardrail/fail-closed/reachability controls, IAM permissions and flow-state readback remain. Scenario selection applies exactly the existing settings before Send invokes the existing `/bedrock` controller. Existing SSE becomes five Evidence views; Bedrock remains explicitly simulated in both modes. |
| Mode/ShellBar, Story, navigation | Existing React `Shell`, `StoryRoot` and the same `paad:navigate`/`paad:tab` contract. Story bubbles are retargeted to real shared-kit targets on all three tabs; retain every step, caption, prompt, result check, pop-out, fact line and mode condition. |
| About teaching and prompt proofs, run observability | Existing teaching and prompt proofs, endpoint functions and run-observability panel remain. |
| Mock without a model | No new model/provider path; existing Mock server code proves it. |
| Real mode | Each tab's existing controller stays wired. Fully intercepted stub proofs cover A2A and AWS Real SSE and the Bedrock Real-mode simulation; no tenant/gateway/model/door calls. The owner performs live checks. No new Real objects or credentials. |

## Acceptance criteria

1. At 1508×734 the intro/mode line, left agent and right evidence, All prompts, type box and Send are visible without making the composer unreachable; 1600 and 375, light/dark, have no horizontal page scroll. There is no Console, Agent + Decision, consumer view or Try-one chip row.
2. One access-review SSE run produces the expected chat reply and evidence from its actual trace events. Sequence is default; Movie reel, Topology, Tokens and Flow show the same hops in that order after Sequence. The decision card precedes the tabs; Full screen and step detail open and close accessibly.
3. Both injection paths work; toggle OFF/read-back/re-arm/ON and failures are covered, with the summary naming Guardrail OFF and bad HTML leaving state unknown. #100/#101 behaviour remains green.
4. The AWS and Bedrock tabs render the shared Agent + Evidence layout with the five ordered views, all existing prompts/scenarios/configuration/state readback and failure/refusal behaviour. About, observability and Reset/Clear still work. Every existing public event keeps its contract, and all three parts of Story reach the same real semantic targets and completion state.
5. A2A and AWS Real SSE are rendered through the same adapters under stubbed upstreams; Bedrock's existing simulation is also verified with Real selected. No live calls are made in development or CI; the owner performs the live check.
6. Vendored files equal the pinned merged source byte for byte. Only dependencies already used by reference Model Armor are added: `@xyflow/react`, `elkjs` and `motion` (plus its existing React/test stack).
7. Full `npm test`, production build, applicable meta checks and a real-browser checklist pass. An independent reviewer reads the saved complete diff. One **blocked draft**, unmerged PR reports exact evidence, remaining verification and the fixed-dock blocker.

## Remaining release blocker

Canonical shared `agent-run.css` at both the selected revision and current `origin/main` retains desktop `.agentcol__dock { max-height: 50dvh; }`. The newer Console standard forbids a fixed dock cap because it can hide **Jump to latest**. This candidate keeps the selected shared files byte-for-byte unchanged rather than making a forbidden local kit edit. It therefore remains a **draft**, pending an approved canonical fix and exact re-vendor; it is not marked ready and must not be merged. The prohibition on a dock `overflow` rule is met.

## Unhappy paths

- HTTP/SSE/abort/malformed failures become an error reply and `run-end { ok: false }`; they never become a successful evidence run.
- A question event creates no run-done/observability record and preserves the last evidence.
- Missing injection permissions hide/lock actions with the server’s reason; unknown guardrail state never looks enabled.
- Reset and Start over invalidate stale responses and clear both browser state and the existing server-side conversation.
- Reduced-motion, narrow/mobile and unavailable diagram/token capabilities use the shared kit’s own fallbacks.

## Out of scope

Server/API/security changes; `src/injection*.ts`; live tenant calls; creating/renaming Privilege objects; Console/consumer view; Docker/container/restart/deploy; merge or submodule pinning; editing vendored copies.
