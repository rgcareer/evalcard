// Cost estimate from token counts. These are list prices on the Claude API in
// US dollars per million tokens, read from the pricing page on 2026-12-30:
// https://platform.claude.com/docs/en/about-claude/pricing
//
// The estimate is input and output tokens at the base rate. It ignores batch
// and cache discounts, which evalcard does not use, and the higher rate that
// Claude Haiku 5.5 charges for prompts above 100,000 tokens. Your invoice is
// the source of truth.

import type { RunUsage, TokenUsage } from './types.js';

export interface ModelPrice {
  inputPerMTok: number;
  outputPerMTok: number;
}

const price = (inputPerMTok: number, outputPerMTok: number): ModelPrice => ({
  inputPerMTok,
  outputPerMTok,
});

export const LIST_PRICES: Readonly<Record<string, ModelPrice>> = {
  'claude-fable-5-2': price(8, 40),
  'claude-fable-5-1': price(10, 50),
  'claude-fable-5': price(10, 50),
  'claude-opus-5-6': price(4, 20),
  'claude-opus-5-5': price(4, 20),
  'claude-opus-5': price(5, 25),
  'claude-opus-4-8': price(5, 25),
  'claude-opus-4-7': price(5, 25),
  'claude-opus-4-6': price(5, 25),
  'claude-sonnet-5-6': price(2, 10),
  'claude-sonnet-5-5': price(2, 10),
  'claude-sonnet-5': price(2, 10),
  'claude-sonnet-4-6': price(3, 15),
  'claude-haiku-5-5': price(0.1, 0.5),
  'claude-haiku-4-5': price(1, 5),
};

/** Cost of `usage` on `model` in US dollars, or null when the model has no price listed here. */
export function estimateCostUsd(model: string, usage: TokenUsage): number | null {
  if (usage.inputTokens === 0 && usage.outputTokens === 0) return 0;
  const listed = LIST_PRICES[model];
  if (!listed) return null;
  return (
    (usage.inputTokens * listed.inputPerMTok + usage.outputTokens * listed.outputPerMTok) /
    1_000_000
  );
}

/** Cost of a whole run, or null when either model that was used has no price listed here. */
export function estimateRunCostUsd(
  model: string,
  judgeModel: string,
  usage: RunUsage,
): number | null {
  const answers = estimateCostUsd(model, usage.answers);
  const judge = estimateCostUsd(judgeModel, usage.judge);
  return answers === null || judge === null ? null : answers + judge;
}
