// Thin wrapper over the Anthropic SDK, with a deterministic --mock mode so the
// whole harness (and its tests) run with ZERO setup and NO API key.

import Anthropic from '@anthropic-ai/sdk';

export interface ModelClient {
  /** Send a single prompt, return the text output. */
  complete(system: string | undefined, userText: string): Promise<string>;
  /** True if this client is a mock (used for report labeling). */
  readonly isMock: boolean;
}

/** Live client backed by the real Anthropic API. Key comes from env only. */
export class LiveClient implements ModelClient {
  readonly isMock = false;
  private client: Anthropic;
  private model: string;
  private maxTokens: number;

  constructor(model: string, maxTokens = 1024) {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      throw new Error(
        'ANTHROPIC_API_KEY is not set. Set it in your environment, or run with --mock to use fixtures.',
      );
    }
    this.client = new Anthropic({ apiKey });
    this.model = model;
    this.maxTokens = maxTokens;
  }

  async complete(system: string | undefined, userText: string): Promise<string> {
    const msg = await this.client.messages.create({
      model: this.model,
      max_tokens: this.maxTokens,
      system: system,
      messages: [{ role: 'user', content: userText }],
    });
    return msg.content
      .filter((b): b is Anthropic.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('')
      .trim();
  }
}

/**
 * Mock client. Returns canned responses keyed by an exact-input map when one is
 * supplied (used for the bundled sample so the demo is fully reproducible), and
 * otherwise a deterministic synthetic response derived from the input. This lets
 * unit tests and the sample run be byte-stable across machines.
 */
export class MockClient implements ModelClient {
  readonly isMock = true;
  private fixtures: Record<string, string>;

  constructor(fixtures: Record<string, string> = {}) {
    this.fixtures = fixtures;
  }

  complete(_system: string | undefined, userText: string): Promise<string> {
    const fixture = Object.hasOwn(this.fixtures, userText) ? this.fixtures[userText] : undefined;
    if (fixture !== undefined) return Promise.resolve(fixture);
    // Deterministic fallback: echo-style so deterministic checks have something
    // meaningful to grade in tests without hand-writing every fixture.
    return Promise.resolve(
      `MOCK RESPONSE. You said: "${userText}". This is a fixture response used because evalcard is running in --mock mode.`,
    );
  }
}
