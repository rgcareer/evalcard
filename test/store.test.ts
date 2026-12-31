import { describe, expect, it } from 'vitest';

import { ConfigError } from '../src/lib/errors.js';
import {
  buildResultsDocument,
  compareToBaseline,
  parseBaseline,
  serializeResults,
} from '../src/lib/store.js';
import { errored, failingCheck, makeRun, passing } from './helpers.js';

/** Write a run the way the CLI does, and load it back as a baseline. */
const asBaseline = (run: ReturnType<typeof makeRun>) =>
  parseBaseline(serializeResults(buildResultsDocument(run, null)), 'results.json');

describe('buildResultsDocument', () => {
  it('carries the run, the verdict with its exit code, and the comparison', () => {
    const run = makeRun([passing('a'), failingCheck('b')]);
    const document = buildResultsDocument(run, null);

    expect(document).toMatchObject({
      evalcardResults: 1,
      verdict: { verdict: 'dont-ship', headline: "DON'T SHIP", exitCode: 1 },
      comparison: null,
      model: 'claude-sonnet-5-6',
      judgeModel: 'claude-opus-5-6',
      counts: { total: 2, passed: 1, failed: 1, errored: 0 },
      passRate: 0.5,
      replayedFrom: null,
    });
    expect(document.results).toBe(run.results);
  });

  it('serializes to JSON that reads back the same', () => {
    const document = buildResultsDocument(makeRun([passing('a'), errored('b')]), null);
    const text = serializeResults(document);
    expect(text.endsWith('}\n')).toBe(true);
    expect(JSON.parse(text)).toEqual(document);
  });
});

describe('compareToBaseline', () => {
  it('finds regressions, fixes, new cases and removed cases', () => {
    const baseline = asBaseline(
      makeRun([
        passing('steady'),
        passing('breaks'),
        failingCheck('gets-fixed'),
        passing('dropped'),
      ]),
    );
    const run = makeRun([
      passing('steady'),
      failingCheck('breaks'),
      passing('gets-fixed'),
      passing('brand-new'),
    ]);

    expect(compareToBaseline(baseline, run)).toEqual({
      baselineTimestamp: '2026-12-30T12:00:00.000Z',
      baselinePassRate: 0.75,
      passRateDelta: 0,
      regressed: ['breaks'],
      fixed: ['gets-fixed'],
      added: ['brand-new'],
      removed: ['dropped'],
      notes: [],
    });
  });

  it('counts a case that passed and now errors as regressed, not as unchanged', () => {
    const baseline = asBaseline(makeRun([passing('a'), errored('b')]));
    const comparison = compareToBaseline(baseline, makeRun([errored('a'), passing('b')]));
    expect(comparison.regressed).toEqual(['a']);
    expect(comparison.fixed).toEqual(['b']);
  });

  it('does not report a case that failed then and errors now as either', () => {
    const baseline = asBaseline(makeRun([failingCheck('a')]));
    const comparison = compareToBaseline(baseline, makeRun([errored('a')]));
    expect(comparison.regressed).toEqual([]);
    expect(comparison.fixed).toEqual([]);
  });

  it('uses unrounded pass rates for the change', () => {
    const baseline = asBaseline(makeRun([passing('a'), passing('b'), failingCheck('c')]));
    const comparison = compareToBaseline(
      baseline,
      makeRun([passing('a'), passing('b'), passing('c')]),
    );
    expect(comparison.baselinePassRate).toBe(2 / 3);
    expect(comparison.passRateDelta).toBe(1 - 2 / 3);
  });

  it('notes when the model or the judge differs from the baseline', () => {
    const baseline = asBaseline(
      makeRun([passing('a')], { model: 'claude-sonnet-5-5', judgeModel: 'claude-opus-5-5' }),
    );
    expect(compareToBaseline(baseline, makeRun([passing('a')])).notes).toEqual([
      'The baseline ran claude-sonnet-5-5; this run ran claude-sonnet-5-6.',
      'The baseline was judged by claude-opus-5-5 and this run by claude-opus-5-6, ' +
        'so a change in a rubric result may come from the judge.',
    ]);
  });
});

describe('parseBaseline', () => {
  it('ignores fields it does not read', () => {
    const text = JSON.stringify({
      evalcardResults: 1,
      timestamp: '2026-12-01T00:00:00.000Z',
      model: 'm',
      judgeModel: 'j',
      passRate: 1,
      results: [{ case: { id: 'a', somethingNew: true }, status: 'pass', extra: 1 }],
      addedInALaterVersion: {},
    });
    expect(parseBaseline(text, 'results.json').results).toEqual([
      { case: { id: 'a' }, status: 'pass' },
    ]);
  });

  it('rejects a file that is not JSON', () => {
    expect(() => parseBaseline('{"evalcardResults": 1,', 'old.json')).toThrow(ConfigError);
    expect(() => parseBaseline('{"evalcardResults": 1,', 'old.json')).toThrow(
      'The baseline at old.json is not valid JSON.',
    );
  });

  // The 0.1 history file was an array of runs. It is not a baseline.
  it('rejects JSON that is not a results file and says what a baseline is', () => {
    const call = () => parseBaseline('[{"timestamp":"2026-07-02","passRate":0.93}]', 'runs.json');
    expect(call).toThrow(ConfigError);
    expect(call).toThrow(
      /The file at runs\.json is not an evalcard results file this version can read/,
    );
    expect(call).toThrow('A baseline is the results.json written by an earlier run.');
  });

  it('names the field that is wrong', () => {
    const text = JSON.stringify({
      evalcardResults: 1,
      timestamp: 't',
      model: 'm',
      judgeModel: 'j',
      passRate: 1,
      results: [{ case: { id: 'a' }, status: 'maybe' }],
    });
    expect(() => parseBaseline(text, 'results.json')).toThrow(/at results\.0\.status/);
  });
});
