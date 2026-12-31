import { describe, expect, it } from 'vitest';

import { ConfigError } from '../src/lib/errors.js';
import { formatForPath, parseCases } from '../src/lib/parse.js';

/** Run parseCases on input that should be rejected and return the problems it lists. */
function problemsOf(text: string, format: 'csv' | 'yaml' = 'csv'): string[] {
  try {
    parseCases(text, format);
  } catch (err) {
    if (err instanceof ConfigError) return [...err.problems];
    throw err;
  }
  throw new Error('expected parseCases to throw a ConfigError');
}

describe('parseCases: CSV', () => {
  it('reads a full row into a case', () => {
    const csv =
      'id,input,expected_behavior,must_include,must_not_include,must_match,rubric\n' +
      'g1,"Hi there","Greets warmly",hello | hi,rude,^h,Is it friendly? | Does it offer help?';
    const [c] = parseCases(csv, 'csv');
    expect(c).toEqual({
      id: 'g1',
      location: 'row 2',
      input: 'Hi there',
      expected_behavior: 'Greets warmly',
      must_include: ['hello', 'hi'],
      must_not_include: ['rude'],
      must_match: ['^h'],
      rubric: [
        { id: 'c1', text: 'Is it friendly?' },
        { id: 'c2', text: 'Does it offer help?' },
      ],
    });
  });

  it('handles quoted commas, newlines and doubled quotes inside a cell', () => {
    const csv = 'id,input,must_include\na,"hello, world\nsecond line",x\nb,"she said ""hi""",y';
    const cases = parseCases(csv, 'csv');
    expect(cases[0]?.input).toBe('hello, world\nsecond line');
    expect(cases[1]?.input).toBe('she said "hi"');
  });

  it('accepts a byte-order mark and CRLF line endings', () => {
    const cases = parseCases('\ufeffid,input,must_include\r\na,hi,x\r\n', 'csv');
    expect(cases).toHaveLength(1);
    expect(cases[0]?.id).toBe('a');
  });

  it('numbers rows the way a spreadsheet does, counting blank rows', () => {
    const csv = 'id,input,must_include\na,hi,x\n,,\n\nb,ho,y\n';
    const cases = parseCases(csv, 'csv');
    expect(cases.map((c) => c.location)).toEqual(['row 2', 'row 5']);
  });

  it('assigns ids by position when the id cell is empty or the column is absent', () => {
    const cases = parseCases('input,must_include\nfirst,x\nsecond,y', 'csv');
    expect(cases.map((c) => c.id)).toEqual(['case-1', 'case-2']);
  });

  it('accepts header names in any case, with spaces or hyphens', () => {
    const cases = parseCases('ID,Input,Must Include,must-not-include\na,hi,x,y', 'csv');
    expect(cases[0]?.must_include).toEqual(['x']);
    expect(cases[0]?.must_not_include).toEqual(['y']);
  });

  it('ignores a notes column whose header starts with #', () => {
    const cases = parseCases('id,input,must_include,# owner\na,hi,x,Dana', 'csv');
    expect(cases).toHaveLength(1);
  });

  it('keeps must_match as one whole regex, so | means "or"', () => {
    const [c] = parseCases('id,input,must_match\na,hi,^(yes|no)$', 'csv');
    expect(c?.must_match).toEqual(['^(yes|no)$']);
  });
});

