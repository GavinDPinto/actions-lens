import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  buildTimeline,
  durationMs,
  durationTrend,
  formatDuration,
  median,
  niceTicks,
  parseTime,
  runDurationMs,
  successRate,
  successTrend,
  summarizeRuns,
  timeAgo,
} from '../src/lib/duration';
import { parseJobs, parseRuns, type Job } from '../src/lib/parse';

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const { jobs } = parseJobs(fixture('jobs.json'));
const { runs } = parseRuns(fixture('workflow-runs.json'));

describe('parseTime / durationMs', () => {
  it('parses ISO timestamps and rejects junk and zero dates', () => {
    expect(parseTime('2026-10-01T12:00:00Z')).toBe(Date.UTC(2026, 9, 1, 12));
    expect(parseTime(null)).toBeNull();
    expect(parseTime('')).toBeNull();
    expect(parseTime('not a date')).toBeNull();
    expect(parseTime('1970-01-01T00:00:00Z')).toBeNull();
  });

  it('computes elapsed time', () => {
    expect(durationMs('2026-10-01T12:00:00Z', '2026-10-01T12:01:05Z')).toBe(65_000);
    expect(durationMs('2026-10-01T12:00:00Z', '2026-10-01T12:00:00Z')).toBe(0);
  });

  it('uses `now` for unfinished work, and null without it', () => {
    const now = Date.UTC(2026, 9, 1, 12, 0, 30);
    expect(durationMs('2026-10-01T12:00:00Z', null, now)).toBe(30_000);
    expect(durationMs('2026-10-01T12:00:00Z', null)).toBeNull();
  });

  it('returns null for missing starts and negative spans', () => {
    expect(durationMs(null, '2026-10-01T12:00:00Z')).toBeNull();
    expect(durationMs('2026-10-01T12:00:10Z', '2026-10-01T12:00:00Z')).toBeNull();
  });
});

describe('formatDuration', () => {
  it.each([
    [null, '—'],
    [-5, '—'],
    [NaN, '—'],
    [0, '<1s'],
    [999, '<1s'],
    [1000, '1s'],
    [1499, '1s'],
    [59_400, '59s'],
    [59_600, '1m'],
    [60_000, '1m'],
    [65_000, '1m 5s'],
    [3_600_000, '1h'],
    [3_725_000, '1h 2m'],
  ])('%s ms → %s', (ms, text) => {
    expect(formatDuration(ms as number | null)).toBe(text);
  });
});

describe('median', () => {
  it('handles odd, even, unsorted and empty inputs', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([7])).toBe(7);
    expect(median([])).toBeNull();
    expect(median([NaN, 5])).toBe(5);
  });

  it('does not mutate its input', () => {
    const input = [3, 1, 2];
    median(input);
    expect(input).toEqual([3, 1, 2]);
  });
});

describe('niceTicks', () => {
  it('chooses round intervals', () => {
    expect(niceTicks(186_000)).toEqual([0, 60_000, 120_000, 180_000]);
    expect(niceTicks(45_000)).toEqual([0, 10_000, 20_000, 30_000, 40_000]);
    expect(niceTicks(7_200_000)).toEqual([0, 1_800_000, 3_600_000, 5_400_000, 7_200_000]);
  });
  it('never returns more than maxTicks intervals', () => {
    for (const total of [1_000, 9_999, 61_000, 1_000_000, 5e7]) expect(niceTicks(total).length).toBeLessThanOrEqual(6);
  });
  it('handles zero', () => {
    expect(niceTicks(0)).toEqual([0]);
  });
});

