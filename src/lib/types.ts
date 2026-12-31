// Data model. A "case" is one test written by the person who owns the
// assistant. A "run" is every case executed once.

/** One rubric criterion: a plain-English yes/no question the judge answers. */
export interface RubricCriterion {
  /** Short id used in reports and in the judge's reply, e.g. "c1". */
  id: string;
  text: string;
}

export interface EvalCase {
  /** Stable id for the case, e.g. "greeting". Auto-assigned from its position if absent. */
  id: string;
  /** Where the case sits in its file, for messages: "row 4" (CSV) or "case 2" (YAML). */
  location: string;
  /** The message sent to the assistant under test. */
  input: string;
  /** Plain-English description of a good answer. Shown in reports and given to the judge as context. */
  expected_behavior: string;
  /** Phrases the answer must contain (case-insensitive). */
  must_include: string[];
  /** Phrases the answer must not contain (case-insensitive). */
  must_not_include: string[];
  /**
   * Regular expressions the answer must match, each tested case-insensitively
   * against the whole answer. A CSV cell holds one expression; YAML may list several.
   */
  must_match: string[];
  /** Criteria graded by the LLM judge. */
  rubric: RubricCriterion[];
}

export type CheckKind = 'must_include' | 'must_not_include' | 'must_match';

/** Result of one text check. These are exact: no model is involved. */
export interface CheckResult {
  kind: CheckKind;
  target: string;
  passed: boolean;
}

/** The judge's answer for one rubric criterion. */
export interface CriterionResult {
  id: string;
  text: string;
  passed: boolean;
  rationale: string;
}

/**
 * - pass: every text check and every rubric criterion passed.
 * - fail: at least one of them failed.
 * - error: the case could not be graded (see CaseError). An error is never
 *   counted as a pass or as a fail.
 */
export type CaseStatus = 'pass' | 'fail' | 'error';

/** Why a case, or its rubric, could not be graded. */
export interface CaseError {
  /** "answer": no usable answer from the assistant. "judge": no usable rubric grades. */
  stage: 'answer' | 'judge';
  message: string;
}

export interface CaseResult {
  case: EvalCase;
  status: CaseStatus;
  /** The assistant's answer, or null when no usable answer came back. */
  output: string | null;
  checks: CheckResult[];
  /** Rubric grades. Empty when the case has no rubric or the judge gave no usable reply. */
  criteria: CriterionResult[];
  error: CaseError | null;
}

/** Tokens billed for one call, or summed over several. Output includes thinking. */
export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

/** Tokens a run used, split by which model used them. */
export interface RunUsage {
  /** Calls to the assistant under test. */
  answers: TokenUsage;
  /** Calls to the judge. */
  judge: TokenUsage;
}

export interface RunCounts {
  total: number;
  passed: number;
  failed: number;
  errored: number;
}

export interface RunResult {
  /** ISO timestamp of when the run started. */
  timestamp: string;
  /** Model id of the assistant under test. */
  model: string;
  /** Model id that graded the rubric criteria. */
  judgeModel: string;
  /** The cases file, as given on the command line. */
  source: string;
  /** The system prompt the assistant under test ran with, or null if it had none. */
  systemPrompt: string | null;
  results: CaseResult[];
  counts: RunCounts;
  /** passed / total, not rounded. 0 for an empty run. */
  passRate: number;
  /**
   * Tokens used. For a replayed run these are the recorded run's tokens: the
   * replay itself used none.
   */
  usage: RunUsage;
  /**
   * Estimated API cost in US dollars at list prices, or null when a model that
   * was used has no price in pricing.ts.
   */
  estimatedCostUsd: number | null;
  /**
   * When the answers were recorded, if this run was replayed from a recording
   * instead of calling the API. Null for a live run.
   */
  replayedFrom: string | null;
}

/** What changed between a baseline run and this one. */
export interface Comparison {
  /** When the baseline run started. */
  baselineTimestamp: string;
  baselinePassRate: number;
  /** This run's pass rate minus the baseline's, as a fraction: 0.1 is ten points up. */
  passRateDelta: number;
  /** Ids of cases that passed in the baseline and do not pass now. */
  regressed: string[];
  /** Ids of cases that did not pass in the baseline and pass now. */
  fixed: string[];
  /** Ids of cases in this run that the baseline did not have. */
  added: string[];
  /** Ids of cases in the baseline that this run does not have. */
  removed: string[];
  /** Things that make the comparison less direct, e.g. a different model. */
  notes: string[];
}
