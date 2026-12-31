// Text checks and the pass/fail/error rule for a case. No model is involved.

import type {
  CaseError,
  CaseResult,
  CaseStatus,
  CheckResult,
  CriterionResult,
  EvalCase,
  RunCounts,
} from './types.js';

/** Run the must_include, must_not_include and must_match checks against an answer. */
export function runChecks(testCase: EvalCase, output: string): CheckResult[] {
  const haystack = output.toLowerCase();
  const checks: CheckResult[] = [];

  for (const phrase of testCase.must_include) {
    checks.push({
      kind: 'must_include',
      target: phrase,
      passed: haystack.includes(phrase.toLowerCase()),
    });
  }
  for (const phrase of testCase.must_not_include) {
    checks.push({
      kind: 'must_not_include',
      target: phrase,
      passed: !haystack.includes(phrase.toLowerCase()),
    });
  }
  for (const pattern of testCase.must_match) {
    // parseCases has already rejected patterns that do not compile.
    checks.push({
      kind: 'must_match',
      target: pattern,
      passed: new RegExp(pattern, 'i').test(output),
    });
  }
  return checks;
}

/**
 * Decide a case's status.
 *
 * A known failure is a failure even if something else went wrong: a missing
 * required phrase fails the case whether or not the judge could be reached.
 * Otherwise an error means the result is unknown, and unknown is not a pass.
 */
export function caseStatus(
  checks: readonly CheckResult[],
  criteria: readonly CriterionResult[],
  error: CaseError | null,
): CaseStatus {
  if (checks.some((c) => !c.passed) || criteria.some((c) => !c.passed)) return 'fail';
  if (error) return 'error';
  return 'pass';
}

export function countResults(results: readonly CaseResult[]): RunCounts {
  const count = (status: CaseStatus) => results.filter((r) => r.status === status).length;
  return {
    total: results.length,
    passed: count('pass'),
    failed: count('fail'),
    errored: count('error'),
  };
}

/** passed / total, deliberately not rounded: 179 of 200 is 0.895, not 0.90. */
export function passRate(counts: RunCounts): number {
  return counts.total > 0 ? counts.passed / counts.total : 0;
}
