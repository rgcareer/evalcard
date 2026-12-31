import { describe, expect, it } from 'vitest';

import { mapInOrder } from '../src/lib/pool.js';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('mapInOrder', () => {
  it('returns results in input order whatever order the calls finish in', async () => {
    const out = await mapInOrder([30, 1, 15], 3, async (ms) => {
      await sleep(ms);
      return ms * 2;
    });
    expect(out).toEqual([60, 2, 30]);
  });

  it('never runs more than the limit at once', async () => {
    let inFlight = 0;
    let peak = 0;
    await mapInOrder(Array.from({ length: 9 }), 2, async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await sleep(2);
      inFlight -= 1;
    });
    expect(peak).toBe(2);
  });

  it('handles an empty list', async () => {
    expect(await mapInOrder([], 4, () => Promise.resolve(1))).toEqual([]);
  });

  it('rejects with the first error and starts nothing after it', async () => {
    const started: number[] = [];
    const run = mapInOrder([0, 1, 2, 3, 4, 5], 2, async (n) => {
      started.push(n);
      await sleep(n === 0 ? 1 : 10);
      if (n === 0) throw new Error('boom');
      return n;
    });
    await expect(run).rejects.toThrow('boom');
    await sleep(30);
    expect(started).toEqual([0, 1]);
  });
});
