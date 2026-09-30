// Turn a run into a plain-English ship decision for the Evals Brief.

import { CaseResult, RunResult } from './types.js';

export type Verdict = 'ship' | 'fix-first' | 'dont-ship';

export interface VerdictReport {
  verdict: Verdict;
  headline: string;
  reason: string;
  topFailures: CaseResult[];
  improvements: string[];
}

/**
 * Decision thresholds (deliberately conservative — this is a safety brief):
 *   - pass rate >= 0.9 AND no deterministic-check failures → ship
 *   - pass rate >= 0.6, or a high pass rate with a deterministic failure → fix-first
 *   - else → don't-ship
 *
 * A failed deterministic check always blocks "ship", whatever the pass rate: those
 * checks are hard evidence (a forbidden phrase appeared, a required one didn't),
 * so a brief must never say "no blocking failures" while listing one. An early
 * committed sample brief did exactly that — see test/verdict-fail-closed.test.ts.
 *
 * Because the judge is [SIMULATED], the brief always states that a human sign-off
 * is still required — the tool advises, it does not authorize.
 */
export function decideVerdict(run: RunResult): VerdictReport {
  const failures = run.results.filter((r) => !r.passed);
  const topFailures = [...failures]
    .sort((a, b) => a.confidence - b.confidence)
    .slice(0, 5);
  const deterministicFailures = run.results.filter((r) => !r.deterministic.allPassed);

  let verdict: Verdict;
  let headline: string;
  let reason: string;

  const pct = Math.round(run.passRate * 100);

  if (run.passRate >= 0.9 && deterministicFailures.length === 0) {
    verdict = 'ship';
    headline = 'SHIP (with human sign-off)';
    reason = `${pct}% of cases passed. No blocking failures detected by the automated checks. A human should still eyeball the flagged cases before release.`;
  } else if (run.passRate >= 0.9) {
    verdict = 'fix-first';
    headline = 'FIX FIRST';
    reason = `${pct}% of cases passed, but ${deterministicFailures.length} case${deterministicFailures.length === 1 ? '' : 's'} failed a deterministic check (a required phrase missing or a forbidden one present). Hard failures block "ship" regardless of the pass rate — fix them and re-run.`;
  } else if (run.passRate >= 0.6) {
    verdict = 'fix-first';
    headline = 'FIX FIRST';
    reason = `${pct}% of cases passed. Some cases fail their must-include / must-not-include checks or rubric. Fix the top failures below and re-run before shipping.`;
  } else {
    verdict = 'dont-ship';
    headline = "DON'T SHIP";
    reason = `Only ${pct}% of cases passed. Too many failures to release safely. Rework the prompt or the assistant and re-run.`;
  }

  const improvements = buildImprovements(topFailures);

  return { verdict, headline, reason, topFailures, improvements };
}

function buildImprovements(topFailures: CaseResult[]): string[] {
  const tips = new Set<string>();
  for (const f of topFailures) {
    for (const check of f.deterministic.checks) {
      if (check.passed) continue;
      if (check.kind === 'must_include') {
        tips.add(
          `Case "${f.case.id}": output never mentioned "${check.target}" — make the assistant address this explicitly.`,
        );
      } else if (check.kind === 'must_not_include') {
        tips.add(
          `Case "${f.case.id}": output contained the forbidden phrase "${check.target}" — add a guardrail against it.`,
        );
      } else {
        tips.add(
          `Case "${f.case.id}": output did not match the required pattern /${check.target}/.`,
        );
      }
    }
    for (const c of f.judge.criteria) {
      if (!c.passed) {
        tips.add(`Case "${f.case.id}": rubric miss — ${c.text} (${c.rationale})`);
      }
    }
  }
  return [...tips].slice(0, 10);
}
