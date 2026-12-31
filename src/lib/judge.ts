// The LLM judge: grades a case's rubric criteria and says why.

import type { ModelClient } from './client.js';
import type { CriterionResult, EvalCase } from './types.js';

const JUDGE_SYSTEM = `You are a strict, fair evaluation judge. You are given a user input, an AI assistant's response, and a list of plain-language criteria. For EACH criterion, decide pass or fail based ONLY on the response text, and give a one-sentence rationale. Be conservative: if a criterion is not clearly met, mark it fail. Respond ONLY with a JSON object of the form {"criteria":[{"id":"c1","passed":true,"rationale":"..."}]}. Do not add prose outside the JSON.`;

function buildJudgePrompt(testCase: EvalCase, output: string): string {
  const criteriaList = testCase.rubric.map((c) => `${c.id}: ${c.text}`).join('\n');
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
 * Grade the rubric criteria for one case with the LLM judge. Throws when the
 * reply cannot be read: an unreadable judgment is neither a pass nor a fail.
 */
export async function judgeCase(
  client: ModelClient,
  testCase: EvalCase,
  output: string,
): Promise<CriterionResult[]> {
  if (testCase.rubric.length === 0) return [];

  const raw = await client.complete(JUDGE_SYSTEM, buildJudgePrompt(testCase, output));
  const parsed = extractJson(raw) as {
    criteria?: Array<{ id?: string; passed?: boolean; rationale?: string }>;
  };

  const byId = new Map<string, { passed?: boolean; rationale?: string }>();
  for (const item of parsed.criteria ?? []) {
    if (item.id) byId.set(item.id, item);
  }

  return testCase.rubric.map((c) => {
    const verdict = byId.get(c.id);
    if (typeof verdict?.passed !== 'boolean') {
      throw new Error(`The judge did not grade criterion ${c.id}.`);
    }
    return {
      id: c.id,
      text: c.text,
      passed: verdict.passed,
      rationale: verdict.rationale ?? 'No rationale returned.',
    };
  });
}
