import { describe, expect, it } from 'vitest';

import { renderJUnit } from '../src/lib/junit.js';
import { errored, failingCheck, failingRubric, makeResult, makeRun, passing } from './helpers.js';

describe('renderJUnit', () => {
  const xml = renderJUnit(
    makeRun([
      passing('greeting'),
      failingCheck('quote'),
      failingRubric('tone'),
      errored('timeout'),
    ]),
  );

  it('reports totals on the suite', () => {
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n')).toBe(true);
    expect(xml).toContain('<testsuites name="evalcard" tests="4" failures="2" errors="1">');
    expect(xml).toContain(
      '<testsuite name="cases.csv" tests="4" failures="2" errors="1" timestamp="2026-12-30T12:00:00.000Z">',
    );
    expect(xml).toContain('<property name="verdict" value="incomplete"/>');
    expect(xml).toContain('<property name="judgeModel" value="claude-opus-5-6"/>');
  });

  it('writes a passing case as an empty testcase', () => {
    expect(xml).toContain('<testcase name="greeting" classname="evalcard"/>');
  });

  it('writes a failed case as a failure and an ungraded case as an error', () => {
    expect(xml).toContain('<failure message="Missing required phrase &quot;site visit&quot;">');
    expect(xml).toContain(
      '<failure message="Rubric: Is the tone polite? (It calls the user careless.)">',
    );
    expect(xml).toContain(
      '<error message="No usable answer: API error 529 (overloaded_error): Overloaded">',
    );
    expect(xml).toContain('Answer: (none)');
    expect(xml.match(/<testcase /g)).toHaveLength(4);
  });

  it('escapes markup and drops characters XML does not allow', () => {
    const run = makeRun([
      makeResult(
        'a<b>&"c"',
        {
          output: 'bell\u0007 <tag> & "quote" \'single\'',
          checks: [{ kind: 'must_include', target: '</failure>', passed: false }],
        },
        { input: 'x < y' },
      ),
    ]);
    const escaped = renderJUnit(run);
    expect(escaped).toContain('name="a&lt;b&gt;&amp;&quot;c&quot;"');
    expect(escaped).toContain(
      'Answer: bell &lt;tag&gt; &amp; &quot;quote&quot; &apos;single&apos;',
    );
    expect(escaped).toContain('Input: x &lt; y');
    expect(escaped.match(/<\/failure>/g)).toHaveLength(1);
  });
});
