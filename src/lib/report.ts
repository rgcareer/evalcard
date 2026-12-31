// Generate the HTML report card. Self-contained: inline CSS, no external assets,
// no JS required to read it. Opens in any browser with zero setup.

import type { RegressionDelta } from './store.js';
import type { CaseResult, RunResult } from './types.js';
import { decideVerdict } from './verdict.js';

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function pill(passed: boolean): string {
  return passed ? `<span class="pill pass">PASS</span>` : `<span class="pill fail">FAIL</span>`;
}

function confBar(conf: number): string {
  const pct = Math.round(conf * 100);
  return `<div class="confbar" title="confidence ${conf.toFixed(2)}"><div class="conffill" style="width:${pct}%"></div><span class="conflabel">${conf.toFixed(2)}</span></div>`;
}

function renderCase(r: CaseResult): string {
  const detChecks = r.deterministic.checks
    .map(
      (c) =>
        `<li class="${c.passed ? 'ok' : 'no'}">${c.passed ? '✓' : '✗'} <code>${esc(c.kind)}</code> ${esc(c.target)}</li>`,
    )
    .join('');
  const judgeChecks = r.judge.criteria
    .map(
      (c) =>
        `<li class="${c.passed ? 'ok' : 'no'}">${c.passed ? '✓' : '✗'} ${esc(c.text)} <span class="rationale">— ${esc(c.rationale)}</span></li>`,
    )
    .join('');

  return `
  <details class="case ${r.passed ? 'case-pass' : 'case-fail'}">
    <summary>
      <span class="case-id">${esc(r.case.id)}</span>
      ${pill(r.passed)}
      ${confBar(r.confidence)}
    </summary>
    <div class="case-body">
      <p class="field"><strong>Input:</strong> ${esc(r.case.input)}</p>
      <p class="field"><strong>Expected:</strong> ${esc(r.case.expected_behavior || '(none)')}</p>
      <p class="field"><strong>Model output:</strong></p>
      <pre class="output">${esc(r.output)}</pre>
      <div class="checks">
        <div>
          <h4>Deterministic checks (${r.deterministic.passed}/${r.deterministic.total})</h4>
          <ul>${detChecks || '<li class="muted">none</li>'}</ul>
        </div>
        <div>
          <h4>Rubric — LLM judge <span class="sim">[SIMULATED]</span></h4>
          <ul>${judgeChecks || '<li class="muted">none</li>'}</ul>
        </div>
      </div>
    </div>
  </details>`;
}

