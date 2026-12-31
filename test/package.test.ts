// Checks the package as an installer sees it: the entry points named in
// package.json exist in the build, and `import 'evalcard'` resolves through
// the exports map to a working library.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import * as source from '../src/index.js';

const root = resolve(import.meta.dirname, '..');
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
  main: string;
  types: string;
  bin: Record<string, string>;
  exports: Record<string, { types: string; default: string } | string>;
};

describe('the built package', () => {
  it('has every entry point that package.json names', () => {
    const entry = pkg.exports['.'] as { types: string; default: string };
    for (const file of [pkg.main, pkg.types, pkg.bin.evalcard, entry.types, entry.default]) {
      expect(file && existsSync(resolve(root, file)), file).toBe(true);
    }
    expect(
      readFileSync(resolve(root, 'dist/cli.js'), 'utf8').startsWith('#!/usr/bin/env node'),
    ).toBe(true);
  });

  it('can be imported by name and used with a caller-supplied client', () => {
    // Node resolves a package's own name through its exports map, so this
    // import takes the same path a dependent project's import would.
    const script = `
      import { parseCases, runEval, decideVerdict, exitCodeFor } from 'evalcard';
      const cases = parseCases('id,input,must_include\\ngreeting,Hi,hello\\n', 'csv');
      const client = {
        complete: async () => ({
          text: 'Hello there.',
          stopReason: 'end_turn',
          usage: { inputTokens: 5, outputTokens: 3 },
        }),
      };
      const run = await runEval(client, cases, { model: 'm', judgeModel: 'j', source: 'inline' });
      const { verdict } = decideVerdict(run.counts);
      console.log(JSON.stringify({ verdict, exit: exitCodeFor(verdict), status: run.results[0].status }));
    `;
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: root,
      encoding: 'utf8',
    });
    expect(JSON.parse(out)).toEqual({ verdict: 'ship', exit: 0, status: 'pass' });
  });

  it('exports the same names from the build as from the source', () => {
    const script = `import * as built from 'evalcard'; console.log(JSON.stringify(Object.keys(built).sort()));`;
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: root,
      encoding: 'utf8',
    });
    expect(JSON.parse(out)).toEqual(Object.keys(source).sort());
  });
});
