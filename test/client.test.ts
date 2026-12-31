import Anthropic from '@anthropic-ai/sdk';
import { afterEach, describe, expect, it } from 'vitest';

import { AnthropicClient, ModelCallError } from '../src/lib/client.js';
import { ConfigError } from '../src/lib/errors.js';
import { JUDGE_SCHEMA } from '../src/lib/judge.js';
import { startStubApi, type StubApi, type StubReply, type StubRequest } from './stub-api.js';

// These tests run the real SDK against a local HTTP server, so they cover the
// request evalcard actually puts on the wire and how it reads the stream back.

let api: StubApi | undefined;
afterEach(async () => {
  await api?.close();
  api = undefined;
});

async function clientFor(respond: (request: StubRequest) => StubReply): Promise<AnthropicClient> {
  api = await startStubApi(respond);
  return new AnthropicClient(
    new Anthropic({ apiKey: 'test-key', baseURL: api.url, maxRetries: 0 }),
  );
}

describe('AnthropicClient', () => {
  it('sends a plain request and returns the text, stop reason and usage', async () => {
    const client = await clientFor(() => ({
      text: ' We serve Denver. ',
      inputTokens: 42,
      outputTokens: 7,
    }));
    const reply = await client.complete({
      model: 'claude-sonnet-5-6',
      system: 'You are a support bot.',
      user: 'Do you work in Denver?',
      maxTokens: 4096,
    });

    expect(reply).toEqual({
      text: 'We serve Denver.',
      stopReason: 'end_turn',
      usage: { inputTokens: 42, outputTokens: 7 },
    });
    expect(api?.requests).toHaveLength(1);
    expect(api?.requests[0]).toEqual({
      model: 'claude-sonnet-5-6',
      max_tokens: 4096,
      system: 'You are a support bot.',
      messages: [{ role: 'user', content: 'Do you work in Denver?' }],
      stream: true,
    });
  });

  it('leaves out the system prompt when there is none', async () => {
    const client = await clientFor(() => ({ text: 'ok' }));
    await client.complete({ model: 'm', user: 'hi', maxTokens: 100 });
    expect(api?.requests[0]).not.toHaveProperty('system');
  });

  it('asks for structured output when given a JSON schema', async () => {
    const client = await clientFor(() => ({ text: '{"criteria":[]}' }));
    const reply = await client.complete({
      model: 'claude-opus-5-6',
      user: 'grade this',
      maxTokens: 16000,
      jsonSchema: JUDGE_SCHEMA,
    });
    expect(reply.text).toBe('{"criteria":[]}');
    expect(api?.requests[0]?.output_config).toEqual({
      format: { type: 'json_schema', schema: JUDGE_SCHEMA },
    });
  });

  it('passes the stop reason through so callers can see a cut-off reply', async () => {
    const client = await clientFor(() => ({ text: 'We serve', stopReason: 'max_tokens' }));
    const reply = await client.complete({ model: 'm', user: 'hi', maxTokens: 5 });
    expect(reply.stopReason).toBe('max_tokens');
  });

  it('turns a request-level API error into a ModelCallError with status and type', async () => {
    const client = await clientFor(() => ({
      status: 400,
      type: 'invalid_request_error',
      message: 'prompt is too long',
    }));
    const call = client.complete({ model: 'm', user: 'hi', maxTokens: 100 });
    await expect(call).rejects.toBeInstanceOf(ModelCallError);
    await expect(call).rejects.toThrow('API error 400 (invalid_request_error): prompt is too long');
  });

  it('turns an overloaded response into a ModelCallError', async () => {
    const client = await clientFor(() => ({
      status: 529,
      type: 'overloaded_error',
      message: 'Overloaded',
    }));
    await expect(client.complete({ model: 'm', user: 'hi', maxTokens: 100 })).rejects.toThrow(
      'API error 529 (overloaded_error): Overloaded',
    );
  });

  it('treats rejected credentials as a setup problem, not a per-case error', async () => {
    const client = await clientFor(() => ({
      status: 401,
      type: 'authentication_error',
      message: 'invalid x-api-key',
    }));
    const call = client.complete({ model: 'm', user: 'hi', maxTokens: 100 });
    await expect(call).rejects.toBeInstanceOf(ConfigError);
    await expect(call).rejects.toThrow('The API rejected the credentials (401). invalid x-api-key');
  });

  it('treats an unknown model as a setup problem', async () => {
    const client = await clientFor(() => ({
      status: 404,
      type: 'not_found_error',
      message: 'model: claude-sonet-5-6',
    }));
    const call = client.complete({ model: 'claude-sonet-5-6', user: 'hi', maxTokens: 100 });
    await expect(call).rejects.toBeInstanceOf(ConfigError);
    await expect(call).rejects.toThrow('The API does not know the model "claude-sonet-5-6" (404).');
  });

  it('reports an unreachable API as a ModelCallError', async () => {
    const stub = await startStubApi(() => ({ text: 'unused' }));
    await stub.close();
    const client = new AnthropicClient(
      new Anthropic({ apiKey: 'test-key', baseURL: stub.url, maxRetries: 0 }),
    );
    const call = client.complete({ model: 'm', user: 'hi', maxTokens: 100 });
    await expect(call).rejects.toBeInstanceOf(ModelCallError);
    await expect(call).rejects.toThrow(/^Could not reach the API/);
  });
});
