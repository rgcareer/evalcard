import { describe, expect, it } from 'vitest';

import { caseStatus, countResults, passRate, runChecks } from '../src/lib/grade.js';
import { errored, failingCheck, failingRubric, makeCase, passing, repeat } from './helpers.js';

describe('runChecks', () => {
  it('matches must_include without regard to case', () => {
    const checks = runChecks(makeCase({ must_include: ['Denver', 'free'] }), 'We serve DENVER.');
    expect(checks).toEqual([
      { kind: 'must_include', target: 'Denver', passed: true },
      { kind: 'must_include', target: 'free', passed: false },
    ]);
  });

  it('fails must_not_include when the phrase is present', () => {
    const [check] = runChecks(makeCase({ must_not_include: ['guarantee'] }), 'We GUARANTEE it.');
    expect(check?.passed).toBe(false);
  });

  it('tests must_match as a regular expression against the whole answer', () => {
    const testCase = makeCase({ must_match: ['^(yes|no)\\b', '\\d{3}-\\d{4}'] });
    expect(runChecks(testCase, 'Yes, call 555-0100.').map((c) => c.passed)).toEqual([true, true]);
    expect(runChecks(testCase, 'Maybe. Call us.').map((c) => c.passed)).toEqual([false, false]);
  });

  it('returns no checks for a case that has only a rubric', () => {
    expect(runChecks(makeCase({ rubric: [{ id: 'c1', text: 'Polite?' }] }), 'Hi')).toEqual([]);
  });
});

describe('caseStatus', () => {
  const ok = { kind: 'must_include', target: 'x', passed: true } as const;
  const bad = { kind: 'must_include', target: 'x', passed: false } as const;
  const yes = { id: 'c1', text: 'Polite?', passed: true, rationale: 'It is.' };
  const no = { id: 'c1', text: 'Polite?', passed: false, rationale: 'It is not.' };
  const judgeDown = { stage: 'judge', message: 'timeout' } as const;

  it('passes only when every check and every criterion passed', () => {
    expect(caseStatus([ok], [yes], null)).toBe('pass');
    expect(caseStatus([ok], [], null)).toBe('pass');
  });

  it('fails on a failed text check or a failed rubric criterion', () => {
    expect(caseStatus([bad], [yes], null)).toBe('fail');
    expect(caseStatus([ok], [no], null)).toBe('fail');
  });

  it('is an error, not a pass or a fail, when the rubric could not be graded', () => {
    expect(caseStatus([ok], [], judgeDown)).toBe('error');
  });

  it('stays a fail when a text check failed and the judge also errored', () => {
    expect(caseStatus([bad], [], judgeDown)).toBe('fail');
  });
});

describe('countResults and passRate', () => {
  it('counts each status', () => {
    const counts = countResults([
      passing('a'),
      failingCheck('b'),
      failingRubric('c'),
      errored('d'),
    ]);
    expect(counts).toEqual({ total: 4, passed: 1, failed: 2, errored: 1 });
  });

  // Audit regression: the rate used to be rounded to two places before it was
  // compared with a threshold, so 179 of 200 counted as 0.90.
  it('does not round the pass rate', () => {
    const results = [
      ...repeat(179, (i) => passing(`p${i}`)),
      ...repeat(21, (i) => failingCheck(`f${i}`)),
    ];
    expect(passRate(countResults(results))).toBe(0.895);
  });

  it('is 0 for an empty run', () => {
    expect(passRate(countResults([]))).toBe(0);
  });
});
