#!/usr/bin/env node
// evalcard command line. Exit codes: 0 ship, 1 the assistant did not meet the
// bar, 2 no verdict was possible (bad input, or cases that could not be graded).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { Command, CommanderError, InvalidArgumentError, Option } from 'commander';

import { renderBrief } from './lib/brief.js';
import { AnthropicClient, type ModelClient } from './lib/client.js';
import { ConfigError } from './lib/errors.js';
import { renderJUnit } from './lib/junit.js';
import { formatForPath, parseCases } from './lib/parse.js';
import {
  buildRecording,
  parseRecording,
  RecordingClient,
  ReplayClient,
  serializeRecording,
  type Recording,
} from './lib/recording.js';
import { renderReport } from './lib/report.js';
import { DEFAULT_CONCURRENCY, DEFAULT_MAX_TOKENS, runEval } from './lib/runner.js';
import {
  buildResultsDocument,
  compareToBaseline,
  parseBaseline,
  serializeResults,
} from './lib/store.js';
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
  systemFile?: string;
  record?: string;
  replay?: string;
  baseline?: string;
  format: 'text' | 'json' | 'junit';
  out: string;
}

/** The flags whose values a recording fixes, with how they are spelled on the command line. */
const RECORDED_FLAGS = [
  ['model', '--model'],
  ['judgeModel', '--judge-model'],
  ['maxTokens', '--max-tokens'],
] as const;

function readTextFile(path: string, what: string): string {
  let bytes: Buffer;
  try {
    bytes = readFileSync(path);
  } catch (err) {
    if (err instanceof Error && 'code' in err && err.code === 'ENOENT') {
      throw new ConfigError(`There is no ${what} at ${path}.`);
    }
    const reason = err instanceof Error ? err.message : String(err);
    throw new ConfigError(`Could not read the ${what} at ${path}: ${reason}`);
  }
  try {
    // Decoding leniently would swap each bad byte for a placeholder, and a
    // phrase such as "£100" would then stop matching replies that contain it.
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new ConfigError(
      `The ${what} at ${path} is not UTF-8 text. ` +
        'If it came from a spreadsheet, save it again as "CSV UTF-8".',
    );
  }
}

/**
 * The system prompt comes from --system (the text itself), --system-file, or a
 * system.txt beside the cases file, in that order. The two flags are separate
 * so that a mistyped path is an error and is never sent as the prompt.
 */
function loadSystemPrompt(casesPath: string, flags: RunFlags): string | undefined {
  if (flags.system !== undefined && flags.systemFile !== undefined) {
    throw new ConfigError('Use --system or --system-file, not both.');
  }
  if (flags.system !== undefined) return flags.system;
  if (flags.systemFile !== undefined) {
    return readTextFile(flags.systemFile, 'system prompt').trim();
  }
  const beside = join(dirname(casesPath), 'system.txt');
  return existsSync(beside) ? readTextFile(beside, 'system prompt').trim() : undefined;
}

/**
 * A replay runs with the models and token limit of the recording. A flag that
 * asks for something else is a mistake worth stopping for: the result would be
 * labelled with one model and hold another model's answers.
 */
function settingsFromRecording(recording: Recording, flags: RunFlags, command: Command): RunFlags {
  const problems: string[] = [];
  for (const [name, flag] of RECORDED_FLAGS) {
    const given = command.getOptionValueSource(name) === 'cli';
    if (given && flags[name] !== recording[name]) {
      problems.push(
        `${flag} ${flags[name]} does not match the recording, which was made with ${recording[name]}. ` +
          `Drop ${flag}, or record again.`,
      );
    }
  }
  if (problems.length > 0) throw new ConfigError(problems);
  return {
    ...flags,
    model: recording.model,
    judgeModel: recording.judgeModel,
    maxTokens: recording.maxTokens,
  };
}

