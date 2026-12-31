// A local stand-in for the Anthropic Messages API, so the real SDK and the
// real client code can be exercised without a key or the network. It speaks
// just enough of the streaming protocol for one text reply.

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/** The request body fields the tests look at. */
export interface StubRequest {
  model: string;
  max_tokens: number;
  stream?: boolean;
  system?: string;
  messages: { role: string; content: string }[];
  output_config?: { format?: { type: string; schema: unknown } };
}

export type StubReply =
  | { text: string; stopReason?: string; inputTokens?: number; outputTokens?: number }
  | { status: number; type: string; message: string };

export interface StubApi {
  /** Pass as the SDK's baseURL, or as ANTHROPIC_BASE_URL to a child process. */
  url: string;
  requests: StubRequest[];
  close(): Promise<void>;
}

function sse(event: string, data: Record<string, unknown>): string {
  return `event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`;
}

function streamBody(model: string, reply: Extract<StubReply, { text: string }>): string {
  const usage = { input_tokens: reply.inputTokens ?? 100, output_tokens: 1 };
  return [
    sse('message_start', {
      message: {
        id: 'msg_stub',
        type: 'message',
        role: 'assistant',
        model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage,
      },
    }),
    // A thinking block first, as current models send, so the client has to pick out the text.
    sse('content_block_start', {
      index: 0,
      content_block: { type: 'thinking', thinking: '', signature: '' },
    }),
    sse('content_block_delta', { index: 0, delta: { type: 'signature_delta', signature: 'sig' } }),
    sse('content_block_stop', { index: 0 }),
    sse('content_block_start', { index: 1, content_block: { type: 'text', text: '' } }),
    sse('content_block_delta', { index: 1, delta: { type: 'text_delta', text: reply.text } }),
    sse('content_block_stop', { index: 1 }),
    sse('message_delta', {
      delta: { stop_reason: reply.stopReason ?? 'end_turn', stop_sequence: null },
      usage: { output_tokens: reply.outputTokens ?? 20 },
    }),
    sse('message_stop', {}),
  ].join('');
}

export async function startStubApi(respond: (request: StubRequest) => StubReply): Promise<StubApi> {
  const requests: StubRequest[] = [];
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      if (req.method !== 'POST' || req.url !== '/v1/messages') {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            type: 'error',
            error: { type: 'not_found_error', message: `no route for ${req.method} ${req.url}` },
          }),
        );
        return;
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as StubRequest;
      requests.push(body);
      const reply = respond(body);
      if ('status' in reply) {
        res.writeHead(reply.status, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({ type: 'error', error: { type: reply.type, message: reply.message } }),
        );
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(streamBody(body.model, reply));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
