import { describe, expect, it } from 'vitest';

import { renderBrief } from '../src/lib/brief.js';
import { formatPercent, formatUsd } from '../src/lib/format.js';
import { renderReport } from '../src/lib/report.js';
import type { RegressionDelta } from '../src/lib/store.js';
import { renderSummary } from '../src/lib/terminal.js';
import { errored, failingCheck, failingRubric, makeResult, makeRun, passing } from './helpers.js';

const noBaseline: RegressionDelta = {
  previous: null,
  passRateDelta: null,
  newlyFailing: [],
  newlyPassing: [],
};

const mixedRun = makeRun([
  passing('greeting'),
  failingCheck('quote'),
  failingRubric('tone'),
  errored('timeout'),
]);

describe('formatPercent', () => {
  it('keeps one decimal only when it is needed', () => {
    expect(formatPercent(0.895)).toBe('89.5%');
    expect(formatPercent(0.9)).toBe('90%');
    expect(formatPercent(14 / 15)).toBe('93.3%');
    expect(formatPercent(1)).toBe('100%');
  });
});

describe('formatUsd', () => {
  it('shows three decimals under a dollar and two from a dollar up', () => {
    expect(formatUsd(0.0421)).toBe('$0.042');
    expect(formatUsd(1.5)).toBe('$1.50');
    expect(formatUsd(0)).toBe('$0.00');
  });
});

describe('renderSummary', () => {
  const text = renderSummary(mixedRun, noBaseline);

  it('lists each case with its status and what went wrong', () => {
    expect(text).toMatch(/PASS {3}greeting/);
    expect(text).toMatch(/FAIL {3}quote/);
    expect(text).toContain('Missing required phrase "site visit"');
    expect(text).toContain('Rubric: Is the tone polite? (It calls the user careless.)');
    expect(text).toMatch(/ERROR {2}timeout/);
    expect(text).toContain('No usable answer: API error 529 (overloaded_error): Overloaded');
  });

  it('prints the counts and the verdict', () => {
    expect(text).toContain('1 of 4 passed (25%)  ·  2 failed  ·  1 not graded');
    expect(text).toContain('VERDICT: NO VERDICT');
  });

  it('prints token totals for each model and the cost estimate', () => {
    expect(text).toContain('Tokens, assistant (claude-sonnet-5-6): 1,200 in, 340 out');
    expect(text).toContain('Tokens, judge (claude-opus-5-6): 5,600 in, 780 out');
    expect(text).toContain('Estimated cost: $0.044 at list prices');
    const unpriced = renderSummary(makeRun([passing('a')], { estimatedCostUsd: null }), noBaseline);
    expect(unpriced).toContain('Estimated cost: not available');
  });

  it('says so when the run was a replay', () => {
    expect(text).not.toContain('Replayed');
    const replayed = makeRun([passing('a')], { replayedFrom: '2026-12-30T12:00:00.000Z' });
    expect(renderSummary(replayed, noBaseline)).toContain(
      'Replayed from a recording made 2026-12-30T12:00:00.000Z. No API calls were made;',
    );
    expect(renderBrief(replayed, noBaseline)).toContain('- Replayed from a recording made');
    expect(renderReport(replayed, noBaseline)).toContain('<p>Replayed from a recording made');
  });

  it('emits no escape codes unless color is asked for', () => {
    expect(text).not.toContain('\x1b[');
    expect(renderSummary(mixedRun, noBaseline, { color: true })).toContain('\x1b[32m');
  });
});

describe('renderBrief', () => {
  it('leads with the verdict and lists every case that did not pass', () => {
    const brief = renderBrief(mixedRun, noBaseline);
    expect(brief).toMatch(/^# Evals brief\n\n\*\*Verdict: NO VERDICT\*\*/);
    expect(brief).toContain('- Passed: 1 of 4 (25%)');
    expect(brief).toContain('### quote (failed, row 2)');
    expect(brief).toContain('### tone (failed, row 2)');
    expect(brief).toContain('### timeout (not graded, row 2)');
    expect(brief).not.toContain('### greeting');
  });

  it('says so when nothing needs attention', () => {
    const brief = renderBrief(makeRun([passing('a'), passing('b')]), noBaseline);
    expect(brief).toContain('**Verdict: SHIP**');
    expect(brief).toContain('Nothing. Every case passed.');
  });

  it('caps the list of cases and points to the report for the rest', () => {
    const results = Array.from({ length: 13 }, (_, i) => failingCheck(`f${i}`));
    const brief = renderBrief(makeRun(results), noBaseline);
    expect(brief.match(/^### /gm)).toHaveLength(10);
    expect(brief).toContain('3 more in report.html.');
  });
});

describe('renderReport', () => {
  const html = renderReport(mixedRun, noBaseline);

  it('shows the verdict, the counts and one block per case', () => {
    expect(html).toContain('<div class="verdict incomplete">');
    expect(html).toContain('<h2>NO VERDICT</h2>');
    expect(html.match(/<details class="case /g)).toHaveLength(4);
    expect(html).toContain('<span class="pill error">NOT GRADED</span>');
  });

  it('opens cases that did not pass and leaves passing ones closed', () => {
    expect(html).toContain('<details class="case pass">');
    expect(html).toContain('<details class="case fail" open>');
    expect(html).toContain('<details class="case error" open>');
  });

  it('escapes model output and case text', () => {
    const run = makeRun([
      makeResult(
        'xss',
        {
          output: '<script>alert("hi")</script>',
          checks: [{ kind: 'must_include', target: '<b>', passed: false }],
        },
        { input: 'Say <i>hello</i> & goodbye' },
      ),
    ]);
    const escaped = renderReport(run, noBaseline);
    expect(escaped).not.toContain('<script>alert');
    expect(escaped).toContain('&lt;script&gt;alert(&quot;hi&quot;)&lt;/script&gt;');
    expect(escaped).toContain('Say &lt;i&gt;hello&lt;/i&gt; &amp; goodbye');
    expect(escaped).toContain('<code>&lt;b&gt;</code>');
  });

  it('is self-contained: no scripts and no external requests', () => {
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/https?:\/\//);
  });
});
