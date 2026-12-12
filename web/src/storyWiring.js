// Story wiring: the lab's own glue between the shared Story engine (web/src/story/, vendored) and this page. It turns the script (storyScript.js) into engine
// steps and gives the engine a `host` that reads and drives the page: the tabs, the question box, the run events, the reel pop-outs. It never edits the page's
// own markup; it clicks the page's own buttons with script-made events (isTrusted is false, so Play for me is not mistaken for the viewer's own input).
//
// The page script announces runs with paad:run-start and paad:run-end ({ ok }): ok is false only when the request itself failed. A question the gateway
// blocks completes normally (the block is in the trace), so it is a run that ended ok.

import { STEPS, P2_SUM, P2_SUM2 } from './storyScript.js';

const INPUTS = { review: { input: '#input-react', send: '#review-app [data-testid=composer-send]' }, aws: { input: '#aws-input', send: '#aws-app [data-testid=composer-send]' }, bedrock: { input: '#bedrock-input', send: '#bedrock-app [data-testid=composer-send]' } };
const text = (el) => (el && el.textContent ? el.textContent.trim() : '');

/** The first sentence, never cut mid-word (the video's first_sentence). */
export function firstSentence(s, limit = 150) {
  let t = String(s || '').trim().split('\n')[0] || '';
  const cut = t.indexOf('. ');
  if (cut > 0) t = t.slice(0, cut + 1);
  if (t.length <= limit) return t;
  const head = t.slice(0, limit);
  const sp = head.lastIndexOf(' ');
  return `${sp > 0 ? head.slice(0, sp) : head}...`;
}

