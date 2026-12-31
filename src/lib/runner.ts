// Run every case: ask the assistant under test, run the text checks, ask the
// judge to grade the rubric, and settle each case as pass, fail or error.

import type { ModelClient } from './client.js';
import { caseStatus, countResults, passRate, runChecks } from './grade.js';
import { judgeCase } from './judge.js';
import { mockJudge } from './mockJudge.js';
import type { CaseError, CaseResult, CriterionResult, EvalCase, RunResult } from './types.js';

export interface RunOptions {
  model: string;
  /** Optional system prompt applied to every case (the "assistant under test"). */
  systemPrompt?: string;
  source: string;
  /** Called after each case finishes. */
  onCase?: (index: number, total: number, result: CaseResult) => void;
}

export async function runEval(
  client: ModelClient,
  cases: EvalCase[],
  opts: RunOptions,
): Promise<RunResult> {
  const timestamp = new Date().toISOString();
  const results: CaseResult[] = [];

  for (const [i, testCase] of cases.entries()) {
    const result = await runCase(client, testCase, opts);
    results.push(result);
    opts.onCase?.(i, cases.length, result);
  }

  const counts = countResults(results);
  return {
    timestamp,
    model: opts.model,
    mock: client.isMock,
    source: opts.source,
    results,
    counts,
    passRate: passRate(counts),
  };
}

/** Run one case. A failed call is recorded on the case; it never stops the run. */
async function runCase(
  client: ModelClient,
  testCase: EvalCase,
  opts: RunOptions,
): Promise<CaseResult> {
  let output: string;
  try {
    output = await client.complete(opts.systemPrompt, testCase.input);
  } catch (err) {
    const error: CaseError = { stage: 'answer', message: messageOf(err) };
    return { case: testCase, status: 'error', output: null, checks: [], criteria: [], error };
  }

  const checks = runChecks(testCase, output);
  let criteria: CriterionResult[] = [];
  let error: CaseError | null = null;
  try {
    criteria = client.isMock
      ? mockJudge(testCase, output)
      : await judgeCase(client, testCase, output);
  } catch (err) {
    error = { stage: 'judge', message: messageOf(err) };
  }

  return {
    case: testCase,
    status: caseStatus(checks, criteria, error),
    output,
    checks,
    criteria,
    error,
  };
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
