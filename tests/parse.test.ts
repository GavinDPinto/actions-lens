import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ParseError,
  parseJob,
  parseJobs,
  parseRateLimitHeaders,
  parseRun,
  parseRuns,
  parseRunStrict,
  parseWorkflows,
  workflowFileName,
} from '../src/lib/parse';

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));

describe('parseRunStrict', () => {
  it('maps the fields the extension uses', () => {
    expect(parseRunStrict(fixture('run.json'))).toEqual({
      id: 9876543210,
      name: 'CI',
      displayTitle: 'Fix flaky math test',
      runNumber: 482,
      runAttempt: 1,
      status: 'completed',
      conclusion: 'failure',
      event: 'push',
      headBranch: 'main',
      headSha: '8f3c2a1d9e7b6c5a4f3e2d1c0b9a8f7e6d5c4b3a',
      path: '.github/workflows/ci.yml',
      htmlUrl: 'https://github.com/octo-org/demo-app/actions/runs/9876543210',
      createdAt: '2026-10-01T12:00:00Z',
      runStartedAt: '2026-10-01T12:00:00Z',
      updatedAt: '2026-10-01T12:03:14Z',
      workflowId: 555,
    });
  });

  it('throws on bodies that are not a run', () => {
    expect(() => parseRunStrict({ message: 'Not Found' })).toThrow(ParseError);
    expect(() => parseRunStrict(null)).toThrow(ParseError);
    expect(() => parseRunStrict([])).toThrow(ParseError);
  });

  it('fills safe defaults for missing optional fields', () => {
    expect(parseRun({ id: 1 })).toMatchObject({ name: 'Workflow', conclusion: null, headBranch: null, runAttempt: 1, workflowId: null });
  });
});

describe('parseJobs', () => {
  it('parses jobs and their steps', () => {
    const { totalCount, jobs } = parseJobs(fixture('jobs.json'));
    expect(totalCount).toBe(4);
    expect(jobs.map((j) => j.id)).toEqual([1002, 1001, 1004, 1003]);
    const test = jobs[0];
    expect(test).toMatchObject({
      name: 'test (ubuntu-latest, 20)',
      runId: 9876543210,
      runAttempt: 1,
      status: 'completed',
      conclusion: 'failure',
      htmlUrl: 'https://github.com/octo-org/demo-app/actions/runs/9876543210/job/1002',
    });
    expect(test.steps).toHaveLength(8);
    expect(test.steps[4]).toEqual({
      name: 'Run tests',
      number: 5,
      status: 'completed',
      conclusion: 'failure',
      startedAt: '2026-10-01T12:01:40Z',
      completedAt: '2026-10-01T12:03:05Z',
    });
  });

  it('keeps jobs with no steps (skipped jobs)', () => {
    const deploy = parseJobs(fixture('jobs.json')).jobs.find((j) => j.name === 'deploy')!;
    expect(deploy).toMatchObject({ conclusion: 'skipped', steps: [] });
  });

  it('drops malformed jobs and steps instead of failing', () => {
    const { jobs, totalCount } = parseJobs({
      jobs: [
        null,
        { name: 'no id' },
        { id: 5, name: 'ok', steps: [{ name: 'no number' }, { number: 2, name: 'b' }, { number: 1, name: 'a', conclusion: '' }] },
      ],
    });
    expect(totalCount).toBe(1);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].steps.map((s) => s.name)).toEqual(['a', 'b']); // sorted by number
    expect(jobs[0].steps[0].conclusion).toBeNull(); // empty string → null
  });

  it('throws on a body without a jobs array', () => {
    expect(() => parseJobs({ message: 'Bad credentials' })).toThrow(ParseError);
    expect(() => parseJobs('nope')).toThrow(ParseError);
  });

  it('parseJob gives defaults for missing names and statuses', () => {
    expect(parseJob({ id: 9 })).toMatchObject({ name: 'Job 9', status: 'unknown', steps: [], htmlUrl: null });
  });
});

describe('parseRuns', () => {
  it('parses a workflow-runs page', () => {
    const { totalCount, runs } = parseRuns(fixture('workflow-runs.json'));
    expect(totalCount).toBe(243);
    expect(runs).toHaveLength(20);
    expect(runs[0]).toMatchObject({ runNumber: 120, status: 'in_progress', conclusion: null });
    expect(runs[19]).toMatchObject({ runNumber: 101, conclusion: 'success' });
  });

  it('skips entries without ids and rejects other shapes', () => {
    expect(parseRuns({ workflow_runs: [{ id: 1 }, { name: 'x' }, 7] }).runs).toHaveLength(1);
    expect(() => parseRuns({ runs: [] })).toThrow(ParseError);
  });
});

describe('parseWorkflows', () => {
  it('parses workflows including disabled and dynamic ones', () => {
    expect(parseWorkflows(fixture('workflows.json'))).toEqual([
      { id: 555, name: 'CI', path: '.github/workflows/ci.yml', state: 'active' },
      { id: 556, name: 'Release', path: '.github/workflows/release.yml', state: 'disabled_manually' },
      { id: 557, name: 'pages-build-deployment', path: 'dynamic/pages/pages-build-deployment', state: 'active' },
    ]);
  });

  it('rejects other shapes', () => {
    expect(() => parseWorkflows({})).toThrow(ParseError);
  });
});

describe('helpers', () => {
  it('workflowFileName takes the file name and drops refs', () => {
    expect(workflowFileName('.github/workflows/ci.yml')).toBe('ci.yml');
    expect(workflowFileName('.github/workflows/ci.yml@refs/heads/main')).toBe('ci.yml');
    expect(workflowFileName('ci.yml')).toBe('ci.yml');
  });

  it('parseRateLimitHeaders reads GitHub rate-limit headers', () => {
    const headers: Record<string, string> = { 'x-ratelimit-limit': '60', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1790000000' };
    expect(parseRateLimitHeaders((n) => headers[n] ?? null)).toEqual({ limit: 60, remaining: 0, resetAt: 1_790_000_000_000 });
    expect(parseRateLimitHeaders(() => null)).toEqual({ limit: null, remaining: null, resetAt: null });
    expect(parseRateLimitHeaders(() => 'abc')).toEqual({ limit: null, remaining: null, resetAt: null });
  });
});