describe('buildTimeline', () => {
  const tl = buildTimeline(jobs);

  it('starts at the earliest job and ends at the latest finish', () => {
    expect(tl.startMs).toBe(Date.UTC(2026, 9, 1, 12, 0, 5));
    expect(tl.totalMs).toBe(186_000); // 12:00:05 → 12:03:11
  });

  it('orders jobs by start time and offsets them from the run start', () => {
    expect(tl.jobs.map((j) => j.bar.label)).toEqual(['build', 'lint', 'test (ubuntu-latest, 20)', 'deploy']);
    const test = tl.jobs[2];
    expect(test.bar).toMatchObject({ offsetMs: 1000, durationMs: 180_000, conclusion: 'failure' });
    expect(test.steps.find((s) => s.stepNumber === 5)).toMatchObject({ offsetMs: 95_000, durationMs: 85_000 });
  });

  it('ranks the slowest steps across all jobs', () => {
    expect(tl.slowest.map((s) => [s.label, s.durationMs, s.slowRank])).toEqual([
      ['Run tests', 85_000, 1],
      ['Run npm ci', 82_000, 2],
      ['Run npm ci', 70_000, 3],
    ]);
    expect(tl.slowest[1].jobId).toBe(1002);
    expect(tl.slowest[2].jobId).toBe(1001);
  });

  it('respects slowestCount, including 0', () => {
    expect(buildTimeline(jobs, { slowestCount: 1 }).slowest).toHaveLength(1);
    expect(buildTimeline(jobs, { slowestCount: 0 }).slowest).toHaveLength(0);
  });

  it('keeps zero-length skipped work but never ranks it', () => {
    const deploy = tl.jobs[3];
    expect(deploy.bar.durationMs).toBe(0);
    const skippedStep = tl.jobs[2].steps.find((s) => s.conclusion === 'skipped')!;
    expect(skippedStep.durationMs).toBe(0);
    expect(skippedStep.slowRank).toBeNull();
  });

  it('extends running jobs to `now`', () => {
    const running: Job = {
      ...jobs[0],
      id: 1,
      status: 'in_progress',
      conclusion: null,
      startedAt: '2026-10-01T12:00:00Z',
      completedAt: null,
      steps: [{ name: 'Long step', number: 1, status: 'in_progress', conclusion: null, startedAt: '2026-10-01T12:00:00Z', completedAt: null }],
    };
    const now = Date.UTC(2026, 9, 1, 12, 5, 0);
    const t = buildTimeline([running], { now });
    expect(t.totalMs).toBe(300_000);
    expect(t.jobs[0].steps[0].durationMs).toBe(300_000);
  });

  it('copes with no jobs and with jobs that never started', () => {
    expect(buildTimeline([])).toMatchObject({ startMs: null, totalMs: 0, jobs: [], slowest: [] });
    const queued: Job = { ...jobs[0], status: 'queued', conclusion: null, startedAt: null, completedAt: null, steps: [] };
    const t = buildTimeline([queued]);
    expect(t.jobs[0].bar).toMatchObject({ offsetMs: null, durationMs: null });
  });
});

describe('run statistics', () => {
  it('measures completed runs from run_started_at to updated_at', () => {
    const newest = runs[0]; // still running
    expect(runDurationMs(newest)).toBeNull();
    expect(runDurationMs(runs[1])).toBe(255_000);
  });

  it('successRate ignores cancelled/skipped/unfinished runs', () => {
    expect(successRate(['success', 'failure', 'cancelled', null, 'skipped'])).toBe(0.5);
    expect(successRate(['cancelled'])).toBeNull();
    expect(successRate(['success', 'timed_out', 'startup_failure', 'success'])).toBe(0.5);
  });

  it('durationTrend compares medians of the newer and older halves', () => {
    expect(durationTrend([100, 100, 100, 150, 150, 150])).toEqual({ direction: 'up', change: 50 });
    expect(durationTrend([200, 200, 100, 100])).toEqual({ direction: 'down', change: -50 });
    expect(durationTrend([100, 105, 104, 101]).direction).toBe('flat');
    expect(durationTrend([100, 200, 300])).toEqual({ direction: 'unknown', change: null });
  });

  it('successTrend reports percentage points', () => {
    const t = successTrend(['success', 'success', 'failure', 'failure']);
    expect(t.direction).toBe('down');
    expect(t.change).toBeCloseTo(-100);
    expect(successTrend(['success', 'failure', 'success', 'failure']).direction).toBe('flat');
  });

  it('summarizes the 20-run fixture', () => {
    const s = summarizeRuns(runs);
    expect(s).toMatchObject({ total: 20, completed: 19, successes: 14, failures: 4 });
    expect(s.successRate).toBeCloseTo(14 / 18);
    expect(s.medianMs).toBe(182_500);
    expect(s.durationTrend.direction).toBe('up');
    expect(s.durationTrend.change).toBeCloseTo(33.33, 1);
    expect(s.successTrend.direction).toBe('down');
    expect(s.successTrend.change).toBeCloseTo(-22.22, 1);
  });

  it('orders points oldest → newest', () => {
    const s = summarizeRuns(runs);
    expect(s.points.map((p) => p.runNumber)).toEqual(Array.from({ length: 20 }, (_, i) => 101 + i));
    expect(s.points.at(-1)).toMatchObject({ status: 'in_progress', durationMs: null });
  });

  it('handles an empty list', () => {
    expect(summarizeRuns([])).toMatchObject({ total: 0, successRate: null, medianMs: null, durationTrend: { direction: 'unknown' } });
  });
});

describe('timeAgo', () => {
  const now = Date.UTC(2026, 9, 10, 12);
  it.each([
    ['2026-10-10T11:59:30Z', 'just now'],
    ['2026-10-10T11:55:00Z', '5 min ago'],
    ['2026-10-10T09:00:00Z', '3 h ago'],
    ['2026-10-09T12:00:00Z', '1 day ago'],
    ['2026-10-01T12:00:00Z', '9 days ago'],
  ])('%s → %s', (iso, text) => {
    expect(timeAgo(iso, now)).toBe(text);
  });
  it('is empty for missing dates', () => {
    expect(timeAgo(null, now)).toBe('');
  });
});
