import { describe, expect, it } from 'vitest';

import { validateCases } from '../src/lib/validate.js';
import { makeCase } from './helpers.js';

describe('validateCases', () => {
  it('accepts sound cases', () => {
    expect(
      validateCases([
        makeCase({ id: 'a', must_include: ['Denver'] }),
        makeCase({ id: 'b', rubric: [{ id: 'c1', text: 'Is it polite?' }] }),
      ]),
    ).toEqual([]);
  });

  it('rejects a case with nothing to check', () => {
    expect(validateCases([makeCase({ expected_behavior: 'Is nice' })])).toEqual([
      'row 2 (id "case-1"): no checks. A case with nothing to check would always pass. ' +
        'Fill in must_include, must_not_include, must_match or rubric.',
    ]);
  });

  it('rejects an empty input, an empty phrase and a pattern that does not compile', () => {
    const problems = validateCases([
      makeCase({ input: '  ', must_include: ['ok', ''], must_match: ['(\\d{3}'] }),
    ]);
    expect(problems).toHaveLength(3);
    expect(problems[0]).toBe('row 2 (id "case-1"): input is empty. Every case needs an input.');
    expect(problems[1]).toBe('row 2 (id "case-1"): must_include has an empty entry.');
    expect(problems[2]).toMatch(/must_match is not a valid regular expression\./);
  });

  // The judge's grades are matched to criteria by id, so a repeated id would
  // let one grade stand for two questions.
  it('rejects repeated or blank rubric criterion ids', () => {
    const rubric = [
      { id: 'c1', text: 'Is it polite?' },
      { id: 'c1', text: 'Is it accurate?' },
      { id: '', text: 'Is it short?' },
    ];
    expect(validateCases([makeCase({ rubric })])).toEqual([
      'row 2 (id "case-1"): rubric criterion id "c1" is used twice.',
      'row 2 (id "case-1"): every rubric criterion needs an id and a question.',
    ]);
  });

  it('rejects a repeated case id, naming where it was first used', () => {
    const cases = [
      makeCase({ id: 'same', location: 'row 2', must_include: ['x'] }),
      makeCase({ id: 'same', location: 'row 5', must_include: ['x'] }),
    ];
    expect(validateCases(cases)).toEqual([
      'row 5: id "same" is already used by row 2. Ids must be unique.',
    ]);
  });
});
