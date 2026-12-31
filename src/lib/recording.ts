// Record a run's model calls to a file, and replay them later without the
// network. Both sides are ModelClients, so a replayed run goes through the
// same grading and judge-reply checks as a live one. Only the HTTP call is
// swapped out.

import { createHash } from 'node:crypto';
import { z } from 'zod';

import { ModelCallError } from './client.js';
import type { CompletionRequest, CompletionResponse, ModelClient } from './client.js';
import { ConfigError } from './errors.js';

export const RECORDING_VERSION = 1;

const RecordedCallSchema = z.strictObject({
  /** SHA-256 of the whole request. See requestKey. */
  key: z.string().regex(/^[0-9a-f]{64}$/),
  /** The readable part of the request, kept so a person can review the file. */
  request: z.strictObject({
    model: z.string(),
    user: z.string(),
    maxTokens: z.number().int().positive(),
    /** True for a judge call, which asks for schema-constrained JSON. */
    structured: z.boolean(),
  }),
  response: z.strictObject({
    text: z.string(),
    stopReason: z.string().nullable(),
    usage: z.strictObject({
      inputTokens: z.number().int().nonnegative(),
      outputTokens: z.number().int().nonnegative(),
    }),
  }),
});

const RecordingSchema = z.strictObject({
  evalcardRecording: z.literal(RECORDING_VERSION),
  /** ISO timestamp of the recorded run. */
  recordedAt: z.string().min(1),
  /** Model id of the assistant under test. */
  model: z.string(),
  judgeModel: z.string(),
  /** Output token limit the assistant under test ran with. */
  maxTokens: z.number().int().positive(),
  calls: z.array(RecordedCallSchema),
});

export type RecordedCall = z.infer<typeof RecordedCallSchema>;
export type Recording = z.infer<typeof RecordingSchema>;

/**
 * Identify a request by everything that is sent: model, system prompt, user
 * message, token limit and output schema. If any of them changes, the key
 * changes and the old recording no longer answers the request.
 */
export function requestKey(request: CompletionRequest): string {
  const parts = [
    request.model,
    request.system ?? null,
    request.user,
    request.maxTokens,
    request.jsonSchema ?? null,
  ];
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

/**
 * Wraps another client and keeps every response it returns. An identical
 * request is sent once and its response reused, so the file holds one response
 * per request and a replay returns exactly what the recorded run saw. Calls
 * that fail are not recorded.
 */
export class RecordingClient implements ModelClient {
  private readonly pending = new Map<string, Promise<CompletionResponse>>();
  private readonly recorded: RecordedCall[] = [];

  constructor(private readonly inner: ModelClient) {}

  complete(request: CompletionRequest): Promise<CompletionResponse> {
    const key = requestKey(request);
    const existing = this.pending.get(key);
    if (existing) return existing;

    const call = this.inner.complete(request).then(
      (response) => {
        this.recorded.push({
          key,
          request: {
            model: request.model,
            user: request.user,
            maxTokens: request.maxTokens,
            structured: request.jsonSchema !== undefined,
          },
          response,
        });
        return response;
      },
      (err: unknown) => {
        this.pending.delete(key);
        throw err;
      },
    );
    this.pending.set(key, call);
    return call;
  }

  /** The calls recorded so far, in the order their responses arrived. */
  calls(): RecordedCall[] {
    return [...this.recorded];
  }
}

/** Answers requests from a recording. A request the recording does not hold fails that call. */
export class ReplayClient implements ModelClient {
  private readonly byKey: Map<string, CompletionResponse>;

  constructor(recording: Recording) {
    this.byKey = new Map(recording.calls.map((call) => [call.key, call.response]));
  }

  complete(request: CompletionRequest): Promise<CompletionResponse> {
    const response = this.byKey.get(requestKey(request));
    if (!response) {
      const which = request.jsonSchema ? 'judge request' : 'request';
      return Promise.reject(
        new ModelCallError(
          `The recording has no response for this ${which}. The case, the system prompt or the ` +
            'answer being judged differs from the recorded run. Record again with --record.',
        ),
      );
    }
    return Promise.resolve(response);
  }
}

export function buildRecording(
  meta: { recordedAt: string; model: string; judgeModel: string; maxTokens: number },
  calls: RecordedCall[],
): Recording {
  return { evalcardRecording: RECORDING_VERSION, ...meta, calls };
}

export function serializeRecording(recording: Recording): string {
  return `${JSON.stringify(recording, null, 2)}\n`;
}

/** Parse and validate a recording file's text. `path` is used in error messages. */
export function parseRecording(text: string, path: string): Recording {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ConfigError(`The recording at ${path} is not valid JSON.`);
  }
  const parsed = RecordingSchema.safeParse(data);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue && issue.path.length > 0 ? ` at ${issue.path.join('.')}` : '';
    throw new ConfigError(
      `The file at ${path} is not an evalcard recording this version can read` +
        `${where}: ${issue?.message ?? 'unexpected shape'}.`,
    );
  }
  return parsed.data;
}
