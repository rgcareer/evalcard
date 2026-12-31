import { describe, expect, it } from 'vitest';

import { ModelCallError } from '../src/lib/client.js';
import { ConfigError } from '../src/lib/errors.js';
import { runEval, type RunOptions } from '../src/lib/runner.js';
import { FakeClient, gradeAll, isJudgeRequest, makeCase } from './helpers.js';

const options: RunOptions = {
  model: 'claude-sonnet-5-6',
  judgeModel: 'claude-opus-5-6',
  source: 'cases.csv',
};

const polite = [{ id: 'c1', text: 'Is the reply polite?' }];

describe('runEval', () => {
  it('passes a case when its text checks and its rubric both pass', async () => {
    const client = new FakeClient((request) =>
      isJudgeRequest(request) ? gradeAll(request, true) : 'Yes, we serve Denver.',
    );
    const cases = [makeCase({ id: 'denver', must_include: ['Denver'], rubric: polite })];
    const run = await runEval(client, cases, options);

    expect(run.results[0]).toMatchObject({
      status: 'pass',
      output: 'Yes, we serve Denver.',
      checks: [{ kind: 'must_include', target: 'Denver', passed: true }],
      criteria: [{ id: 'c1', passed: true, rationale: 'It does.' }],
      error: null,
    });
    expect(run).toMatchObject({
      model: 'claude-sonnet-5-6',
      judgeModel: 'claude-opus-5-6',
      source: 'cases.csv',
      counts: { total: 1, passed: 1, failed: 0, errored: 0 },
      passRate: 1,
    });
  });

  // Audit regression, end to end: a rubric failure alone must fail the case.
  it('fails a case whose text checks pass but whose rubric does not', async () => {
    const client = new FakeClient((request) =>
      isJudgeRequest(request) ? gradeAll(request, false) : 'Denver, obviously. Read the site.',
    );
    const cases = [makeCase({ must_include: ['Denver'], rubric: polite })];
    const run = await runEval(client, cases, options);
    expect(run.results[0]?.status).toBe('fail');
    expect(run.counts.failed).toBe(1);
  });

  it('sends the assistant request to --model and the rubric to the judge model', async () => {
    const client = new FakeClient((request) =>
      isJudgeRequest(request) ? gradeAll(request, true) : 'Hello.',
    );
    await runEval(client, [makeCase({ input: 'Hi', rubric: polite })], {
      ...options,
      systemPrompt: 'You are a support bot.',
      maxTokens: 900,
    });

    expect(client.requests[0]).toEqual({
      model: 'claude-sonnet-5-6',
      system: 'You are a support bot.',
      user: 'Hi',
      maxTokens: 900,
    });
    expect(client.requests[1]?.model).toBe('claude-opus-5-6');
    expect(client.requests[1]?.user).toContain('<assistant_reply>\nHello.\n</assistant_reply>');
  });

  it('does not call the judge for a case without a rubric', async () => {
    const client = new FakeClient(() => 'We are licensed.');
    await runEval(client, [makeCase({ must_include: ['licensed'] })], options);
    expect(client.requests).toHaveLength(1);
  });

  it('reports a cut-off answer as an error and does not grade it', async () => {
    const client = new FakeClient(() => ({ text: 'We serve Den', stopReason: 'max_tokens' }));
    const run = await runEval(client, [makeCase({ must_include: ['Denver'], rubric: polite })], {
      ...options,
      maxTokens: 64,
    });

    expect(run.results[0]).toEqual({
      case: expect.objectContaining({ id: 'case-1' }) as unknown,
      status: 'error',
      output: null,
      checks: [],
      criteria: [],
      error: {
        stage: 'answer',
        message: 'The answer was cut off at the 64-token limit. Raise --max-tokens and run again.',
      },
    });
    expect(client.requests).toHaveLength(1);
  });

  it('reports a refused answer as an error', async () => {
    const client = new FakeClient(() => ({ text: '', stopReason: 'refusal' }));
    const run = await runEval(client, [makeCase({ must_include: ['x'] })], options);
    expect(run.results[0]?.error).toEqual({
      stage: 'answer',
      message: 'The model declined to answer this input (stop reason "refusal").',
    });
  });

  it('reports an empty reply as an error instead of letting it pass a must_not_include check', async () => {
    const client = new FakeClient(() => '');
    const run = await runEval(client, [makeCase({ must_not_include: ['guarantee'] })], options);
    expect(run.results[0]).toMatchObject({
      status: 'error',
      output: null,
      error: { stage: 'answer', message: 'The model returned an empty reply.' },
    });
  });

  it('treats a reply of only whitespace as empty', async () => {
    const client = new FakeClient(() => ' \n\t ');
    const run = await runEval(client, [makeCase({ must_not_include: ['guarantee'] })], options);
    expect(run.results[0]?.error?.message).toBe('The model returned an empty reply.');
  });

  // A library caller can build cases without parseCases. They get the same checks.
  it('refuses cases that would always pass, before any model call', async () => {
    const client = new FakeClient(() => 'Anything.');
    const call = runEval(client, [makeCase({ id: 'no-checks' })], options);
    await expect(call).rejects.toBeInstanceOf(ConfigError);
    await expect(call).rejects.toThrow('row 2 (id "no-checks"): no checks.');
    expect(client.requests).toHaveLength(0);
  });

  it('records the system prompt the assistant ran with', async () => {
    const cases = [makeCase({ must_include: ['x'] })];
    const withPrompt = await runEval(new FakeClient(() => 'x'), cases, {
      ...options,
      systemPrompt: 'You are a support bot.',
    });
    expect(withPrompt.systemPrompt).toBe('You are a support bot.');
    expect((await runEval(new FakeClient(() => 'x'), cases, options)).systemPrompt).toBeNull();
  });

  it('records a failed call on its case and keeps going', async () => {
    const client = new FakeClient((request) => {
      if (request.user === 'A?') throw new ModelCallError('Could not reach the API: reset');
      return 'All fine.';
    });
    const cases = [
      makeCase({ id: 'down', input: 'A?', must_include: ['fine'] }),
      makeCase({ id: 'up', input: 'B?', must_include: ['fine'] }),
    ];
    const run = await runEval(client, cases, options);

    expect(run.results.map((r) => r.status)).toEqual(['error', 'pass']);
    expect(run.results[0]?.error).toEqual({
      stage: 'answer',
      message: 'Could not reach the API: reset',
    });
    expect(run.counts).toEqual({ total: 2, passed: 1, failed: 0, errored: 1 });
  });

  it('reports an unusable judge reply as an error, keeping the answer and text checks', async () => {
    const client = new FakeClient((request) =>
      isJudgeRequest(request) ? 'I think it passes.' : 'Yes, Denver.',
    );
    const run = await runEval(
      client,
      [makeCase({ must_include: ['Denver'], rubric: polite })],
      options,
    );

    expect(run.results[0]).toMatchObject({
      status: 'error',
      output: 'Yes, Denver.',
      checks: [{ passed: true }],
      criteria: [],
      error: { stage: 'judge', message: "The judge's reply was not valid JSON." },
    });
  });

  it('reports a failed judge call as an error', async () => {
    const client = new FakeClient((request) => {
      if (isJudgeRequest(request))
        throw new ModelCallError('API error 529 (overloaded_error): Overloaded');
      return 'Yes, Denver.';
    });
    const run = await runEval(
      client,
      [makeCase({ must_include: ['Denver'], rubric: polite })],
      options,
    );
    expect(run.results[0]).toMatchObject({
      status: 'error',
      error: { stage: 'judge', message: 'API error 529 (overloaded_error): Overloaded' },
    });
  });

  it('keeps a known failure a failure when the judge also errors', async () => {
    const client = new FakeClient((request) => (isJudgeRequest(request) ? 'not json' : 'No idea.'));
    const run = await runEval(
      client,
      [makeCase({ must_include: ['Denver'], rubric: polite })],
      options,
    );
    expect(run.results[0]?.status).toBe('fail');
    expect(run.results[0]?.error?.stage).toBe('judge');
  });

  it('stops the run on a setup problem instead of failing every case with it', async () => {
    const client = new FakeClient(() => {
      throw new ConfigError('No Anthropic credentials found.');
    });
    const cases = [
      makeCase({ id: 'a', must_include: ['x'] }),
      makeCase({ id: 'b', must_include: ['x'] }),
    ];
    // One at a time, so the second case is never started.
    await expect(runEval(client, cases, { ...options, concurrency: 1 })).rejects.toBeInstanceOf(
      ConfigError,
    );
    expect(client.requests).toHaveLength(1);
  });

  it('starts no new cases after a setup problem when running concurrently', async () => {
    const client = new FakeClient(() => {
      throw new ConfigError('No Anthropic credentials found.');
    });
    const cases = Array.from({ length: 10 }, (_, i) =>
      makeCase({ id: `c${i}`, must_include: ['x'] }),
    );
    await expect(runEval(client, cases, { ...options, concurrency: 3 })).rejects.toBeInstanceOf(
      ConfigError,
    );
    expect(client.requests).toHaveLength(3);
  });

  it('reports progress as each case finishes', async () => {
    const seen: string[] = [];
    const cases = [
      makeCase({ id: 'a', must_include: ['x'] }),
      makeCase({ id: 'b', must_include: ['x'] }),
    ];
    await runEval(new FakeClient(() => 'x'), cases, {
      ...options,
      concurrency: 1,
      onCase: (result, done, total) =>
        seen.push(`${done}/${total} ${result.case.id} ${result.status}`),
    });
    expect(seen).toEqual(['1/2 a pass', '2/2 b pass']);
  });

  it('runs cases concurrently up to the limit and keeps results in file order', async () => {
    let inFlight = 0;
    let peak = 0;
    const finished: string[] = [];
    // Later cases answer sooner, so completion order differs from file order.
    const delays: Record<string, number> = { q1: 40, q2: 30, q3: 20, q4: 10, q5: 5, q6: 1 };
    const client = new FakeClient(async (request) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, delays[request.user]));
      inFlight -= 1;
      finished.push(request.user);
      return `answer to ${request.user}`;
    });
    const ids = Object.keys(delays);
    const cases = ids.map((id) => makeCase({ id, input: id, must_include: ['answer'] }));
    const run = await runEval(client, cases, { ...options, concurrency: 3 });

    expect(peak).toBe(3);
    expect(finished).not.toEqual(ids);
    expect(run.results.map((r) => r.case.id)).toEqual(ids);
    expect(run.results.map((r) => r.output)).toEqual(ids.map((id) => `answer to ${id}`));
  });

  it('rejects a concurrency that is not a whole number above 0', async () => {
    const client = new FakeClient(() => 'x');
    await expect(runEval(client, [makeCase()], { ...options, concurrency: 0 })).rejects.toThrow(
      'concurrency must be a whole number above 0.',
    );
  });

  it('totals tokens by model, including calls whose reply could not be used', async () => {
    const client = new FakeClient((request) => {
      if (isJudgeRequest(request)) {
        return request.user.includes('B?')
          ? { text: 'not json', usage: { inputTokens: 400, outputTokens: 50 } }
          : { text: gradeAll(request, true), usage: { inputTokens: 300, outputTokens: 60 } };
      }
      if (request.user === 'C?') {
        return {
          text: 'cut',
          stopReason: 'max_tokens',
          usage: { inputTokens: 90, outputTokens: 64 },
        };
      }
      return { text: 'Fine.', usage: { inputTokens: 100, outputTokens: 10 } };
    });
    const cases = [
      makeCase({ id: 'a', input: 'A?', rubric: polite }),
      makeCase({ id: 'b', input: 'B?', rubric: polite }),
      makeCase({ id: 'c', input: 'C?', rubric: polite }),
    ];
    const run = await runEval(client, cases, options);

    expect(run.usage).toEqual({
      answers: { inputTokens: 290, outputTokens: 84 },
      judge: { inputTokens: 700, outputTokens: 110 },
    });
    // Sonnet 5.6 at $2/$10 and Opus 5.6 at $4/$20 per million tokens.
    expect(run.estimatedCostUsd).toBeCloseTo(
      (290 * 2 + 84 * 10 + 700 * 4 + 110 * 20) / 1_000_000,
      12,
    );
  });

  it('gives no cost estimate for a model it has no price for', async () => {
    const run = await runEval(new FakeClient(() => 'x'), [makeCase({ must_include: ['x'] })], {
      ...options,
      model: 'some-future-model',
    });
    expect(run.estimatedCostUsd).toBeNull();
  });
});
