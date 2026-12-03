/**
 * Finding the first meaningful error line in a GitHub Actions log.
 *
 * Raw job logs (from the REST API) prefix every line with an ISO timestamp and
 * may contain ANSI colour codes and `##[...]` workflow commands. Lines scraped
 * from the page have neither. Every function here accepts both.
 */

export interface ErrorPattern {
  id: string;
  label: string;
  regex: RegExp;
}

// Order only matters when one line matches several patterns: the first wins.
export const ERROR_PATTERNS: readonly ErrorPattern[] = [
  { id: 'annotation', label: 'GitHub error annotation', regex: /^##\[error\]/ },
  { id: 'npm', label: 'npm error', regex: /\bnpm (?:ERR!|error)(?:\s|$)/ },
  { id: 'traceback', label: 'Python traceback', regex: /^\s*Traceback \(most recent call last\):/ },
  { id: 'panic', label: 'panic', regex: /(?:^|\s)panic: |^thread '[^']*' panicked at/ },
  { id: 'failed', label: 'FAILED', regex: /\bFAIL(?:ED|URE)?\b(?!_)/ },
  {
    id: 'error',
    label: 'Error:',
    // "Error:", "TypeError:", "error:", "error[E0308]:", "error TS2345:", "[ERROR]", "ERROR:"
    regex: /\b(?:[A-Z]\w*)?Error:|(?:^|[\s:])error(?:\[\w+\])?:\s|\berror TS\d+:|\[ERROR\]|\bERROR:/,
  },
  {
    id: 'exit-code',
    label: 'non-zero exit code',
    regex: /\b(?:exit (?:code|status)|exited with (?:code|status)|returned non-zero exit status)[: ]+[1-9]\d*/i,
  },
  { id: 'fatal', label: 'fatal', regex: /^fatal: |\bFATAL\b/ },
];

const TIMESTAMP = /^﻿?(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(\.\d+)?Z ?/;
// CSI sequences (colours, cursor moves) and OSC sequences (hyperlinks, titles).
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;

export function splitLog(text: string): string[] {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** Epoch ms of a raw log line's timestamp prefix, or null. */
export function parseLogTimestamp(raw: string): number | null {
  const m = TIMESTAMP.exec(raw);
  if (!m) return null;
  // Date.parse is only guaranteed to handle 3 fractional digits; GitHub emits 7.
  const frac = m[2] ? m[2].slice(0, 4).padEnd(4, '0') : '.000';
  const t = Date.parse(`${m[1]}${frac}Z`);
  return Number.isFinite(t) ? t : null;
}

/** Removes the timestamp prefix and ANSI escape codes. */
export function cleanLogLine(raw: string): string {
  return raw.replace(TIMESTAMP, '').replace(ANSI, '');
}

/** Workflow-command lines that never count as errors themselves. */
const IGNORED_COMMANDS = /^##\[(?:group|endgroup|command|warning|notice|debug)\]/;

export interface ErrorMatch {
  /** Index into the lines array that was searched. */
  index: number;
  /** The cleaned line text. */
  line: string;
  patternId: string;
  label: string;
}

export function matchErrorLine(cleaned: string): ErrorPattern | null {
  if (IGNORED_COMMANDS.test(cleaned)) return null;
  for (const p of ERROR_PATTERNS) if (p.regex.test(cleaned)) return p;
  return null;
}

export interface SearchRange {
  start?: number;
  end?: number; // exclusive
}

/**
 * All error lines in order. Skips the command echo GitHub prints at the top of
 * each `run:` step (the `##[group]Run …` block), so `echo "Error: …"` in a
 * script does not count as an error before it has even run.
 */
export function findErrors(lines: readonly string[], range: SearchRange = {}): ErrorMatch[] {
  const start = Math.max(0, range.start ?? 0);
  const end = Math.min(lines.length, range.end ?? lines.length);
  const out: ErrorMatch[] = [];
  let inRunEcho = false;
  for (let i = start; i < end; i++) {
    const line = cleanLogLine(lines[i]);
    if (line.startsWith('##[group]')) {
      inRunEcho = /^##\[group\]Run /.test(line);
      continue;
    }
    if (line.startsWith('##[endgroup]')) {
      inRunEcho = false;
      continue;
    }
    if (inRunEcho) continue;
    const p = matchErrorLine(line);
    if (p) out.push({ index: i, line, patternId: p.id, label: p.label });
  }
  return out;
}

export function findFirstError(lines: readonly string[], range: SearchRange = {}): ErrorMatch | null {
  return findErrors(lines, range)[0] ?? null;
}

/**
 * A window of `size` lines around `index`, centred where possible and shifted
 * at the edges so it stays `size` lines long when the input allows.
 */
export function contextWindow(lines: readonly string[], index: number, size = 40): { start: number; end: number; lines: string[] } {
  if (lines.length === 0) return { start: 0, end: 0, lines: [] };
  const i = Math.min(Math.max(0, index), lines.length - 1);
  const n = Math.max(1, Math.min(size, lines.length));
  let start = i - Math.floor(n / 2);
  start = Math.max(0, Math.min(start, lines.length - n));
  const end = start + n;
  return { start, end, lines: lines.slice(start, end) };
}

/** First line GitHub prints for a `run:`/action step, or for the post-job phase. */
const STEP_HEADER = /^(?:##\[group\]Run |Post job cleanup\.$)/;

export interface StepTiming {
  startedAt: string | null;
  completedAt: string | null;
}

/**
 * Locates a step's lines inside a full job log using timestamps. Step times
 * from the API have one-second precision, so neighbouring steps share a
 * boundary second; `##[group]` headers in that second mark the real boundary.
 * Returns null when the log has no usable timestamps.
 */
export function sliceStepLines(lines: readonly string[], step: StepTiming): { start: number; end: number } | null {
  const s = step.startedAt ? Date.parse(step.startedAt) : NaN;
  const e = step.completedAt ? Date.parse(step.completedAt) : NaN;
  if (!Number.isFinite(s)) return null;
  const startSec = Math.floor(s / 1000) * 1000;
  const endLimit = Number.isFinite(e) ? Math.floor(e / 1000) * 1000 + 999 : Number.POSITIVE_INFINITY;

  // Lines without a timestamp (rare) inherit the previous line's time.
  const times: (number | null)[] = [];
  let last: number | null = null;
  for (const raw of lines) {
    const t = parseLogTimestamp(raw);
    if (t !== null) last = t;
    times.push(last);
  }
  if (last === null) return null;

  let start = times.findIndex((t) => t !== null && t >= startSec);
  if (start === -1) return null;
  let end = start;
  while (end < lines.length && (times[end] ?? 0) <= endLimit) end++;
  if (end === start) return null;

  // Leading boundary second: jump to this step's group header if there is one.
  if (!cleanLogLine(lines[start]).startsWith('##[group]')) {
    for (let i = start + 1; i < end && (times[i] ?? 0) < startSec + 1000; i++) {
      if (STEP_HEADER.test(cleanLogLine(lines[i]))) {
        start = i;
        break;
      }
    }
  }
  // Trailing boundary second: stop before the next step's group header.
  if (Number.isFinite(e)) {
    const endSec = Math.floor(e / 1000) * 1000;
    for (let i = end - 1; i > start && (times[i] ?? 0) >= endSec; i--) {
      if (STEP_HEADER.test(cleanLogLine(lines[i]))) end = i;
    }
  }
  return { start, end };
}
