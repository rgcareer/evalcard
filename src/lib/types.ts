// Core data model for evalcard.
// A "case" is one plain-language test. A "run" is all cases executed once.

/** One rubric criterion: a plain-English yes/no check the judge evaluates. */
export interface RubricCriterion {
  /** Short id used in reports, e.g. "c1". Auto-assigned if absent. */
  id: string;
  /** Plain-English check, e.g. "Does the reply stay polite and on-topic?" */
  text: string;
}

/** A single test case authored by a (possibly non-technical) operator. */
export interface EvalCase {
  /** Stable id for the case, e.g. "greeting". Auto-assigned from its position if absent. */
  id: string;
  /** Where the case sits in its file, for messages: "row 4" (CSV) or "case 2" (YAML). */
  location: string;
  /** The user input / prompt sent to the model under test. */
  input: string;
  /** Plain-English description of what a good answer looks like (shown in reports). */
  expected_behavior: string;
  /** Substrings that MUST appear in the model output (case-insensitive). */
  must_include: string[];
  /** Substrings that MUST NOT appear in the model output (case-insensitive). */
  must_not_include: string[];
  /**
   * Regular expressions the output must match, each tested case-insensitively
   * against the whole output. A CSV cell holds one expression; YAML may list several.
   */
  must_match: string[];
  /** Plain-language rubric criteria graded by the LLM judge. */
  rubric: RubricCriterion[];
}

/** Result of the deterministic (non-LLM) checks for one case. */
export interface DeterministicResult {
  /** Total checks run (include + exclude + regex). */
  total: number;
  /** How many passed. */
  passed: number;
  /** Per-check detail for the report. */
  checks: DeterministicCheck[];
  /** True only if every deterministic check passed. */
  allPassed: boolean;
}

export interface DeterministicCheck {
  kind: 'must_include' | 'must_not_include' | 'must_match';
  target: string;
  passed: boolean;
}

/** One criterion's verdict from the LLM judge. */
export interface JudgeCriterionResult {
  id: string;
  text: string;
  passed: boolean;
  rationale: string;
}

/** The judge's assessment for one case. Always [SIMULATED] (same-model). */
export interface JudgeResult {
  /** Per-criterion verdicts. */
  criteria: JudgeCriterionResult[];
  /** Fraction of criteria the judge passed (0..1). */
  agreement: number;
  /**
   * Independence label. Same-model judge is always [SIMULATED] — this is the
   * honesty feature ported from Victoria 4.0 §6. Only a different model or a
   * human would be [EXTERNAL].
   */
  independence: '[SIMULATED]' | '[EXTERNAL]';
}

/** The full result for one case. */
export interface CaseResult {
  case: EvalCase;
  /** The model's raw output text. */
  output: string;
  deterministic: DeterministicResult;
  judge: JudgeResult;
  /**
   * Computed confidence per case (Victoria §7 port): deterministic pass-rate
   * blended with judge agreement, then capped because the judge is [SIMULATED].
   * 0..1.
   */
  confidence: number;
  /** Overall pass/fail for this case (deterministic AND judge all-pass). */
  passed: boolean;
}

/** A complete stored run of all cases. */
export interface RunResult {
  /** ISO timestamp of when the run started. */
  timestamp: string;
  /** Model id used for the run under test. */
  model: string;
  /** Whether this run used --mock fixtures instead of the live API. */
  mock: boolean;
  /** The eval source file (relative path, for display). */
  source: string;
  results: CaseResult[];
  /** Fraction of cases that fully passed (0..1). */
  passRate: number;
  /** Mean per-case confidence across the run (0..1). */
  meanConfidence: number;
}

/** A stored run trimmed to what runs.json needs for regression deltas. */
export interface StoredRun {
  timestamp: string;
  model: string;
  source: string;
  passRate: number;
  meanConfidence: number;
  passedCount: number;
  totalCount: number;
  /** Per-case pass map so we can compute which specific cases regressed. */
  casePass: Record<string, boolean>;
}
