// Generate evals-brief.md — the exec-safe "is this safe to ship?" summary.
// Plain English, no jargon, decision-first.

import type { RegressionDelta } from './store.js';
import type { RunResult } from './types.js';
import { decideVerdict } from './verdict.js';

export function renderBrief(run: RunResult, regression: RegressionDelta): string {
  const v = decideVerdict(run);
  const pct = Math.round(run.passRate * 100);
  const passedCount = run.results.filter((r) => r.passed).length;
  const lines: string[] = [];

  lines.push(`# Evals Brief`);
  lines.push('');
  lines.push(`**Verdict: ${v.headline}**`);
  lines.push('');
  lines.push(v.reason);
  lines.push('');
  lines.push(`## The numbers`);
  lines.push('');
  lines.push(`- **Pass rate:** ${pct}% (${passedCount} of ${run.results.length} cases)`);
  lines.push(`- **Mean confidence:** ${run.meanConfidence.toFixed(2)} / 1.00`);
  lines.push(
    `- **Model tested:** ${run.model}${run.mock ? ' _(MOCK MODE — fixture responses, not the live model)_' : ''}`,
  );
  lines.push(`- **Cases from:** \`${run.source}\``);
  lines.push('');

  // Regression section
  lines.push(`## Change since last run`);
  lines.push('');
  if (!regression.previous) {
    lines.push(
      `This is the first recorded run for these cases — no baseline to compare against yet.`,
    );
  } else {
    const pr = regression.passRateDelta ?? 0;
    const arrow = pr > 0 ? '▲ up' : pr < 0 ? '▼ DOWN' : '— no change';
    lines.push(`- Pass rate ${arrow} ${Math.abs(Math.round(pr * 100))}% vs the previous run.`);
    if (regression.newlyFailing.length > 0) {
      lines.push(
        `- **Regressions (passed before, fail now):** ${regression.newlyFailing.join(', ')}`,
      );
    }
    if (regression.newlyPassing.length > 0) {
      lines.push(`- Fixed since last run: ${regression.newlyPassing.join(', ')}`);
    }
    if (regression.newlyFailing.length === 0 && regression.newlyPassing.length === 0) {
      lines.push(`- No individual case flipped pass/fail since the previous run.`);
    }
  }
  lines.push('');

  // Top failures
  lines.push(`## Top failures`);
  lines.push('');
  if (v.topFailures.length === 0) {
    lines.push(`No failing cases. 🎉`);
  } else {
    for (const f of v.topFailures) {
      lines.push(`### ${f.case.id}`);
      lines.push(`- **Asked:** ${truncate(f.case.input, 160)}`);
      lines.push(`- **Wanted:** ${f.case.expected_behavior || '(no expected behavior stated)'}`);
      const failedDet = f.deterministic.checks.filter((c) => !c.passed);
      for (const c of failedDet) {
        lines.push(`- ❌ ${describeCheck(c.kind)}: \`${c.target}\``);
      }
      const failedJudge = f.judge.criteria.filter((c) => !c.passed);
      for (const c of failedJudge) {
        lines.push(`- ❌ Rubric: ${c.text} — ${c.rationale}`);
      }
      lines.push('');
    }
  }

  // What to improve
  lines.push(`## What to improve`);
  lines.push('');
  if (v.improvements.length === 0) {
    lines.push(`Nothing flagged. Keep an eye on confidence over time.`);
  } else {
    for (const tip of v.improvements) lines.push(`- ${tip}`);
  }
  lines.push('');

  // Honesty footer — the Victoria independence label.
  lines.push(`---`);
  lines.push('');
  lines.push(
    `> **How to read this.** The rubric grades were produced by an LLM judge running the **same model family** as the assistant under test, so they are labeled **[SIMULATED]** — helpful signal, not an independent audit. Per-case confidence is therefore capped at 0.80. This brief is decision _support_; a human still owns the final ship/no-ship call.`,
  );
  lines.push('');

  return lines.join('\n');
}

function describeCheck(kind: string): string {
  switch (kind) {
    case 'must_include':
      return 'Missing required phrase';
    case 'must_not_include':
      return 'Contained forbidden phrase';
    case 'must_match':
      return 'Did not match required pattern';
    default:
      return 'Check failed';
  }
}

function truncate(s: string, n: number): string {
  return s.length <= n ? s : s.slice(0, n - 1) + '…';
}
