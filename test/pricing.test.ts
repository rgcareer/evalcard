import { describe, expect, it } from 'vitest';

import { estimateCostUsd, estimateRunCostUsd, LIST_PRICES } from '../src/lib/pricing.js';

describe('estimateCostUsd', () => {
  it('prices input and output tokens per million', () => {
    // 1M input at $4 plus 0.5M output at $20.
    expect(
      estimateCostUsd('claude-opus-5-6', { inputTokens: 1_000_000, outputTokens: 500_000 }),
    ).toBe(14);
    expect(
      estimateCostUsd('claude-haiku-5-5', { inputTokens: 10_000, outputTokens: 2_000 }),
    ).toBeCloseTo(0.002, 12);
  });

  it('returns null for a model with no listed price, and 0 when nothing was used', () => {
    expect(estimateCostUsd('my-finetune', { inputTokens: 10, outputTokens: 10 })).toBeNull();
    expect(estimateCostUsd('my-finetune', { inputTokens: 0, outputTokens: 0 })).toBe(0);
  });

  it('lists the default models', () => {
    expect(LIST_PRICES['claude-sonnet-5-6']).toEqual({ inputPerMTok: 2, outputPerMTok: 10 });
    expect(LIST_PRICES['claude-opus-5-6']).toEqual({ inputPerMTok: 4, outputPerMTok: 20 });
  });
});

describe('estimateRunCostUsd', () => {
  const usage = {
    answers: { inputTokens: 2_000, outputTokens: 1_000 },
    judge: { inputTokens: 5_000, outputTokens: 1_000 },
  };

  it('adds the assistant and judge costs', () => {
    expect(estimateRunCostUsd('claude-sonnet-5-6', 'claude-opus-5-6', usage)).toBeCloseTo(
      0.004 + 0.01 + 0.02 + 0.02,
      12,
    );
  });

  it('is null when either model that was used has no listed price', () => {
    expect(estimateRunCostUsd('claude-sonnet-5-6', 'unknown-judge', usage)).toBeNull();
    const noJudge = { ...usage, judge: { inputTokens: 0, outputTokens: 0 } };
    expect(estimateRunCostUsd('claude-sonnet-5-6', 'unknown-judge', noJudge)).toBeCloseTo(
      0.014,
      12,
    );
  });
});
