import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  cleanLogLine,
  contextWindow,
  ERROR_PATTERNS,
  findErrors,
  findFirstError,
  matchErrorLine,
  parseLogTimestamp,
  sliceStepLines,
  splitLog,
} from '../src/lib/errors';
import { parseJobs } from '../src/lib/parse';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const jobLog = splitLog(fixture('logs/job-1002.log'));
const testJob = parseJobs(JSON.parse(fixture('jobs.json'))).jobs.find((j) => j.id === 1002)!;

describe('splitLog / cleanLogLine / parseLogTimestamp', () => {
  it('splits CRLF logs, strips the BOM and drops the trailing empty line', () => {
    expect(jobLog).toHaveLength(89);
    expect(jobLog[0].startsWith('2026-10-01T12:00:06')).toBe(true);
    expect(jobLog.at(-1)).toContain('Cleaning up orphan processes');
  });

  it('removes timestamps and ANSI colour codes', () => {
    expect(cleanLogLine(jobLog[67])).toBe('AssertionError: expected 3 to be 4 // Object.is equality');
    expect(cleanLogLine('\u001b]8;;https://example.com\u0007link\u001b]8;;\u0007 text')).toBe('link text');
    expect(cleanLogLine('no prefix here')).toBe('no prefix here');
  });

  it('parses 7-digit fractional timestamps', () => {
    expect(parseLogTimestamp('2026-10-01T12:01:40.1234567Z hello')).toBe(Date.parse('2026-10-01T12:01:40.123Z'));
    expect(parseLogTimestamp('2026-10-01T12:01:40Z hello')).toBe(Date.parse('2026-10-01T12:01:40Z'));
    expect(parseLogTimestamp('hello')).toBeNull();
  });
});

describe('matchErrorLine', () => {
  const cases: [string, string][] = [
    ['##[error]Process completed with exit code 1.', 'annotation'],
    ['npm ERR! code ELIFECYCLE', 'npm'],
    ['npm error Lifecycle script `test` failed with error:', 'npm'],
    ['Traceback (most recent call last):', 'traceback'],
    ['panic: runtime error: index out of range [3] with length 3', 'panic'],
    ["thread 'main' panicked at src/main.rs:4:5:", 'panic'],
    ['FAILED tests/test_api.py::test_login - AssertionError', 'failed'],
    ['--- FAIL: TestParse (0.00s)', 'failed'],
    [' FAIL  src/math.test.ts > add', 'failed'],
    ['Error: Cannot find module "x"', 'error'],
    ['TypeError: undefined is not a function', 'error'],
    ['src/main.c:10:5: error: expected ";"', 'error'],
    ['error[E0308]: mismatched types', 'error'],
    ['src/index.ts(3,7): error TS2322: Type "string" is not assignable', 'error'],
    ['[ERROR] Failed to execute goal org.apache.maven.plugins', 'error'],
    ['Process completed with exit code 2.', 'exit-code'],
    ['make: *** [all] Error 2 -- exited with code 2', 'exit-code'],
    ['subprocess.CalledProcessError: returned non-zero exit status 1', 'error'],
    ['fatal: not a git repository', 'fatal'],
  ];
  it.each(cases)('%s → %s', (line, id) => {
    expect(matchErrorLine(line)?.id).toBe(id);
  });

  const clean = [
    'All 527 tests passed',
    'Tests: 1 failed, 526 passed', // lowercase summary lines are not the error itself
    'Process completed with exit code 0.',
    'npm warn deprecated inflight@1.0.6',
    'Set FAIL_FAST=false',
    'errors: 0',
    'Compiling error-chain v0.12.4',
    '##[warning]Error: this is only a warning',
    '##[group]Run echo "Error: x"',
    '##[command]/usr/bin/git fetch',
    'onError: handler registered',
  ];
  it.each(clean)('ignores %s', (line) => {
    expect(matchErrorLine(line)).toBeNull();
  });

  it('has unique pattern ids', () => {
    expect(new Set(ERROR_PATTERNS.map((p) => p.id)).size).toBe(ERROR_PATTERNS.length);
  });
});

