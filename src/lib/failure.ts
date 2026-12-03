import { parseTime, isFailure } from './duration';
import type { Job, Run, Step } from './parse';

export interface FailureTarget {
  job: Job;
  step: Step | null;
}

const STEP_FAILURE = new Set(['failure', 'timed_out', 'cancelled']);

/**
 * The job and step to point the user at: the preferred job if it failed,
 * otherwise the earliest-starting failed job, and within it the first failed step.
 */
export function findFailureTarget(jobs: readonly Job[], preferJobId?: number | null): FailureTarget | null {
  const failed = jobs.filter((j) => isFailure(j.conclusion));
  if (failed.length === 0) return null;
  const preferred = preferJobId != null ? failed.find((j) => j.id === preferJobId) : undefined;
  const job =
    preferred ??
    [...failed].sort(
      (a, b) => (parseTime(a.startedAt) ?? Infinity) - (parseTime(b.startedAt) ?? Infinity) || a.id - b.id,
    )[0];
  const step =
    job.steps.find((s) => s.conclusion === 'failure') ??
    job.steps.find((s) => s.conclusion !== null && STEP_FAILURE.has(s.conclusion)) ??
    null;
  return { job, step };
}

export interface FailureContext {
  repo: string;
  run: Pick<Run, 'name' | 'path' | 'runNumber' | 'runAttempt' | 'htmlUrl' | 'headSha' | 'headBranch' | 'event'>;
  jobName: string;
  jobUrl: string | null;
  stepName: string | null;
  stepNumber: number | null;
  error: { lineNumber: number; text: string; label: string } | null;
  /** Context lines, already cleaned of timestamps/ANSI. */
  lines: string[];
  /** 1-based line number (within the step) of lines[0]. */
  firstLineNumber: number;
  /** Explicit number for each line, when they are not contiguous (lines read from the page). */
  lineNumbers?: number[];
  note?: string;
}

const MAX_LINE = 400;

/** A code fence longer than any backtick run inside `content`. */
export function fenceFor(content: string): string {
  let longest = 0;
  for (const m of content.matchAll(/`+/g)) longest = Math.max(longest, m[0].length);
  return '`'.repeat(Math.max(3, longest + 1));
}

function inlineCode(text: string): string {
  const t = text.length > 200 ? `${text.slice(0, 199)}…` : text;
  const longest = (t.match(/`+/g) ?? []).reduce((n, s) => Math.max(n, s.length), 0);
  const ticks = '`'.repeat(longest + 1);
  const pad = t.startsWith('`') || t.endsWith('`') ? ' ' : '';
  return `${ticks}${pad}${t}${pad}${ticks}`;
}

/** Markdown suitable for pasting into an issue or a chat with an assistant. */
export function buildFailureMarkdown(ctx: FailureContext): string {
  const where = ctx.stepName ? `${ctx.jobName} › ${ctx.stepName}` : ctx.jobName;
  const out: string[] = [];
  out.push(`### GitHub Actions failure: ${ctx.run.name} — ${where}`, '');
  out.push(`- **Repository:** ${ctx.repo}`);
  out.push(`- **Workflow file:** ${inlineCode(ctx.run.path || 'unknown')}`);
  out.push(`- **Commit:** ${inlineCode(ctx.run.headSha || 'unknown')}${ctx.run.headBranch ? ` on ${inlineCode(ctx.run.headBranch)}` : ''}${ctx.run.event ? ` (${ctx.run.event})` : ''}`);
  out.push(`- **Run:** [#${ctx.run.runNumber}, attempt ${ctx.run.runAttempt}](${ctx.run.htmlUrl})`);
  out.push(`- **Job:** ${ctx.jobUrl ? `[${ctx.jobName}](${ctx.jobUrl})` : ctx.jobName}`);
  if (ctx.stepName) out.push(`- **Failing step:** ${ctx.stepNumber !== null ? `#${ctx.stepNumber} ` : ''}${ctx.stepName}`);
  if (ctx.error) out.push(`- **First error (line ${ctx.error.lineNumber}, ${ctx.error.label}):** ${inlineCode(ctx.error.text.trim())}`);
  if (ctx.note) out.push('', `> ${ctx.note}`);

  if (ctx.lines.length > 0) {
    const numberAt = (i: number) => ctx.lineNumbers?.[i] ?? ctx.firstLineNumber + i;
    const first = numberAt(0);
    const last = numberAt(ctx.lines.length - 1);
    const width = String(last).length;
    const body = ctx.lines
      .map((line, i) => {
        const n = numberAt(i);
        const mark = ctx.error && n === ctx.error.lineNumber ? '>' : ' ';
        const text = line.length > MAX_LINE ? `${line.slice(0, MAX_LINE)}… [truncated]` : line;
        return `${mark} ${String(n).padStart(width)} | ${text}`.trimEnd();
      })
      .join('\n');
    const fence = fenceFor(body);
    out.push('', `Log lines ${first}–${last}${ctx.error ? ' (`>` marks the first error)' : ''}:`, '', `${fence}text`, body, fence);
  }
  return out.join('\n') + '\n';
}
