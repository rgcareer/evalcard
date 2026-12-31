import { describe, expect, it } from 'vitest';

import type { ModelClient } from '../src/lib/client.js';
import { runEval } from '../src/lib/runner.js';
import { makeCase } from './helpers.js';

/** A client that answers from a map and throws for inputs listed in `failing`. */
function fakeClient(answers: Record<string, string>, failing: string[] = []): ModelClient {
  return {
    isMock: true,
    complete(_system, userText) {
      if (failing.includes(userText)) return Promise.reject(new Error('connection reset'));
      return Promise.resolve(answers[userText] ?? 'I am not sure.');
    },
  };
}

describe('runEval', () => {
  it('grades each case and counts the results', async () => {
    const cases = [
      makeCase({ id: 'denver', input: 'Denver?', must_include: ['Denver'] }),
      makeCase({ id: 'primer', input: 'Primer?', must_include: ['follow up'] }),
    ];
    const client = fakeClient({ 'Denver?': 'Yes, we serve Denver.', 'Primer?': 'Brand X.' });
    const run = await runEval(client, cases, { model: 'm', source: 'cases.csv' });

    expect(run.results.map((r) => r.status)).toEqual(['pass', 'fail']);
    expect(run.counts).toEqual({ total: 2, passed: 1, failed: 1, errored: 0 });
    expect(run.passRate).toBe(0.5);
  });

  it('records a failed call on its case and keeps going', async () => {
    const cases = [
      makeCase({ id: 'down', input: 'A?', must_include: ['x'] }),
      makeCase({ id: 'up', input: 'B?', must_include: ['fine'] }),
    ];
    const run = await runEval(fakeClient({ 'B?': 'All fine.' }, ['A?']), cases, {
      model: 'm',
      source: 'cases.csv',
    });

    expect(run.results[0]).toMatchObject({
      status: 'error',
      output: null,
      error: { stage: 'answer', message: 'connection reset' },
    });
    expect(run.results[1]?.status).toBe('pass');
    expect(run.counts.errored).toBe(1);
  });

  it('reports progress after each case', async () => {
    const seen: string[] = [];
    const cases = [
      makeCase({ id: 'a', must_include: ['x'] }),
      makeCase({ id: 'b', must_include: ['x'] }),
    ];
    await runEval(fakeClient({}), cases, {
      model: 'm',
      source: 'cases.csv',
      onCase: (index, total, result) => seen.push(`${index + 1}/${total} ${result.case.id}`),
    });
    expect(seen).toEqual(['1/2 a', '2/2 b']);
  });
});
