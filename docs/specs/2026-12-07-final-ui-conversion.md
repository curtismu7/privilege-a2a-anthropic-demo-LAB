# Final UI conversion for Privilege A2A: spec

**Status:** implementation spec, owner handoff 2026-12-07. **Owner:** curtismu7. **Tier:** 2.

## What and for whom

Convert the existing server-rendered TypeScript page and React islands to the final UI standard for colleagues demonstrating a governed A2A access review. Preserve the TypeScript page, chat, SSE run events, evidence, injection controls, Real routes, Story and recorded take. Use the current shared stylesheet, ShellBar/TopMenu, mode modal, Story and Ping spinner byte for byte. Move the business story to PingAir Airlines through the shared brand file. Criterion 26 is excepted and consumer-first/rule 32 is deferred by the owner.

## Acceptance criteria

- Tests written before implementation cover served stylesheet bytes, ShellBar/navigation and current control ids, the first-load mode modal, themed lab CSS, server-side Start over, the shared spinner, teaching moved into About, and PingAir in rendered/runtime text.
- The served page contains exactly the bytes of the root `standalone-ui.css`; the root file and pin match canonical `shared/standalone-ui.css`.
- The header is one 59px row from 600px up and at most 64px at 375, has the catalogue controls and nav, and has no lab CSS on kit bar classes.
- Mock is offline, the mode modal tells the truth for each mode, and selecting Real still chooses the Real request path. All Real verification uses loopback stubs and the console-safe fixture.
- Chat, evidence, injection, AWS and Bedrock remain usable; only the transcript scrolls; Send is the sole red primary in its view; evidence has no height cap.
- About retains the wiring and prompt teaching text. Story targets, run events, captions and take selectors stay in step; Story Play for me and take rehearsal pass against an owned isolated Mock server.
- All handoff section 4 checks, browser widths/themes/tabs, independent exact-diff review, conversion record and both status rows are complete before the draft is marked ready.

## Unhappy paths

- Unavailable Real stays locked, explains setup without a bar extra, and never falls back to Mock after a failure.
- A dismissed modal stays dismissed per mode/session; Escape restores focus; Story suppresses it and the take pre-dismisses it.
- Aborted or unmatched chat leaves no phantom run evidence; Start over aborts local work and clears the server conversation.
- Narrow, dark, large-text and long-name layouts neither clip nor wrap the header; evidence never gains a height cap.
- A missing Story chunk leaves Demo usable. No upstream failure may trigger a retry or a live toggle.

## Out of scope

No EvidenceColumn/five-view conversion, ConsumerViews, Real behaviour changes, Privilege object changes, live tenant/gateway/AWS calls, dependency additions, deployment, merge, pin PR, or new recording. No edits to vendored component bytes.
