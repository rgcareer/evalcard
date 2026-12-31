// report.html: every case, its answer and every grade, in one self-contained
// file. Inline CSS, no scripts, no external assets.

import { formatPercent, usageLines } from './format.js';
import type { RegressionDelta } from './store.js';
import type { CaseResult, CaseStatus, RunResult } from './types.js';
import { decideVerdict } from './verdict.js';

function esc(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const STATUS_LABEL: Record<CaseStatus, string> = {
  pass: 'PASS',
  fail: 'FAIL',
  error: 'NOT GRADED',
};

const CHECK_LABEL = {
  must_include: 'must include',
  must_not_include: 'must not include',
  must_match: 'must match',
} as const;

function mark(passed: boolean): string {
  return passed ? '<span class="ok">✓</span>' : '<span class="no">✗</span>';
}

function tally(passed: number, total: number, noun: string): string {
  return total === 0 ? '' : `<span class="tally">${passed}/${total} ${noun}</span>`;
}

function renderCase(result: CaseResult, judgeModel: string): string {
  const { case: testCase, checks, criteria, error } = result;

  const checkItems = checks
    .map(
      (c) =>
        `<li>${mark(c.passed)} <span class="kind">${CHECK_LABEL[c.kind]}</span> <code>${esc(c.target)}</code></li>`,
    )
    .join('');
  const criterionItems = criteria
    .map(
      (c) =>
        `<li>${mark(c.passed)} ${esc(c.text)}<div class="rationale">${esc(c.rationale)}</div></li>`,
    )
    .join('');
  const rubricPlaceholder =
    testCase.rubric.length === 0
      ? '<li class="muted">No rubric for this case.</li>'
      : '<li class="muted">Not graded.</li>';
  const errorBox = error
    ? `<p class="errorbox"><strong>${error.stage === 'answer' ? 'No usable answer' : 'Rubric not graded'}:</strong> ${esc(error.message)}</p>`
    : '';
  const answer =
    result.output === null
      ? '<p class="muted">No answer was returned.</p>'
      : `<pre class="answer">${esc(result.output)}</pre>`;

  return `
    <details class="case ${result.status}"${result.status === 'pass' ? '' : ' open'}>
      <summary>
        <span class="pill ${result.status}">${STATUS_LABEL[result.status]}</span>
        <span class="case-id">${esc(testCase.id)}</span>
        ${tally(checks.filter((c) => c.passed).length, checks.length, 'text checks')}
        ${tally(criteria.filter((c) => c.passed).length, criteria.length, 'rubric')}
      </summary>
      <div class="case-body">
        ${errorBox}
        <h4>Input</h4>
        <p>${esc(testCase.input)}</p>
        ${testCase.expected_behavior ? `<h4>Expected</h4><p>${esc(testCase.expected_behavior)}</p>` : ''}
        <h4>Answer</h4>
        ${answer}
        <div class="grades">
          <div>
            <h4>Text checks</h4>
            <ul>${checkItems || '<li class="muted">None for this case.</li>'}</ul>
          </div>
          <div>
            <h4>Rubric, graded by ${esc(judgeModel)}</h4>
            <ul>${criterionItems || rubricPlaceholder}</ul>
          </div>
        </div>
      </div>
    </details>`;
}

function renderRegression(regression: RegressionDelta): string {
  if (!regression.previous || regression.passRateDelta === null) {
    return '<p class="muted">First recorded run for these cases. Nothing to compare.</p>';
  }
  const points = Math.round(regression.passRateDelta * 1000) / 10;
  const sign = points > 0 ? '+' : '';
  const list = (ids: string[]) => ids.map(esc).join(', ');
  return [
    `<p>Pass rate ${sign}${points} points against the previous run (${esc(regression.previous.timestamp)}).</p>`,
    regression.newlyFailing.length
      ? `<p><span class="no">Passed before, not now:</span> ${list(regression.newlyFailing)}</p>`
      : '',
    regression.newlyPassing.length
      ? `<p><span class="ok">Fixed since last run:</span> ${list(regression.newlyPassing)}</p>`
      : '',
  ].join('\n');
}

function sameModelNote(run: RunResult): string {
  return run.model === run.judgeModel
    ? ' The judge is the same model as the assistant under test; a different judge model gives a more independent grade.'
    : '';
}

export function renderReport(run: RunResult, regression: RegressionDelta): string {
  const verdict = decideVerdict(run.counts);
  const { counts } = run;
  const stat = (value: string, label: string) =>
    `<div class="stat"><div class="n">${value}</div><div class="l">${label}</div></div>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>evalcard report: ${esc(run.source)}</title>
<style>
  :root {
    color-scheme: light dark;
    --bg: #f6f7f9; --panel: #ffffff; --inset: #f0f2f5; --ink: #1c2330; --muted: #5d6675;
    --line: #dde1e7; --pass: #17794a; --fail: #c0392b; --error: #9a6400;
    --pass-bg: #e3f4ea; --fail-bg: #fbe6e3; --error-bg: #fbf0d6;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #0f1115; --panel: #171a21; --inset: #1e2129; --ink: #e6e8ec; --muted: #9aa0ab;
      --line: #2a2e38; --pass: #4cc38a; --fail: #f2777a; --error: #e0b252;
      --pass-bg: #14301f; --fail-bg: #3a1a1b; --error-bg: #332810;
    }
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--ink);
    font: 15px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  .wrap { max-width: 920px; margin: 0 auto; padding: 32px 20px 64px; }
  h1 { margin: 0 0 4px; font-size: 22px; }
  .sub { color: var(--muted); font-size: 13px; }
  .verdict { margin: 24px 0; padding: 18px 22px; border-radius: 10px; border: 1px solid var(--line);
    background: var(--panel); border-left-width: 6px; }
  .verdict.ship { border-left-color: var(--pass); }
  .verdict.fix-first, .verdict.dont-ship { border-left-color: var(--fail); }
  .verdict.incomplete { border-left-color: var(--error); }
  .verdict h2 { margin: 0 0 4px; font-size: 20px; }
  .verdict p { margin: 0; }
  .stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin: 20px 0; }
  .stat { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 14px 16px; }
  .stat .n { font-size: 24px; font-weight: 600; }
  .stat .l { color: var(--muted); font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; }
  section { margin: 28px 0; }
  section > h3 { font-size: 13px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted);
    border-bottom: 1px solid var(--line); padding-bottom: 8px; }
  .pill { font-size: 11px; font-weight: 700; padding: 2px 8px; border-radius: 999px; letter-spacing: 0.04em;
    flex: 0 0 auto; }
  .pill.pass { background: var(--pass-bg); color: var(--pass); }
  .pill.fail { background: var(--fail-bg); color: var(--fail); }
  .pill.error { background: var(--error-bg); color: var(--error); }
  details.case { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; margin: 10px 0; }
  summary { cursor: pointer; padding: 12px 16px; display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
  .case-id { font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; }
  .tally { color: var(--muted); font-size: 12px; }
  .case-body { padding: 0 16px 16px; border-top: 1px solid var(--line); }
  .case-body h4 { margin: 14px 0 4px; font-size: 12px; text-transform: uppercase; letter-spacing: 0.05em;
    color: var(--muted); }
  .case-body p { margin: 0; }
  .answer { margin: 0; background: var(--inset); border: 1px solid var(--line); border-radius: 8px;
    padding: 10px 12px; white-space: pre-wrap; overflow-wrap: anywhere;
    font: 13px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; }
  .grades { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; }
  .grades ul { list-style: none; padding: 0; margin: 0; }
  .grades li { padding: 3px 0; font-size: 14px; }
  .kind { color: var(--muted); }
  code { background: var(--inset); padding: 1px 5px; border-radius: 4px; font-size: 13px; }
  .rationale { color: var(--muted); font-size: 13px; margin-left: 20px; }
  .ok { color: var(--pass); font-weight: 600; } .no { color: var(--fail); font-weight: 600; }
  .muted { color: var(--muted); }
  .errorbox { margin: 12px 0 0; padding: 10px 12px; border-radius: 8px; background: var(--error-bg);
    color: var(--ink); }
  .note { margin-top: 36px; padding: 14px 16px; border: 1px dashed var(--line); border-radius: 10px;
    color: var(--muted); font-size: 13px; }
  @media (max-width: 640px) { .stats { grid-template-columns: 1fr 1fr; } .grades { grid-template-columns: 1fr; } }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <h1>evalcard report</h1>
    <div class="sub">
      Cases: <code>${esc(run.source)}</code> · Assistant model: ${esc(run.model)} · Rubric judged by: ${esc(run.judgeModel)} · ${esc(run.timestamp)}
    </div>
  </header>

  <div class="verdict ${verdict.verdict}">
    <h2>${esc(verdict.headline)}</h2>
    <p>${esc(verdict.reason)}</p>
  </div>

  <div class="stats">
    ${stat(formatPercent(run.passRate), 'Pass rate')}
    ${stat(String(counts.passed), 'Passed')}
    ${stat(String(counts.failed), 'Failed')}
    ${stat(String(counts.errored), 'Not graded')}
  </div>

  <section>
    <h3>Usage</h3>
    ${usageLines(run)
      .map((line) => `<p>${esc(line)}</p>`)
      .join('\n    ')}
  </section>

  <section>
    <h3>Change since last run</h3>
    ${renderRegression(regression)}
  </section>

  <section>
    <h3>Cases</h3>
    ${run.results.map((result) => renderCase(result, run.judgeModel)).join('\n')}
  </section>

  <div class="note">
    <strong>How to read this.</strong> The text checks are exact. Rubric criteria were graded by
    ${esc(run.judgeModel)}, a language model, which can be wrong in either direction, so read the
    rationale before acting on a rubric result.${sameModelNote(run)}
  </div>
</div>
</body>
</html>
`;
}
