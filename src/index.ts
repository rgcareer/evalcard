// Library entry point. The command line in cli.ts is one caller of these;
// another program can run cases and reach a verdict the same way.
//
//   import { parseCases, runEval, AnthropicClient, decideVerdict } from 'evalcard';
//
//   const cases = parseCases(csvText, 'csv');
//   const run = await runEval(new AnthropicClient(), cases, {
//     model: 'claude-sonnet-5-6',
//     judgeModel: 'claude-opus-5-6',
//     source: 'cases.csv',
//   });
//   const { verdict } = decideVerdict(run.counts);
//
// Any object with a `complete` method that matches ModelClient can stand in
// for AnthropicClient, which is how another provider or a test double fits.

export { parseCases, formatForPath, type CasesFormat } from './lib/parse.js';
export { runEval, DEFAULT_CONCURRENCY, DEFAULT_MAX_TOKENS, type RunOptions } from './lib/runner.js';
export { validateCases } from './lib/validate.js';
export { runChecks, caseStatus, countResults, passRate } from './lib/grade.js';
export {
  judgeCase,
  buildJudgePrompt,
  JUDGE_MAX_TOKENS,
  JUDGE_SCHEMA,
  JUDGE_SYSTEM,
  type JudgeOutcome,
} from './lib/judge.js';
export {
  decideVerdict,
  exitCodeFor,
  DONT_SHIP_BELOW,
  type Verdict,
  type VerdictReport,
} from './lib/verdict.js';
export {
  AnthropicClient,
  ModelCallError,
  type CompletionRequest,
  type CompletionResponse,
  type ModelClient,
} from './lib/client.js';
export { ConfigError } from './lib/errors.js';
export {
  RecordingClient,
  ReplayClient,
  buildRecording,
  parseRecording,
  requestKey,
  serializeRecording,
  RECORDING_VERSION,
  type RecordedCall,
  type Recording,
} from './lib/recording.js';
export {
  buildResultsDocument,
  compareToBaseline,
  parseBaseline,
  serializeResults,
  RESULTS_VERSION,
  type Baseline,
  type ResultsDocument,
} from './lib/store.js';
export {
  estimateCostUsd,
  estimateRunCostUsd,
  LIST_PRICES,
  type ModelPrice,
} from './lib/pricing.js';
export { renderSummary } from './lib/terminal.js';
export { renderBrief } from './lib/brief.js';
export { renderReport } from './lib/report.js';
export { renderJUnit } from './lib/junit.js';
export type {
  CaseError,
  CaseResult,
  CaseStatus,
  CheckKind,
  CheckResult,
  Comparison,
  CriterionResult,
  EvalCase,
  RubricCriterion,
  RunCounts,
  RunResult,
  RunUsage,
  TokenUsage,
} from './lib/types.js';
