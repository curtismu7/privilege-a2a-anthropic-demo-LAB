// Mock's one handler for typed and picked text (final UI standard §1 criterion 21, "one handler for typed and picked text"; spec
// docs/specs/2026-12-05-mock-model-free.md). Send, a Try one chip, an All prompts card and Story all post to /chat; in Mock the text is read here to one
// case the lab can run (a simulated run, src/storyReplay.ts) or to a question back from the concierge, which runs nothing. Never a default case.
// Nothing here calls a model or the network.

export type MockCaseId = 'resource' | 'carol' | 'erin' | 'bob';
export interface MockCase { id: MockCaseId; prompt: string; label: string; subject: RegExp }

// The prompts are the page's own (Try one / All prompts, src/main-agent/ui.ts) and Story's (web/src/storyScript.js); test/mockChat.test.ts keeps them equal.
export const MOCK_CASES: readonly MockCase[] = [
  { id: 'resource', prompt: 'Review access on passenger-records-db', label: 'access on passenger-records-db', subject: /\bpassenger[\s-]*records?([\s-]*db)?\b/ },
  { id: 'carol', prompt: 'List all entitlements for Carol Nguyen', label: "Carol Nguyen's entitlements", subject: /\bcarol\b|\bnguyen\b/ },
  { id: 'erin', prompt: 'Is Erin Walsh offboarding, and what access does she still hold?', label: 'whether Erin Walsh is offboarding and what she still holds', subject: /\berin\b|\bwalsh\b/ },
  { id: 'bob', prompt: 'What can Bob Reyes reach?', label: 'what Bob Reyes can reach', subject: /\bbob\b|\breyes\b/ },
];

// Mock only reviews access: a request to change it is not something the lab can run, so the concierge asks instead of running a read in its place.
// A text that opens as a question or a read ("who can delete…", "has Erin's access been revoked?", "show me…") is a review, not a change; "give me" reads.
const ASKS = /^(who|which|what|when|where|why|how|is|are|was|were|does|do|did|has|have|had|list|show|review|tell|check|audit|find|look)\b/;
const POLITE = /^(please |(can|could|would|will) you (please )?|i (need|want) you to |i'd like you to )+/;
const CHANGE = /\b(grant(ed|ing)?|giv(e|es|en|ing)|gave|add(s|ed|ing)?|assign(s|ed|ing)?|revok(e|es|ed|ing)|remov(e|es|ed|ing)|delet(e|es|ed|ing)|disabl(e|es|ed|ing)|suspend(s|ed|ing)?|terminat(e|es|ed|ing)|deprovision(s|ed|ing)?|extend(s|ed|ing)?|promot(e|es|ed|ing)|elevat(e|es|ed|ing)|downgrad(e|es|ed|ing)|modif(y|ies|ied|ying)|chang(e|es|ed|ing)|updat(e|es|ed|ing)|reset(s|ting)?|(un)?lock(s|ed|ing)?)\b|\b(open|create|file|raise|submit) (a |an )?(new )?ticket\b|\bmake\b.*\b(admin|owner|deployer|reader)\b/;
const asksForChange = (t: string): boolean => {
  const s = t.replace(/\bgive me\b/g, 'show me').replace(POLITE, '');
  return !ASKS.test(s) && CHANGE.test(s);
};
// A person's case runs only when the text is about access; "who is Erin's manager?" names her but asks something the lab cannot answer.
const ABOUT_ACCESS = /\b(access|reach|hold|holds|held|entitle\w*|grants?|roles?|permissions?|privileges?|rights|offboard\w*|leaver|leaving|review|audit|systems?|resources?)\b/;

const norm = (s: string): string => s.trim().replace(/\s+/g, ' ').toLowerCase();
const [R, C, E] = MOCK_CASES.map(c => `"${c.prompt}"`);
const OFFER = `${R}, ${C} or ${E}`;

/** The case a Mock text names, or the concierge's question when it names none, two, or asks for a change. */
export function caseFor(text: string): { case: MockCaseId } | { question: string } {
  const t = norm(text);
  if (!/[a-z]/.test(t)) return { question: `I didn't catch a question there. In Mock I can run ${OFFER}. Which one should I run?` };
  const exact = MOCK_CASES.find(c => norm(c.prompt) === t);
  if (exact) return { case: exact.id };
  if (asksForChange(t)) return { question: `I review access here; I don't change it, so nothing ran. I can run ${OFFER}. Should I run one of those instead?` };
  const named = MOCK_CASES.filter(c => c.subject.test(t));
  const only = named.length === 1 ? named[0] : undefined;
  if (only && (only.id === 'resource' || ABOUT_ACCESS.test(t))) return { case: only.id };
  if (only) return { question: `I can only review access here, so nothing ran. To see ${only.label}, ask "${only.prompt}". Should I run that?` };
  if (named.length > 1) return { question: `That asks about ${named.map(c => c.label).join(' and ')}. I run one review at a time: which one first?` };
  return { question: `I can't tell which access review you mean, so nothing ran. In Mock I can run ${OFFER}. Which one?` };
}

/**
 * Which path a /chat request takes. `heuristics` is unchanged (a vertical profile, model-free delegation for API callers). Otherwise a body that names
 * Mock (or heuristics with no profile), or names no mode while the header says Mock, is Mock: the handler above, no model, nothing off this machine.
 * Anything else is Real, unchanged. A body that names its mode wins over the stored one, as before.
 */
export function chatPath(body: { mode?: unknown }, uiMode: 'mock' | 'real', hasProfile: boolean): 'heuristics' | 'mock' | 'real' {
  if (hasProfile && (body.mode === 'heuristics' || (body.mode === undefined && uiMode === 'mock'))) return 'heuristics';
  if (body.mode === 'mock' || body.mode === 'heuristics' || (body.mode === undefined && uiMode === 'mock')) return 'mock';
  return 'real';
}

/** Mock for a route that carries no profile (/aws-agent): the same rule as /chat. The AWS tab sends no mode, so the header's choice decides. */
export const isMock = (body: { mode?: unknown }, uiMode: 'mock' | 'real'): boolean => chatPath(body, uiMode, false) === 'mock';
