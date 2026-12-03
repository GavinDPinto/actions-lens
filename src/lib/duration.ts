import type { Job, Run } from './parse';

/** ISO-8601 → epoch ms, or null for missing/invalid values. */
export function parseTime(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  // GitHub occasionally reports zero dates for never-started work.
  if (!Number.isFinite(t) || t <= 0) return null;
  return t;
}

/**
 * Elapsed time between two timestamps. If `end` is missing and `now` is given,
 * the work is treated as still running. Negative spans (clock skew, bad data) → null.
 */
export function durationMs(start: string | null | undefined, end: string | null | undefined, now?: number): number | null {
  const s = parseTime(start);
  if (s === null) return null;
  const e = parseTime(end) ?? (now ?? null);
  if (e === null) return null;
  const d = e - s;
  return d >= 0 ? d : null;
}

/** Compact human duration: "1h 2m", "3m 4s", "12s", "<1s", "—" for unknown. */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 1000) return '<1s';
  const totalSec = Math.round(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  if (m > 0) return s > 0 ? `${m}m ${s}s` : `${m}m`;
  return `${s}s`;
}

export function median(values: readonly number[]): number | null {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (v.length === 0) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 === 1 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/** Axis ticks at "nice" durations (5s, 10s, 30s, 1m, 2m, 5m, ...), at most `maxTicks` intervals. */
export function niceTicks(totalMs: number, maxTicks = 5): number[] {
  if (!Number.isFinite(totalMs) || totalMs <= 0) return [0];
  const steps = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400].map((s) => s * 1000);
  const step = steps.find((s) => totalMs / s <= maxTicks) ?? Math.ceil(totalMs / maxTicks);
  const ticks: number[] = [];
  for (let t = 0; t <= totalMs + 1e-6; t += step) ticks.push(t);
  return ticks;
}

export interface Bar {
  id: string;
  kind: 'job' | 'step';
  label: string;
  jobId: number;
  stepNumber: number | null;
  status: string;
  conclusion: string | null;
  /** ms since the earliest job start; null when the item never started. */
  offsetMs: number | null;
  durationMs: number | null;
  /** 1 = slowest step in the run. Only set on step bars. */
  slowRank: number | null;
}

export interface Timeline {
  startMs: number | null;
  totalMs: number;
  jobs: { bar: Bar; steps: Bar[] }[];
  slowest: Bar[];
}

export interface TimelineOptions {
  now?: number;
  slowestCount?: number;
}

/**
 * Lays jobs and steps on a shared time axis that starts at the earliest job
 * start, and ranks the slowest steps across the whole run.
 */
export function buildTimeline(jobs: readonly Job[], opts: TimelineOptions = {}): Timeline {
  const { now, slowestCount = 3 } = opts;
  const starts = jobs.map((j) => parseTime(j.startedAt)).filter((t): t is number => t !== null);
  const startMs = starts.length ? Math.min(...starts) : null;

  const offset = (iso: string | null): number | null => {
    const t = parseTime(iso);
    return t === null || startMs === null ? null : Math.max(0, t - startMs);
  };

  const ordered = [...jobs].sort((a, b) => {
    const ta = parseTime(a.startedAt) ?? Number.MAX_SAFE_INTEGER;
    const tb = parseTime(b.startedAt) ?? Number.MAX_SAFE_INTEGER;
    return ta - tb || a.id - b.id;
  });

  let endOffset = 0;
  const out: Timeline['jobs'] = ordered.map((job) => {
    const running = job.status !== 'completed' ? now : undefined;
    const jobBar: Bar = {
      id: `job-${job.id}`,
      kind: 'job',
      label: job.name,
      jobId: job.id,
      stepNumber: null,
      status: job.status,
      conclusion: job.conclusion,
      offsetMs: offset(job.startedAt),
      durationMs: durationMs(job.startedAt, job.completedAt, running),
      slowRank: null,
    };
    const steps: Bar[] = job.steps.map((step) => ({
      id: `job-${job.id}-step-${step.number}`,
      kind: 'step',
      label: step.name,
      jobId: job.id,
      stepNumber: step.number,
      status: step.status,
      conclusion: step.conclusion,
      offsetMs: offset(step.startedAt),
      durationMs: durationMs(step.startedAt, step.completedAt, step.status === 'in_progress' ? now : undefined),
      slowRank: null,
    }));
    for (const b of [jobBar, ...steps]) {
      if (b.offsetMs !== null && b.durationMs !== null) endOffset = Math.max(endOffset, b.offsetMs + b.durationMs);
    }
    return { bar: jobBar, steps };
  });

  const allSteps = out.flatMap((j) => j.steps).filter((s) => s.durationMs !== null && s.durationMs >= 1000);
  const slowest = allSteps.length >= 2
    ? [...allSteps].sort((a, b) => (b.durationMs ?? 0) - (a.durationMs ?? 0)).slice(0, Math.max(0, slowestCount))
    : [];
  slowest.forEach((bar, i) => (bar.slowRank = i + 1));

  return { startMs, totalMs: endOffset, jobs: out, slowest };
}