describe('findFirstError', () => {
  it('finds the first error in the whole job log (an earlier, non-fatal step)', () => {
    const m = findFirstError(jobLog)!;
    expect(m.index).toBe(22);
    expect(m.line).toContain("Cannot find module 'fsevents'");
  });

  it('skips the command echo of a run step', () => {
    const errors = findErrors(jobLog, { start: 24 });
    expect(errors[0].index).toBe(66);
    expect(errors.some((e) => e.line.includes('unit tests failed'))).toBe(false);
  });

  it('reports the first error within a range, cleaned, with its pattern', () => {
    const m = findFirstError(jobLog, { start: 24, end: 86 })!;
    expect(m).toMatchObject({ index: 66, patternId: 'failed', label: 'FAILED' });
    expect(m.line).toBe(' FAIL  src/math.test.ts > add > adds numbers');
  });

  it('works on page-scraped lines without timestamps', () => {
    const lines = ['Collecting deps', 'Traceback (most recent call last):', '  File "x.py", line 1', 'ValueError: bad'];
    expect(findFirstError(lines)).toMatchObject({ index: 1, patternId: 'traceback' });
  });

  it('falls back to the exit code annotation when nothing else matched', () => {
    const lines = ['building…', 'done?', '##[error]Process completed with exit code 137.'];
    expect(findFirstError(lines)).toMatchObject({ index: 2, patternId: 'annotation' });
  });

  it('returns null when there is no error', () => {
    expect(findFirstError(['ok', 'all good'])).toBeNull();
    expect(findFirstError([])).toBeNull();
  });

  it('still reports a Go panic as panic, not as a generic error', () => {
    const lines = ['=== RUN   TestX', 'panic: assignment to entry in nil map [recovered]', 'goroutine 7 [running]:'];
    expect(findFirstError(lines)?.patternId).toBe('panic');
  });
});

describe('contextWindow', () => {
  const lines = Array.from({ length: 100 }, (_, i) => `line ${i}`);

  it('centres a 40-line window on the error', () => {
    const w = contextWindow(lines, 50);
    expect(w).toMatchObject({ start: 30, end: 70 });
    expect(w.lines).toHaveLength(40);
    expect(w.lines[20]).toBe('line 50');
  });

  it('shifts at the start and end so the window stays full', () => {
    expect(contextWindow(lines, 3)).toMatchObject({ start: 0, end: 40 });
    expect(contextWindow(lines, 98)).toMatchObject({ start: 60, end: 100 });
  });

  it('returns everything for short logs and handles empty input', () => {
    expect(contextWindow(lines.slice(0, 10), 5)).toMatchObject({ start: 0, end: 10 });
    expect(contextWindow([], 0)).toEqual({ start: 0, end: 0, lines: [] });
  });

  it('supports other sizes', () => {
    expect(contextWindow(lines, 50, 10)).toMatchObject({ start: 45, end: 55 });
  });
});

describe('sliceStepLines', () => {
  const step = (n: number) => testJob.steps.find((s) => s.number === n)!;

  it('isolates the failing step using timestamps and group headers', () => {
    const slice = sliceStepLines(jobLog, step(5))!;
    // Starts at this step's "##[group]Run" header, not at npm ci's last line in the same second,
    // and stops before "Post job cleanup." which shares the step's final second.
    expect(slice).toEqual({ start: 24, end: 86 });
    expect(cleanLogLine(jobLog[slice.start])).toMatch(/^##\[group\]Run npm test/);
    expect(cleanLogLine(jobLog[slice.end - 1])).toBe('##[error]Process completed with exit code 1.');
  });

  it('gives the error line number GitHub shows inside the step', () => {
    const slice = sliceStepLines(jobLog, step(5))!;
    const m = findFirstError(jobLog, slice)!;
    expect(m.index - slice.start + 1).toBe(43);
  });

  it('slices earlier steps too', () => {
    const slice = sliceStepLines(jobLog, step(4))!;
    expect(cleanLogLine(jobLog[slice.start])).toBe('##[group]Run npm ci');
    expect(cleanLogLine(jobLog[slice.end - 1])).toContain('added 512 packages');
  });

  it('starts the post-job step at "Post job cleanup."', () => {
    const slice = sliceStepLines(jobLog, step(7))!;
    expect(cleanLogLine(jobLog[slice.start])).toBe('Post job cleanup.');
  });

  it('returns null without usable timestamps or start time', () => {
    expect(sliceStepLines(['no', 'timestamps'], step(5))).toBeNull();
    expect(sliceStepLines(jobLog, { startedAt: null, completedAt: null })).toBeNull();
    expect(sliceStepLines(jobLog, { startedAt: '2030-01-01T00:00:00Z', completedAt: null })).toBeNull();
  });

  it('treats a step without an end time as still running', () => {
    const slice = sliceStepLines(jobLog, { startedAt: step(5).startedAt, completedAt: null })!;
    expect(slice.start).toBe(24);
    expect(slice.end).toBe(jobLog.length);
  });
});
