// Run every case: ask the assistant under test, run the text checks, ask the
// judge to grade the rubric, and settle each case as pass, fail or error.

import type { ModelClient } from './client.js';
import { ConfigError } from './errors.js';
import { caseStatus, countResults, passRate, runChecks } from './grade.js';
import { judgeCase } from './judge.js';
import type { CaseError, CaseResult, CriterionResult, EvalCase, RunResult } from './types.js';

export const DEFAULT_MAX_TOKENS = 4096;

export interface RunOptions {
  /** Model id of the assistant under test. */
  model: string;
  /** Model id that grades rubric criteria. Best set to a different model than `model`. */
  judgeModel: string;
  /** System prompt of the assistant under test. */
  systemPrompt?: string;
  /** Output ceiling for each answer from the assistant under test. */
  maxTokens?: number;
  /** The cases file, for display. */
  source: string;
  /** Called after each case finishes. */
  onCase?: (index: number, total: number, result: CaseResult) => void;
}

export async function runEval(
  client: ModelClient,
  cases: EvalCase[],
  options: RunOptions,
): Promise<RunResult> {
  const timestamp = new Date().toISOString();
  const results: CaseResult[] = [];

  for (const [i, testCase] of cases.entries()) {
    const result = await runCase(client, testCase, options);
    results.push(result);
    options.onCase?.(i, cases.length, result);
  }

  const counts = countResults(results);
  return {
    timestamp,
    model: options.model,
    judgeModel: options.judgeModel,
    source: options.source,
    results,
    counts,
    passRate: passRate(counts),
  };
}

/**
 * Run one case. A call that fails is recorded on the case and the run goes on.
 * A ConfigError is different: it means no call can succeed (no credentials,
 * unknown model), so it is rethrown and stops the run.
 */
async function runCase(
  client: ModelClient,
  testCase: EvalCase,
  options: RunOptions,
): Promise<CaseResult> {
  const maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;
  const answerError = (message: string): CaseResult => ({
    case: testCase,
    status: 'error',
    output: null,
    checks: [],
    criteria: [],
    error: { stage: 'answer', message },
  });

  let answer: string;
  try {
    const reply = await client.complete({
      model: options.model,
      ...(options.systemPrompt ? { system: options.systemPrompt } : {}),
      user: testCase.input,
      maxTokens,
    });
    // A partial or refused answer is not graded: its checks would describe
    // the cut-off, not the assistant.
    if (reply.stopReason === 'max_tokens') {
      return answerError(
        `The answer was cut off at the ${maxTokens}-token limit. Raise --max-tokens and run again.`,
      );
    }
    if (reply.stopReason === 'refusal') {
      return answerError('The model declined to answer this input (stop reason "refusal").');
    }
    if (reply.stopReason !== 'end_turn') {
      return answerError(`The model stopped early (stop reason "${reply.stopReason}").`);
    }
    answer = reply.text;
  } catch (err) {
    if (err instanceof ConfigError) throw err;
    return answerError(messageOf(err));
  }

  const checks = runChecks(testCase, answer);
  let criteria: CriterionResult[] = [];
  let error: CaseError | null = null;
  if (testCase.rubric.length > 0) {
    try {
      const outcome = await judgeCase(client, { model: options.judgeModel }, testCase, answer);
      if (outcome.ok) criteria = outcome.criteria;
      else error = { stage: 'judge', message: outcome.message };
    } catch (err) {
      if (err instanceof ConfigError) throw err;
      error = { stage: 'judge', message: messageOf(err) };
    }
  }

  return {
    case: testCase,
    status: caseStatus(checks, criteria, error),
    output: answer,
    checks,
    criteria,
    error,
  };
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
