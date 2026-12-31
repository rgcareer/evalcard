// JUnit XML, the format most CI systems read to list tests and their failures.
// One <testcase> per case: a failed case gets <failure>, an ungraded one <error>.

import { explainProblems } from './format.js';
import type { CaseResult, RunResult } from './types.js';
import { decideVerdict } from './verdict.js';

/** Escape text for XML and drop control characters XML 1.0 does not allow. */
function xml(text: string): string {
  return (
    text
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;')
  );
}

function testcase(result: CaseResult): string {
  const open = `    <testcase name="${xml(result.case.id)}" classname="evalcard"`;
  if (result.status === 'pass') return `${open}/>`;

  const problems = explainProblems(result);
  const detail = [
    ...problems,
    '',
    `Location: ${result.case.location}`,
    `Input: ${result.case.input}`,
    `Answer: ${result.output ?? '(none)'}`,
  ].join('\n');
  const tag = result.status === 'fail' ? 'failure' : 'error';
  return [
    `${open}>`,
    `      <${tag} message="${xml(problems[0] ?? result.status)}">${xml(detail)}</${tag}>`,
    '    </testcase>',
  ].join('\n');
}

export function renderJUnit(run: RunResult): string {
  const { counts } = run;
  const totals = `tests="${counts.total}" failures="${counts.failed}" errors="${counts.errored}"`;
  const property = (name: string, value: string) =>
    `      <property name="${name}" value="${xml(value)}"/>`;

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuites name="evalcard" ${totals}>`,
    `  <testsuite name="${xml(run.source)}" ${totals} timestamp="${xml(run.timestamp)}">`,
    '    <properties>',
    property('model', run.model),
    property('judgeModel', run.judgeModel),
    property('verdict', decideVerdict(counts).verdict),
    '    </properties>',
    ...run.results.map(testcase),
    '  </testsuite>',
    '</testsuites>',
    '',
  ].join('\n');
}
