# Changelog

## 0.2.0

This release changes results that 0.1.0 reported, so a run can give a different verdict on the same cases.

### Changed

- A failed rubric criterion now fails its case. In 0.1.0 only the text checks counted, so a case could fail the judge and still pass.
- Any failed case blocks SHIP. The pass rate is compared unrounded.
- A case that could not be graded is reported as ERROR, separately from FAIL: an API error, an answer cut off at the token limit, a refusal, or a judge reply that could not be read. A run with any ERROR ends with NO VERDICT.
- Mistakes in the cases file stop the run and name the row: an unknown column, a case with no checks, an invalid regular expression, an unterminated quote, a duplicate id. In 0.1.0 an unknown column was ignored.
- `must_match` is one regular expression per cell. It is no longer split on `|`.
- Exit codes: 0 for SHIP, 1 for FIX FIRST or DON'T SHIP, 2 for NO VERDICT and for bad input or usage.
- The default models are `claude-sonnet-5-6` for the assistant and `claude-opus-5-6` for the judge.
- Requires Node 22.12 or later.

### Added

- `--judge-model`, `--max-tokens`, `--concurrency`, `--quiet`.
- `--record` and `--replay`, to save a run's model responses and grade from them later without the API.
- `--baseline`, to compare a run with the `results.json` of an earlier one.
- `--format json` and `--format junit`. Every run also writes `results.json`.
- Token totals and a cost estimate at list prices.
- A library entry point with type declarations: `import { runEval, decideVerdict } from 'evalcard'`.

### Removed

- `--mock` and the simulated judge. Use `--replay` with a recording instead.
- The `runs.json` history and `--runs`. Use `--baseline`.
- The confidence score. It was a fixed formula, not a measurement.
