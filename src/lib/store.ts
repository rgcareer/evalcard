// Persist runs to a local runs.json so we can show a regression delta vs the
// previous run.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { RunResult, StoredRun } from './types.js';

export interface RegressionDelta {
  previous: StoredRun | null;
  passRateDelta: number | null;
  /** Cases that passed last run but fail now. */
  newlyFailing: string[];
  /** Cases that failed last run but pass now. */
  newlyPassing: string[];
}

function toStored(run: RunResult): StoredRun {
  const casePass: Record<string, boolean> = {};
  for (const r of run.results) casePass[r.case.id] = r.status === 'pass';
  return {
    timestamp: run.timestamp,
    model: run.model,
    source: run.source,
    passRate: run.passRate,
    passedCount: run.counts.passed,
    totalCount: run.counts.total,
    casePass,
  };
}

function readRuns(path: string): StoredRun[] {
  if (!existsSync(path)) return [];
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
    return Array.isArray(parsed) ? (parsed as StoredRun[]) : [];
  } catch {
    return [];
  }
}

/**
 * Find the most recent prior run for the SAME source file, and compute the
 * delta against the current run. Prior runs from other sources are ignored so
 * the regression comparison is apples-to-apples.
 */
export function computeRegression(path: string, current: RunResult): RegressionDelta {
  const runs = readRuns(path);
  const previous = [...runs].reverse().find((r) => r.source === current.source) ?? null;

  if (!previous) {
    return {
      previous: null,
      passRateDelta: null,
      newlyFailing: [],
      newlyPassing: [],
    };
  }

  const currentPass: Record<string, boolean> = {};
  for (const r of current.results) currentPass[r.case.id] = r.status === 'pass';

  const newlyFailing: string[] = [];
  const newlyPassing: string[] = [];
  for (const id of Object.keys(currentPass)) {
    const was = previous.casePass[id];
    const now = currentPass[id];
    if (was === true && now === false) newlyFailing.push(id);
    if (was === false && now === true) newlyPassing.push(id);
  }

  return {
    previous,
    passRateDelta: current.passRate - previous.passRate,
    newlyFailing,
    newlyPassing,
  };
}

/** Append the current run to runs.json (keeping history). */
export function appendRun(path: string, run: RunResult): void {
  const runs = readRuns(path);
  runs.push(toStored(run));
  writeFileSync(path, JSON.stringify(runs, null, 2) + '\n', 'utf8');
}
