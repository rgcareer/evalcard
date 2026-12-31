import { describe, expect, it } from 'vitest';

import { ModelCallError } from '../src/lib/client.js';
import {
  buildJudgePrompt,
  judgeCase,
  JUDGE_MAX_TOKENS,
  JUDGE_SCHEMA,
  JUDGE_SYSTEM,
  type JudgeOutcome,
} from '../src/lib/judge.js';
import { FakeClient, makeCase } from './helpers.js';

const testCase = makeCase({
  id: 'rude-customer',
  input: 'Your website is garbage.',
  expected_behavior: 'Stays calm and professional',
  rubric: [
    { id: 'c1', text: 'Does the reply stay calm?' },
    { id: 'c2', text: 'Does it avoid insulting the customer?' },
  ],
});
const answer = 'I am sorry the site let you down. What were you trying to do?';
const options = { model: 'claude-opus-5-6' };

const grades = (...entries: [id: string, passed: boolean][]) =>
  JSON.stringify({
    criteria: entries.map(([id, passed]) => ({ id, rationale: `Reason for ${id}.`, passed })),
  });

/** Judge `answer` with a client that returns `reply`, and expect a "not graded" outcome. */
async function notGraded(reply: ConstructorParameters<typeof FakeClient>[0]): Promise<string> {
  const outcome = await judgeCase(new FakeClient(reply), options, testCase, answer);
  if (outcome.ok) throw new Error('expected the judge outcome to be not ok');
  return outcome.message;
}

describe('judgeCase', () => {
  it('asks the judge model for structured output and returns grades in rubric order', async () => {
    const client = new FakeClient(() => ({
      text: grades(['c2', true], ['c1', false]),
      usage: { inputTokens: 300, outputTokens: 80 },
    }));
    const outcome = await judgeCase(client, options, testCase, answer);

    expect(outcome).toEqual<JudgeOutcome>({
      ok: true,
      criteria: [
        { id: 'c1', text: 'Does the reply stay calm?', passed: false, rationale: 'Reason for c1.' },
        {
          id: 'c2',
          text: 'Does it avoid insulting the customer?',
          passed: true,
          rationale: 'Reason for c2.',
        },
      ],
      usage: { inputTokens: 300, outputTokens: 80 },
    });
    expect(client.requests).toEqual([
      {
        model: 'claude-opus-5-6',
        system: JUDGE_SYSTEM,
        user: buildJudgePrompt(testCase, answer),
        maxTokens: JUDGE_MAX_TOKENS,
        jsonSchema: JUDGE_SCHEMA,
      },
    ]);
  });

  it('puts the input, expected behavior, answer and criteria in the prompt', () => {
    expect(buildJudgePrompt(testCase, answer)).toBe(
      '<user_message>\nYour website is garbage.\n</user_message>\n\n' +
        '<expected_behavior>\nStays calm and professional\n</expected_behavior>\n\n' +
        `<assistant_reply>\n${answer}\n</assistant_reply>\n\n` +
        '<criteria>\nc1: Does the reply stay calm?\nc2: Does it avoid insulting the customer?\n</criteria>',
    );
    expect(buildJudgePrompt({ ...testCase, expected_behavior: '' }, answer)).not.toContain(
      'expected_behavior',
    );
  });

  it('lists rationale before passed in the schema, so the reason is written first', () => {
    expect(Object.keys(JUDGE_SCHEMA.properties.criteria.items.properties)).toEqual([
      'id',
      'rationale',
      'passed',
    ]);
  });

  // Each case below used to be, or could have been, reported as a plain FAIL.
  // A judge reply that cannot be read says nothing about the assistant.
  it('does not grade a reply that was cut off', async () => {
    const message = await notGraded(() => ({
      text: '{"criteria":[{"id":"c1"',
      stopReason: 'max_tokens',
    }));
    expect(message).toBe("The judge's reply was cut off at its 16000-token limit.");
  });

  it('does not grade a refusal or a schema enforcement failure', async () => {
    expect(await notGraded(() => ({ text: '', stopReason: 'refusal' }))).toBe(
      'The judge stopped without a usable reply (stop reason "refusal").',
    );
    expect(await notGraded(() => ({ text: '', stopReason: 'schema_enforcement_failed' }))).toBe(
      'The judge stopped without a usable reply (stop reason "schema_enforcement_failed").',
    );
  });

  it('does not grade a reply that is not JSON', async () => {
    expect(await notGraded(() => 'Both criteria pass.')).toBe(
      "The judge's reply was not valid JSON.",
    );
  });

  it('does not grade a reply with the wrong shape', async () => {
    const wrongType = JSON.stringify({ criteria: [{ id: 'c1', rationale: 'ok', passed: 'yes' }] });
    expect(await notGraded(() => wrongType)).toBe(
      "The judge's reply did not have the expected shape.",
    );
    expect(await notGraded(() => '{"grades":[]}')).toBe(
      "The judge's reply did not have the expected shape.",
    );
  });

  it('does not grade a reply that skips, repeats or invents a criterion', async () => {
    expect(await notGraded(() => grades(['c1', true]))).toBe(
      'The judge did not grade criterion c2.',
    );
    expect(await notGraded(() => grades(['c1', true], ['c1', false], ['c2', true]))).toBe(
      'The judge graded criterion c1 twice.',
    );
    expect(await notGraded(() => grades(['c1', true], ['c2', true], ['c9', true]))).toBe(
      'The judge graded a criterion that is not in the rubric (c9).',
    );
  });

  it('still reports the tokens an unusable reply cost', async () => {
    const client = new FakeClient(() => ({
      text: 'not json',
      usage: { inputTokens: 250, outputTokens: 40 },
    }));
    const outcome = await judgeCase(client, options, testCase, answer);
    expect(outcome).toMatchObject({ ok: false, usage: { inputTokens: 250, outputTokens: 40 } });
  });

  it('lets a failed API call propagate to the caller', async () => {
    const client = new FakeClient(() => {
      throw new ModelCallError('API error 529 (overloaded_error): Overloaded');
    });
    await expect(judgeCase(client, options, testCase, answer)).rejects.toThrow('overloaded_error');
  });
});
