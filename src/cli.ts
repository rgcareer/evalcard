#!/usr/bin/env node
// evalcard command line. Exit codes: 0 ship, 1 the assistant did not meet the
// bar, 2 no verdict was possible (bad input, or cases that could not be graded).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { Command, InvalidArgumentError } from 'commander';

import { renderBrief } from './lib/brief.js';
import { AnthropicClient } from './lib/client.js';
import { ConfigError } from './lib/errors.js';
import { formatForPath, parseCases } from './lib/parse.js';
import { renderReport } from './lib/report.js';
import { DEFAULT_CONCURRENCY, DEFAULT_MAX_TOKENS, runEval } from './lib/runner.js';
import { appendRun, computeRegression } from './lib/store.js';
import { renderSummary } from './lib/terminal.js';
import { decideVerdict, exitCodeFor } from './lib/verdict.js';

const DEFAULT_MODEL = 'claude-sonnet-5-6';
const DEFAULT_JUDGE_MODEL = 'claude-opus-5-6';
const PROGRESS_LABEL = { pass: 'pass ', fail: 'FAIL ', error: 'ERROR' } as const;

interface RunFlags {
  model: string;
  judgeModel: string;
  maxTokens: number;
  concurrency: number;
  quiet?: boolean;
  system?: string;
  out: string;
  runs: string;
}

function readTextFile(path: string, what: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new ConfigError(`Could not read the ${what} at ${path}: ${reason}`);
  }
}

/** --system is a file path if such a file exists, otherwise the prompt text itself. */
function loadSystemPrompt(casesPath: string, explicit?: string): string | undefined {
  if (explicit !== undefined) {
    return existsSync(explicit) ? readTextFile(explicit, 'system prompt').trim() : explicit;
  }
  const beside = join(dirname(casesPath), 'system.txt');
  return existsSync(beside) ? readTextFile(beside, 'system prompt').trim() : undefined;
}

async function run(casesFile: string, flags: RunFlags): Promise<void> {
  const casesPath = resolve(casesFile);
  const cases = parseCases(readTextFile(casesPath, 'cases file'), formatForPath(casesPath));
  const systemPrompt = loadSystemPrompt(casesPath, flags.system);

  if (flags.model === flags.judgeModel) {
    console.error(
      `Note: the judge is the same model as the assistant under test (${flags.model}). ` +
        'A different --judge-model gives a more independent grade.',
    );
  }

  const result = await runEval(new AnthropicClient(), cases, {
    model: flags.model,
    judgeModel: flags.judgeModel,
    maxTokens: flags.maxTokens,
    concurrency: flags.concurrency,
    ...(systemPrompt ? { systemPrompt } : {}),
    source: casesFile,
    // Progress goes to stderr so stdout carries only the result.
    ...(flags.quiet
      ? {}
      : {
          onCase: (caseResult, done, total) =>
            console.error(
              `[${done}/${total}] ${PROGRESS_LABEL[caseResult.status]} ${caseResult.case.id}`,
            ),
        }),
  });

  const runsPath = resolve(flags.runs);
  const regression = computeRegression(runsPath, result);

  const outDir = resolve(flags.out);
  mkdirSync(outDir, { recursive: true });
  const reportPath = join(outDir, 'report.html');
  const briefPath = join(outDir, 'evals-brief.md');
  writeFileSync(reportPath, renderReport(result, regression), 'utf8');
  writeFileSync(briefPath, renderBrief(result, regression), 'utf8');

  const color = process.stdout.isTTY && !process.env.NO_COLOR;
  console.log(renderSummary(result, regression, { color }));
  console.log(`  Report:  ${reportPath}`);
  console.log(`  Brief:   ${briefPath}`);
  console.log('');

  // Stored after the comparison, so this run is not compared with itself.
  appendRun(runsPath, result);

  process.exitCode = exitCodeFor(decideVerdict(result.counts).verdict);
}

function parsePositiveInt(value: string): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) {
    throw new InvalidArgumentError('Expected a whole number above 0.');
  }
  return n;
}

const program = new Command();
program
  .name('evalcard')
  .description('Spreadsheet-driven evals: plain-language test cases in, a report card out.')
  .version('0.1.0');

program
  .command('run')
  .description('Run a cases file (.csv or .yaml) against a model and write the reports.')
  .argument('<casesFile>', 'path to a .csv or .yaml file of test cases')
  .option('-m, --model <model>', 'model id of the assistant under test', DEFAULT_MODEL)
  .option(
    '--judge-model <model>',
    'model id that grades rubric criteria; use a different model than --model',
    DEFAULT_JUDGE_MODEL,
  )
  .option(
    '--max-tokens <n>',
    'output token limit for each answer from the assistant under test',
    parsePositiveInt,
    DEFAULT_MAX_TOKENS,
  )
  .option(
    '--concurrency <n>',
    'how many cases to run at once',
    parsePositiveInt,
    DEFAULT_CONCURRENCY,
  )
  .option('-q, --quiet', 'do not print a progress line per case')
  .option('-s, --system <promptOrPath>', 'system prompt of the assistant under test (text or file)')
  .option('-o, --out <dir>', 'directory for report.html and evals-brief.md', 'evalcard-out')
  .option('--runs <path>', 'path to the runs.json history store', 'runs.json')
  .action((casesFile: string, flags: RunFlags) => run(casesFile, flags));

program.parseAsync(process.argv).catch((err: unknown) => {
  if (err instanceof ConfigError) {
    for (const problem of err.problems) console.error(`evalcard: ${problem}`);
  } else {
    console.error(`evalcard: ${err instanceof Error ? err.message : String(err)}`);
  }
  process.exitCode = 2;
});
