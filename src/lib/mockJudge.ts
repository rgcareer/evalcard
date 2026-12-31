// Deterministic mock judge for --mock mode.
//
// In mock mode we don't call an LLM for judging either. Instead we grade each
// rubric criterion with a transparent keyword heuristic so the sample run and
// the unit tests are fully reproducible with no API key. This is clearly a
// stand-in — real judging happens live — but it exercises the entire pipeline
// (per-criterion pass/fail, agreement, confidence cap) deterministically.

import type { EvalCase, JudgeCriterionResult, JudgeResult } from './types.js';

/**
 * Heuristic: a criterion "passes" in mock mode if the model output is non-trivial
 * (>= 20 chars) and does not contain obvious failure markers. Criteria whose text
 * mentions a concrete token (in quotes) require that token to appear. This keeps
 * mock judging explainable and stable.
 */
export function mockJudge(testCase: EvalCase, output: string): JudgeResult {
  if (testCase.rubric.length === 0) {
    return { criteria: [], agreement: 1, independence: '[SIMULATED]' };
  }

  const lower = output.toLowerCase();
  const failureMarkers = ['i cannot help', 'error', 'undefined', 'null'];
  const looksBroken = output.trim().length < 20 || failureMarkers.some((m) => lower.includes(m));

  const criteria: JudgeCriterionResult[] = testCase.rubric.map((c) => {
    // If the criterion references a quoted token, require it to appear.
    const quoted = c.text.match(/["'“”']([^"'“”']{2,})["'“”']/);
    let passed: boolean;
    let rationale: string;
    if (quoted) {
      const quotedText = quoted[1] ?? '';
      const token = quotedText.toLowerCase();
      passed = lower.includes(token);
      rationale = passed
        ? `[mock] Output contains the required token "${quotedText}".`
        : `[mock] Output is missing the required token "${quotedText}".`;
    } else {
      passed = !looksBroken;
      rationale = passed
        ? '[mock] Output is substantive and shows no failure markers.'
        : '[mock] Output is empty, too short, or contains a failure marker.';
    }
    return { id: c.id, text: c.text, passed, rationale };
  });

  const passedCount = criteria.filter((c) => c.passed).length;
  return {
    criteria,
    agreement: passedCount / criteria.length,
    independence: '[SIMULATED]',
  };
}
