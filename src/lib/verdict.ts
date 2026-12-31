// Turn a run's counts into a ship decision.

import type { RunCounts } from './types.js';
import { passRate } from './grade.js';
import { formatPercent } from './format.js';

export type Verdict = 'ship' | 'fix-first' | 'dont-ship' | 'incomplete';

export interface VerdictReport {
  verdict: Verdict;
  headline: string;
  reason: string;
}

/** Below this pass rate the verdict is "don't ship" rather than "fix first". */
export const DONT_SHIP_BELOW = 0.6;

/**
 * The rule, in order:
 *
 * 1. Any case that could not be graded: no verdict. A run that did not finish
 *    says nothing about the cases it skipped.
 * 2. Every case passed: ship.
 * 3. Otherwise something failed, and a failure of any kind (a text check or a
 *    rubric criterion) blocks ship. The pass rate, unrounded, only decides how
 *    bad it is: fix first at or above DONT_SHIP_BELOW, don't ship below it.
 */
export function decideVerdict(counts: RunCounts): VerdictReport {
  const { total, passed, failed, errored } = counts;
  const cases = (n: number) => `${n} ${n === 1 ? 'case' : 'cases'}`;

  if (total === 0) {
    return {
      verdict: 'incomplete',
      headline: 'NO VERDICT',
      reason: 'The run has no cases, so there is nothing to base a verdict on.',
    };
  }
  if (errored > 0) {
    return {
      verdict: 'incomplete',
      headline: 'NO VERDICT',
      reason:
        `${errored} of ${cases(total)} could not be graded (${passed} passed, ${failed} failed). ` +
        'An ungraded case is not a pass. Fix the errors and run again.',
    };
  }
  if (failed === 0) {
    return { verdict: 'ship', headline: 'SHIP', reason: `All ${cases(total)} passed.` };
  }

  const rate = passRate(counts);
  const summary = `${passed} of ${cases(total)} passed (${formatPercent(rate)})`;
  if (rate >= DONT_SHIP_BELOW) {
    return {
      verdict: 'fix-first',
      headline: 'FIX FIRST',
      reason: `${summary}. A failing case blocks shipping, whatever the pass rate.`,
    };
  }
  return {
    verdict: 'dont-ship',
    headline: "DON'T SHIP",
    reason: `${summary}, under the ${formatPercent(DONT_SHIP_BELOW)} floor. This needs rework, not a patch.`,
  };
}

/**
 * Process exit code for a verdict:
 * 0 ship, 1 the assistant did not meet the bar, 2 the run could not give a verdict.
 */
export function exitCodeFor(verdict: Verdict): 0 | 1 | 2 {
  if (verdict === 'ship') return 0;
  if (verdict === 'incomplete') return 2;
  return 1;
}
