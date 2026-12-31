// The one place evalcard talks to a model. Everything above this file depends
// on the ModelClient interface, so tests can supply their own and a recorded
// run can be replayed without the network.

import Anthropic from '@anthropic-ai/sdk';

import { ConfigError } from './errors.js';

export interface CompletionRequest {
  model: string;
  system?: string;
  user: string;
  /** Ceiling on output tokens. Thinking counts toward it. */
  maxTokens: number;
  /** When set, the reply must be JSON that follows this schema (structured outputs). */
  jsonSchema?: Record<string, unknown>;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface CompletionResponse {
  /** The reply text. With jsonSchema set, this is the JSON document as a string. */
  text: string;
  /** Why the model stopped, e.g. "end_turn" or "max_tokens". Callers must check it. */
  stopReason: string | null;
  usage: TokenUsage;
}

export interface ModelClient {
  complete(request: CompletionRequest): Promise<CompletionResponse>;
}

/** A model call that failed for a reason specific to that call. Recorded on the case. */
export class ModelCallError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ModelCallError';
  }
}

/** ModelClient backed by the Anthropic Messages API. */
export class AnthropicClient implements ModelClient {
  private readonly sdk: Anthropic;

  /**
   * With no argument the SDK finds credentials itself: ANTHROPIC_API_KEY,
   * ANTHROPIC_AUTH_TOKEN, or a profile created by `ant auth login`.
   */
  constructor(sdk: Anthropic = new Anthropic()) {
    this.sdk = sdk;
  }

  async complete(request: CompletionRequest): Promise<CompletionResponse> {
    let message: Anthropic.Message;
    try {
      // Streamed, then assembled by the SDK, so a large --max-tokens cannot run
      // into the HTTP timeout that applies to a single long response.
      //
      // `thinking` and `effort` are left at each model's default so that any
      // model id works here, including ones that reject those parameters.
      message = await this.sdk.messages
        .stream({
          model: request.model,
          max_tokens: request.maxTokens,
          ...(request.system ? { system: request.system } : {}),
          messages: [{ role: 'user', content: request.user }],
          ...(request.jsonSchema
            ? { output_config: { format: { type: 'json_schema', schema: request.jsonSchema } } }
            : {}),
        })
        .finalMessage();
    } catch (err) {
      throw translateError(err, request.model);
    }

    const textBlocks = message.content.filter((block) => block.type === 'text');
    // A structured reply is the last text block. A plain answer is all of them.
    const text = request.jsonSchema
      ? (textBlocks.at(-1)?.text ?? '')
      : textBlocks.map((block) => block.text).join('');

    return {
      text: text.trim(),
      stopReason: message.stop_reason,
      usage: {
        inputTokens: message.usage.input_tokens,
        outputTokens: message.usage.output_tokens,
      },
    };
  }
}

/**
 * Sort SDK errors into two kinds. A ConfigError means no call can succeed until
 * the setup is fixed (no credentials, rejected credentials, unknown model), so
 * the run should stop. A ModelCallError belongs to one call and is recorded on
 * its case. The SDK has already retried rate limits and server errors by the
 * time an error reaches here.
 */
function translateError(err: unknown, model: string): Error {
  if (err instanceof Anthropic.CredentialsError) {
    return new ConfigError(
      'No Anthropic credentials found. Set ANTHROPIC_API_KEY, or sign in with the ant CLI (ant auth login).',
    );
  }
  if (err instanceof Anthropic.AuthenticationError) {
    return new ConfigError(`The API rejected the credentials (401). ${detail(err)}`);
  }
  if (err instanceof Anthropic.NotFoundError) {
    return new ConfigError(`The API does not know the model "${model}" (404). ${detail(err)}`);
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return new ModelCallError(`Could not reach the API: ${err.message}`);
  }
  if (err instanceof Anthropic.APIError) {
    const status = typeof err.status === 'number' ? ` ${err.status}` : '';
    const type = err.type ? ` (${err.type})` : '';
    return new ModelCallError(`API error${status}${type}: ${detail(err)}`);
  }
  if (err instanceof Error) return new ModelCallError(err.message);
  return new ModelCallError(String(err));
}

function detail(err: { apiMessage: string | null; message: string }): string {
  return err.apiMessage ?? err.message;
}