export function renderReport(run: RunResult, regression: RegressionDelta): string {
  const v = decideVerdict(run);
  const pct = Math.round(run.passRate * 100);
  const passedCount = run.results.filter((r) => r.passed).length;

  const verdictClass =
    v.verdict === 'ship' ? 'v-ship' : v.verdict === 'fix-first' ? 'v-fix' : 'v-no';

  let regressionHtml: string;
  if (!regression.previous) {
    regressionHtml = `<p class="muted">First recorded run — no baseline yet.</p>`;
  } else {
    const pr = regression.passRateDelta ?? 0;
    const deltaClass = pr > 0 ? 'up' : pr < 0 ? 'down' : 'flat';
    const sign = pr > 0 ? '+' : '';
    regressionHtml = `
      <p>Pass rate <span class="delta ${deltaClass}">${sign}${Math.round(pr * 100)}%</span> vs previous run (${esc(regression.previous.timestamp)}).</p>
      ${regression.newlyFailing.length ? `<p class="down"><strong>Regressions:</strong> ${regression.newlyFailing.map(esc).join(', ')}</p>` : ''}
      ${regression.newlyPassing.length ? `<p class="up"><strong>Newly passing:</strong> ${regression.newlyPassing.map(esc).join(', ')}</p>` : ''}
      ${!regression.newlyFailing.length && !regression.newlyPassing.length ? `<p class="muted">No case flipped pass/fail.</p>` : ''}`;
  }

  const cases = run.results.map(renderCase).join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>evalcard report — ${esc(run.source)}</title>
<style>
  :root {
    --bg: #0f1115; --panel: #171a21; --panel2: #1e2028; --ink: #e6e8ec;
    --muted: #9aa0ab; --line: #2a2e38; --pass: #35c26b; --fail: #e5484d;
    --accent: #6ea8fe; --sim: #d9a441;
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--ink);
    font: 15px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  .wrap { max-width: 920px; margin: 0 auto; padding: 32px 20px 80px; }
  header h1 { margin: 0 0 4px; font-size: 22px; letter-spacing: -0.01em; }
  header .sub { color: var(--muted); font-size: 13px; }
  .verdict { margin: 24px 0; padding: 20px 22px; border-radius: 12px; border: 1px solid var(--line); }
  .verdict.v-ship { background: rgba(53,194,107,0.08); border-color: rgba(53,194,107,0.4); }
  .verdict.v-fix  { background: rgba(217,164,65,0.08); border-color: rgba(217,164,65,0.4); }
  .verdict.v-no   { background: rgba(229,72,77,0.08); border-color: rgba(229,72,77,0.4); }
  .verdict h2 { margin: 0 0 6px; font-size: 20px; }
  .verdict p { margin: 0; color: var(--ink); }
  .stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin: 20px 0; }
  .stat { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 16px; }
  .stat .n { font-size: 26px; font-weight: 600; }
  .stat .l { color: var(--muted); font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; }
  section { margin: 28px 0; }
  section > h3 { font-size: 13px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); border-bottom: 1px solid var(--line); padding-bottom: 8px; }
  .delta.up { color: var(--pass); } .delta.down { color: var(--fail); } .delta.flat { color: var(--muted); }
  .up { color: var(--pass); } .down { color: var(--fail); }
  .pill { font-size: 11px; font-weight: 700; padding: 2px 8px; border-radius: 999px; letter-spacing: 0.04em; }
  .pill.pass { background: rgba(53,194,107,0.15); color: var(--pass); }
  .pill.fail { background: rgba(229,72,77,0.15); color: var(--fail); }
  details.case { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; margin: 10px 0; overflow: hidden; }
  details.case[open] { border-color: var(--accent); }
  summary { cursor: pointer; padding: 12px 16px; display: flex; align-items: center; gap: 14px; list-style: none; }
  summary::-webkit-details-marker { display: none; }
  .case-id { font-weight: 600; flex: 0 0 auto; min-width: 120px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; }
  .confbar { position: relative; flex: 1; height: 20px; background: var(--panel2); border-radius: 6px; overflow: hidden; min-width: 100px; }
  .conffill { position: absolute; inset: 0 auto 0 0; background: linear-gradient(90deg, var(--fail), var(--sim), var(--pass)); opacity: 0.55; }
  .conflabel { position: absolute; right: 8px; top: 0; line-height: 20px; font-size: 11px; font-family: ui-monospace, monospace; }
  .case-body { padding: 4px 16px 16px; border-top: 1px solid var(--line); }
  .field { margin: 10px 0 4px; }
  .output { background: var(--panel2); border: 1px solid var(--line); border-radius: 8px; padding: 10px 12px; white-space: pre-wrap; word-break: break-word; font-family: ui-monospace, monospace; font-size: 13px; color: var(--ink); }
  .checks { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin-top: 14px; }
  .checks h4 { margin: 0 0 6px; font-size: 12px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); }
  .checks ul { list-style: none; padding: 0; margin: 0; }
  .checks li { padding: 3px 0; font-size: 13px; }
  .checks li.ok { color: var(--pass); } .checks li.no { color: var(--fail); }
  .checks code { background: var(--panel2); padding: 1px 5px; border-radius: 4px; color: var(--ink); }
  .rationale { color: var(--muted); }
  .sim { color: var(--sim); font-weight: 700; font-size: 11px; }
  .muted { color: var(--muted); }
  .note { margin-top: 40px; padding: 16px 18px; background: var(--panel); border: 1px dashed var(--line); border-radius: 10px; color: var(--muted); font-size: 13px; }
  .mockbadge { display: inline-block; background: rgba(217,164,65,0.18); color: var(--sim); border: 1px solid rgba(217,164,65,0.4); padding: 2px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; }
  @media (max-width: 640px) { .stats, .checks { grid-template-columns: 1fr; } }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <h1>evalcard report card</h1>
    <div class="sub">Cases: <code>${esc(run.source)}</code> · Model: ${esc(run.model)} · ${esc(run.timestamp)} ${run.mock ? '<span class="mockbadge">MOCK MODE</span>' : ''}</div>
  </header>

  <div class="verdict ${verdictClass}">
    <h2>${esc(v.headline)}</h2>
    <p>${esc(v.reason)}</p>
  </div>

  <div class="stats">
    <div class="stat"><div class="n">${pct}%</div><div class="l">Pass rate</div></div>
    <div class="stat"><div class="n">${passedCount}/${run.results.length}</div><div class="l">Cases passed</div></div>
    <div class="stat"><div class="n">${run.meanConfidence.toFixed(2)}</div><div class="l">Mean confidence</div></div>
  </div>

  <section>
    <h3>Change since last run</h3>
    ${regressionHtml}
  </section>

  <section>
    <h3>Cases</h3>
    ${cases}
  </section>

  <div class="note">
    <strong>How to read this.</strong> Rubric grades come from an LLM judge running the
    <em>same model family</em> as the assistant under test — they are labeled
    <span class="sim">[SIMULATED]</span>, so per-case confidence is capped at 0.80. This is
    decision support, not an independent audit. A human owns the final ship call.
  </div>
</div>
</body>
</html>`;
}
