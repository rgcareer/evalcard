#!/usr/bin/env node
// evalcard CLI — define plain-language test cases, run them against Claude,
// get a report card + an exec-safe Evals Brief.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { Command } from 'commander';

import { LiveClient, MockClient, type ModelClient } from './lib/client.js';
import { ConfigError } from './lib/errors.js';
import { formatForPath, parseCases } from './lib/parse.js';
import { renderBrief } from './lib/brief.js';
import { renderReport } from './lib/report.js';
import { runEval } from './lib/runner.js';
import { appendRun, computeRegression } from './lib/store.js';
import { renderSummary } from './lib/terminal.js';
import { decideVerdict, exitCodeFor } from './lib/verdict.js';

const DEFAULT_MODEL = 'claude-sonnet-5';

interface RunFlags {
  model: string;
  mock?: boolean;
  system?: string;
  out: string;
  runs: string;
  fixtures?: string;
}

/** Load the fixtures map for mock mode. Looks at --fixtures, else <cases-dir>/fixtures.json. */
function loadFixtures(casesPath: string, explicit?: string): Record<string, string> {
  const candidate = explicit ?? join(dirname(casesPath), 'fixtures.json');
  if (existsSync(candidate)) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(candidate, 'utf8'));
      if (parsed && typeof parsed === 'object') return parsed as Record<string, string>;
    } catch {
      console.warn(
        `Warning: could not parse fixtures at ${candidate}; using synthetic mock responses.`,
      );
    }
  }
  return {};
}

/** Load the optional system prompt for the assistant under test. */
function loadSystemPrompt(casesPath: string, explicit?: string): string | undefined {
  if (explicit) {
    // --system may be a literal string or a path to a file.
    if (existsSync(explicit)) return readFileSync(explicit, 'utf8').trim();
    return explicit;
  }
  const candidate = join(dirname(casesPath), 'system.txt');
  if (existsSync(candidate)) return readFileSync(candidate, 'utf8').trim();
  return undefined;
}

async function doRun(casesFile: string, flags: RunFlags): Promise<void> {
  const casesPath = resolve(casesFile);
  if (!existsSync(casesPath)) {
    console.error(`Error: cases file not found: ${casesPath}`);
    process.exitCode = 2;
    return;
  }

  const format = formatForPath(casesPath);
  const text = readFileSync(casesPath, 'utf8');
  const cases = parseCases(text, format);

  const systemPrompt = loadSystemPrompt(casesPath, flags.system);

  let client: ModelClient;
  if (flags.mock) {
    client = new MockClient(loadFixtures(casesPath, flags.fixtures));
  } else {
    client = new LiveClient(flags.model);
  }

  const relSource = casesFile;
  const run = await runEval(client, cases, {
    model: flags.model,
    systemPrompt,
    source: relSource,
  });

  // Regression delta vs the previous run for the same source, then persist.
  const runsPath = resolve(flags.runs);
  const regression = computeRegression(runsPath, run);

  // Outputs
  const outDir = resolve(flags.out);
  mkdirSync(outDir, { recursive: true });
  const reportPath = join(outDir, 'report.html');
  const briefPath = join(outDir, 'evals-brief.md');
  writeFileSync(reportPath, renderReport(run, regression), 'utf8');
  writeFileSync(briefPath, renderBrief(run, regression), 'utf8');

  const color = process.stdout.isTTY && !process.env.NO_COLOR;
  console.log(renderSummary(run, regression, { color }));
  console.log(`  Report card:  ${reportPath}`);
  console.log(`  Evals brief:  ${briefPath}`);
  console.log('');

  // Persist AFTER computing the regression so we compare against the prior run.
  appendRun(runsPath, run);

  // 0 ship, 1 the assistant did not meet the bar, 2 no verdict was possible.
  process.exitCode = exitCodeFor(decideVerdict(run.counts).verdict);
}

const program = new Command();
program
  .name('evalcard')
  .description('No-code LLM eval harness: plain-language test cases → report card + Evals Brief.')
  .version('0.1.0');

program
  .command('run')
  .description('Run an eval file (.csv / .yaml) against the model and generate reports.')
  .argument('<casesFile>', 'path to a .csv or .yaml file of test cases')
  .option('-m, --model <model>', 'model id for the assistant under test', DEFAULT_MODEL)
  .option('--mock', 'use fixture responses instead of the live API (no key needed)', false)
  .option(
    '-s, --system <promptOrPath>',
    'system prompt for the assistant under test (string or file path)',
  )
  .option('-o, --out <dir>', 'output directory for report.html and evals-brief.md', 'evalcard-out')
  .option('--runs <path>', 'path to the runs.json history store', 'runs.json')
  .option('--fixtures <path>', 'path to a fixtures.json map (mock mode only)')
  .action((casesFile: string, opts: RunFlags) => doRun(casesFile, opts));

program.parseAsync(process.argv).catch((err: unknown) => {
  if (err instanceof ConfigError) {
    console.error(
      `evalcard: ${err.problems.length === 1 ? 'problem' : `${err.problems.length} problems`} with the cases file`,
    );
    for (const problem of err.problems) console.error(`  - ${problem}`);
    process.exitCode = 2;
    return;
  }
  console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 2;
});