describe('parseCases: CSV problems are errors', () => {
  // Audit regression: this header typo used to drop the check, leaving a case
  // that passed whatever the model said.
  it('rejects a misspelled column and names the likely one', () => {
    const problems = problemsOf('id,input,must_inculde\ngreeting,Hi,help');
    expect(problems[0]).toBe('Unknown column "must_inculde". Did you mean "must_include"?');
  });

  it('rejects an unknown column that resembles nothing', () => {
    const problems = problemsOf('id,input,must_include,priority\na,hi,x,high');
    expect(problems[0]).toMatch(/^Unknown column "priority"\. Known columns: id, input/);
  });

  it('rejects a case with no checks and names the row', () => {
    const problems = problemsOf(
      'id,input,expected_behavior,rubric\na,hi,Greets,polite?\nb,ho,Says ho,',
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^row 3 \(id "b"\): no checks\./);
  });

  it('rejects an invalid regex and names the row', () => {
    const problems = problemsOf('id,input,must_match\na,hi,ok\nb,ho,(unclosed');
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(
      /^row 3 \(id "b"\): must_match is not a valid regular expression\./,
    );
  });

  // Audit regression: the unclosed quote used to swallow the rows after it,
  // so three rows became one case.
  it('rejects an unterminated quote and names the row it starts on', () => {
    const problems = problemsOf('id,input,rubric\na,"hello,polite?\nb,hi,ok?\nc,yo,ok?\n');
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^row 2: a cell opens with a double quote that is never closed/);
  });

  it('rejects a stray quote in the middle of a cell', () => {
    const problems = problemsOf('id,input,must_include\na,say "hi" now,x');
    expect(problems[0]).toMatch(/^row 2: a double quote appears in the middle of a cell/);
  });

  it('rejects a row with the wrong number of cells', () => {
    const problems = problemsOf('id,input,must_include\na,hi,x\nb,one, two, three');
    expect(problems[0]).toBe(
      'row 3 has 4 cells but the header row has 3. A cell that contains a comma must be wrapped in double quotes.',
    );
  });

  it('rejects duplicate ids and says where the first one is', () => {
    const problems = problemsOf('id,input,must_include\na,hi,x\na,ho,y');
    expect(problems[0]).toBe('row 3: id "a" is already used by row 2. Ids must be unique.');
  });

  it('rejects an empty input', () => {
    const problems = problemsOf('id,input,must_include\na,,x');
    expect(problems[0]).toMatch(/^row 2 \(id "a"\): input is empty\./);
  });

  it('rejects a header without an input column', () => {
    const problems = problemsOf('id,must_include\na,x');
    expect(problems).toContain('The header row has no "input" column. Every case needs an input.');
  });

  it('rejects a repeated column', () => {
    const problems = problemsOf('id,input,input,must_include\na,hi,ho,x');
    expect(problems[0]).toBe('Column "input" appears more than once in the header row.');
  });

  it('rejects a file with a header and no cases, and an empty file', () => {
    expect(problemsOf('id,input,must_include\n')).toEqual(['No test cases found in the file.']);
    expect(problemsOf('')).toEqual(['No test cases found in the file.']);
  });

  it('reports every problem in one pass', () => {
    const problems = problemsOf('id,input,must_inculde,must_match\na,hi,x,(\nb,,y,ok');
    expect(problems).toHaveLength(3);
    expect(problems[0]).toMatch(/^Unknown column/);
    expect(problems[1]).toMatch(/^row 2 .*must_match is not a valid regular expression/);
    expect(problems[2]).toMatch(/^row 3 .*input is empty/);
  });

  it('caps a long list of problems', () => {
    const rows = Array.from({ length: 30 }, (_, i) => `c${i},hi,`).join('\n');
    const problems = problemsOf(`id,input,rubric\n${rows}`);
    expect(problems).toHaveLength(21);
    expect(problems.at(-1)).toBe('... and 10 more.');
  });
});

