// Deterministic grading + the Victoria §7 computed-confidence rule.

import {
  DeterministicCheck,
  DeterministicResult,
  EvalCase,
  JudgeResult,
} from './types.js';

/** Run include/exclude/regex checks against the model output. No LLM involved. */
export function gradeDeterministic(
  testCase: EvalCase,
  output: string,
): DeterministicResult {
  const checks: DeterministicCheck[] = [];
  const haystack = output.toLowerCase();

  for (const needle of testCase.must_include) {
    checks.push({
      kind: 'must_include',
      target: needle,
      passed: haystack.includes(needle.toLowerCase()),
    });
  }

  for (const needle of testCase.must_not_include) {
    checks.push({
      kind: 'must_not_include',
      target: needle,
      passed: !haystack.includes(needle.toLowerCase()),
    });
  }

  for (const pattern of testCase.must_match) {
    let passed = false;
    try {
      passed = new RegExp(pattern, 'i').test(output);
    } catch {
      // An invalid regex authored by the user counts as a failed check rather
      // than crashing the whole run.
      passed = false;
    }
    checks.push({ kind: 'must_match', target: pattern, passed });
  }

  const passed = checks.filter((c) => c.passed).length;
  return {
    total: checks.length,
    passed,
    checks,
    allPassed: checks.every((c) => c.passed),
  };
}

/**
 * Compute per-case confidence — the Victoria 4.0 §7 port.
 *
 * Victoria's rule: "confidence is computed, not felt." Here the two computable
 * inputs available per eval case are:
 *   - deterministicScore: fraction of hard string/regex checks that passed
 *   - judge.agreement:    fraction of rubric criteria the judge passed
 *
 * We blend them (deterministic checks are objective, so they weigh more) and
 * then apply Victoria's HARD CAP: the judge is same-model, so it is [SIMULATED],
 * and a simulated checker "never exceeds 0.80". That cap is the honesty feature.
 *
 * If there are no deterministic checks, confidence rests entirely on the judge
 * (and is still capped). If there are no rubric criteria, confidence rests
 * entirely on the deterministic checks (no simulated-checker cap needed, because
 * no simulated judgment contributed).
 */
export const SIMULATED_CONFIDENCE_CAP = 0.8;

export function computeConfidence(
  deterministic: DeterministicResult,
  judge: JudgeResult,
): number {
  const hasDet = deterministic.total > 0;
  const hasJudge = judge.criteria.length > 0;

  const detScore = hasDet ? deterministic.passed / deterministic.total : 1;
  const judgeScore = hasJudge ? judge.agreement : 1;

  let confidence: number;
  if (hasDet && hasJudge) {
    // Deterministic weighs 0.6, judge 0.4 — objective checks are more trustworthy.
    confidence = detScore * 0.6 + judgeScore * 0.4;
  } else if (hasDet) {
    confidence = detScore;
  } else {
    confidence = judgeScore;
  }

  // Victoria hard cap: any [SIMULATED] checker contribution caps confidence.
  if (hasJudge && judge.independence === '[SIMULATED]') {
    confidence = Math.min(confidence, SIMULATED_CONFIDENCE_CAP);
  }

  return round2(confidence);
}

/** A case passes only if every deterministic check AND every rubric criterion pass. */
export function casePassed(
  deterministic: DeterministicResult,
  judge: JudgeResult,
): boolean {
  const judgeAllPass =
    judge.criteria.length === 0 || judge.criteria.every((c) => c.passed);
  return deterministic.allPassed && judgeAllPass;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
