import { describe, expect, it } from 'vitest';

import { ModelCallError, type CompletionRequest } from '../src/lib/client.js';
import { ConfigError } from '../src/lib/errors.js';
import { JUDGE_SCHEMA } from '../src/lib/judge.js';
import {
  buildRecording,
  parseRecording,
  RecordingClient,
  ReplayClient,
  requestKey,
  serializeRecording,
} from '../src/lib/recording.js';
import { runEval, type RunOptions } from '../src/lib/runner.js';
import { FakeClient, gradeAll, isJudgeRequest, makeCase } from './helpers.js';

const request: CompletionRequest = {
  model: 'claude-sonnet-5-6',
  system: 'You are a support bot.',
  user: 'Do you work in Denver?',
  maxTokens: 4096,
};
const meta = {
  recordedAt: '2026-12-30T12:00:00.000Z',
  model: 'claude-sonnet-5-6',
  judgeModel: 'claude-opus-5-6',
  maxTokens: 4096,
};

describe('requestKey', () => {
  it('is stable for the same request', () => {
    expect(requestKey(request)).toBe(requestKey({ ...request }));
    expect(requestKey(request)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('changes when anything that is sent changes', () => {
    const variants: CompletionRequest[] = [
      { ...request, model: 'claude-haiku-5-5' },
      { ...request, system: 'You are a sales bot.' },
      { model: request.model, user: request.user, maxTokens: request.maxTokens },
      { ...request, user: 'Do you work in Boulder?' },
      { ...request, maxTokens: 1024 },
      { ...request, jsonSchema: JUDGE_SCHEMA },
    ];
    const keys = new Set([requestKey(request), ...variants.map(requestKey)]);
    expect(keys.size).toBe(variants.length + 1);
  });
});

describe('RecordingClient', () => {
  it('passes responses through and keeps one entry per call', async () => {
    const recorder = new RecordingClient(
      new FakeClient(() => ({ text: 'Yes.', usage: { inputTokens: 30, outputTokens: 4 } })),
    );
    const reply = await recorder.complete(request);
    await recorder.complete({ ...request, jsonSchema: JUDGE_SCHEMA });

    expect(reply.text).toBe('Yes.');
    expect(recorder.calls()).toEqual([
      {
        key: requestKey(request),
        request: {
          model: 'claude-sonnet-5-6',
          user: 'Do you work in Denver?',
          maxTokens: 4096,
          structured: false,
        },
        response: {
          text: 'Yes.',
          stopReason: 'end_turn',
          usage: { inputTokens: 30, outputTokens: 4 },
        },
      },
      expect.objectContaining({
        request: expect.objectContaining({ structured: true }) as unknown,
      }),
    ]);
  });

  it('sends an identical request once, even when both are in flight', async () => {
    const inner = new FakeClient(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return 'Yes.';
    });
    const recorder = new RecordingClient(inner);
    const [a, b] = await Promise.all([recorder.complete(request), recorder.complete(request)]);

    expect(a).toBe(b);
    expect(inner.requests).toHaveLength(1);
    expect(recorder.calls()).toHaveLength(1);
  });

  it('does not record a call that failed, and lets it be tried again', async () => {
    let attempt = 0;
    const recorder = new RecordingClient(
      new FakeClient(() => {
        attempt += 1;
        if (attempt === 1) throw new ModelCallError('API error 529 (overloaded_error): Overloaded');
        return 'Yes.';
      }),
    );
    await expect(recorder.complete(request)).rejects.toThrow('overloaded_error');
    expect(recorder.calls()).toHaveLength(0);
    expect((await recorder.complete(request)).text).toBe('Yes.');
    expect(recorder.calls()).toHaveLength(1);
  });
});

describe('ReplayClient', () => {
  const recording = buildRecording(meta, [
    {
      key: requestKey(request),
      request: { model: request.model, user: request.user, maxTokens: 4096, structured: false },
      response: {
        text: 'Yes.',
        stopReason: 'end_turn',
        usage: { inputTokens: 30, outputTokens: 4 },
      },
    },
  ]);

  it('returns the recorded response for a request it holds', async () => {
    expect(await new ReplayClient(recording).complete(request)).toEqual({
      text: 'Yes.',
      stopReason: 'end_turn',
      usage: { inputTokens: 30, outputTokens: 4 },
    });
  });

  it('fails the call for a request it does not hold', async () => {
    const call = new ReplayClient(recording).complete({ ...request, user: 'Something new?' });
    await expect(call).rejects.toBeInstanceOf(ModelCallError);
    await expect(call).rejects.toThrow('The recording has no response for this request.');
  });
});

describe('record, then replay', () => {
  const options: RunOptions = { ...meta, source: 'cases.csv', concurrency: 2 };
  const cases = [
    makeCase({ id: 'denver', input: 'Do you work in Denver?', must_include: ['Denver'] }),
    makeCase({
      id: 'tone',
      input: 'Your site is garbage.',
      rubric: [{ id: 'c1', text: 'Does the reply stay calm?' }],
    }),
    makeCase({ id: 'quote', input: 'How much for a kitchen?', must_include: ['site visit'] }),
  ];
  const live = () =>
    new FakeClient((request) => {
      if (isJudgeRequest(request)) return gradeAll(request, true);
      return request.user.includes('Denver') ? 'Yes, we serve Denver.' : 'It depends.';
    });

  it('gives the same results from the file as the live run did', async () => {
    const recorder = new RecordingClient(live());
    const recorded = await runEval(recorder, cases, options);
    const file = serializeRecording(buildRecording(meta, recorder.calls()));

    const replayed = await runEval(new ReplayClient(parseRecording(file, 'rec.json')), cases, {
      ...options,
      replayedFrom: meta.recordedAt,
    });

    expect(replayed.results).toEqual(recorded.results);
    expect(replayed.results.map((r) => r.status)).toEqual(['pass', 'pass', 'fail']);
    expect(replayed.usage).toEqual(recorded.usage);
    expect(replayed.replayedFrom).toBe('2026-12-30T12:00:00.000Z');
    expect(recorded.replayedFrom).toBeNull();
  });

  // A replay must not quietly pass a case it has no recorded answer for.
  it('reports a case that changed since the recording as an error', async () => {
    const recorder = new RecordingClient(live());
    await runEval(recorder, cases, options);
    const recording = buildRecording(meta, recorder.calls());

    const edited = [
      ...cases.slice(0, 2),
      makeCase({ id: 'quote', input: 'How much for a bathroom?', must_include: ['site visit'] }),
    ];
    const replayed = await runEval(new ReplayClient(recording), edited, options);

    expect(replayed.results.map((r) => r.status)).toEqual(['pass', 'pass', 'error']);
    expect(replayed.results[2]?.error).toEqual({
      stage: 'answer',
      message: expect.stringContaining('The recording has no response for this request.') as string,
    });
  });

  it('reports a changed system prompt as errors, not as the old results', async () => {
    const recorder = new RecordingClient(live());
    await runEval(recorder, cases, options);
    const replayed = await runEval(
      new ReplayClient(buildRecording(meta, recorder.calls())),
      cases,
      {
        ...options,
        systemPrompt: 'A prompt the recording never saw.',
      },
    );
    expect(replayed.counts).toEqual({ total: 3, passed: 0, failed: 0, errored: 3 });
  });
});

describe('parseRecording', () => {
  const valid = serializeRecording(buildRecording(meta, []));

  it('reads back what serializeRecording wrote', () => {
    expect(parseRecording(valid, 'rec.json')).toEqual({ evalcardRecording: 1, ...meta, calls: [] });
  });

  it('rejects text that is not JSON', () => {
    expect(() => parseRecording('not json', 'rec.json')).toThrow(ConfigError);
    expect(() => parseRecording('not json', 'rec.json')).toThrow(
      'The recording at rec.json is not valid JSON.',
    );
  });

  it('rejects JSON that is not a recording, naming the field', () => {
    expect(() => parseRecording('{"runs":[]}', 'runs.json')).toThrow(
      /The file at runs\.json is not an evalcard recording this version can read at evalcardRecording/,
    );
    const noCalls = JSON.stringify({ evalcardRecording: 1, ...meta });
    expect(() => parseRecording(noCalls, 'rec.json')).toThrow(/at calls/);
  });

  it('rejects a recording with no recording time', () => {
    const untimed = JSON.stringify({ ...JSON.parse(valid), recordedAt: '' });
    expect(() => parseRecording(untimed, 'rec.json')).toThrow(/at recordedAt/);
  });

  it('rejects a recording from a different format version', () => {
    const future = JSON.stringify({ ...JSON.parse(valid), evalcardRecording: 2 });
    expect(() => parseRecording(future, 'rec.json')).toThrow(/at evalcardRecording/);
  });
});
