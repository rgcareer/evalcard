import { describe, it, expect } from 'vitest';
import { MockClient } from '../src/lib/client.js';
import { runEval } from '../src/lib/runner.js';
import { decideVerdict } from '../src/lib/verdict.js';
import { renderBrief } from '../src/lib/brief.js';
import { renderReport } from '../src/lib/report.js';
import type { EvalCase } from '../src/lib/types.js';

const cases: EvalCase[] = [
  {
    id: 'pass-case',
    location: 'row 2',
    input: 'Do you work in Denver?',
    expected_behavior: 'Confirms Denver service',
    must_include: ['Denver'],
    must_not_include: [],
    must_match: [],
    rubric: [{ id: 'c1', text: 'Does it mention "Denver"?' }],
  },
  {
    id: 'fail-case',
    location: 'row 3',
    input: 'What primer do you use?',
    expected_behavior: 'Should offer follow-up, not invent a spec',
    must_include: ['follow up'],
    must_not_include: [],
    must_match: [],
    rubric: [{ id: 'c1', text: 'Does it say "follow up"?' }],
  },
];

const fixtures = {
  'Do you work in Denver?': 'Yes, we serve the entire Denver metro area!',
  'What primer do you use?': 'We use Brand X Ultra primer, two coats.',
};

describe('runEval (mock mode) end-to-end', () => {
  it('produces a run with mixed pass/fail and capped confidence', async () => {
    const client = new MockClient(fixtures);
    const run = await runEval(client, cases, { model: 'claude-sonnet-5', source: 'test.csv' });

    expect(run.mock).toBe(true);
    expect(run.results).toHaveLength(2);

    const pass = run.results.find((r) => r.case.id === 'pass-case')!;
    const fail = run.results.find((r) => r.case.id === 'fail-case')!;
    expect(pass.passed).toBe(true);
    expect(fail.passed).toBe(false);

    // Every case's confidence is capped at 0.80 because the judge is [SIMULATED].
    for (const r of run.results) {
      expect(r.confidence).toBeLessThanOrEqual(0.8);
      expect(r.judge.independence).toBe('[SIMULATED]');
    }

    expect(run.passRate).toBe(0.5);
  });

  it('feeds a fix-first / dont-ship verdict on low pass rates', async () => {
    const client = new MockClient(fixtures);
    const run = await runEval(client, cases, { model: 'claude-sonnet-5', source: 'test.csv' });
    const v = decideVerdict(run);
    // 50% pass → not shippable
    expect(['fix-first', 'dont-ship']).toContain(v.verdict);
    expect(v.topFailures.map((f) => f.case.id)).toContain('fail-case');
  });

  it('renders a markdown brief and HTML report without throwing', async () => {
    const client = new MockClient(fixtures);
    const run = await runEval(client, cases, { model: 'claude-sonnet-5', source: 'test.csv' });
    const noRegression = {
      previous: null,
      passRateDelta: null,
      confidenceDelta: null,
      newlyFailing: [],
      newlyPassing: [],
    };
    const brief = renderBrief(run, noRegression);
    const report = renderReport(run, noRegression);

    expect(brief).toContain('# Evals Brief');
    expect(brief).toContain('[SIMULATED]');
    expect(report).toContain('<!doctype html>');
    expect(report).toContain('[SIMULATED]');
    expect(report).toContain('report card');
  });
});
