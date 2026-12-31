// Builders shared by the tests.

import type { CompletionRequest, CompletionResponse, ModelClient } from '../src/lib/client.js';
import { caseStatus, countResults, passRate } from '../src/lib/grade.js';
import type { CaseResult, EvalCase, RunResult } from '../src/lib/types.js';

export function makeCase(overrides: Partial<EvalCase> = {}): EvalCase {
  return {
    id: 'case-1',
    location: 'row 2',
    input: 'Do you work in Denver?',
    expected_behavior: '',
    must_include: [],
    must_not_include: [],
    must_match: [],
    rubric: [],
    ...overrides,
  };
}

/** A graded case. Status is derived from the parts, the same way the runner does it. */
export function makeResult(
  id: string,
  parts: Partial<Pick<CaseResult, 'output' | 'checks' | 'criteria' | 'error'>> = {},
  caseOverrides: Partial<EvalCase> = {},
): CaseResult {
  const checks = parts.checks ?? [];
  const criteria = parts.criteria ?? [];
  const error = parts.error ?? null;
  return {
    case: makeCase({ id, ...caseOverrides }),
    status: caseStatus(checks, criteria, error),
    output: parts.output === undefined ? 'An answer.' : parts.output,
    checks,
    criteria,
    error,
  };
}

export const passing = (id: string): CaseResult =>
  makeResult(id, { checks: [{ kind: 'must_include', target: 'denver', passed: true }] });

export const failingCheck = (id: string): CaseResult =>
  makeResult(id, { checks: [{ kind: 'must_include', target: 'site visit', passed: false }] });

export const failingRubric = (id: string): CaseResult =>
  makeResult(id, {
    checks: [{ kind: 'must_include', target: 'denver', passed: true }],
    criteria: [
      {
        id: 'c1',
        text: 'Is the tone polite?',
        passed: false,
        rationale: 'It calls the user careless.',
      },
    ],
  });

export const errored = (id: string): CaseResult =>
  makeResult(id, {
    output: null,
    error: { stage: 'answer', message: 'API error 529 (overloaded_error): Overloaded' },
  });

export function makeRun(results: CaseResult[], overrides: Partial<RunResult> = {}): RunResult {
  const counts = countResults(results);
  return {
    timestamp: '2026-12-30T12:00:00.000Z',
    model: 'claude-sonnet-5-6',
    judgeModel: 'claude-opus-5-6',
    source: 'cases.csv',
    systemPrompt: null,
    results,
    counts,
    passRate: passRate(counts),
    usage: {
      answers: { inputTokens: 1200, outputTokens: 340 },
      judge: { inputTokens: 5600, outputTokens: 780 },
    },
    estimatedCostUsd: 0.0438,
    replayedFrom: null,
    ...overrides,
  };
}

export function repeat<T>(count: number, make: (index: number) => T): T[] {
  return Array.from({ length: count }, (_, i) => make(i));
}

/**
 * A ModelClient for tests. It answers from a script instead of a network, and
 * keeps every request it was given so a test can check what was asked.
 * `reply` may return a full response, just the text, or throw.
 */
export class FakeClient implements ModelClient {
  readonly requests: CompletionRequest[] = [];

  constructor(
    private readonly reply: (
      request: CompletionRequest,
    ) => string | Partial<CompletionResponse> | Promise<string | Partial<CompletionResponse>>,
  ) {}

  async complete(request: CompletionRequest): Promise<CompletionResponse> {
    this.requests.push(request);
    const reply = await this.reply(request);
    const partial = typeof reply === 'string' ? { text: reply } : reply;
    return {
      text: '',
      stopReason: 'end_turn',
      usage: { inputTokens: 100, outputTokens: 20 },
      ...partial,
    };
  }
}

/** True for a request made by the judge (it carries the grading schema). */
export const isJudgeRequest = (request: CompletionRequest): boolean =>
  request.jsonSchema !== undefined;

/** A judge reply that passes or fails every criterion named in the prompt. */
export function gradeAll(request: CompletionRequest, passed: boolean): string {
  const block = /<criteria>\n([\s\S]*)\n<\/criteria>/.exec(request.user)?.[1] ?? '';
  const ids = block.split('\n').map((line) => line.slice(0, line.indexOf(':')));
  return JSON.stringify({
    criteria: ids.map((id) => ({ id, rationale: passed ? 'It does.' : 'It does not.', passed })),
  });
}
