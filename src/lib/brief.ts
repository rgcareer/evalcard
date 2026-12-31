// evals-brief.md: a one-page summary for the person deciding whether to ship.

import { explainProblems, formatPercent, truncate, usageLines } from './format.js';
import type { RegressionDelta } from './store.js';
import type { RunResult } from './types.js';
import { decideVerdict } from './verdict.js';

const MAX_CASES_LISTED = 10;

export function renderBrief(run: RunResult, regression: RegressionDelta): string {
  const verdict = decideVerdict(run.counts);
  const { counts } = run;
  const lines: string[] = [];

  lines.push('# Evals brief', '');
  lines.push(`**Verdict: ${verdict.headline}**`, '');
  lines.push(verdict.reason, '');

  lines.push('## The numbers', '');
  lines.push(`- Passed: ${counts.passed} of ${counts.total} (${formatPercent(run.passRate)})`);
  lines.push(`- Failed: ${counts.failed}`);
  lines.push(`- Not graded: ${counts.errored}`);
  lines.push(`- Assistant model: ${run.model}`);
  lines.push(`- Rubric judged by: ${run.judgeModel}`);
  lines.push(`- Cases file: \`${run.source}\``);
  lines.push(`- Run started: ${run.timestamp}`);
  for (const line of usageLines(run)) lines.push(`- ${line}`);
  lines.push('');

  lines.push('## Change since last run', '');
  if (!regression.previous || regression.passRateDelta === null) {
    lines.push('This is the first recorded run for these cases, so there is nothing to compare.');
  } else {
    const points = Math.round(regression.passRateDelta * 1000) / 10;
    const direction = points > 0 ? `up ${points}` : points < 0 ? `down ${-points}` : 'unchanged, 0';
    lines.push(`- Pass rate is ${direction} points against the previous run.`);
    if (regression.newlyFailing.length > 0) {
      lines.push(`- Passed before, not now: ${regression.newlyFailing.join(', ')}`);
    }
    if (regression.newlyPassing.length > 0) {
      lines.push(`- Fixed since last run: ${regression.newlyPassing.join(', ')}`);
    }
    if (regression.newlyFailing.length === 0 && regression.newlyPassing.length === 0) {
      lines.push('- No case changed between pass and not-pass.');
    }
  }
  lines.push('');

  const notPassing = run.results.filter((r) => r.status !== 'pass');
  lines.push('## What needs attention', '');
  if (notPassing.length === 0) {
    lines.push('Nothing. Every case passed.', '');
  } else {
    for (const result of notPassing.slice(0, MAX_CASES_LISTED)) {
      const label = result.status === 'error' ? 'not graded' : 'failed';
      lines.push(`### ${result.case.id} (${label}, ${result.case.location})`, '');
      lines.push(`- Asked: ${truncate(result.case.input, 200)}`);
      if (result.case.expected_behavior) lines.push(`- Wanted: ${result.case.expected_behavior}`);
      for (const problem of explainProblems(result)) lines.push(`- ${problem}`);
      lines.push('');
    }
    if (notPassing.length > MAX_CASES_LISTED) {
      const rest = notPassing.length - MAX_CASES_LISTED;
      lines.push(`${rest} more in report.html.`, '');
    }
  }

  lines.push('## How to read this', '');
  lines.push(
    'The text checks (must_include, must_not_include, must_match) are exact. ' +
      `Rubric criteria were graded by ${run.judgeModel}, a language model, which can be wrong ` +
      'in either direction, so read the rationale before acting on a rubric result. ' +
      (run.model === run.judgeModel
        ? 'The judge is the same model as the assistant under test; a different judge model gives a more independent grade. '
        : '') +
      'report.html has every answer and every grade.',
    '',
  );
  return lines.join('\n');
}
