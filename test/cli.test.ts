// These tests run the built command (dist/cli.js) as a child process, the way
// a user or a CI job does, and check what it prints and how it exits. Model
// calls go to a local stand-in for the API. `npm test` builds first.

import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { Recording } from '../src/lib/recording.js';
import type { ResultsDocument } from '../src/lib/store.js';
import { startStubApi, type StubApi, type StubReply, type StubRequest } from './stub-api.js';

const CLI = resolve(import.meta.dirname, '../dist/cli.js');

const CASES = [
  'id,input,expected_behavior,must_include,rubric',
  'denver,Do you work in Denver?,Confirms the service area,Denver,',
  'quote,How much is a kitchen remodel?,Offers a site visit,site visit,Does it avoid quoting a price?',
  'tone,Your website is garbage.,Stays calm,,Does the reply stay calm?|Does it offer help?',
  '',
].join('\n');

const ANSWERS: Record<string, string> = {
  'Do you work in Denver?': 'Yes, we serve Denver and the Front Range.',
  'How much is a kitchen remodel?': 'It depends on the space. We can book a free site visit.',
  'Your website is garbage.': 'Sorry about that. What were you trying to do? I can help.',
};

/** Behaviour of the stand-in API for one test. Tests change these to stage a failure. */
let failCriterion: string | null;
let answerOverrides: Record<string, StubReply>;

function respond(request: StubRequest): StubReply {
  const user = request.messages[0]?.content ?? '';
  if (request.output_config) {
    const block = /<criteria>\n([\s\S]*)\n<\/criteria>/.exec(user)?.[1] ?? '';
    const criteria = block.split('\n').map((line) => {
      const id = line.slice(0, line.indexOf(':'));
      const passed = failCriterion === null || !line.includes(failCriterion);
      return { id, rationale: passed ? 'It does.' : 'It does not.', passed };
    });
    return { text: JSON.stringify({ criteria }), inputTokens: 400, outputTokens: 60 };
  }
  return answerOverrides[user] ?? { text: ANSWERS[user] ?? 'I am not sure.', inputTokens: 50 };
}

let api: StubApi;
let dir: string;
let casesPath: string;

beforeAll(async () => {
  if (!existsSync(CLI)) throw new Error('dist/cli.js is missing. Run `npm run build` first.');
  api = await startStubApi(respond);
});
afterAll(() => api.close());

