import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cleanLogLine, contextWindow, findFirstError, sliceStepLines, splitLog } from '../src/lib/errors';
import { buildFailureMarkdown, fenceFor, findFailureTarget, type FailureContext } from '../src/lib/failure';
import { parseJobs, parseRunStrict, type Job } from '../src/lib/parse';

const read = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const { jobs } = parseJobs(JSON.parse(read('jobs.json')));
const run = parseRunStrict(JSON.parse(read('run.json')));

describe('findFailureTarget', () => {
  it('picks the failed job and its failed step', () => {
    const t = findFailureTarget(jobs)!;
    expect(t.job.id).toBe(1002);
    expect(t.step?.name).toBe('Run tests');
  });

  it('returns null when nothing failed', () => {
    expect(findFailureTarget(jobs.filter((j) => j.conclusion !== 'failure'))).toBeNull();
  });

  it('prefers the job being viewed, else the earliest-starting failure', () => {
    const fail = (id: number, startedAt: string): Job => ({ ...jobs[0], id, startedAt, steps: [] });
    const a = fail(1, '2026-10-01T12:05:00Z');
    const b = fail(2, '2026-10-01T12:01:00Z');
    expect(findFailureTarget([a, b])!.job.id).toBe(2);
    expect(findFailureTarget([a, b], 1)!.job.id).toBe(1);
    expect(findFailureTarget([a, b], 999)!.job.id).toBe(2);
  });

  it('treats timed-out jobs as failures and finds a cancelled step', () => {
    const timedOut: Job = {
      ...jobs[0],
      conclusion: 'timed_out',
      steps: [
        { ...jobs[0].steps[0], conclusion: 'success' },
        { ...jobs[0].steps[1], conclusion: 'cancelled' },
      ],
    };
    expect(findFailureTarget([timedOut])!.step?.conclusion).toBe('cancelled');
  });
});

describe('fenceFor', () => {
  it('uses a fence longer than any backtick run', () => {
    expect(fenceFor('plain')).toBe('```');
    expect(fenceFor('has ``` inside')).toBe('````');
    expect(fenceFor('has ````` inside')).toBe('``````');
  });
});

describe('buildFailureMarkdown', () => {
  const lines = splitLog(read('logs/job-1002.log'));
  const target = findFailureTarget(jobs)!;
  const slice = sliceStepLines(lines, target.step!)!;
  const match = findFirstError(lines, slice)!;
  const stepLines = lines.slice(slice.start, slice.end).map(cleanLogLine);
  const idx = match.index - slice.start;
  const win = contextWindow(stepLines, idx, 40);
  const ctx: FailureContext = {
    repo: 'octo-org/demo-app',
    run,
    jobName: target.job.name,
    jobUrl: target.job.htmlUrl,
    stepName: target.step!.name,
    stepNumber: target.step!.number,
    error: { lineNumber: idx + 1, text: match.line, label: match.label },
    lines: win.lines,
    firstLineNumber: win.start + 1,
  };
  const md = buildFailureMarkdown(ctx);

  it('includes the step, workflow file, commit and links', () => {
    expect(md).toContain('### GitHub Actions failure: CI — test (ubuntu-latest, 20) › Run tests');
    expect(md).toContain('- **Workflow file:** `.github/workflows/ci.yml`');
    expect(md).toContain('- **Commit:** `8f3c2a1d9e7b6c5a4f3e2d1c0b9a8f7e6d5c4b3a` on `main` (push)');
    expect(md).toContain('- **Run:** [#482, attempt 1](https://github.com/octo-org/demo-app/actions/runs/9876543210)');
    expect(md).toContain('- **Job:** [test (ubuntu-latest, 20)](https://github.com/octo-org/demo-app/actions/runs/9876543210/job/1002)');
    expect(md).toContain('- **Failing step:** #5 Run tests');
    expect(md).toContain('- **First error (line 43, FAILED):** `FAIL  src/math.test.ts > add > adds numbers`');
  });

  it('includes ~40 numbered, cleaned log lines with the error marked', () => {
    const block = md.slice(md.indexOf('```text') + 8, md.lastIndexOf('```') - 1).split('\n');
    expect(block).toHaveLength(40);
    expect(block.filter((l) => l.startsWith('>'))).toEqual(['> 43 |  FAIL  src/math.test.ts > add > adds numbers']);
    expect(block[0]).toMatch(/^ {2}23 \| /);
    expect(md).not.toContain('\u001b');
    expect(md).not.toMatch(/2026-10-01T12:0\d:\d\d\.\d+Z/);
    expect(md).toContain('Log lines 23–62');
  });

  it('works without log lines and adds the note', () => {
    const out = buildFailureMarkdown({ ...ctx, error: null, lines: [], note: 'Could not download the job log.' });
    expect(out).toContain('> Could not download the job log.');
    expect(out).not.toContain('```text');
  });

  it('escapes backticks in log content and inline values', () => {
    const out = buildFailureMarkdown({
      ...ctx,
      error: { lineNumber: 1, text: 'Error: unexpected ``` fence', label: 'Error:' },
      lines: ['Error: unexpected ``` fence'],
      firstLineNumber: 1,
    });
    expect(out).toContain('````text');
    expect(out).toContain('**First error (line 1, Error:):** ````Error: unexpected ``` fence````');
  });

  it('uses explicit line numbers when given', () => {
    const out = buildFailureMarkdown({
      ...ctx,
      error: { lineNumber: 9, text: 'Error: x', label: 'Error:' },
      lines: ['a', 'Error: x'],
      firstLineNumber: 7,
      lineNumbers: [7, 9],
    });
    expect(out).toContain('Log lines 7–9');
    expect(out).toContain('  7 | a\n> 9 | Error: x');
  });

  it('truncates very long lines', () => {
    const out = buildFailureMarkdown({ ...ctx, error: null, lines: ['x'.repeat(5000)], firstLineNumber: 1 });
    expect(out).toContain('… [truncated]');
    expect(out.length).toBeLessThan(2000);
  });
});