async function run(casesFile: string, givenFlags: RunFlags, command: Command): Promise<void> {
  if (givenFlags.record !== undefined && givenFlags.replay !== undefined) {
    throw new ConfigError('Use --record or --replay, not both.');
  }

  const casesPath = resolve(casesFile);
  const cases = parseCases(readTextFile(casesPath, 'cases file'), formatForPath(casesPath));
  const systemPrompt = loadSystemPrompt(casesPath, givenFlags);

  // Read before the run, so a bad baseline stops things before any model call,
  // and so --baseline may point at the results.json this run is about to replace.
  const baseline =
    givenFlags.baseline === undefined
      ? null
      : parseBaseline(readTextFile(givenFlags.baseline, 'baseline'), givenFlags.baseline);

  let flags = givenFlags;
  let client: ModelClient;
  let recorder: RecordingClient | undefined;
  let replayedFrom: string | undefined;
  if (flags.replay !== undefined) {
    const recording = parseRecording(readTextFile(flags.replay, 'recording'), flags.replay);
    flags = settingsFromRecording(recording, flags, command);
    client = new ReplayClient(recording);
    replayedFrom = recording.recordedAt;
  } else if (flags.record !== undefined) {
    recorder = new RecordingClient(new AnthropicClient());
    client = recorder;
  } else {
    client = new AnthropicClient();
  }

  if (flags.model === flags.judgeModel) {
    console.error(
      `Note: the judge is the same model as the assistant under test (${flags.model}). ` +
        'A different --judge-model gives a more independent grade.',
    );
  }

  const result = await runEval(client, cases, {
    model: flags.model,
    judgeModel: flags.judgeModel,
    maxTokens: flags.maxTokens,
    concurrency: flags.concurrency,
    ...(systemPrompt ? { systemPrompt } : {}),
    ...(replayedFrom !== undefined ? { replayedFrom } : {}),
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

  if (recorder && flags.record !== undefined) {
    const recordPath = resolve(flags.record);
    mkdirSync(dirname(recordPath), { recursive: true });
    const recording = buildRecording(
      {
        recordedAt: result.timestamp,
        model: flags.model,
        judgeModel: flags.judgeModel,
        maxTokens: flags.maxTokens,
      },
      recorder.calls(),
    );
    writeFileSync(recordPath, serializeRecording(recording), 'utf8');
    console.error(`Recorded ${recording.calls.length} model calls to ${recordPath}`);
    if (result.counts.errored > 0) {
      console.error(
        'Note: calls that failed are not in the recording, so a replay will report those cases as errors.',
      );
    }
  }

  const comparison = baseline ? compareToBaseline(baseline, result) : null;
  const document = buildResultsDocument(result, comparison);

  const outDir = resolve(flags.out);
  mkdirSync(outDir, { recursive: true });
  const reportPath = join(outDir, 'report.html');
  const briefPath = join(outDir, 'evals-brief.md');
  const resultsPath = join(outDir, 'results.json');
  writeFileSync(reportPath, renderReport(result, comparison), 'utf8');
  writeFileSync(briefPath, renderBrief(result, comparison), 'utf8');
  writeFileSync(resultsPath, serializeResults(document), 'utf8');

  if (flags.format === 'json') {
    process.stdout.write(serializeResults(document));
  } else if (flags.format === 'junit') {
    process.stdout.write(renderJUnit(result));
  } else {
    const color = process.stdout.isTTY && !process.env.NO_COLOR;
    console.log(renderSummary(result, comparison, { color }));
    console.log(`  Report:   ${reportPath}`);
    console.log(`  Brief:    ${briefPath}`);
    console.log(`  Results:  ${resultsPath}`);
    console.log('');
  }

  process.exitCode = exitCodeFor(decideVerdict(result.counts).verdict);
}

function parsePositiveInt(value: string): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) {
    throw new InvalidArgumentError('Expected a whole number above 0.');
  }
  return n;
}

const packageJson = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
) as { version: string };

const program = new Command();
program
  .name('evalcard')
  .description('Spreadsheet-driven evals: plain-language test cases in, a report card out.')
  .version(packageJson.version)
  // Commander exits with 1 on a usage error. Here 1 means "the assistant did
  // not meet the bar", so usage errors are caught below and exit with 2.
  .exitOverride();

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
  .option('-s, --system <text>', 'system prompt of the assistant under test')
  .option(
    '--system-file <file>',
    'read the system prompt from a file (default: system.txt beside the cases file, if any)',
  )
  .option('--record <file>', 'save every model response of this run to a file')
  .option('--replay <file>', 'answer from a file written by --record instead of calling the API')
  .option('--baseline <file>', 'results.json of an earlier run, to report what changed since')
  .addOption(
    new Option('--format <format>', 'what to print on stdout')
      .choices(['text', 'json', 'junit'])
      .default('text'),
  )
  .option(
    '-o, --out <dir>',
    'directory for report.html, evals-brief.md and results.json',
    'evalcard-out',
  )
  .action((casesFile: string, flags: RunFlags, command: Command) => run(casesFile, flags, command));

// If whatever reads stdout stops early (`evalcard ... | head`), the write
// fails with EPIPE. Left unhandled, Node would exit with 1, which here means
// the assistant failed. The verdict's exit code stands instead.
process.stdout.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code !== 'EPIPE') throw err;
});

program.parseAsync(process.argv).catch((err: unknown) => {
  if (err instanceof CommanderError) {
    // Commander has already printed its message. --help and --version are not errors.
    process.exitCode = err.exitCode === 0 ? 0 : 2;
    return;
  }
  if (err instanceof ConfigError) {
    for (const problem of err.problems) console.error(`evalcard: ${problem}`);
  } else {
    console.error(`evalcard: ${err instanceof Error ? err.message : String(err)}`);
  }
  process.exitCode = 2;
});