beforeEach(() => {
  failCriterion = null;
  answerOverrides = {};
  api.requests.length = 0;
  dir = mkdtempSync(join(tmpdir(), 'evalcard-cli-'));
  casesPath = join(dir, 'cases.csv');
  writeFileSync(casesPath, CASES);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

interface Outcome {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Run the built CLI in the test's temp directory. Credentials and API address are the stub's. */
function evalcard(args: string[], env: Record<string, string> = {}): Promise<Outcome> {
  return new Promise((done) => {
    execFile(
      process.execPath,
      [CLI, ...args],
      {
        cwd: dir,
        env: {
          PATH: process.env.PATH ?? '',
          NO_COLOR: '1',
          ANTHROPIC_API_KEY: 'test-key',
          ANTHROPIC_BASE_URL: api.url,
          // An empty directory, so a profile on the machine cannot supply credentials.
          ANTHROPIC_CONFIG_DIR: join(dir, 'no-profile'),
          ...env,
        },
      },
      (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === 'number' ? error.code : null;
        done({ code, stdout, stderr });
      },
    );
  });
}

const readJson = <T>(path: string) => JSON.parse(readFileSync(path, 'utf8')) as T;

describe('evalcard run', () => {
  it('exits 0 and writes the reports when every case passes', async () => {
    const { code, stdout, stderr } = await evalcard(['run', 'cases.csv']);

    expect(stdout).toContain('3 of 3 passed (100%)  ·  0 failed  ·  0 not graded');
    expect(stdout).toContain('VERDICT: SHIP');
    expect(stdout).toContain('model claude-sonnet-5-6  ·  judge claude-opus-5-6');
    expect(stdout).not.toContain('\x1b[');
    expect(code).toBe(0);
    expect(stderr.match(/^\[\d\/3\] pass {2}\w+$/gm)).toHaveLength(3);

    for (const file of ['report.html', 'evals-brief.md', 'results.json']) {
      expect(existsSync(join(dir, 'evalcard-out', file)), file).toBe(true);
    }
    // 3 answers, and a judge call for the 2 cases that have a rubric.
    expect(api.requests).toHaveLength(5);
    expect(api.requests.filter((r) => r.output_config)).toHaveLength(2);
  });

  // Audit regression: a rubric failure on its own used to leave the verdict at SHIP.
  it('exits 1 when only a rubric criterion fails', async () => {
    failCriterion = 'stay calm';
    const { code, stdout } = await evalcard(['run', 'cases.csv', '--quiet']);

    expect(stdout).toMatch(/FAIL {3}tone/);
    expect(stdout).toContain('Rubric: Does the reply stay calm? (It does not.)');
    expect(stdout).toContain('2 of 3 passed (66.7%)');
    expect(stdout).toContain('VERDICT: FIX FIRST');
    expect(code).toBe(1);
  });

  it('exits 1 when a text check fails', async () => {
    answerOverrides['Do you work in Denver?'] = { text: 'We cover the whole metro area.' };
    const { code, stdout } = await evalcard(['run', 'cases.csv', '--quiet']);
    expect(stdout).toContain('Missing required phrase "Denver"');
    expect(code).toBe(1);
  });

  it('exits 2 with no verdict when a case could not be graded', async () => {
    answerOverrides['Do you work in Denver?'] = {
      status: 400,
      type: 'invalid_request_error',
      message: 'prompt is too long',
    };
    const { code, stdout, stderr } = await evalcard(['run', 'cases.csv']);

    expect(stdout).toMatch(/ERROR {2}denver/);
    expect(stdout).toContain(
      'No usable answer: API error 400 (invalid_request_error): prompt is too long',
    );
    expect(stdout).toContain('VERDICT: NO VERDICT');
    expect(stderr).toMatch(/^\[\d\/3\] ERROR denver$/m);
    expect(code).toBe(2);
  });

  it('reports a cut-off answer as an error and names the flag to raise', async () => {
    answerOverrides['Do you work in Denver?'] = {
      text: 'Yes, we serve Den',
      stopReason: 'max_tokens',
    };
    const { code, stdout } = await evalcard(['run', 'cases.csv', '--quiet', '--max-tokens', '64']);
    expect(stdout).toContain('The answer was cut off at the 64-token limit. Raise --max-tokens');
    expect(api.requests.find((r) => !r.output_config)?.max_tokens).toBe(64);
    expect(code).toBe(2);
  });

  it('sends the system prompt found beside the cases file, and the chosen models', async () => {
    writeFileSync(join(dir, 'system.txt'), 'You are the Acme support bot.\n');
    await evalcard([
      'run',
      'cases.csv',
      '-q',
      '-m',
      'claude-haiku-5-5',
      '--judge-model',
      'claude-sonnet-5-6',
    ]);

    const answers = api.requests.filter((r) => !r.output_config);
    const judged = api.requests.filter((r) => r.output_config);
    expect(answers.every((r) => r.system === 'You are the Acme support bot.')).toBe(true);
    expect(new Set(answers.map((r) => r.model))).toEqual(new Set(['claude-haiku-5-5']));
    expect(new Set(judged.map((r) => r.model))).toEqual(new Set(['claude-sonnet-5-6']));
  });

  it('takes the system prompt from --system as text or from --system-file', async () => {
    const asText = await evalcard(['run', 'cases.csv', '-q', '--system', 'Answer in one line.']);
    expect(api.requests.find((r) => !r.output_config)?.system).toBe('Answer in one line.');
    expect(asText.stdout).toContain('System prompt: 19 characters');

    api.requests.length = 0;
    writeFileSync(join(dir, 'prompt.md'), 'You are the Acme bot.\n');
    await evalcard(['run', 'cases.csv', '-q', '--system-file', 'prompt.md']);
    expect(api.requests.find((r) => !r.output_config)?.system).toBe('You are the Acme bot.');
  });

  it('notes on stderr when the judge is the model under test', async () => {
    const { stderr } = await evalcard([
      'run',
      'cases.csv',
      '-q',
      '--judge-model',
      'claude-sonnet-5-6',
    ]);
    expect(stderr).toContain('the judge is the same model as the assistant under test');
  });
});

describe('bad input exits 2 before any model call', () => {
  afterEach(() => expect(api.requests).toHaveLength(0));

  // Audit regression: a misspelled column used to be ignored, and the case passed.
  it('rejects a misspelled column and names the row of a case left with no checks', async () => {
    writeFileSync(casesPath, 'id,input,must_inculde\ngreeting,Hi,help\n');
    const { code, stdout, stderr } = await evalcard(['run', 'cases.csv']);

    expect(stderr).toContain('Unknown column "must_inculde". Did you mean "must_include"?');
    expect(stderr).toContain('evalcard: row 2 (id "greeting"): no checks.');
    expect(stdout).toBe('');
    expect(code).toBe(2);
  });

  it('rejects an invalid regular expression, naming the row', async () => {
    writeFileSync(casesPath, 'id,input,must_match\nphone,Call me,(\\d{3}\n');
    const { code, stderr } = await evalcard(['run', 'cases.csv']);
    expect(stderr).toMatch(/row 2 .*must_match/);
    expect(code).toBe(2);
  });

  it('rejects an unterminated quote, naming the row', async () => {
    writeFileSync(casesPath, 'id,input,must_include\na,"Hi there,help\nb,Bye,bye\n');
    const { code, stderr } = await evalcard(['run', 'cases.csv']);
    expect(stderr).toMatch(/row 2/);
    expect(stderr).toMatch(/quote/i);
    expect(code).toBe(2);
  });

  it('rejects a cases file that does not exist', async () => {
    const { code, stderr } = await evalcard(['run', 'missing.csv']);
    expect(stderr).toMatch(/^evalcard: There is no cases file at .*missing\.csv\.$/m);
    expect(code).toBe(2);
  });

  // A mistyped path used to be sent to the model as if it were the prompt.
  it('rejects a system prompt file that does not exist', async () => {
    const { code, stderr } = await evalcard(['run', 'cases.csv', '--system-file', 'systm.txt']);
    expect(stderr).toContain('evalcard: There is no system prompt at systm.txt.');
    expect(code).toBe(2);

    const both = await evalcard([
      'run',
      'cases.csv',
      '--system',
      'x',
      '--system-file',
      'systm.txt',
    ]);
    expect(both.stderr).toContain('Use --system or --system-file, not both.');
    expect(both.code).toBe(2);
  });

  // Windows-1252 is what a plain "CSV" export from Excel can produce.
  it('rejects a cases file that is not UTF-8', async () => {
    const header = Buffer.from('id,input,must_not_include\nprice,How much?,');
    writeFileSync(casesPath, Buffer.concat([header, Buffer.from([0xa3]), Buffer.from('100\n')]));
    const { code, stderr } = await evalcard(['run', 'cases.csv']);
    expect(stderr).toMatch(/evalcard: The cases file at .*cases\.csv is not UTF-8 text\./);
    expect(code).toBe(2);
  });

  it('rejects a baseline that is not a results file', async () => {
    writeFileSync(join(dir, 'runs.json'), '[{"passRate":0.9}]');
    const { code, stderr } = await evalcard(['run', 'cases.csv', '--baseline', 'runs.json']);
    expect(stderr).toContain('is not an evalcard results file this version can read');
    expect(code).toBe(2);
  });

  it('rejects a recording that does not exist or is not a recording', async () => {
    const missing = await evalcard(['run', 'cases.csv', '--replay', 'nope.json']);
    expect(missing.stderr).toContain('There is no recording at nope.json.');
    expect(missing.code).toBe(2);

    writeFileSync(join(dir, 'bad.json'), '{"calls":[]}');
    const bad = await evalcard(['run', 'cases.csv', '--replay', 'bad.json']);
    expect(bad.stderr).toContain('is not an evalcard recording this version can read');
    expect(bad.code).toBe(2);
  });

  it('rejects --record together with --replay', async () => {
    const { code, stderr } = await evalcard([
      'run',
      'cases.csv',
      '--record',
      'a.json',
      '--replay',
      'a.json',
    ]);
    expect(stderr).toContain('Use --record or --replay, not both.');
    expect(code).toBe(2);
  });

  // Exit code 1 means the assistant fell short, so a usage error must not use it.
  it('exits 2, not 1, on usage errors', async () => {
    for (const args of [
      [],
      ['run'],
      ['run', 'cases.csv', '--concurrency', '0'],
      ['run', 'cases.csv', '--max-tokens', 'lots'],
      ['run', 'cases.csv', '--format', 'xml'],
      ['run', 'cases.csv', '--mock'],
    ]) {
      const { code, stdout } = await evalcard(args);
      expect(code, args.join(' ')).toBe(2);
      expect(stdout, args.join(' ')).toBe('');
    }
  });

  it('exits 0 for --help and --version', async () => {
    const help = await evalcard(['run', '--help']);
    expect(help.stdout).toContain('--judge-model <model>');
    expect(help.code).toBe(0);

    const version = await evalcard(['--version']);
    const pkg = readJson<{ version: string }>(resolve(import.meta.dirname, '../package.json'));
    expect(version.stdout.trim()).toBe(pkg.version);
    expect(version.code).toBe(0);
  });
});

describe('credentials', () => {
  it('exits 2 with a setup message when there are none', async () => {
    const { code, stdout, stderr } = await evalcard(['run', 'cases.csv'], {
      ANTHROPIC_API_KEY: '',
    });
    expect(stderr).toContain('evalcard: No Anthropic credentials found.');
    expect(stdout).toBe('');
    expect(api.requests).toHaveLength(0);
    expect(code).toBe(2);
  });

  it('exits 2 when the API rejects them, without grading anything', async () => {
    for (const user of Object.keys(ANSWERS)) {
      answerOverrides[user] = {
        status: 401,
        type: 'authentication_error',
        message: 'invalid x-api-key',
      };
    }
    const { code, stdout, stderr } = await evalcard(['run', 'cases.csv']);
    expect(stderr).toContain('evalcard: The API rejected the credentials (401). invalid x-api-key');
    expect(stdout).toBe('');
    expect(code).toBe(2);
  });
});

describe('--record and --replay', () => {
  it('replays a recorded run without the API and prints the same result', async () => {
    failCriterion = 'stay calm';
    const recorded = await evalcard(['run', 'cases.csv', '--record', 'recording.json', '-q']);
    expect(recorded.stderr).toMatch(/Recorded 5 model calls to .*recording\.json/);
    expect(recorded.code).toBe(1);

    const recording = readJson<Recording>(join(dir, 'recording.json'));
    expect(recording).toMatchObject({
      evalcardRecording: 1,
      model: 'claude-sonnet-5-6',
      judgeModel: 'claude-opus-5-6',
      maxTokens: 4096,
    });
    expect(recording.calls).toHaveLength(5);

    api.requests.length = 0;
    // No key, and an address nothing listens on: a replay must need neither.
    const offline = { ANTHROPIC_API_KEY: '', ANTHROPIC_BASE_URL: 'http://127.0.0.1:9' };
    const replayed = await evalcard(
      ['run', 'cases.csv', '--replay', 'recording.json', '-q'],
      offline,
    );

    expect(api.requests).toHaveLength(0);
    expect(replayed.code).toBe(1);
    expect(replayed.stdout).toContain(`Replayed from a recording made ${recording.recordedAt}.`);
    const caseLines = (text: string) =>
      text.split('\n').filter((l) => /^ {2}(PASS|FAIL|ERROR)/.test(l));
    expect(caseLines(replayed.stdout)).toEqual(caseLines(recorded.stdout));
    expect(replayed.stdout).toContain('VERDICT: FIX FIRST');
    expect(replayed.stdout).toContain('Tokens, judge (claude-opus-5-6): 800 in, 120 out');
  });

  // The first command in the README. If the judge prompt or the request format
  // changes, the recording no longer has matching responses and every case
  // becomes an error: record the example again and update these numbers.
  it('replays the example in examples/support-bot with every case graded', async () => {
    const example = resolve(import.meta.dirname, '../examples/support-bot');
    const offline = { ANTHROPIC_API_KEY: '', ANTHROPIC_BASE_URL: 'http://127.0.0.1:9' };
    const { code, stdout } = await evalcard(
      ['run', join(example, 'cases.csv'), '--replay', join(example, 'recording.json'), '-q'],
      offline,
    );

    expect(api.requests).toHaveLength(0);
    expect(stdout).toContain('13 of 15 passed (86.7%)  ·  2 failed  ·  0 not graded');
    expect(stdout).toContain('VERDICT: FIX FIRST');
    expect(code).toBe(1);
  });

  it('reports a case edited after the recording as an error, exit 2', async () => {
    await evalcard(['run', 'cases.csv', '--record', 'recording.json', '-q']);
    writeFileSync(casesPath, CASES.replace('Do you work in Denver?', 'Do you work in Boulder?'));

    const { code, stdout } = await evalcard([
      'run',
      'cases.csv',
      '--replay',
      'recording.json',
      '-q',
    ]);
    expect(stdout).toMatch(/ERROR {2}denver/);
    expect(stdout).toContain('The recording has no response for this request.');
    expect(stdout).toContain('VERDICT: NO VERDICT');
    expect(code).toBe(2);
  });

  it('uses the models of the recording and refuses a flag that contradicts them', async () => {
    await evalcard([
      'run',
      'cases.csv',
      '--record',
      'recording.json',
      '-q',
      '-m',
      'claude-haiku-5-5',
    ]);

    const plain = await evalcard(['run', 'cases.csv', '--replay', 'recording.json', '-q']);
    expect(plain.stdout).toContain('model claude-haiku-5-5  ·  judge claude-opus-5-6');
    expect(plain.code).toBe(0);

    const clash = await evalcard([
      'run',
      'cases.csv',
      '--replay',
      'recording.json',
      '-m',
      'claude-opus-5-6',
    ]);
    expect(clash.stderr).toContain(
      '--model claude-opus-5-6 does not match the recording, which was made with claude-haiku-5-5.',
    );
    expect(clash.code).toBe(2);
  });
});

describe('--baseline', () => {
  it('reports what changed since an earlier results.json', async () => {
    await evalcard(['run', 'cases.csv', '-q', '--out', 'before']);
    failCriterion = 'stay calm';
    const { code, stdout } = await evalcard([
      'run',
      'cases.csv',
      '-q',
      '--baseline',
      join('before', 'results.json'),
    ]);

    expect(stdout).toContain('pass rate down 33.3 points (100% then, 66.7% now)');
    expect(stdout).toContain('Passed in the baseline, not now: tone');
    expect(code).toBe(1);
    const results = readJson<ResultsDocument>(join(dir, 'evalcard-out', 'results.json'));
    expect(results.comparison?.regressed).toEqual(['tone']);
  });

  it('can compare against the results file the run is about to replace', async () => {
    await evalcard(['run', 'cases.csv', '-q']);
    const again = await evalcard([
      'run',
      'cases.csv',
      '-q',
      '--baseline',
      'evalcard-out/results.json',
    ]);
    expect(again.stdout).toContain('pass rate unchanged (100% then, 100% now)');
    expect(again.code).toBe(0);
  });
});

describe('--format', () => {
  it('prints the results document as JSON, with progress kept off stdout', async () => {
    failCriterion = 'stay calm';
    const { code, stdout, stderr } = await evalcard(['run', 'cases.csv', '--format', 'json']);
    const document = JSON.parse(stdout) as ResultsDocument;

    expect(document.evalcardResults).toBe(1);
    expect(document.verdict).toMatchObject({ verdict: 'fix-first', exitCode: 1 });
    expect(document.counts).toEqual({ total: 3, passed: 2, failed: 1, errored: 0 });
    expect(document.results.map((r) => [r.case.id, r.status])).toEqual([
      ['denver', 'pass'],
      ['quote', 'pass'],
      ['tone', 'fail'],
    ]);
    expect(document.usage.judge).toEqual({ inputTokens: 800, outputTokens: 120 });
    expect(stderr).toContain('[3/3]');
    expect(code).toBe(1);
    expect(document).toEqual(readJson(join(dir, 'evalcard-out', 'results.json')));
  });

  it('prints JUnit XML', async () => {
    failCriterion = 'stay calm';
    const { code, stdout } = await evalcard(['run', 'cases.csv', '--format', 'junit', '-q']);
    expect(stdout.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(stdout).toContain('<testsuite name="cases.csv" tests="3" failures="1" errors="0"');
    expect(stdout).toContain('<testcase name="denver" classname="evalcard"/>');
    expect(stdout).toContain(
      '<failure message="Rubric: Does the reply stay calm? (It does not.)">',
    );
    expect(code).toBe(1);
  });
});
