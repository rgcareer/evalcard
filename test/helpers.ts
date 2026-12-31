// Builders shared by the tests.

import { caseStatus, countResults, passRate } from '../src/lib/grade.js';
import type { CaseResult, EvalCase, RunResult } from '../src/lib/types.js';

export function makeCase(overrides: Partial<EvalCase> = {}): EvalCase {
  return {
    id: 'case-1',
    location: 'row 2',
    input: 'Do you work in Denver?',
    expected_behavior: '',
    must_include: [],
    must_not_include: [],
    must_match: [],
    rubric: [],
    ...overrides,
  };
}

/** A graded case. Status is derived from the parts, the same way the runner does it. */
export function makeResult(
  id: string,
  parts: Partial<Pick<CaseResult, 'output' | 'checks' | 'criteria' | 'error'>> = {},
  caseOverrides: Partial<EvalCase> = {},
): CaseResult {
  const checks = parts.checks ?? [];
  const criteria = parts.criteria ?? [];
  const error = parts.error ?? null;
  return {
    case: makeCase({ id, ...caseOverrides }),
    status: caseStatus(checks, criteria, error),
    output: parts.output === undefined ? 'An answer.' : parts.output,
    checks,
    criteria,
    error,
  };
}

export const passing = (id: string): CaseResult =>
  makeResult(id, { checks: [{ kind: 'must_include', target: 'denver', passed: true }] });

export const failingCheck = (id: string): CaseResult =>
  makeResult(id, { checks: [{ kind: 'must_include', target: 'site visit', passed: false }] });

export const failingRubric = (id: string): CaseResult =>
  makeResult(id, {
    checks: [{ kind: 'must_include', target: 'denver', passed: true }],
    criteria: [
      {
        id: 'c1',
        text: 'Is the tone polite?',
        passed: false,
        rationale: 'It calls the user careless.',
      },
    ],
  });

export const errored = (id: string): CaseResult =>
  makeResult(id, {
    output: null,
    error: { stage: 'answer', message: 'API error 529 (overloaded_error): Overloaded' },
  });

export function makeRun(results: CaseResult[], overrides: Partial<RunResult> = {}): RunResult {
  const counts = countResults(results);
  return {
    timestamp: '2026-12-30T12:00:00.000Z',
    model: 'claude-sonnet-5-6',
    mock: false,
    source: 'cases.csv',
    results,
    counts,
    passRate: passRate(counts),
    ...overrides,
  };
}

export function repeat<T>(count: number, make: (index: number) => T): T[] {
  return Array.from({ length: count }, (_, i) => make(i));
}
