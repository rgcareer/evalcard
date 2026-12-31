// Run every case: ask the assistant under test, run the text checks, ask the
// judge to grade the rubric, and settle each case as pass, fail or error.

import type { ModelClient } from './client.js';
import { ConfigError } from './errors.js';
import { caseStatus, countResults, passRate, runChecks } from './grade.js';
import { judgeCase } from './judge.js';
import { mapInOrder } from './pool.js';
import { estimateRunCostUsd } from './pricing.js';
import { validateCases } from './validate.js';
import type {
  CaseError,
  CaseResult,
  CriterionResult,
  EvalCase,
  RunResult,
  RunUsage,
  TokenUsage,
} from './types.js';

export const DEFAULT_MAX_TOKENS = 4096;
export const DEFAULT_CONCURRENCY = 4;

export interface RunOptions {
  /** Model id of the assistant under test. */
  model: string;
  /** Model id that grades rubric criteria. Best set to a different model than `model`. */
  judgeModel: string;
  /** System prompt of the assistant under test. */
  systemPrompt?: string;
  /** Output ceiling for each answer from the assistant under test. Default 4096. */
  maxTokens?: number;
  /** How many cases are in flight at once. Default 4. */
  concurrency?: number;
  /** The cases file, for display. */
  source: string;
  /**
   * Set when `client` replays a recording: the time the recording was made.
   * It is copied to the result so reports can say the run was a replay.
   */
  replayedFrom?: string;
  /** Called as each case finishes. With concurrency above 1 that is not file order. */
  onCase?: (result: CaseResult, done: number, total: number) => void;
}

export async function runEval(
  client: ModelClient,
  cases: EvalCase[],
  options: RunOptions,
): Promise<RunResult> {
  const concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new ConfigError('concurrency must be a whole number above 0.');
  }

  // Cases from parseCases have passed these checks already. Cases built in
  // code have not, and a case with nothing to check would count as a pass.
  const problems = validateCases(cases);
  if (problems.length > 0) throw new ConfigError(problems);

  const timestamp = new Date().toISOString();
  const usage: RunUsage = {
    answers: { inputTokens: 0, outputTokens: 0 },
    judge: { inputTokens: 0, outputTokens: 0 },
  };
  let done = 0;

  const results = await mapInOrder(cases, concurrency, async (testCase) => {
    const result = await runCase(client, testCase, options, usage);
    done += 1;
    options.onCase?.(result, done, cases.length);
    return result;
  });

  const counts = countResults(results);
  return {
    timestamp,
    model: options.model,
    judgeModel: options.judgeModel,
    source: options.source,
    systemPrompt: options.systemPrompt ?? null,
    results,
    counts,
    passRate: passRate(counts),
    usage,
    estimatedCostUsd: estimateRunCostUsd(options.model, options.judgeModel, usage),
    replayedFrom: options.replayedFrom ?? null,
  };
}

function add(total: TokenUsage, used: TokenUsage): void {
  total.inputTokens += used.inputTokens;
  total.outputTokens += used.outputTokens;
}

/**
 * Run one case and add the tokens it used to `usage`. A call that fails is
 * recorded on the case and the run goes on. A ConfigError is different: it
 * means no call can succeed (no credentials, unknown model), so it is rethrown
 * and stops the run.
 */
async function runCase(
  client: ModelClient,
  testCase: EvalCase,
  options: RunOptions,
  usage: RunUsage,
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
    add(usage.answers, reply.usage);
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
    // An empty reply would pass any must_not_include check by saying nothing.
    if (reply.text.trim() === '') {
      return answerError('The model returned an empty reply.');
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
      add(usage.judge, outcome.usage);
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
