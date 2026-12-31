// Terminal summary printer. Plain, greppable, no color dependencies (uses ANSI
// directly and degrades gracefully when piped).

import type { RegressionDelta } from './store.js';
import type { RunResult } from './types.js';
import { decideVerdict } from './verdict.js';

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const c = (code: string, s: string) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : s);
const green = (s: string) => c('32', s);
const red = (s: string) => c('31', s);
const yellow = (s: string) => c('33', s);
const dim = (s: string) => c('2', s);
const bold = (s: string) => c('1', s);

export function printSummary(run: RunResult, regression: RegressionDelta): string[] {
  const v = decideVerdict(run);
  const pct = Math.round(run.passRate * 100);
  const passedCount = run.results.filter((r) => r.passed).length;
  const out: string[] = [];
  const push = (s = '') => out.push(s);

  push();
  push(bold(`  evalcard — ${run.source}`) + (run.mock ? dim('  [MOCK MODE]') : ''));
  push(dim(`  model: ${run.model}  ·  ${run.timestamp}`));
  push();

  for (const r of run.results) {
    const mark = r.passed ? green('PASS') : red('FAIL');
    const conf = dim(`conf ${r.confidence.toFixed(2)}`);
    push(`  ${mark}  ${r.case.id.padEnd(22)} ${conf}`);
  }

  push();
  push(`  ${bold('Pass rate:')} ${pct}%  (${passedCount}/${run.results.length})`);
  push(`  ${bold('Mean confidence:')} ${run.meanConfidence.toFixed(2)}`);

  if (regression.previous && regression.passRateDelta !== null) {
    const pr = regression.passRateDelta;
    const label =
      pr > 0
        ? green(`+${Math.round(pr * 100)}%`)
        : pr < 0
          ? red(`${Math.round(pr * 100)}%`)
          : dim('0%');
    push(`  ${bold('vs last run:')} ${label}`);
    if (regression.newlyFailing.length) {
      push(`  ${red('REGRESSIONS:')} ${regression.newlyFailing.join(', ')}`);
    }
  }

  push();
  const verdictColor = v.verdict === 'ship' ? green : v.verdict === 'fix-first' ? yellow : red;
  push(`  ${bold('VERDICT:')} ${verdictColor(v.headline)}`);
  push();

  const text = out.join('\n');
  process.stdout.write(text + '\n');
  return out;
}
