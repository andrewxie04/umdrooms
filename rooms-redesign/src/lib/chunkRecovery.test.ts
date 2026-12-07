import { afterEach, describe, expect, it, vi } from 'vitest';
import { isChunkLoadError, reloadOnceForChunkError } from './chunkRecovery';

describe('chunkRecovery', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('detects dynamic import errors across Safari, Chrome, and Firefox', () => {
    expect(isChunkLoadError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(
      isChunkLoadError(
        new TypeError('Failed to fetch dynamically imported module: https://umdrooms.com/assets/LegendSheet-abc.js'),
      ),
    ).toBe(true);
    expect(isChunkLoadError(new Error('error loading dynamically imported module'))).toBe(true);
    expect(isChunkLoadError(new Error('Unable to preload CSS for /assets/foo.css'))).toBe(true);
    const chunkErr = new Error('anything');
    chunkErr.name = 'ChunkLoadError';
    expect(isChunkLoadError(chunkErr)).toBe(true);

    expect(isChunkLoadError(new Error('Cannot read properties of undefined'))).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
  });

  it('reloads once and enforces the 30s cooldown guard', () => {
    const store = new Map<string, string>();
    const reload = vi.fn();
    vi.stubGlobal('window', {
      sessionStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
      },
      location: { reload },
    });

    expect(reloadOnceForChunkError(100_000)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);

    // Within 30s cooldown: should not trigger a second reload loop.
    expect(reloadOnceForChunkError(110_000)).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);

    // Past 30s cooldown: can recover again after a later deploy.
    expect(reloadOnceForChunkError(135_000)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('does not reload blindly if sessionStorage throws in restricted browsing', () => {
    const reload = vi.fn();
    vi.stubGlobal('window', {
      sessionStorage: {
        getItem: () => {
          throw new Error('SecurityError');
        },
        setItem: () => {
          throw new Error('SecurityError');
        },
      },
      location: { reload },
    });

    expect(reloadOnceForChunkError(100_000)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});
