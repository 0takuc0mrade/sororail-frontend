import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, vi } from "vitest";

// ── matchMedia ────────────────────────────────────────────────────────────────
// jsdom does not implement window.matchMedia. Stub it once so components that
// read the system colour-scheme preference do not throw.
Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

// ── Clipboard ─────────────────────────────────────────────────────────────────
// navigator.clipboard is undefined in jsdom. Provide a writable mock so any
// test can spy on writeText / readText without an Object.defineProperty dance.
const clipboardWriteText = vi.fn().mockResolvedValue(undefined);
const clipboardReadText  = vi.fn().mockResolvedValue("");

Object.defineProperty(navigator, "clipboard", {
  writable: true,
  configurable: true,
  value: {
    writeText: clipboardWriteText,
    readText:  clipboardReadText,
  },
});

// ── localStorage / sessionStorage ────────────────────────────────────────────
// jsdom ships a real Storage implementation, but tests that call
// vi.stubGlobal("window", …) replace it. Reset both stores between tests so
// residual entries never leak across suites.
beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

// Reset the clipboard mocks between tests so call counts don't accumulate.
afterEach(() => {
  clipboardWriteText.mockClear();
  clipboardReadText.mockClear();
});
