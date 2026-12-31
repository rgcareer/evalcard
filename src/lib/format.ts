// Small text helpers shared by the terminal summary, the brief and the reports.

import type { CaseResult } from './types.js';

/** 0.895 -> "89.5%", 0.9 -> "90%". One decimal, and only when it is needed. */
export function formatPercent(rate: number): string {
  const percent = Math.round(rate * 1000) / 10;
  return `${Number.isInteger(percent) ? percent.toFixed(0) : percent.toFixed(1)}%`;
}

export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/** One line per thing that went wrong with a case, in plain words. Empty for a pass. */
export function explainProblems(result: CaseResult): string[] {
  const lines: string[] = [];
  for (const check of result.checks) {
    if (check.passed) continue;
    if (check.kind === 'must_include') {
      lines.push(`Missing required phrase "${check.target}"`);
    } else if (check.kind === 'must_not_include') {
      lines.push(`Contains forbidden phrase "${check.target}"`);
    } else {
      lines.push(`Does not match the pattern /${check.target}/`);
    }
  }
  for (const criterion of result.criteria) {
    if (!criterion.passed) lines.push(`Rubric: ${criterion.text} (${criterion.rationale})`);
  }
  if (result.error) {
    const what = result.error.stage === 'answer' ? 'No usable answer' : 'Rubric not graded';
    lines.push(`${what}: ${result.error.message}`);
  }
  return lines;
}
