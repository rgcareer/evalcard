// The LLM-as-judge grader.
//
// Victoria 4.0 honesty rule (§6, §7): a same-model judge is NOT independent.
// Its output is always labeled [SIMULATED] and its contribution is confidence-
// capped in grade.ts. We surface per-criterion pass/fail + a rationale so a
// human can see WHY the judge decided as it did — the judge is an assistant to
// human review, never a replacement for it.

import { ModelClient } from './client.js';
import { EvalCase, JudgeCriterionResult, JudgeResult } from './types.js';

const JUDGE_SYSTEM = `You are a strict, fair evaluation judge. You are given a user input, an AI assistant's response, and a list of plain-language criteria. For EACH criterion, decide pass or fail based ONLY on the response text, and give a one-sentence rationale. Be conservative: if a criterion is not clearly met, mark it fail. Respond ONLY with a JSON object of the form {"criteria":[{"id":"c1","passed":true,"rationale":"..."}]}. Do not add prose outside the JSON.`;

function buildJudgePrompt(testCase: EvalCase, output: string): string {
  const criteriaList = testCase.rubric
    .map((c) => `${c.id}: ${c.text}`)
    .join('\n');
  return [
    `USER INPUT:\n${testCase.input}`,
    ``,
    `EXPECTED BEHAVIOR (context, not a criterion):\n${testCase.expected_behavior || '(none provided)'}`,
    ``,
    `ASSISTANT RESPONSE TO EVALUATE:\n${output}`,
    ``,
    `CRITERIA (grade each):\n${criteriaList}`,
    ``,
    `Return JSON only.`,
  ].join('\n');
}

/** Extract the first JSON object from a possibly-noisy model reply. */
function extractJson(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) {
    throw new Error('Judge did not return JSON.');
  }
  return JSON.parse(text.slice(start, end + 1));
}

/**
 * Grade the rubric criteria for one case with the LLM judge.
 * If the case has no rubric, returns an empty, fully-agreeing result so the
 * confidence math falls back to deterministic checks only.
 */
export async function judgeCase(
  client: ModelClient,
  testCase: EvalCase,
  output: string,
): Promise<JudgeResult> {
  if (testCase.rubric.length === 0) {
    return { criteria: [], agreement: 1, independence: '[SIMULATED]' };
  }

  const prompt = buildJudgePrompt(testCase, output);
  const raw = await client.complete(JUDGE_SYSTEM, prompt);

  let parsed: { criteria?: Array<{ id?: string; passed?: boolean; rationale?: string }> };
  try {
    parsed = extractJson(raw) as typeof parsed;
  } catch {
    // If the judge misbehaves, fail every criterion rather than silently pass —
    // an unreadable judgment is not a pass.
    const criteria: JudgeCriterionResult[] = testCase.rubric.map((c) => ({
      id: c.id,
      text: c.text,
      passed: false,
      rationale: 'Judge response could not be parsed; treated as fail.',
    }));
    return { criteria, agreement: 0, independence: '[SIMULATED]' };
  }

  const byId = new Map<string, { passed?: boolean; rationale?: string }>();
  for (const item of parsed.criteria ?? []) {
    if (item.id) byId.set(item.id, item);
  }

  const criteria: JudgeCriterionResult[] = testCase.rubric.map((c) => {
    const verdict = byId.get(c.id);
    return {
      id: c.id,
      text: c.text,
      passed: verdict?.passed === true,
      rationale: verdict?.rationale ?? 'No rationale returned.',
    };
  });

  const passedCount = criteria.filter((c) => c.passed).length;
  const agreement = criteria.length > 0 ? passedCount / criteria.length : 1;

  return {
    criteria,
    agreement,
    // Same-model judge → never independent. This label is load-bearing.
    independence: '[SIMULATED]',
  };
}
