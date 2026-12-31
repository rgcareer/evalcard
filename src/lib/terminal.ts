// Plain-text summary for the terminal. Color is used only on a TTY and never
// when NO_COLOR is set, so piped output stays clean.

import {
  comparisonLines,
  explainProblems,
  formatPercent,
  systemPromptLine,
  usageLines,
} from './format.js';
import type { CaseStatus, Comparison, RunResult } from './types.js';
import { decideVerdict } from './verdict.js';

type Paint = (text: string) => string;

interface Palette {
  green: Paint;
  red: Paint;
  yellow: Paint;
  dim: Paint;
  bold: Paint;
}

function palette(color: boolean): Palette {
  const wrap =
    (code: string): Paint =>
    (text) =>
      color ? `\x1b[${code}m${text}\x1b[0m` : text;
  return {
    green: wrap('32'),
    red: wrap('31'),
    yellow: wrap('33'),
    dim: wrap('2'),
    bold: wrap('1'),
  };
}

const STATUS_LABEL: Record<CaseStatus, string> = { pass: 'PASS ', fail: 'FAIL ', error: 'ERROR' };

/** Render the run as text. Pass `color: true` only when writing to a terminal. */
export function renderSummary(
  run: RunResult,
  comparison: Comparison | null,
  options: { color?: boolean } = {},
): string {
  const paint = palette(options.color ?? false);
  const statusPaint: Record<CaseStatus, Paint> = {
    pass: paint.green,
    fail: paint.red,
    error: paint.yellow,
  };
  const verdict = decideVerdict(run.counts);
  const { counts } = run;
  const lines: string[] = [];

  lines.push('');
  lines.push(paint.bold(`  evalcard  ${run.source}`));
  lines.push(paint.dim(`  model ${run.model}  ·  judge ${run.judgeModel}  ·  ${run.timestamp}`));
  lines.push(paint.dim(`  ${systemPromptLine(run)}`));
  lines.push('');

  for (const result of run.results) {
    const label = statusPaint[result.status](STATUS_LABEL[result.status]);
    lines.push(`  ${label}  ${result.case.id}`);
    for (const problem of explainProblems(result)) {
      lines.push(paint.dim(`         ${problem}`));
    }
  }

  lines.push('');
  lines.push(
    `  ${counts.passed} of ${counts.total} passed (${formatPercent(run.passRate)})` +
      `  ·  ${counts.failed} failed  ·  ${counts.errored} not graded`,
  );

  if (comparison) {
    lines.push('');
    for (const line of comparisonLines(comparison)) {
      const tone = line.tone === 'bad' ? paint.red : line.tone === 'good' ? paint.green : paint.dim;
      lines.push(`  ${tone(line.text)}`);
    }
  }

  lines.push('');
  for (const line of usageLines(run)) lines.push(paint.dim(`  ${line}`));

  const verdictPaint =
    verdict.verdict === 'ship'
      ? paint.green
      : verdict.verdict === 'incomplete'
        ? paint.yellow
        : paint.red;
  lines.push('');
  lines.push(`  ${paint.bold('VERDICT:')} ${verdictPaint(verdict.headline)}`);
  lines.push(`  ${verdict.reason}`);
  lines.push('');
  return lines.join('\n');
}
