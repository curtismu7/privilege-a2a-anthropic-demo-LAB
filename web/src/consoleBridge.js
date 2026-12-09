// The three tab pages and the lab's one ShellBar live in separate React roots. Each page's ConsoleViews reports its view and its
// kit-only header controls here (externalHeader); the Shell reads the visible tab's entry. Nothing else flows through it.
let state = { story: false, tabs: {} };
const listeners = new Set();
const emit = () => { for (const l of listeners) l(); };
export const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l); };
export const getSnapshot = () => state;
export function publishView(tab, view, extra) { state = { ...state, tabs: { ...state.tabs, [tab]: { view, extra } } }; emit(); }
export function setStory(on) { if (state.story === Boolean(on)) return; state = { ...state, story: Boolean(on) }; emit(); }
export function forgetTab(tab) { if (!state.tabs[tab]) return; const tabs = { ...state.tabs }; delete tabs[tab]; state = { ...state, tabs }; emit(); }
export const resetBridge = () => { state = { story: false, tabs: {} }; emit(); };
