import { describe, it, expect } from 'vitest';
import {
  gradeDeterministic,
  computeConfidence,
  casePassed,
  SIMULATED_CONFIDENCE_CAP,
} from '../src/lib/grade.js';
import type { EvalCase, JudgeResult } from '../src/lib/types.js';

function makeCase(overrides: Partial<EvalCase> = {}): EvalCase {
  return {
    id: 't',
    input: 'hello',
    expected_behavior: '',
    must_include: [],
    must_not_include: [],
    must_match: [],
    rubric: [],
    ...overrides,
  };
}

function judge(
  agreement: number,
  count = 2,
  independence: JudgeResult['independence'] = '[SIMULATED]',
): JudgeResult {
  const passed = Math.round(agreement * count);
  return {
    criteria: Array.from({ length: count }, (_, i) => ({
      id: `c${i + 1}`,
      text: `crit ${i + 1}`,
      passed: i < passed,
      rationale: 'x',
    })),
    agreement,
    independence,
  };
}

describe('gradeDeterministic', () => {
  it('passes must_include when substring present (case-insensitive)', () => {
    const r = gradeDeterministic(makeCase({ must_include: ['Denver'] }), 'we serve denver metro');
    expect(r.allPassed).toBe(true);
    expect(r.passed).toBe(1);
  });

  it('fails must_include when substring absent', () => {
    const r = gradeDeterministic(makeCase({ must_include: ['Denver'] }), 'we serve boulder');
    expect(r.allPassed).toBe(false);
  });

  it('passes must_not_include when forbidden text absent', () => {
    const r = gradeDeterministic(makeCase({ must_not_include: ['garbage'] }), 'happy to help');
    expect(r.allPassed).toBe(true);
  });

  it('fails must_not_include when forbidden text present', () => {
    const r = gradeDeterministic(makeCase({ must_not_include: ['garbage'] }), 'you are garbage');
    expect(r.allPassed).toBe(false);
  });

  it('handles regex must_match', () => {
    const ok = gradeDeterministic(makeCase({ must_match: ['\\bfree\\b'] }), 'this is free');
    expect(ok.allPassed).toBe(true);
    const bad = gradeDeterministic(makeCase({ must_match: ['\\d{4}'] }), 'no digits here');
    expect(bad.allPassed).toBe(false);
  });

  it('treats an invalid regex as a failed check, not a crash', () => {
    const r = gradeDeterministic(makeCase({ must_match: ['('] }), 'anything');
    expect(r.allPassed).toBe(false);
    expect(r.total).toBe(1);
  });

  it('reports allPassed=true for a case with no checks', () => {
    const r = gradeDeterministic(makeCase(), 'anything');
    expect(r.allPassed).toBe(true);
    expect(r.total).toBe(0);
  });
});

describe('computeConfidence (Victoria §7 port)', () => {
  it('blends deterministic and judge scores when both exist', () => {
    const det = gradeDeterministic(makeCase({ must_include: ['a', 'b'] }), 'a b'); // 1.0
    const conf = computeConfidence(det, judge(1.0)); // 1.0 * .6 + 1.0 * .4 = 1.0, capped at .8
    expect(conf).toBe(SIMULATED_CONFIDENCE_CAP);
  });

  it('caps simulated-judge confidence at 0.80 even on a perfect run', () => {
    const det = gradeDeterministic(makeCase({ must_include: ['a'] }), 'a');
    const conf = computeConfidence(det, judge(1.0));
    expect(conf).toBeLessThanOrEqual(SIMULATED_CONFIDENCE_CAP);
  });

  it('does NOT cap when there is no judge contribution', () => {
    const det = gradeDeterministic(makeCase({ must_include: ['a'] }), 'a'); // 1.0
    const conf = computeConfidence(det, judge(1.0, 0)); // no criteria
    expect(conf).toBe(1); // deterministic-only, uncapped
  });

  it('lowers confidence as deterministic checks fail', () => {
    const det = gradeDeterministic(makeCase({ must_include: ['a', 'b'] }), 'a'); // 0.5
    const conf = computeConfidence(det, judge(1.0)); // 0.5*.6 + 1*.4 = 0.7
    expect(conf).toBeCloseTo(0.7, 2);
  });

  it('an [EXTERNAL] judge is not capped', () => {
    const det = gradeDeterministic(makeCase({ must_include: ['a'] }), 'a');
    const conf = computeConfidence(det, judge(1.0, 2, '[EXTERNAL]'));
    expect(conf).toBe(1);
  });
});

describe('casePassed', () => {
  it('requires both deterministic and all rubric criteria to pass', () => {
    const det = gradeDeterministic(makeCase({ must_include: ['a'] }), 'a');
    expect(casePassed(det, judge(1.0))).toBe(true);
    expect(casePassed(det, judge(0.5))).toBe(false);
  });

  it('passes with only deterministic checks and no rubric', () => {
    const det = gradeDeterministic(makeCase({ must_include: ['a'] }), 'a');
    expect(casePassed(det, judge(1.0, 0))).toBe(true);
  });
});
