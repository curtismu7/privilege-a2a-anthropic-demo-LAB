# Final UI conversion: privilege-a2a-anthropic-demo-LAB

Date: 2026-12-07   Standard: AI-DEMO-Standalone `docs/specs/2026-11-29-final-ui-standard.md`, read at meta `8f56a3dee38b4e0561bdddec22e99d83e023e2c0`   PR: https://github.com/curtismu7/privilege-a2a-anthropic-demo-LAB/pull/98
Classification: agent run chat (own `/chat` SSE) · business story yes · Story yes · take yes · own evidence yes
State at the end: **NOT COMPLETE / DRAFT while checker and independent-review gates below remain pending.** Owner live Real verification or a written owner waiver is also required before completion.

- [x] **2 Palette and shared packages:** the page serves the exact root `standalone-ui.css`; the root file matches canonical meta bytes. top-menu, Story, mode-modal and the chat spinner were re-copied and pinned; no vendored file was hand-edited. **Evidence:** `test/finalUiConversion.test.ts` served-bytes test; canonical `cmp`; `scripts/check-ui-standard.sh`, package pin checks and full test log. The final-UI sentence-case rule supersedes the older shared-patterns uppercase-kicker example.
- [x] **3 Header:** ShellBar from the React island; tabs as nav (owner 2026-12-07). One View menu owns theme and text size; the shared mock/real segment, Demo | Story, Start over and Help remain. Shelf uses `shelfUrl` from `GET /api/shelf` and `SHELF_URL` in compose. **Evidence:** `web/src/Shell.jsx`, Shell tests and the 34-check browser flow; widths 1600, 1280, 900 and 375 in both themes. **Gate:** the shared `check-shelf-link.mjs` with ShellBar recognition from checker PR #1137 returns `OK` for this worktree; canonical `origin/main` acceptance still waits for that separate PR. The actual Shelf link is present and browser-tested; no compatibility TopMenu was added.
- [x] **4 Mode modal:** shared mode modal replaces the simulation banner. Mock names every local simulation and the absence of outbound/model calls; Real distinguishes configured direct providers from configured AI Gateway routes; its A2A and injection route names remain explicit. First-load, Got it, Escape, Story suppression and take pre-dismissal are covered. **Evidence:** `test/mockModelFree.test.ts`, Shell and Story tests, browser flow and take rehearsal.
- [x] **5 Own agent and evidence:** chat, own evidence, injection, AWS and Bedrock remain in the server-rendered TypeScript page. Send is the one red primary in its working view; selection is neutral, side stripes are at most 1 px, text is at least 13 px, evidence has no height cap, and status uses word + tone. Start over also clears the selected server conversation. The shared Ping spinner appears while an agent turn waits. Teaching moved, rather than disappeared, into About. **Evidence:** `test/finalUiConversion.test.ts`, trace/chat/injection/AWS/Bedrock suites, 34 browser checks, and inspected desktop/phone screenshots. The trace remains full-height in document flow without an inner scroller; the chat transcript and bounded observability dock scroll internally. Opening observability changes `#panel-review` to `flex:none;grid-template-rows:auto auto`. **26: exception, own evidence kept and restyled (owner 2026-12-07).** No five-view EvidenceColumn replacement was added.
- [x] **6 Story:** current shared overlay and proof/chapter effects; `nav-*` selectors drive the existing panels and the five `paad:*` run/mode/reset events remain. **Evidence:** Story tests, light/dark walk reports and Play-for-me report in the PR evidence section; `inj_*` mocks were exercised. Screenshots are stored outside the repository.
- [x] **7 Ping names:** lab-owned visitor text uses **AI Gateway** and no release label. Protected code/identifier strings are unchanged. Labels inside vendored files remain outside this lab's control. **Evidence:** caption/product-name regression test and the existing forbidden-name scans.
- [x] **8 PingAir Airlines:** replaced the closed brand PR by reapplying the shared-brand recipe to today's code in its own commit. **Evidence:** `src/vendor/brand/` is canonical and pinned; eight shared brand tests and `test/airlineDefault.test.ts` pass. Criteria 1–8:
  1. Canonical `airlineBrand.js`, copied test and pin are in `src/vendor/brand/`; this repo's mapped brand location is exercised by the full suite.
  2. Runtime names come from `AIRLINE` through `src/vendor/cast.js`, not independently chosen airline labels.
  3. Fresh default rendered output and owned Mock browser screenshots show PingAir Airlines. The shared-brand recipe's proxy screenshot is not claimed: this handoff forbids using the owner's proxy/Real lab and requires a private isolated Mock server.
  4. `findRetiredNames` covers the rendered run and relevant output; protected identifiers, paths, wire keys and dated records stay unchanged.
  5. No content-pack or customer-pack generator exists in this lab; nothing was added. The setup guide was regenerated with `npm run build:guide`.
  6. Default fictional hosts/emails use `pingair` / `pingair.example`; no flight or loyalty programme exists in this lab's story.
  7. There are no finance/health/retail packs; Real routes and object names are unchanged.
  8. README, CLAUDE.md and the driver guide name PingAir. `customer.config.example.json` does not exist; a colleague's explicit `cast.company` override remains supported.
