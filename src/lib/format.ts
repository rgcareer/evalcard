// Small text helpers shared by the terminal summary, the brief and the reports.

import type { CaseResult, Comparison, RunResult } from './types.js';

/** 0.895 -> "89.5%", 0.9 -> "90%". One decimal, and only when it is needed. */
export function formatPercent(rate: number): string {
  const percent = Math.round(rate * 1000) / 10;
  return `${Number.isInteger(percent) ? percent.toFixed(0) : percent.toFixed(1)}%`;
}

/** One line saying what system prompt the assistant ran with. */
export function systemPromptLine(run: RunResult): string {
  return run.systemPrompt === null
    ? 'System prompt: none'
    : `System prompt: ${formatCount(run.systemPrompt.length)} characters`;
}

/** 12345 -> "12,345". Fixed to en-US so reports read the same on every machine. */
export function formatCount(n: number): string {
  return n.toLocaleString('en-US');
}

/** Dollars with enough digits to show a small run: 0.0421 -> "$0.042", 1.5 -> "$1.50". */
export function formatUsd(amount: number): string {
  return `$${amount.toFixed(amount > 0 && amount < 1 ? 3 : 2)}`;
}

/** Token totals and the cost estimate, one line each, with a note first if the run was a replay. */
export function usageLines(run: RunResult): string[] {
  const { answers, judge } = run.usage;
  const tokens = (u: { inputTokens: number; outputTokens: number }) =>
    `${formatCount(u.inputTokens)} in, ${formatCount(u.outputTokens)} out`;
  const cost =
    run.estimatedCostUsd === null
      ? 'Estimated cost: not available, no list price on file for one of the models'
      : `Estimated cost: ${formatUsd(run.estimatedCostUsd)} at list prices`;
  return [
    ...(run.replayedFrom === null
      ? []
      : [
          `Replayed from a recording made ${run.replayedFrom}. No API calls were made; ` +
            'the tokens and cost below are those of the recorded run.',
        ]),
    `Tokens, assistant (${run.model}): ${tokens(answers)}`,
    `Tokens, judge (${run.judgeModel}): ${tokens(judge)}`,
    cost,
  ];
}

export interface ComparisonLine {
  /** "bad" for regressions, "good" for fixes, so renderers can color them. */
  tone: 'plain' | 'bad' | 'good';
  text: string;
}

/** The comparison with a baseline, in plain words. */
export function comparisonLines(comparison: Comparison): ComparisonLine[] {
  const points = Math.round(comparison.passRateDelta * 1000) / 10;
  const change =
    points > 0 ? `up ${points} points` : points < 0 ? `down ${-points} points` : 'unchanged';
  const now = comparison.baselinePassRate + comparison.passRateDelta;
  const lines: ComparisonLine[] = [
    {
      tone: 'plain',
      text:
        `Against the baseline run of ${comparison.baselineTimestamp}: pass rate ${change} ` +
        `(${formatPercent(comparison.baselinePassRate)} then, ${formatPercent(now)} now).`,
    },
  ];
  const list = (tone: ComparisonLine['tone'], label: string, ids: string[]) => {
    if (ids.length > 0) lines.push({ tone, text: `${label}: ${ids.join(', ')}` });
  };
  list('bad', 'Passed in the baseline, not now', comparison.regressed);
  list('good', 'Fixed since the baseline', comparison.fixed);
  list('plain', 'New cases', comparison.added);
  list('plain', 'Cases no longer in the file', comparison.removed);
  if (comparison.regressed.length === 0 && comparison.fixed.length === 0) {
    lines.push({ tone: 'plain', text: 'No case changed between passing and not passing.' });
  }
  for (const note of comparison.notes) lines.push({ tone: 'plain', text: `Note: ${note}` });
  return lines;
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
