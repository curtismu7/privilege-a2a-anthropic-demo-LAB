# Agent + Evidence: A2A with remote agents

## Who and what

For someone demonstrating the A2A access review. Move only its **A2A with remote agents** review panel to the shared Agent + Evidence components, matching the owner-supplied Model Armor layout. The three-process server, security behaviour and other tabs remain unchanged.

**Base/reference:** lab `origin/main` `bd7c830`; shared files AI-DEMO-Standalone `origin/main` `af753a3a5563adc55a2e0f62225bc029653f6df3`; Model Armor `origin/main` `b2c81e9430915d68bdf523b5fb04f88c4cde2a96`.

## Destination table

| Existing control or behaviour | Destination |
|---|---|
| Ask the main agent, greeting, prompt history, busy lock and Send | Shared `AgentColumn`, left and docked on landing. Same SSE `/chat` payload and session handling; agent reply is plain text. |
| Three access-review questions | **Try one** chips and **All prompts** picker, through one run handler. |
| AWS question in the old prompt list | All prompts picker, same `/aws-agent` request, now in the shared conversation/evidence; the existing AWS tab is unchanged. |
| “Let the blocked data through” help | All prompts picker; the complete teaching answer stays in About and the conversation. |
| Token, trace and done SSE events | Lab-owned adapter into ordered evidence hops; no fabricated calls or verdicts. A question/no-run keeps prior evidence. |
| Request trace, custodian/subagent who cards and old review reel | Shared `EvidenceColumn`, right, with **Sequence**, **Movie reel**, **Flow** and **Full screen** as in the reference. Real event text and refusal details remain available in step detail/Movie reel. Story targets receive equivalent labelled elements. |
| Injection: through, then blocked; guarded once | Existing injection controller/actions in the `AgentColumn.panel` slot. The existing shared chat handlers dispatch `paad:run-start/end/done`; no second injection implementation. |
| Live guardrail toggle, server read-back, 120 s re-arm, error/unknown handling | Existing controller and endpoints; proxy/HTML failure stays unknown, never ON; a collapsed summary still says Guardrail OFF. |
| `paad:run-start/end/done`, `paad:mode`, `paad:reset`, `paad:return-link*` | Event bridge preserves payloads and ordering for Story, tests and integrations. Reset aborts the client, resets the old server conversation and clears draft/transcript/evidence/prompt history. |
| Mode/ShellBar, Story, navigation | Existing React `Shell`, `StoryRoot` and the same `paad:navigate`/`paad:tab` contract. Story bubbles are retargeted to the new semantic elements; each beat must find a real target. |
| AWS and Bedrock tabs, About teaching and prompt proofs, run observability | Existing markup/scripts and server functions, unchanged other than removing the superseded review-only styles/scripts. |
| Mock without a model | No new model/provider path; existing Mock server code proves it. |
| Real mode | Same React adapter reads the existing mode and SSE sources. Real is tested only with stubbed upstreams; no tenant/gateway/model/door calls. No new Real objects or credentials. |

## Acceptance criteria

1. At 1508×734 the intro/mode line, left agent and right evidence, Try one, All prompts, type box and Send are visible without making the composer unreachable; 1600 and 375, light/dark, have no horizontal page scroll.
2. One access-review SSE run produces the expected chat reply and evidence from its actual trace events. Sequence is default; Movie reel and Flow show the same hops; Full screen opens and closes accessibly.
3. Both injection paths work; toggle OFF/read-back/re-arm/ON and failures are covered, with the summary naming Guardrail OFF and bad HTML leaving state unknown. #100/#101 behaviour remains green.
4. AWS prompt, AWS/Bedrock panels, About, observability, Reset/Clear, and Story still work. Every existing public event keeps its contract.
5. Real SSE is rendered through the same adapter under stubbed upstreams; no live calls are made in development or CI.
6. Vendored files equal the pinned merged source byte for byte. Only dependencies already used by reference Model Armor are added: `@xyflow/react`, `elkjs` and `motion` (plus its existing React/test stack).
7. Full `npm test`, production build, applicable meta checks and a real-browser checklist pass. An independent reviewer reads the saved complete diff. One ready, unmerged PR reports evidence and any remaining issue.

## Unhappy paths

- HTTP/SSE/abort/malformed failures become an error reply and `run-end { ok: false }`; they never become a successful evidence run.
- A question event creates no run-done/observability record and preserves the last evidence.
- Missing injection permissions hide/lock actions with the server’s reason; unknown guardrail state never looks enabled.
- Reset and Start over invalidate stale responses and clear both browser state and the existing server-side conversation.
- Reduced-motion, narrow/mobile and unavailable diagram/token capabilities use the shared kit’s own fallbacks.

## Out of scope

Server/API/security changes; `src/injection*.ts`; live tenant calls; creating/renaming Privilege objects; Console/consumer view; Docker/container/restart/deploy; merge or submodule pinning; editing vendored copies.