- [x] **9 Take and e2e:** take drives the current ShellBar controls, pre-dismisses the modal and accepts an owned Mock base URL. Rehearsals require an explicit synthetic `MASK_ENV`, use current Mock responses instead of private SSE captures, and render image slides text-only. **Evidence:** `REHEARSE=1 SAMPLE=1` returned `ok: true`, `mask_leaks: 0`, `refusal_ok: true`; stills inspected in the session take directory. No recording, publication or release.
- [x] **10 Docs and registry:** README, CLAUDE.md and the driver guide describe ShellBar, the mode pop-up, View and About. The setup guide's visitor-facing gateway wording was updated, and its styled page and downloadable Markdown were regenerated with `npm run build:guide`. There is no `content-pack.json`, and no shelf entry or submodule pin was added (explicitly out of scope).
- [x] **11 Local gates:** **426 Node tests + 8 copied shared-brand tests + 256 web tests = 690 passing**, production web bundles non-empty, served/canonical stylesheet bytes equal, attribution scan zero, scoped secrets scan zero, OrbStack compose configuration valid. Air was unreachable (`air-test` exit 3), so heavy work ran locally one command at a time. Full output and exact counts are in PR #98.
- [x] **Browser proof:** 8 width/theme UI walks; 34 functional checks including both modal dismissal paths, typed question-back, chip and All prompts sends, injection off/run/on, AWS, Bedrock, About, phone navigation, evidence and server Start over. Long-name and empty-state screenshots were inspected. Screenshots are in the PR-referenced scratch directories, not the repository. The stock UI walk reported `axe unavailable`; no accessibility-clean claim is made on that basis.
- [ ] **Independent reviews:** opencode exact-diff reviewer PENDING; separate clean Claude review PENDING. PR remains draft, and is not described as reviewed, until both are resolved.

**29 / rule 32: N/A, deferred for this own-UI lab (owner 2026-12-07).** The existing chat/evidence view remains the landing view; no ConsumerViews was added.

## Checks and deliberate limitations

- `check-agent-standard`: criteria 27 and 28 PASS.
- `check-ui-patterns`: `SKIP … no pages found`. It cannot inspect a TypeScript-string page. The exact served-bytes test and real-browser flows are the page evidence, not an assertion that the checker passed.
- `check-css.sh`: baseline had 45 colour literals, one `!important` and three italics in vendored Story/setup-guide files. Current results and the exact baseline comparison are reported in PR #98; those vendored files were not edited to game the scan. `check-css` does not scan CSS strings in the TypeScript page, so dedicated page tests and browser checks cover them.
- `fleet-drift`: reads the lab's `origin/main`, not this unmerged worktree. Its old-main output is not treated as a branch regression; canonical `cmp`/pin checks prove the copied files.
- `check-shelf-link`: **OK** using the ShellBar-aware checker in separate PR #1137, invoked on this worktree path. **Canonical acceptance still waits for that checker PR**; no vendored or meta-repo edit was made in this lab.
- UI-pattern converted-page candidates: none added to `scripts/ui-pattern-converted.txt`; that file was not edited. The default TypeScript-string page cannot be inspected by that checker.

## Parked / blocked

- **PARKED / owner live Real:** the owner must run the Real checklist in PR #98 or explicitly waive it. This conversion did not call a live model, gateway, tenant, AWS service or toggle.
- **PARKED / checker:** Shelf checker ShellBar recognition, described above. `check-ui-patterns` cannot inspect this own-UI page.
- **BLOCKED:** no product-code question is currently blocked. Completion remains blocked on the two required independent reviews, the Shelf-checker outcome and owner live Real verification/waiver.

## Real mode scope

Real behaviour, doors, keys and policies were not changed or live-tested. Existing Real paths remain wired, with loopback-stub coverage for model/A2A calls, injection keys, admin toggle read-modify-write/re-arm, mode switching, run observability, redaction and Story safeguards. The exact stubbed-Real test inventory and the owner's prompts/expected outcomes are in PR #98. Every spawned-server test uses the console-safe fixture. No credential was created, found or queued.

No merge, force-push, deployment, container rebuild, submodule pin, release or live Real execution occurred.
