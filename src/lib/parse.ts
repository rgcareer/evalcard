// Read test cases from CSV or YAML and validate them.
//
// Anything that would make a case grade differently from what its author meant
// is reported as a ConfigError: an unknown column, a case with no checks, an
// invalid regex, a duplicate id. A typo must never turn into a passing case.

import { CsvError, parse as parseCsvRecords } from 'csv-parse/sync';
import { parse as parseYamlDocument, YAMLParseError } from 'yaml';

import { ConfigError } from './errors.js';
import type { EvalCase, RubricCriterion } from './types.js';

export type CasesFormat = 'csv' | 'yaml';

const COLUMNS = [
  'id',
  'input',
  'expected_behavior',
  'must_include',
  'must_not_include',
  'must_match',
  'rubric',
] as const;
type Column = (typeof COLUMNS)[number];

/** A loosely typed case before validation: one CSV row or one YAML list item. */
interface RawCase {
  /** Where it sits in the file, e.g. "row 4" or "case 2". */
  location: string;
  fields: Partial<Record<Column, unknown>>;
}

const MAX_PROBLEMS_SHOWN = 20;

/** Detect the format from a filename. */
export function formatForPath(path: string): CasesFormat {
  const lower = path.toLowerCase();
  if (lower.endsWith('.csv')) return 'csv';
  if (lower.endsWith('.yaml') || lower.endsWith('.yml')) return 'yaml';
  throw new ConfigError(`Unsupported file type for "${path}". Use a .csv, .yaml or .yml file.`);
}

/**
 * Parse and validate a cases file. Throws a ConfigError that lists every
 * problem found, so the author can fix the file in one pass.
 */
export function parseCases(text: string, format: CasesFormat): EvalCase[] {
  const problems: string[] = [];
  const raw = format === 'csv' ? readCsv(text, problems) : readYaml(text, problems);

  const cases: EvalCase[] = [];
  const firstSeen = new Map<string, string>();
  raw.forEach((rawCase, index) => {
    const parsed = toCase(rawCase, index, problems);
    const previous = firstSeen.get(parsed.id);
    if (previous) {
      problems.push(
        `${parsed.location}: id "${parsed.id}" is already used by ${previous}. Ids must be unique.`,
      );
    } else {
      firstSeen.set(parsed.id, parsed.location);
    }
    cases.push(parsed);
  });

  if (problems.length === 0 && cases.length === 0) {
    problems.push('No test cases found in the file.');
  }
  if (problems.length > 0) {
    const shown = problems.slice(0, MAX_PROBLEMS_SHOWN);
    if (problems.length > shown.length) {
      shown.push(`... and ${problems.length - shown.length} more.`);
    }
    throw new ConfigError(shown);
  }
  return cases;
}

/* ------------------------------- CSV ------------------------------- */

function readCsv(text: string, problems: string[]): RawCase[] {
  let records: string[][];
  try {
    // Blank lines are kept (and skipped below) so that a record's position is
    // the row number a spreadsheet shows for it.
    records = parseCsvRecords(text, {
      bom: true,
      relax_column_count: true,
      skip_empty_lines: false,
    });
  } catch (err) {
    if (err instanceof CsvError) {
      problems.push(describeCsvError(err));
      return [];
    }
    throw err;
  }

  const isBlank = (record: string[]) => record.every((cell) => cell.trim() === '');
  const headerIndex = records.findIndex((record) => !isBlank(record));
  const header = records[headerIndex];
  if (!header) return [];

  const columns = header.map((name) => resolveColumn(name, problems));
  COLUMNS.forEach((column) => {
    if (columns.filter((c) => c === column).length > 1) {
      problems.push(`Column "${column}" appears more than once in the header row.`);
    }
  });
  if (!columns.includes('input')) {
    problems.push('The header row has no "input" column. Every case needs an input.');
  }

  const cases: RawCase[] = [];
  records.forEach((record, index) => {
    if (index <= headerIndex || isBlank(record)) return;
    const location = `row ${index + 1}`;
    if (record.length !== header.length) {
      problems.push(
        `${location} has ${record.length} cells but the header row has ${header.length}. ` +
          'A cell that contains a comma must be wrapped in double quotes.',
      );
      return;
    }
    const fields: RawCase['fields'] = {};
    columns.forEach((column, i) => {
      if (column) fields[column] = record[i];
    });
    cases.push({ location, fields });
  });
  return cases;
}

function describeCsvError(err: CsvError): string {
  // csv-parse counts the records it finished before the error, header included.
  const finished = typeof err.records === 'number' ? err.records : 0;
  const row = `row ${finished + 1}`;
  switch (err.code) {
    case 'CSV_QUOTE_NOT_CLOSED':
      return (
        `${row}: a cell opens with a double quote that is never closed, ` +
        'so the rest of the file was read as one cell. Close the quote and run again.'
      );
    case 'INVALID_OPENING_QUOTE':
    case 'CSV_INVALID_CLOSING_QUOTE':
      return (
        `${row}: a double quote appears in the middle of a cell. Wrap the whole cell ` +
        'in double quotes and write each quote inside it twice ("").'
      );
    default:
      return `The CSV could not be read near ${row}: ${err.message}`;
  }
}

/* ------------------------------- YAML ------------------------------- */

