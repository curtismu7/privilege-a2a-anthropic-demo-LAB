import "@testing-library/jest-dom/vitest";

// jsdom has no layout observers or scrolling. Shared Story tests read these browser APIs and mock their effects.
globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
if (typeof window !== "undefined") {
  window.Element.prototype.scrollIntoView = window.Element.prototype.scrollIntoView || function scrollIntoView() {};
  window.scrollTo = () => {};
}

// Some Node versions expose a half-working global localStorage that shadows jsdom's; use a plain in-memory one
// (the shared JsonPane keeps its Form | JSON choice there).
if (typeof globalThis.localStorage?.clear !== "function") {
  const store = new Map();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k), clear: () => store.clear() },
  });
}
