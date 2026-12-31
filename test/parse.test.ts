import { describe, it, expect } from 'vitest';
import {
  parseCsv,
  parseYaml,
  parseCasesFromString,
  splitList,
  formatForPath,
} from '../src/lib/parse.js';

describe('splitList', () => {
  it('splits on pipes and trims', () => {
    expect(splitList('a | b|c ')).toEqual(['a', 'b', 'c']);
  });
  it('returns empty array for empty/undefined', () => {
    expect(splitList('')).toEqual([]);
    expect(splitList(undefined)).toEqual([]);
  });
});

describe('parseCsv', () => {
  it('parses a simple csv with headers', () => {
    const rows = parseCsv('id,input\n1,hello\n2,world');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({ id: '1', input: 'hello' });
  });

  it('handles quoted fields with commas and newlines', () => {
    const rows = parseCsv('id,input\n1,"hello, world"\n2,"line1\nline2"');
    expect(rows[0]?.input).toBe('hello, world');
    expect(rows[1]?.input).toBe('line1\nline2');
  });

  it('handles escaped quotes', () => {
    const rows = parseCsv('id,input\n1,"she said ""hi"""');
    expect(rows[0]?.input).toBe('she said "hi"');
  });
});

describe('parseYaml', () => {
  it('parses a flat list of cases with inline and block lists', () => {
    const yaml = `
- id: greeting
  input: "Hi there"
  expected_behavior: Greets warmly
  must_include: [hello, hi]
  rubric:
    - Is it friendly?
    - Does it offer help?
- id: bye
  input: Goodbye
  must_not_include: [rude]
`;
    const rows = parseYaml(yaml);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.id).toBe('greeting');
    expect(rows[0]?.input).toBe('Hi there');
    expect(rows[0]?.must_include).toBe('hello | hi');
    expect(rows[0]?.rubric).toBe('Is it friendly? | Does it offer help?');
    expect(rows[1]?.must_not_include).toBe('rude');
  });

  it('strips comments outside quotes', () => {
    const rows = parseYaml('- id: x # a comment\n  input: hi');
    expect(rows[0]?.id).toBe('x');
  });
});

describe('parseCasesFromString', () => {
  it('produces validated EvalCase objects from csv', () => {
    const csv = 'id,input,must_include,rubric\ng,hello,hi,Is it nice?';
    const cases = parseCasesFromString(csv, 'csv');
    expect(cases).toHaveLength(1);
    expect(cases[0]?.id).toBe('g');
    expect(cases[0]?.must_include).toEqual(['hi']);
    expect(cases[0]?.rubric).toEqual([{ id: 'c1', text: 'Is it nice?' }]);
  });

  it('auto-assigns an id when missing', () => {
    const csv = 'input\nhello';
    const cases = parseCasesFromString(csv, 'csv');
    expect(cases[0]?.id).toBe('case-1');
  });

  it('throws when a case has no input', () => {
    const csv = 'id,input\nx,';
    expect(() => parseCasesFromString(csv, 'csv')).toThrow(/missing an "input"/);
  });

  it('throws on an empty file', () => {
    expect(() => parseCasesFromString('id,input', 'csv')).toThrow(/No test cases/);
  });
});

describe('formatForPath', () => {
  it('detects csv and yaml', () => {
    expect(formatForPath('a/b.csv')).toBe('csv');
    expect(formatForPath('a/b.yaml')).toBe('yaml');
    expect(formatForPath('a/b.yml')).toBe('yaml');
  });
  it('throws on unknown extension', () => {
    expect(() => formatForPath('a/b.txt')).toThrow(/Unsupported/);
  });
});
