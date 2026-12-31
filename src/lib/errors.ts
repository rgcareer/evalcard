/**
 * Something is wrong with what evalcard was given: the cases file, a flag, a
 * recording or a baseline. The run cannot produce a verdict, so the CLI prints
 * the problems and exits with code 2.
 */
export class ConfigError extends Error {
  readonly problems: readonly string[];

  constructor(problems: string | readonly string[]) {
    const list = typeof problems === 'string' ? [problems] : [...problems];
    super(list.join('\n'));
    this.name = 'ConfigError';
    this.problems = list;
  }
}
