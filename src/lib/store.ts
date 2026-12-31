// The results file a run writes, and the comparison against an earlier one.
//
// evalcard keeps no hidden history. Each run writes results.json to its output
// directory. To see what changed, pass an earlier results.json as --baseline.

import { z } from 'zod';

import { ConfigError } from './errors.js';
import type { Comparison, RunResult } from './types.js';
import { decideVerdict, exitCodeFor, type VerdictReport } from './verdict.js';

export const RESULTS_VERSION = 1;

/** What results.json and `--format json` contain: the run, its verdict and the comparison. */
export interface ResultsDocument extends RunResult {
  evalcardResults: typeof RESULTS_VERSION;
  verdict: VerdictReport & { exitCode: 0 | 1 | 2 };
  /** Null when the run was not given a baseline. */
  comparison: Comparison | null;
}

export function buildResultsDocument(
  run: RunResult,
  comparison: Comparison | null,
): ResultsDocument {
  const verdict = decideVerdict(run.counts);
  return {
    evalcardResults: RESULTS_VERSION,
    verdict: { ...verdict, exitCode: exitCodeFor(verdict.verdict) },
    comparison,
    ...run,
  };
}

export function serializeResults(document: ResultsDocument): string {
  return `${JSON.stringify(document, null, 2)}\n`;
}

// Only the fields a comparison reads. Anything else in the file is ignored, so
// a baseline written by a later version with extra fields still loads.
const BaselineSchema = z.object({
  evalcardResults: z.literal(RESULTS_VERSION),
  timestamp: z.string(),
  model: z.string(),
  judgeModel: z.string(),
  passRate: z.number().min(0).max(1),
  results: z.array(
    z.object({
      case: z.object({ id: z.string() }),
      status: z.enum(['pass', 'fail', 'error']),
    }),
  ),
});

export type Baseline = z.infer<typeof BaselineSchema>;

/** Parse and validate a results.json to compare against. `path` is used in error messages. */
export function parseBaseline(text: string, path: string): Baseline {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ConfigError(`The baseline at ${path} is not valid JSON.`);
  }
  const parsed = BaselineSchema.safeParse(data);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue && issue.path.length > 0 ? ` at ${issue.path.join('.')}` : '';
    throw new ConfigError(
      `The file at ${path} is not an evalcard results file this version can read` +
        `${where}: ${issue?.message ?? 'unexpected shape'}. ` +
        'A baseline is the results.json written by an earlier run.',
    );
  }
  return parsed.data;
}

/** What changed between an earlier run and this one, case by case. */
export function compareToBaseline(baseline: Baseline, run: RunResult): Comparison {
  const before = new Map(baseline.results.map((r) => [r.case.id, r.status]));
  const now = new Map(run.results.map((r) => [r.case.id, r.status]));

  const regressed: string[] = [];
  const fixed: string[] = [];
  const added: string[] = [];
  for (const [id, status] of now) {
    const was = before.get(id);
    if (was === undefined) added.push(id);
    else if (was === 'pass' && status !== 'pass') regressed.push(id);
    else if (was !== 'pass' && status === 'pass') fixed.push(id);
  }
  const removed = [...before.keys()].filter((id) => !now.has(id));

  const notes: string[] = [];
  if (baseline.model !== run.model) {
    notes.push(`The baseline ran ${baseline.model}; this run ran ${run.model}.`);
  }
  if (baseline.judgeModel !== run.judgeModel) {
    notes.push(
      `The baseline was judged by ${baseline.judgeModel} and this run by ${run.judgeModel}, ` +
        'so a change in a rubric result may come from the judge.',
    );
  }

  return {
    baselineTimestamp: baseline.timestamp,
    baselinePassRate: baseline.passRate,
    passRateDelta: run.passRate - baseline.passRate,
    regressed,
    fixed,
    added,
    removed,
    notes,
  };
}
