// Orchestrates a full eval run: for each case, call the model under test, run
// deterministic checks, run the judge, compute per-case confidence, and roll up.

import { ModelClient } from './client.js';
import { casePassed, computeConfidence, gradeDeterministic, round2 } from './grade.js';
import { judgeCase } from './judge.js';
import { mockJudge } from './mockJudge.js';
import { CaseResult, EvalCase, RunResult } from './types.js';

export interface RunOptions {
  model: string;
  /** Optional system prompt applied to every case (the "assistant under test"). */
  systemPrompt?: string;
  source: string;
  /** Progress callback, e.g. to print a dot per case. */
  onCase?: (index: number, total: number, result: CaseResult) => void;
}

export async function runEval(
  client: ModelClient,
  cases: EvalCase[],
  opts: RunOptions,
): Promise<RunResult> {
  const results: CaseResult[] = [];

  for (let i = 0; i < cases.length; i++) {
    const testCase = cases[i];
    const output = await client.complete(opts.systemPrompt, testCase.input);
    const deterministic = gradeDeterministic(testCase, output);
    // Mock mode uses the deterministic mock judge; live mode uses the LLM judge.
    const judge = client.isMock
      ? mockJudge(testCase, output)
      : await judgeCase(client, testCase, output);
    const confidence = computeConfidence(deterministic, judge);
    const passed = casePassed(deterministic, judge);

    const result: CaseResult = {
      case: testCase,
      output,
      deterministic,
      judge,
      confidence,
      passed,
    };
    results.push(result);
    opts.onCase?.(i, cases.length, result);
  }

  const passedCount = results.filter((r) => r.passed).length;
  const passRate = results.length > 0 ? passedCount / results.length : 0;
  const meanConfidence =
    results.length > 0
      ? results.reduce((s, r) => s + r.confidence, 0) / results.length
      : 0;

  return {
    timestamp: new Date().toISOString(),
    model: opts.model,
    mock: client.isMock,
    source: opts.source,
    results,
    passRate: round2(passRate),
    meanConfidence: round2(meanConfidence),
  };
}
