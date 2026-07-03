// Parse test cases from CSV or YAML.
// Deliberately dependency-free: we ship a small CSV reader and a small YAML
// subset reader so a non-technical user can author cases in either format
// without us pulling in a heavy parser. The supported YAML subset is documented
// in the README and is enough for a flat list of cases.

import { EvalCase, RubricCriterion } from './types.js';

/** Split a list field written as "a | b | c" or a YAML/CSV cell into trimmed parts. */
export function splitList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split('|')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function toRubric(raw: string | undefined): RubricCriterion[] {
  return splitList(raw).map((text, i) => ({ id: `c${i + 1}`, text }));
}

/** Normalize a loosely-typed row object into a validated EvalCase. */
function rowToCase(row: Record<string, string>, index: number): EvalCase {
  const input = (row.input ?? '').trim();
  if (!input) {
    throw new Error(
      `Case #${index + 1} is missing an "input" column. Every case needs an input.`,
    );
  }
  return {
    id: (row.id ?? '').trim() || `case-${index + 1}`,
    input,
    expected_behavior: (row.expected_behavior ?? '').trim(),
    must_include: splitList(row.must_include),
    must_not_include: splitList(row.must_not_include),
    must_match: splitList(row.must_match),
    rubric: toRubric(row.rubric),
  };
}

/* ----------------------------- CSV ----------------------------- */

/**
 * Minimal RFC-4180-ish CSV parser: handles quoted fields, escaped quotes ("")
 * inside quotes, commas and newlines inside quotes, and CRLF line endings.
 */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let field = '';
  let record: string[] = [];
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      record.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      // End of record on \n; swallow the \n of a \r\n pair.
      if (ch === '\r' && text[i + 1] === '\n') i++;
      record.push(field);
      field = '';
      rows.push(record);
      record = [];
    } else {
      field += ch;
    }
  }
  // Flush trailing field/record if the file didn't end with a newline.
  if (field.length > 0 || record.length > 0) {
    record.push(field);
    rows.push(record);
  }

  const nonEmpty = rows.filter((r) => r.some((c) => c.trim().length > 0));
  if (nonEmpty.length === 0) return [];

  const header = nonEmpty[0].map((h) => h.trim());
  return nonEmpty.slice(1).map((cols) => {
    const obj: Record<string, string> = {};
    header.forEach((key, idx) => {
      obj[key] = cols[idx] ?? '';
    });
    return obj;
  });
}

/* ----------------------------- YAML ----------------------------- */

/**
 * Minimal YAML reader for a flat list of cases. Supported shape:
 *
 *   - id: greeting
 *     input: "Hi there"
 *     expected_behavior: Greets the user warmly
 *     must_include: [hello, hi]
 *     must_not_include: []
 *     rubric:
 *       - Is the tone friendly?
 *       - Does it offer help?
 *
 * We support: top-level list items (`- key: value`), scalar values (quoted or
 * bare), inline flow lists (`[a, b]`), and block lists under a key (`  - item`).
 * Nested maps beyond this are intentionally NOT supported — cases are flat.
 */
export function parseYaml(text: string): Record<string, string>[] {
  const lines = text.split(/\r?\n/);
  const records: Record<string, string>[] = [];
  let current: Record<string, string> | null = null;
  // When we're accumulating a block list under a key, remember which key and
  // at what indent the "- " items live.
  let listKey: string | null = null;
  let listIndent = -1;
  let listItems: string[] = [];

  const flushList = () => {
    if (current && listKey) {
      current[listKey] = listItems.join(' | ');
    }
    listKey = null;
    listIndent = -1;
    listItems = [];
  };

  const stripComment = (s: string): string => {
    // Remove a trailing "# comment" that isn't inside quotes. Good enough for
    // the flat subset we support.
    let inS = false;
    let inD = false;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (c === "'" && !inD) inS = !inS;
      else if (c === '"' && !inS) inD = !inD;
      else if (c === '#' && !inS && !inD) return s.slice(0, i);
    }
    return s;
  };

  const unquote = (v: string): string => {
    const t = v.trim();
    if (
      (t.startsWith('"') && t.endsWith('"') && t.length >= 2) ||
      (t.startsWith("'") && t.endsWith("'") && t.length >= 2)
    ) {
      return t.slice(1, -1);
    }
    return t;
  };

  const parseInlineList = (v: string): string => {
    // "[a, b, c]" -> "a | b | c"
    const inner = v.trim().slice(1, -1);
    if (!inner.trim()) return '';
    return inner
      .split(',')
      .map((s) => unquote(s.trim()))
      .filter((s) => s.length > 0)
      .join(' | ');
  };

  for (const rawLine of lines) {
    const line = stripComment(rawLine).replace(/\s+$/, '');
    if (!line.trim()) continue;

    const indent = line.length - line.trimStart().length;
    const trimmed = line.trim();

    // A block-list item belonging to the current key.
    if (listKey && trimmed.startsWith('- ') && indent > listIndent) {
      listItems.push(unquote(trimmed.slice(2)));
      continue;
    } else if (listKey) {
      // Any non-matching line ends the block list.
      flushList();
    }

    // New top-level case: "- key: value"
    if (trimmed.startsWith('- ')) {
      if (current) records.push(current);
      current = {};
      const rest = trimmed.slice(2);
      const colon = rest.indexOf(':');
      if (colon >= 0) {
        const key = rest.slice(0, colon).trim();
        const val = rest.slice(colon + 1).trim();
        assignKeyValue(current, key, val, indent, parseInlineList, unquote, (k, ind) => {
          listKey = k;
          listIndent = ind;
          listItems = [];
        });
      }
      continue;
    }

    // "key: value" within the current case.
    if (current) {
      const colon = trimmed.indexOf(':');
      if (colon >= 0) {
        const key = trimmed.slice(0, colon).trim();
        const val = trimmed.slice(colon + 1).trim();
        assignKeyValue(current, key, val, indent, parseInlineList, unquote, (k, ind) => {
          listKey = k;
          listIndent = ind;
          listItems = [];
        });
      }
    }
  }
  flushList();
  if (current) records.push(current);
  return records;
}

function assignKeyValue(
  current: Record<string, string>,
  key: string,
  val: string,
  indent: number,
  parseInlineList: (v: string) => string,
  unquote: (v: string) => string,
  startBlockList: (key: string, indent: number) => void,
): void {
  if (val === '' ) {
    // Empty value → expect a block list on following lines.
    startBlockList(key, indent);
  } else if (val.startsWith('[') && val.endsWith(']')) {
    current[key] = parseInlineList(val);
  } else {
    current[key] = unquote(val);
  }
}

/* --------------------------- entry point --------------------------- */

/** Parse an eval file by extension, returning validated cases. */
export function parseCasesFromString(
  text: string,
  format: 'csv' | 'yaml',
): EvalCase[] {
  const rows = format === 'csv' ? parseCsv(text) : parseYaml(text);
  if (rows.length === 0) {
    throw new Error('No test cases found in the file.');
  }
  return rows.map((row, i) => rowToCase(row, i));
}

/** Detect the format from a filename. */
export function formatForPath(path: string): 'csv' | 'yaml' {
  const lower = path.toLowerCase();
  if (lower.endsWith('.csv')) return 'csv';
  if (lower.endsWith('.yaml') || lower.endsWith('.yml')) return 'yaml';
  throw new Error(
    `Unsupported file type for "${path}". Use a .csv, .yaml, or .yml file.`,
  );
}