function readYaml(text: string, problems: string[]): RawCase[] {
  let doc: unknown;
  try {
    doc = parseYamlDocument(text);
  } catch (err) {
    if (err instanceof YAMLParseError) {
      // The first line of the message already carries the line and column.
      problems.push(`The YAML could not be read: ${err.message.split('\n')[0] ?? err.message}`);
      return [];
    }
    throw err;
  }

  if (doc === null || doc === undefined) return [];
  if (!Array.isArray(doc)) {
    problems.push('The YAML file must be a list of cases, each starting with "- ".');
    return [];
  }

  const cases: RawCase[] = [];
  doc.forEach((item: unknown, index) => {
    const location = `case ${index + 1}`;
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      problems.push(`${location} must be a set of "key: value" lines.`);
      return;
    }
    const fields: RawCase['fields'] = {};
    for (const [key, value] of Object.entries(item)) {
      const column = resolveColumn(key, problems, location);
      if (column) fields[column] = value;
    }
    cases.push({ location, fields });
  });
  return cases;
}

/* ----------------------------- validation ----------------------------- */

/**
 * Map a header cell or YAML key to a known column. A name that starts with "#"
 * is a notes column and is ignored. Anything else that is not recognised is a
 * problem: a silently ignored "must_inculde" column would remove a check.
 */
function resolveColumn(name: string, problems: string[], location?: string): Column | null {
  const trimmed = name.trim();
  if (trimmed.startsWith('#')) return null;
  const normalized = trimmed.toLowerCase().replace(/[\s-]+/g, '_');
  const match = COLUMNS.find((column) => column === normalized);
  if (match) return match;

  const where = location ? `${location}: unknown key` : 'Unknown column';
  const label = trimmed === '' ? '(empty name)' : `"${trimmed}"`;
  const close = closestColumn(normalized);
  const hint = close ? ` Did you mean "${close}"?` : ` Known columns: ${COLUMNS.join(', ')}.`;
  problems.push(`${where} ${label}.${hint}`);
  return null;
}

function closestColumn(name: string): Column | null {
  let best: Column | null = null;
  let bestDistance = 3; // accept at most two edits
  for (const column of COLUMNS) {
    const distance = editDistance(name, column);
    if (distance < bestDistance) {
      best = column;
      bestDistance = distance;
    }
  }
  return best;
}

/** Edit distance in which swapping two neighbouring letters counts as one edit. */
function editDistance(a: string, b: string): number {
  const table = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  const get = (i: number, j: number) => table[i]?.[j] ?? 0;
  const set = (i: number, j: number, value: number) => {
    const row = table[i];
    if (row) row[j] = value;
  };
  for (let i = 0; i <= a.length; i++) set(i, 0, i);
  for (let j = 0; j <= b.length; j++) set(0, j, j);
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(get(i - 1, j) + 1, get(i, j - 1) + 1, get(i - 1, j - 1) + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        value = Math.min(value, get(i - 2, j - 2) + 1);
      }
      set(i, j, value);
    }
  }
  return get(a.length, b.length);
}

function toCase(raw: RawCase, index: number, problems: string[]): EvalCase {
  const { location, fields } = raw;
  const text = (column: Column) => scalarText(fields[column], column, location, problems);

  const id = text('id') || `case-${index + 1}`;
  const where = `${location} (id "${id}")`;

  const input = text('input');
  if (!input) problems.push(`${where}: input is empty. Every case needs an input.`);

  const must_match = listField(fields.must_match, 'must_match', location, problems, false);
  for (const pattern of must_match) {
    try {
      new RegExp(pattern, 'i');
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      problems.push(`${where}: must_match is not a valid regular expression. ${reason}`);
    }
  }

  const testCase: EvalCase = {
    id,
    location,
    input,
    expected_behavior: text('expected_behavior'),
    must_include: listField(fields.must_include, 'must_include', location, problems, true),
    must_not_include: listField(
      fields.must_not_include,
      'must_not_include',
      location,
      problems,
      true,
    ),
    must_match,
    rubric: toRubric(listField(fields.rubric, 'rubric', location, problems, true)),
  };

  const checkCount =
    testCase.must_include.length +
    testCase.must_not_include.length +
    testCase.must_match.length +
    testCase.rubric.length;
  if (checkCount === 0) {
    problems.push(
      `${where}: no checks. A case with nothing to check would always pass. ` +
        'Fill in must_include, must_not_include, must_match or rubric.',
    );
  }
  return testCase;
}

function isScalar(value: unknown): value is string | number | boolean {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
}

function scalarText(value: unknown, column: Column, location: string, problems: string[]): string {
  if (value === undefined || value === null) return '';
  if (isScalar(value)) return String(value).trim();
  problems.push(`${location}: ${column} must be a single value, not a list or a nested block.`);
  return '';
}

/**
 * Read a list-valued field. A YAML list is taken item by item. A plain string
 * (every CSV cell is one) is split on "|" when `splitOnPipe` is set; must_match
 * is never split, because "|" means "or" inside a regular expression.
 */
function listField(
  value: unknown,
  column: Column,
  location: string,
  problems: string[],
  splitOnPipe: boolean,
): string[] {
  if (value === undefined || value === null) return [];
  let items: string[];
  if (Array.isArray(value)) {
    if (!value.every(isScalar)) {
      problems.push(`${location}: every item in ${column} must be plain text.`);
      return [];
    }
    items = value.map(String);
  } else if (isScalar(value)) {
    const text = String(value);
    items = splitOnPipe ? text.split('|') : [text];
  } else {
    problems.push(`${location}: ${column} must be text or a list of text items.`);
    return [];
  }
  return items.map((item) => item.trim()).filter((item) => item.length > 0);
}

function toRubric(items: string[]): RubricCriterion[] {
  return items.map((text, i) => ({ id: `c${i + 1}`, text }));
}