/** Wall-clock duration of a completed run (start of this attempt → last update). */
export function runDurationMs(run: Run): number | null {
  if (run.status !== 'completed') return null;
  return durationMs(run.runStartedAt ?? run.createdAt, run.updatedAt);
}

/** Conclusions that say something about the code; cancelled/skipped/neutral runs are excluded from rates. */
const PASS = new Set(['success']);
const FAIL = new Set(['failure', 'timed_out', 'startup_failure']);

export function isCountedConclusion(c: string | null): boolean {
  return c !== null && (PASS.has(c) || FAIL.has(c));
}
export function isFailure(c: string | null): boolean {
  return c !== null && FAIL.has(c);
}

export function successRate(conclusions: readonly (string | null)[]): number | null {
  const counted = conclusions.filter(isCountedConclusion);
  if (counted.length === 0) return null;
  return counted.filter((c) => c !== null && PASS.has(c)).length / counted.length;
}

export type TrendDirection = 'up' | 'down' | 'flat' | 'unknown';
export interface Trend {
  direction: TrendDirection;
  /** Duration: relative change in percent. Success: change in percentage points. */
  change: number | null;
}

/**
 * Compares the newer half of a chronological series against the older half.
 * Durations compare medians (relative %), so one outlier run does not swing it.
 */
export function durationTrend(chronological: readonly number[], thresholdPct = 10): Trend {
  if (chronological.length < 4) return { direction: 'unknown', change: null };
  const half = Math.floor(chronological.length / 2);
  const older = median(chronological.slice(0, half));
  const newer = median(chronological.slice(chronological.length - half));
  if (older === null || newer === null || older === 0) return { direction: 'unknown', change: null };
  const change = ((newer - older) / older) * 100;
  return { direction: Math.abs(change) < thresholdPct ? 'flat' : change > 0 ? 'up' : 'down', change };
}

export function successTrend(chronological: readonly (string | null)[], thresholdPts = 10): Trend {
  const counted = chronological.filter(isCountedConclusion);
  if (counted.length < 4) return { direction: 'unknown', change: null };
  const half = Math.floor(counted.length / 2);
  const older = successRate(counted.slice(0, half));
  const newer = successRate(counted.slice(counted.length - half));
  if (older === null || newer === null) return { direction: 'unknown', change: null };
  const change = (newer - older) * 100;
  return { direction: Math.abs(change) < thresholdPts ? 'flat' : change > 0 ? 'up' : 'down', change };
}

export interface RunPoint {
  id: number;
  runNumber: number;
  conclusion: string | null;
  status: string;
  durationMs: number | null;
  htmlUrl: string;
  createdAt: string | null;
  headBranch: string | null;
}

export interface WorkflowSummary {
  total: number;
  completed: number;
  successes: number;
  failures: number;
  successRate: number | null;
  medianMs: number | null;
  durationTrend: Trend;
  successTrend: Trend;
  /** Oldest → newest. */
  points: RunPoint[];
}

/** Summary of a list of runs as returned by the API (newest first). */
export function summarizeRuns(runs: readonly Run[]): WorkflowSummary {
  const chronological = [...runs].sort(
    (a, b) => (parseTime(a.createdAt) ?? 0) - (parseTime(b.createdAt) ?? 0) || a.runNumber - b.runNumber,
  );
  const points: RunPoint[] = chronological.map((r) => ({
    id: r.id,
    runNumber: r.runNumber,
    conclusion: r.conclusion,
    status: r.status,
    durationMs: runDurationMs(r),
    htmlUrl: r.htmlUrl,
    createdAt: r.createdAt,
    headBranch: r.headBranch,
  }));
  const completed = points.filter((p) => p.status === 'completed');
  const conclusions = completed.map((p) => p.conclusion);
  // Durations of cancelled runs are meaningless; only use runs that finished on their own.
  const durations = completed
    .filter((p) => isCountedConclusion(p.conclusion) && p.durationMs !== null)
    .map((p) => p.durationMs as number);
  return {
    total: points.length,
    completed: completed.length,
    successes: conclusions.filter((c) => c === 'success').length,
    failures: conclusions.filter(isFailure).length,
    successRate: successRate(conclusions),
    medianMs: median(durations),
    durationTrend: durationTrend(durations),
    successTrend: successTrend(conclusions),
    points,
  };
}

/** "just now", "5 min ago", "3 h ago", "2 days ago". */
export function timeAgo(iso: string | null | undefined, now: number = Date.now()): string {
  const t = parseTime(iso);
  if (t === null) return '';
  const sec = Math.max(0, Math.round((now - t) / 1000));
  if (sec < 60) return 'just now';
  const min = Math.round(sec / 60);
  if (min < 60) return `${min} min ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr} h ago`;
  const days = Math.round(hr / 24);
  return days === 1 ? '1 day ago' : `${days} days ago`;
}
