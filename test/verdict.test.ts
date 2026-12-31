import { describe, expect, it } from 'vitest';

import { countResults } from '../src/lib/grade.js';
import { decideVerdict, exitCodeFor } from '../src/lib/verdict.js';
import { errored, failingCheck, failingRubric, passing, repeat } from './helpers.js';

const verdictOf = (...groups: ReturnType<typeof repeat<ReturnType<typeof passing>>>[]) =>
  decideVerdict(countResults(groups.flat()));

describe('decideVerdict', () => {
  it('says SHIP only when every case passed', () => {
    const report = verdictOf(repeat(10, (i) => passing(`p${i}`)));
    expect(report.verdict).toBe('ship');
    expect(report.headline).toBe('SHIP');
    expect(report.reason).toBe('All 10 cases passed.');
  });

  // Audit regression: 9 of 10 with one failed rubric criterion used to say
  // "SHIP ... No blocking failures detected" above a list of failures.
  it('does not say SHIP when the only failure is a rubric criterion', () => {
    const report = verdictOf(
      repeat(9, (i) => passing(`p${i}`)),
      [failingRubric('rude')],
    );
    expect(report.verdict).toBe('fix-first');
    expect(report.headline).toBe('FIX FIRST');
    expect(report.reason).toContain('9 of 10 cases passed (90%)');
    expect(report.reason).not.toMatch(/no blocking/i);
  });

  it('does not say SHIP when the only failure is a text check', () => {
    const report = verdictOf(
      repeat(19, (i) => passing(`p${i}`)),
      [failingCheck('quote')],
    );
    expect(report.verdict).toBe('fix-first');
  });

  it("says FIX FIRST at exactly the 60% floor and DON'T SHIP just under it", () => {
    const atFloor = verdictOf(
      repeat(6, (i) => passing(`p${i}`)),
      repeat(4, (i) => failingCheck(`f${i}`)),
    );
    expect(atFloor.verdict).toBe('fix-first');

    // 119 of 200 is 59.5%. Rounded to two places it would read 0.60 and pass the floor.
    const under = verdictOf(
      repeat(119, (i) => passing(`p${i}`)),
      repeat(81, (i) => failingCheck(`f${i}`)),
    );
    expect(under.verdict).toBe('dont-ship');
    expect(under.headline).toBe("DON'T SHIP");
    expect(under.reason).toContain('119 of 200 cases passed (59.5%)');
  });

  it('gives no verdict when any case could not be graded', () => {
    const report = verdictOf(
      repeat(14, (i) => passing(`p${i}`)),
      [errored('timeout')],
    );
    expect(report.verdict).toBe('incomplete');
    expect(report.headline).toBe('NO VERDICT');
    expect(report.reason).toContain('1 of 15 cases could not be graded');
  });

  it('gives no verdict for an empty run', () => {
    expect(verdictOf([]).verdict).toBe('incomplete');
  });
});

describe('exitCodeFor', () => {
  it('maps verdicts to 0, 1 and 2', () => {
    expect(exitCodeFor('ship')).toBe(0);
    expect(exitCodeFor('fix-first')).toBe(1);
    expect(exitCodeFor('dont-ship')).toBe(1);
    expect(exitCodeFor('incomplete')).toBe(2);
  });
});
