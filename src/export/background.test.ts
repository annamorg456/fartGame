// SPEC §49.1: long renders in a background tab: MessageChannel tasks and the screen wake lock (fake environment).
import { describe, expect, it } from 'vitest';
import { holdWakeLock, nextTask, type WakeLockEnv } from './background.ts';

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

function fakeEnv(o: { fail?: boolean; throws?: boolean } = {}) {
  const log: string[] = [];
  let visible = true;
  let listener: (() => void) | null = null;
  const locks: Array<{ released: boolean; release(): Promise<void> }> = [];
  const env: WakeLockEnv = {
    wakeLock: {
      request: (type) => {
        log.push(`request ${type}`);
        if (o.throws) throw new Error('blocked');
        if (o.fail) return Promise.reject(new Error('NotAllowedError'));
        const lock = {
          released: false,
          release: () => {
            lock.released = true;
            log.push('release');
            return Promise.resolve();
          },
        };
        locks.push(lock);
        return Promise.resolve(lock);
      },
    },
    visible: () => visible,
    onVisible: (l) => {
      listener = l;
      return () => {
        listener = null;
      };
    },
  };
  return {
    env, log, locks,
    hide: () => {
      visible = false;
      // The browser releases the lock when the page is hidden.
      for (const l of locks) l.released = true;
    },
    show: () => {
      visible = true;
      listener?.();
    },
    listening: () => listener !== null,
  };
}

describe('nextTask', () => {
  it('resolves on later tasks, in order', async () => {
    const order: number[] = [];
    await Promise.all([1, 2, 3].map((n) => nextTask().then(() => order.push(n))));
    expect(order).toEqual([1, 2, 3]);
  });
});

describe('screen wake lock during a render', () => {
  it('holds a lock and releases it at the end', async () => {
    const f = fakeEnv();
    const release = holdWakeLock(f.env);
    await flush();
    expect(f.log).toEqual(['request screen']);
    release();
    await flush();
    expect(f.log).toEqual(['request screen', 'release']);
    expect(f.listening()).toBe(false);
    release();
    expect(f.log.length).toBe(2);
  });

  it('asks again when the page is visible again (the browser drops it while hidden)', async () => {
    const f = fakeEnv();
    const release = holdWakeLock(f.env);
    await flush();
    f.hide();
    f.show();
    await flush();
    expect(f.log.filter((l) => l === 'request screen').length).toBe(2);
    release();
    await flush();
    expect(f.locks.every((l) => l.released)).toBe(true);
  });

  it('releases a lock that arrives after the render ended', async () => {
    const f = fakeEnv();
    const release = holdWakeLock(f.env);
    release();
    await flush();
    expect(f.locks[0]?.released).toBe(true);
  });

  it('ignores refusals, throws and a missing API', async () => {
    for (const o of [{ fail: true }, { throws: true }]) {
      const f = fakeEnv(o);
      const release = holdWakeLock(f.env);
      await flush();
      expect(() => release()).not.toThrow();
    }
    expect(() => holdWakeLock({ visible: () => true, onVisible: () => () => undefined })()).not.toThrow();
    expect(() => holdWakeLock(null)()).not.toThrow();
  });
});
