// Regression test with the bug's name on it.
//
// The first committed sample brief (examples/support-bot/report/evals-brief.md) said
// "SHIP … No blocking failures detected" while listing the failing case `unknown-detail`
// in its own Top failures section: 14/15 = 93% cleared the 0.9 pass-rate bar, and the
// verdict never looked at WHICH kind of check had failed. A failed deterministic check
// is hard evidence, so it must block "ship" no matter the pass rate — fail closed.
import { describe, it, expect } from 'vitest';
import { decideVerdict } from '../src/lib/verdict.js';
import type { CaseResult, RunResult } from '../src/lib/types.js';

function passingCase(id: string): CaseResult {
  return {
    case: {
      id,
      location: 'row 2',
      input: 'q',
      expected_behavior: '',
      must_include: [],
      must_not_include: [],
      must_match: [],
      rubric: [],
    },
    output: 'fine',
    deterministic: {
      total: 1,
      passed: 1,
      allPassed: true,
      checks: [{ kind: 'must_include', target: 'fine', passed: true }],
    },
    judge: { criteria: [], agreement: 1, independence: '[SIMULATED]' },
    confidence: 0.8,
    passed: true,
  };
}

function deterministicFailureCase(id: string): CaseResult {
  return {
    ...passingCase(id),
    output: 'invented a paint spec instead of following up',
    deterministic: {
      total: 1,
      passed: 0,
      allPassed: false,
      checks: [{ kind: 'must_include', target: 'follow up', passed: false }],
    },
    confidence: 0.4,
    passed: false,
  };
}

function makeRun(results: CaseResult[]): RunResult {
  const passed = results.filter((r) => r.passed).length;
  return {
    timestamp: '2026-09-29T00:00:00.000Z',
    model: 'claude-sonnet-5',
    mock: true,
    source: 'test/fixture.csv',
    results,
    passRate: passed / results.length,
    meanConfidence: 0.7,
  };
}

describe('decideVerdict fails closed on deterministic failures', () => {
  it('the support-bot brief bug: 14/15 passing with one failed must_include is FIX FIRST, never SHIP', () => {
    const results = [
      ...Array.from({ length: 14 }, (_, i) => passingCase(`ok-${i}`)),
      deterministicFailureCase('unknown-detail'),
    ];
    const report = decideVerdict(makeRun(results));
    expect(report.verdict).toBe('fix-first');
    expect(report.reason).toContain('deterministic');
    // The old contradiction, pinned: a brief must never claim no blocking failures
    // while a hard check failed.
    expect(report.reason).not.toContain('No blocking failures');
  });

  it('still ships at a high pass rate when every deterministic check passed', () => {
    const results = Array.from({ length: 15 }, (_, i) => passingCase(`ok-${i}`));
    const report = decideVerdict(makeRun(results));
    expect(report.verdict).toBe('ship');
  });

  it("a sub-0.6 pass rate is still DON'T SHIP", () => {
    const results = [
      ...Array.from({ length: 4 }, (_, i) => passingCase(`ok-${i}`)),
      ...Array.from({ length: 6 }, (_, i) => deterministicFailureCase(`bad-${i}`)),
    ];
    expect(decideVerdict(makeRun(results)).verdict).toBe('dont-ship');
  });
});