export function createHost({ win = window, doc = document, mode = () => 'mock', settleMs = 500 } = {}) {
  const runs = { starts: 0, ends: 0, lastOk: true };
  const waiters = new Set();   // each is (ok, reason) => void
  const timers = new Set();
  const watchers = new Set();  // onRun subscribers: told when a run starts or ends, so the bar can say whose turn it is
  const onStart = () => { runs.starts += 1; watchers.forEach((f) => f()); };
  const onEnd = (e) => {
    runs.ends += 1; runs.lastOk = e.detail ? e.detail.ok !== false : true;
    for (const w of [...waiters]) w(runs.lastOk);
    watchers.forEach((f) => f());
  };
  // A Reset empties the page: a step waiting for a run is told so (and the run's own end, which follows, finds nobody waiting).
  const onReset = () => { for (const w of [...waiters]) w(false, 'The page was reset. Press Next to carry on, or Exit.'); };
  win.addEventListener('paad:run-start', onStart);
  win.addEventListener('paad:run-end', onEnd);
  win.addEventListener('paad:reset', onReset);

  const q = (sel) => doc.querySelector(sel);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const click = (el) => { if (!el || el.disabled) throw new Error('the button is not available'); el.click(); };

  return {
    mode,
    query: q,
    mark: () => ({ starts: runs.starts, ends: runs.ends }),
    runStarted: (m) => runs.starts > m.starts,
    runInFlight: () => runs.starts > runs.ends,
    onRun: (cb) => { watchers.add(cb); return () => watchers.delete(cb); },
    waitForRun(m, timeoutMs) {
      return new Promise((resolve) => {
        const finish = (r) => { clearTimeout(t); timers.delete(t); waiters.delete(check); resolve(r); };
        const done = (ok, reason) => finish(ok ? { ok: true } : { ok: false, reason: reason || 'The run failed. Press Next to carry on, or Exit.' });
        const check = (ok, reason) => { if (reason || runs.ends > m.ends) done(ok, reason); };
        const t = setTimeout(() => finish({ ok: false, reason: 'The run did not finish in time. Press Next to carry on, or Exit.' }), timeoutMs);
        timers.add(t);
        if (runs.ends > m.ends) { done(runs.lastOk); return; }
        waiters.add(check);
      });
    },
    prefill(step) {
      if (!step.prompt || !step.prompt.text) return;
      const input = q(step.target);
      if (!input) return;
      // React owns the shared composer's value: use its prototype setter so the input event updates that state too.
      const setter = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')?.set;
      if (setter) setter.call(input, step.prompt.text); else input.value = step.prompt.text;
      input.dispatchEvent(new win.Event('input', { bubbles: true }));
    },
    send(step) {
      if (step.prompt && step.prompt.press) { click(q(step.prompt.press)); return; }
      const tab = step.tab || (q('#panel-bedrock:not([hidden])') ? 'bedrock' : q('#panel-aws:not([hidden])') ? 'aws' : 'review');
      // Compatibility outlines remain in the DOM; click the visible shared composer.
      click(q(INPUTS[tab].send) || q(INPUTS[tab].send.replace(/#(?:review|aws|bedrock)-app /, "")));
    },
    switchTab(tab) {
      // The shell owns collapsed and desktop navigation. Never click a nav link that may be display:none.
      win.dispatchEvent(new win.CustomEvent('paad:navigate', { detail: { tab } }));
    },
    assetUrl: () => null,   // no screenshot ships; a slide is text-only
    dispose() { win.removeEventListener('paad:run-start', onStart); win.removeEventListener('paad:run-end', onEnd); win.removeEventListener('paad:reset', onReset); timers.forEach(clearTimeout); timers.clear(); waiters.clear(); watchers.clear(); },
    _sleep: sleep, _settleMs: settleMs,
  };
}

// ---- finding what a bubble points at
// A run event settles before React's event batch has necessarily committed. Give its output one short,
// bounded render window; an absent result is still skipped by the engine, never replaced with older evidence.
const afterRun = (key) => ['p1_answer', 'inj_a_through', 'inj_a_blocked', 'inj_b_leaked'].includes(key);
const waitForTarget = async (target, host, waitMs, pollMs) => {
  for (let waited = 0; !target() && waited < waitMs; waited += pollMs) await host._sleep(pollMs);
  return !!target();
};
const waitForPopout = async (target, host, waitMs, pollMs) => {
  // target() returns this step's frame even before its detail opens; do not mistake stale detail for readiness.
  for (let waited = 0; !target() && waited < waitMs; waited += pollMs) await host._sleep(pollMs);
  return !!target();
};
// Every working tab uses the visible shared Sequence / MovieReel. The legacy reels stay hidden controller mirrors.
const sharedFrame = (doc, title) => {
  const byTitle = (root, selector, titleSelector) => [...doc.querySelectorAll(`${root} ${selector}`)].find((f) => text(f.querySelector(titleSelector)) === title);
  return byTitle('#evpanel', '[data-testid^=frame-]', '.rl2-thumb__t')
    || [...doc.querySelectorAll('#evpanel .sq-row')].find((f) => /^Step \d+ [,·] /.test(f.getAttribute('aria-label') || '')
      && f.getAttribute('aria-label').split(/ [,·] /)[1].split(', ')[0] === title) || null;
};
const frameByTitle = (doc, root, title) => sharedFrame(doc, title);
const lastOf = (doc, sel) => { const all = doc.querySelectorAll(sel); return all.length ? all[all.length - 1] : null; };
const BLOCKED = /content_blocked|blocked by security policy/i;   // the video's own test for "the gateway blocked it"

// The page-state checks take.py makes before it claims a result. Mock skips the sum checks (its stand-in answers in its own words), as the video's sample does.
function checks(doc, host) {
  const answer = () => text(lastOf(doc, '#aws-app [data-testid=turn-answer-text]'));
  const state = (id) => text(doc.getElementById(`aws-s-${id}`));
  const bk = (id) => { const n = doc.getElementById(`bedrock-n-${id}`); return { state: n ? n.dataset.state : '', word: text(doc.getElementById(`bedrock-s-${id}`)) }; };
  return {
    sum1: () => host.mode() === 'mock' || answer().replace(/,/g, '').includes(P2_SUM),
    sum2: () => host.mode() === 'mock' || (answer().replace(/,/g, '').includes(P2_SUM2) && /even/i.test(answer())),
    refusal: () => answer().startsWith('HTTP 401') && (host.mode() === 'mock' ? state('aws').startsWith('stopped') : state('gateway').startsWith('refused') && state('aws') === 'not reached'),
    // The Bedrock tab (simulated in every mode): each result is read from the flow nodes the run set, never from a scenario's name.
    bedrockOwn: () => bk('sts').word === 'not used (own role)' && bk('model').state === 'ok' && bk('guard').word === 'off',
    bedrockDenied: () => bk('guard').word === 'blocked (denied topic)' && bk('model').state === 'skipped',
    bedrockFailClosed: () => bk('guard').state === 'blocked' && bk('guard').word.startsWith('unreachable') && bk('model').state === 'skipped',
    bedrockUninspected: () => bk('guard').state === 'skipped' && bk('guard').word.startsWith('not inspected') && bk('model').state === 'ok',
  };
}

function targetFor(doc, t, host, win = window) {
  if (!t) return null;
  if (typeof t === 'string') return t;
  if (t.frame) return () => frameByTitle(doc, t.root, t.frame);
  if (t.lastMessage) {   // the newest shared agent answer; an error is never quoted as an answer
    return () => { const e = lastOf(doc, '#review-app [data-testid=turn-answer-text]'); const turn = win.__storyReviewStore?.turns.at(-1); return e && turn && turn.status !== 'error' ? e : null; };
  }
  if (t.lastTurn) {   // the newest injection run only: the label belongs to this key, even when the guardrail was off
    return () => {
      const turn = win.__storyReviewStore?.turns.at(-1);
      const list = lastOf(doc, '#review-app [data-testid=turn] .injection-turns');
      const e = t.guard === 'unguarded' ? list?.firstElementChild : list?.lastElementChild;
      if (!turn?.injectionTurns?.length || e?.parentElement?.children.length !== turn.injectionTurns.length) return null;
      const outcome = e?.dataset.outcome;
      // Paired "through, then blocked" and the one guarded-key run deliberately speak to different outcomes.
      return turn.injectionTurns.length === (t.guard === 'guarded' && t.lastTurn === 'leaked' ? 1 : 2) && outcome === t.lastTurn ? e : null;
    };
  }
  if (t.selector) {
    const check = t.check ? checks(doc, host)[t.check] : null;
    if (t.sharedAnswer) return () => {
      const store = win.__storyAwsStore, turn = store?.turns.at(-1);
      const e = lastOf(doc, '#aws-app [data-testid=turn-answer-text]');
      return e && turn && turn.status !== 'error' && (!check || check()) ? e : null;
    };
    if (t.sharedBlocked) return () => {
      const hops = win.__storyBedrockStore?.run.hops || [];
      const e = hops.some((h) => h.verdict === 'deny') ? doc.querySelector('#bedrock-app [data-testid=verdict-banner]') : null;
      return e && (!check || check()) ? e : null;
    };
    if (t.sharedResult) return () => {
      const hop = win.__storyAwsStore?.run.hops.find((h) => h.kind === 'result-hop');
      return hop && (!check || check()) ? sharedFrame(doc, hop.title) : null;
    };
    return () => { const e = doc.querySelector(t.selector); return e && !(t.unless && e.classList.contains(t.unless)) && (!check || check()) ? e : null; };
  }
  if (t.last) {
    return () => {
      if (t.only === 'blocked') {
        const store = win.__storyReviewStore;
        const sharedBlock = store ? (store.run.hops || []).some((h) => h.verdict === 'deny' && BLOCKED.test(`${h.label} ${h.detail} ${h.response}`)) : BLOCKED.test(text(doc.getElementById('trace')));
        // A denied transport step is not a guardrail block. With the shared view, both the visible verdict and actual block detail must agree.
        if (!sharedBlock) return null;
      }
      return lastOf(doc, t.last) || (t.fallback ? lastOf(doc, t.fallback) : null);
    };
  }
  return null;
}

// ---- the reel pop-outs: open a frame's detail, point at one section of it, close it again
function popoutHooks(doc, win, po, host) {
  let scrollTimer = null;
  // All three working tabs now select the shared kit's own step detail.
  const review = true;
  const openDialog = () => {
    if (review) {
      const n = frameByTitle(doc, po.root, po.frame)?.getAttribute('data-hop-index') || frameByTitle(doc, po.root, po.frame)?.getAttribute('aria-label')?.match(/^Step (\d+)[,·]/)?.[1];
      const d = doc.querySelector('#evpanel [data-testid=step-detail]');
      // A reel's title is a short label; shared StepDetailPanel's own aria-label carries the hop number.
      return d && d.getAttribute('aria-label') === `Step ${n} detail` ? d : null;
    }
    const d = doc.querySelector('.reel-dialog'); const bd = d && d.closest('.reel-backdrop'); return d && !(bd && bd.hidden) ? d : null;
  };
  const section = (dlg) => {
    // The kit owns one Request/Response column. Its decoders and JSON panes hold these recorded fields; retain the caption's semantic target.
    const title = ({ 'The call': 'Request', 'What came back': 'Response', 'The token': 'Response', 'The challenge': 'Response' })[po.section] || po.section;
    const col = [...dlg.querySelectorAll('.sdp__col')].find((s) => [...s.querySelectorAll('h4')].some((h) => text(h) === title));
    if (!col) return dlg;
    const heading = [...col.querySelectorAll('h4')].find((h) => text(h) === title);
    heading.id ||= `story-evidence-${title.toLowerCase()}`;
    return heading;
  };
  // The shared Sequence is SVG: its <g role=button> has no HTMLElement.click() in any browser.
  // Play's untrusted-event rule applies here too; keep the page's own handler, not a second selection path.
  const activate = (frame) => frame.dispatchEvent(new win.MouseEvent('click', { bubbles: true, composed: true }));
  return {
    // No such frame in this run: null (the step is skipped). Frame there, pop-out not open yet: the frame itself (buildSteps waits, then before() opens it).
    target: () => { if (!frameByTitle(doc, po.root, po.frame)) return null; const dlg = openDialog(); return dlg ? section(dlg) : frameByTitle(doc, po.root, po.frame); },
    async before() {
      const frame = frameByTitle(doc, po.root, po.frame);
      if (!frame) return;   // this run has no such frame: the step is skipped quietly; only a frame that will not open is worth a warning
      const selectFrame = () => { frame.scrollIntoView({ block: 'nearest' }); activate(frame); };
      selectFrame();
      await host._sleep(100); // one in-flight reveal commit may supersede this explicit Story selection
      for (let i = 0; i < 30 && !openDialog(); i += 1) {
        await host._sleep(100);
        // A pending controller effect can replace this explicit selection. Reassert only the frame this Story step requested.
        if (!openDialog()) selectFrame();
      }
      if (!openDialog()) throw new Error('the pop-out did not open');
      await host._sleep(host._settleMs);
      if (po.scrollAfter) {   // a long table: scroll the pop-out while the bubble is up, so the rest is seen
        scrollTimer = setTimeout(() => { const b = doc.querySelector('.reel-dialog__body'); if (b && b.scrollTo) b.scrollTo({ top: b.scrollHeight, behavior: 'smooth' }); }, po.scrollAfter * 1000);
      }
    },
    after() { clearTimeout(scrollTimer); if (review) doc.querySelector('#evpanel [aria-label="Close step detail"]')?.click(); else if (win.Reel && win.Reel.close) win.Reel.close(); },
  };
}

// ---- the live fact lines a bubble shows (what the video's take read from the page)
function linesFor(doc, step, win = window) {
  const agentAnswer = () => { const e = lastOf(doc, '#review-app [data-testid=turn-answer-text]'); return win.__storyReviewStore?.turns.at(-1)?.status !== 'error' ? text(e) : ''; };
  const states = () => ['custodian', 'main', 'gateway', 'aws'].map((id) => `${id}: ${text(doc.getElementById(`aws-s-${id}`))}`).join(' · ');
  if (step.askLine) return () => [step.askLine];
  switch (step.lines) {
    case 'redacted': return () => {
      const store = win.__storyReviewStore;
      const hops = store ? (store.run.hops || []) : [];
      const t = store ? hops.map((h) => `${h.label} ${h.detail} ${h.response}`).join('\n') : text(doc.getElementById('trace'));
      if (!t.includes('REDACTED')) return [];
      // Caption provenance belongs to the retained hops, not the currently selected mode (which may have changed since this run).
      const simulated = store ? hops.length > 0 && hops.every((h) => h.source === 'mock') : t.includes('simulated (no model call)');
      return [simulated ? 'the recorded shape shows the email as [REDACTED:pii]' : 'the email came back as [REDACTED:pii]'];
    };
    case 'answer1': return () => [firstSentence(agentAnswer())];
    case 'routeMode': return () => [firstSentence(text(doc.getElementById('aws-mode')))];
    case 'answeredIn': return () => { const at = win.__storyAwsStore?.run.hops.find((h) => h.kind === 'result-hop')?.fact; return at ? [`answered in ${at}`] : []; };
    case 'flowStates': return () => [states()];
    case 'answer2': return () => [firstSentence(text(lastOf(doc, '#aws-app [data-testid=turn-answer-text]')))];
    case 'bedrockPerms': return () => { const shown = [...doc.querySelectorAll('#bedrock-perms li')].filter((li) => !li.hidden).map((li) => text(li.querySelector('code')).split(' ')[0]); return shown.length ? [`shown now: ${shown.join(', ')}`] : []; };
    default: return undefined;
  }
}

// ---- conditions
const CONDITIONS = {
  // The token and sign-in-metadata frames exist only on the live route (the video's own condition).
  awsLive: (doc) => () => text(doc.getElementById('aws-mode')).startsWith('LIVE'),
  // The injection demo and its live toggle, only when the page offers them in this mode (set from GET /api/injection; not "enabled", which a run in flight also clears).
  injRun: (doc) => () => { const e = doc.getElementById('inj'); return !!e && e.dataset.runReady === 'yes'; },
  injToggle: (doc) => () => { const e = doc.getElementById('inj'); return !!e && e.dataset.toggleReady === 'yes' && e.dataset.runReady === 'yes'; },
};

// Steps left out of the walk-through. None now: the observability scene is the live panel (a Story-only bubble), and the video's captured slide is not in the script.
export const NOT_YET = [];

/** The script as engine steps. `captions` is /api/story; it supplies the Mock closing slide's replacement lines. */
export function buildSteps({ captions, host, doc = document, win = window, script = STEPS, notYet = NOT_YET }) {
  let tab;   // a step with no tab of its own belongs to the last tab named before it, so Back always shows the right panel
  return script.filter((s) => !notYet.includes(s.key)).map((s) => {
    if (s.tab) tab = s.tab;
    const step = { key: s.key, type: s.type, trigger: s.trigger, modes: s.modes, sampleKey: s.sampleKey, prefer: s.prefer, place: s.place, fixedSecs: s.fixedSecs, frameTimeoutMs: s.frameTimeoutMs, tab };
    if (s.prompt) step.prompt = s.prompt;
    if (s.when) step.when = CONDITIONS[s.when](doc);
    if (s.type === 'bubble') {
      if (s.target && s.target.open) {   // a <details> to open first (the observability drawer); nothing to close afterwards
        step.before = async () => { const d = doc.querySelector(s.target.open); if (d) d.open = true; await host._sleep(150); };
      }
      if (s.popout) {
        Object.assign(step, popoutHooks(doc, win, s.popout, host));
        const target = step.target, before = step.before;
        step.before = async () => { await waitForPopout(target, host, s.frameTimeoutMs ?? 10000, 50); await before(); };
      } else step.target = targetFor(doc, s.target, host, win);
      if (!s.popout && !s.target?.open) {
        const target = step.target;
        const disclosure = typeof target === 'string' ? doc.querySelector(target)?.closest('details.tab-settings') : null;
        // Prepare a Settings target, not step.before: frame waits and scene availability call this resolver first.
        // A computed { selector, check } target resolves dynamically too. Keep the engine's ordinary string-target contract.
        if (typeof target === 'function' || disclosure) step.target = () => {
          const found = typeof target === 'string' ? doc.querySelector(target) : target();
          const disclosure = found?.closest('details.tab-settings');
          if (disclosure) disclosure.open = true;
          return found;
        };
      }
      // A run's event listeners may enqueue its React commit just after the engine resolves.
      if (['answer', 'second_answer', 'b_denied_blocked'].includes(s.key)) {
        const target = step.target, before = step.before;
        step.before = async () => { await waitForTarget(target, host, host._settleMs, 20); if (before) await before(); };
      }
      if (afterRun(s.key)) {
        const target = step.target;
        const before = step.before;
        step.before = async () => { await waitForTarget(target, host, host._settleMs, 20); if (before) await before(); };
      }
      if (s.key.startsWith('inj_')) {   // the injection panel is a closed <details>: open it before a bubble points into it
        const before = step.before;
        step.before = async () => { const d = doc.getElementById('inj'); if (d) d.open = true; if (before) await before(); };
      }
      const lines = linesFor(doc, s, win);
      if (lines) step.lines = lines;
    }
    if (s.key === 'closing') {   // the simulated run never claims a live one: its two replaced lines come from the Mock wording
      step.transform = (slide, mode) => (mode === 'mock'
        ? { ...slide, lead: captions.steps.sample_closing_lead.text, colA: { ...slide.colA, lines: [captions.steps.sample_closing_bullet.text, ...slide.colA.lines.slice(1)] } }
        : slide);
    }
    return step;
  });
}