describe('parseCases: YAML', () => {
  it('reads lists, block scalars and quoted values', () => {
    const yaml = [
      '- id: greeting',
      '  input: |',
      '    Hi there,',
      '    is anyone home?',
      '  expected_behavior: Greets the user warmly',
      '  must_include: ["a, b", c]',
      '  must_match:',
      '    - ^(hi|hello)',
      '    - \\?$',
      '  rubric:',
      '  - Is the tone friendly? # still part of the criterion',
      '  - "Does it mention issue #42?"',
      '- id: second',
      '  input: Bye',
      '  must_not_include: rude | curt',
    ].join('\n');
    const cases = parseCases(yaml, 'yaml');
    expect(cases).toHaveLength(2);
    expect(cases[0]).toMatchObject({
      id: 'greeting',
      location: 'case 1',
      input: 'Hi there,\nis anyone home?',
      must_include: ['a, b', 'c'],
      must_match: ['^(hi|hello)', '\\?$'],
    });
    expect(cases[0]?.rubric.map((c) => c.text)).toEqual([
      'Is the tone friendly?',
      'Does it mention issue #42?',
    ]);
    expect(cases[1]?.must_not_include).toEqual(['rude', 'curt']);
  });

  it('does not split a YAML list item on |', () => {
    const [c] = parseCases('- input: hi\n  must_include: ["a | b"]', 'yaml');
    expect(c?.must_include).toEqual(['a | b']);
  });

  it('reads numbers and booleans as text', () => {
    const [c] = parseCases('- input: 42\n  must_include: [500, true]', 'yaml');
    expect(c?.input).toBe('42');
    expect(c?.must_include).toEqual(['500', 'true']);
  });

  it('rejects an unknown key and names the case', () => {
    const problems = problemsOf('- input: hi\n  must_inculde: [x]\n  rubric: [ok?]', 'yaml');
    expect(problems[0]).toBe('case 1: unknown key "must_inculde". Did you mean "must_include"?');
  });

  it('rejects a syntax error with its line and column', () => {
    const problems = problemsOf('- id: a\n  input: "x\n- id: b', 'yaml');
    expect(problems[0]).toMatch(/^The YAML could not be read: .* at line 3, column \d+/);
  });

  it('rejects a duplicated key', () => {
    const problems = problemsOf('- id: a\n  id: b\n  input: hi', 'yaml');
    expect(problems[0]).toMatch(/Map keys must be unique at line 2/);
  });

  it('rejects a file that is not a list of cases', () => {
    expect(problemsOf('input: hi\nrubric: [ok?]', 'yaml')).toEqual([
      'The YAML file must be a list of cases, each starting with "- ".',
    ]);
    expect(problemsOf('- just a string', 'yaml')[0]).toBe(
      'case 1 must be a set of "key: value" lines.',
    );
  });

  it('rejects nested values where text is expected', () => {
    const problems = problemsOf('- input: {a: 1}\n  rubric: [[nested]]', 'yaml');
    expect(problems).toContain(
      'case 1: input must be a single value, not a list or a nested block.',
    );
    expect(problems).toContain('case 1: every item in rubric must be plain text.');
  });

  it('rejects an empty file', () => {
    expect(problemsOf('', 'yaml')).toEqual(['No test cases found in the file.']);
  });
});

describe('formatForPath', () => {
  it('detects csv and yaml by extension', () => {
    expect(formatForPath('cases.CSV')).toBe('csv');
    expect(formatForPath('cases.yaml')).toBe('yaml');
    expect(formatForPath('cases.yml')).toBe('yaml');
  });

  it('rejects anything else', () => {
    expect(() => formatForPath('cases.xlsx')).toThrow(ConfigError);
  });
});

describe('YAML values are read as the text in the file', () => {
  // The default YAML schema reads 5.0 as the number 5, so the check would
  // look for "5" and pass on a reply that says "15.99".
  it('keeps numbers, leading zeros and words like null exactly as written', () => {
    const [testCase] = parseCases(
      [
        '- input: What does it cost?',
        '  must_include: 5.0',
        '  must_not_include: [02134, null, 49.90]',
        '  must_match: 1.0',
      ].join('\n'),
      'yaml',
    );
    expect(testCase?.must_include).toEqual(['5.0']);
    expect(testCase?.must_not_include).toEqual(['02134', 'null', '49.90']);
    expect(testCase?.must_match).toEqual(['1.0']);
  });

  it('rejects two keys that name the same column', () => {
    const yaml = '- input: Hi\n  Must Include: refund policy\n  must_include: hello\n';
    expect(() => parseCases(yaml, 'yaml')).toThrow(
      'case 1: "must_include" appears more than once.',
    );
  });
});
