// The rules every case must meet before it is run. parseCases applies them to
// a cases file. runEval applies them again, so cases built in code by a
// library caller get the same checks as cases read from a file.

import type { EvalCase } from './types.js';

/** One message per problem, in case order. Empty when the cases are sound. */
export function validateCases(cases: readonly EvalCase[]): string[] {
  const problems: string[] = [];
  const firstSeen = new Map<string, string>();

  for (const testCase of cases) {
    const where = `${testCase.location} (id "${testCase.id}")`;

    if (!testCase.input.trim()) {
      problems.push(`${where}: input is empty. Every case needs an input.`);
    }

    // An empty phrase is contained in every reply, so it would check nothing.
    for (const column of ['must_include', 'must_not_include', 'must_match'] as const) {
      if (testCase[column].some((entry) => !entry.trim())) {
        problems.push(`${where}: ${column} has an empty entry.`);
      }
    }

    for (const pattern of testCase.must_match) {
      try {
        new RegExp(pattern, 'i');
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        problems.push(`${where}: must_match is not a valid regular expression. ${reason}`);
      }
    }

    // The judge's grades are matched to criteria by id.
    const criterionIds = new Set<string>();
    for (const criterion of testCase.rubric) {
      if (!criterion.id.trim() || !criterion.text.trim()) {
        problems.push(`${where}: every rubric criterion needs an id and a question.`);
      } else if (criterionIds.has(criterion.id)) {
        problems.push(`${where}: rubric criterion id "${criterion.id}" is used twice.`);
      }
      criterionIds.add(criterion.id);
    }

    const checkCount =
      testCase.must_include.length +
      testCase.must_not_include.length +
      testCase.must_match.length +
      testCase.rubric.length;
    if (checkCount === 0) {
      problems.push(
        `${where}: no checks. A case with nothing to check would always pass. ` +
          'Fill in must_include, must_not_include, must_match or rubric.',
      );
    }

    const previous = firstSeen.get(testCase.id);
    if (previous) {
      problems.push(
        `${testCase.location}: id "${testCase.id}" is already used by ${previous}. Ids must be unique.`,
      );
    } else {
      firstSeen.set(testCase.id, testCase.location);
    }
  }
  return problems;
}
