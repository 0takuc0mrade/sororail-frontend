import { describe, expect, it } from 'vitest';

/**
 * Smoke-tests for the flat-config ignore patterns (#639).
 *
 * ESLint 9 ignores .eslintignore entirely and bare names like "dist" only
 * match a top-level directory, not nested ones. All entries must use
 * leading "**\/" globs.
 */

// eslint-disable-next-line @typescript-eslint/no-require-imports
const rawConfig: unknown[] = require('../../../eslint.config.js').default;

/** Extract the ignores array from the flat-config array. */
function getIgnores(): string[] {
  for (const entry of rawConfig) {
    if (
      entry !== null &&
      typeof entry === 'object' &&
      'ignores' in entry &&
      Array.isArray((entry as { ignores: unknown }).ignores)
    ) {
      return (entry as { ignores: string[] }).ignores;
    }
  }
  return [];
}

describe('eslint.config.js ignore patterns (#639)', () => {
  const ignores = getIgnores();

  it('has an ignores block', () => {
    expect(ignores.length).toBeGreaterThan(0);
  });

  it('every pattern that covers a directory uses a leading **/ glob', () => {
    const dirPatterns = ignores.filter((p) => !p.startsWith('**') && !p.includes('.'));
    // bare names like 'dist' or 'build' would appear here — the list must be empty
    expect(dirPatterns).toEqual([]);
  });

  it('covers dist at any depth', () => {
    expect(ignores.some((p) => p.startsWith('**/dist'))).toBe(true);
  });

  it('covers .next at any depth', () => {
    expect(ignores.some((p) => p.startsWith('**/.next'))).toBe(true);
  });

  it('covers node_modules at any depth', () => {
    expect(ignores.some((p) => p.startsWith('**/node_modules'))).toBe(true);
  });

  it('covers coverage at any depth', () => {
    expect(ignores.some((p) => p.startsWith('**/coverage'))).toBe(true);
  });
});
