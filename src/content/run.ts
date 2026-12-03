import { buildTimeline, formatDuration, isFailure } from '../lib/duration';
import { cleanLogLine, contextWindow, findFirstError, sliceStepLines, splitLog } from '../lib/errors';
import { buildFailureMarkdown, findFailureTarget, type FailureContext, type FailureTarget } from '../lib/failure';
import type { PublicSettings } from '../lib/messages';
import { parseJobs, parseRunStrict, type Job, type Run } from '../lib/parse';
import type { Route } from '../lib/routes';
import { apiGet, errorMessage, ExtensionGoneError, fetchJobLog, getSettings, openOptions } from './api';
import { renderLegend, renderTimeline } from './chart';
import { expandStep, findFailedStepNumbers, findStepElement, pageLineNumber, revealLine, searchableTexts, waitFor, waitForStableLines, type PageLine } from './dom';
import { copyText, h, installTooltip, PanelHost, showCopyDialog } from './ui';
import { panelShell, type PanelShell } from './shell';

type RunRoute = Extract<Route, { kind: 'run' }>;

const AUTO_JUMP_KEY = 'actions-lens:auto-jump';
const REFRESH_MS = 30_000;
const MAX_JOB_PAGES = 5;

interface RunData {
  run: Run;
  jobs: Job[];
  attempt: number;
}

interface LocatedError {
  lineNumber: number;
  label: string;
  text: string;
}

export class RunFeature {
  private readonly host = new PanelHost('run');
  private shell: PanelShell;
  private data: RunData | null = null;
  private error: string | null = null;
  private settings: PublicSettings | null = null;
  private expanded = new Set<number>();
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  private busy = false;
  private destroyed = false;

  constructor(private readonly route: RunRoute) {
    this.shell = panelShell(this.host, {
      onRefresh: () => void this.load(true),
    });
    installTooltip(this.host.root, this.host.mount);
  }

  start(): void {
    this.host.attach();
    this.render();
    void this.load(false);
  }

  get mounted(): boolean {
    return this.host.attached;
  }

  ensureMounted(): void {
    if (!this.host.attached) this.host.attach();
  }

  destroy(): void {
    this.destroyed = true;
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.host.destroy();
  }

  // ---- Data --------------------------------------------------------------

  private get repoPath(): string {
    return `/repos/${this.route.owner}/${this.route.repo}`;
  }

  private async fetchJobs(path: string, fresh: boolean): Promise<Job[]> {
    const jobs: Job[] = [];
    for (let page = 1; page <= MAX_JOB_PAGES; page++) {
      const sep = path.includes('?') ? '&' : '?';
      const res = await apiGet(`${path}${sep}per_page=100&page=${page}`, parseJobs, fresh);
      jobs.push(...res.jobs);
      if (res.jobs.length < 100 || jobs.length >= res.totalCount) break;
    }
    return jobs;
  }

  private async load(fresh: boolean): Promise<void> {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.shell.setStatus(this.data ? 'Refreshing…' : '');
    const { runId, attempt, jobId } = this.route;
    const base = `${this.repoPath}/actions/runs/${runId}`;
    try {
      this.settings ??= await getSettings();
      const runPath = attempt ? `${base}/attempts/${attempt}` : base;
      // On a job page the URL has no attempt number, so fetch every attempt and pick the job's.
      const jobsPath = attempt ? `${base}/attempts/${attempt}/jobs` : jobId ? `${base}/jobs?filter=all` : `${base}/jobs?filter=latest`;
      const [run, allJobs] = await Promise.all([apiGet(runPath, parseRunStrict, fresh), this.fetchJobs(jobsPath, fresh)]);
      if (this.destroyed) return;

      let jobs = allJobs;
      let shownAttempt = attempt ?? run.runAttempt;
      if (jobId && !attempt) {
        shownAttempt = allJobs.find((j) => j.id === jobId)?.runAttempt ?? run.runAttempt;
        jobs = allJobs.filter((j) => j.runAttempt === shownAttempt);
      }
      const first = this.data === null;
      this.data = { run: { ...run, runAttempt: shownAttempt }, jobs, attempt: shownAttempt };
      this.error = null;
      if (first) this.expanded = this.defaultExpanded(jobs);
      this.shell.setStatus('');
      this.render();
      if (first) void this.maybeAutoJump();

      const running = run.status !== 'completed' || jobs.some((j) => j.status !== 'completed');
      if (running) {
        if (this.settings.hasToken) this.refreshTimer = setTimeout(() => void this.load(true), REFRESH_MS);
        else this.shell.setStatus('This run is still in progress. Use ↻ to refresh (add a token in options for auto-refresh).');
      }
    } catch (err) {
      if (this.destroyed) return;
      this.error = errorMessage(err);
      if (this.data) {
        this.shell.setStatus(this.error, 'error');
      } else {
        this.render();
      }
    }
  }

  /** Expand small runs fully; otherwise the viewed job, failed jobs and jobs holding a slowest step. */
  private defaultExpanded(jobs: Job[]): Set<number> {
    if (jobs.length <= 3) return new Set(jobs.map((j) => j.id));
    const slowJobs = buildTimeline(jobs, { now: Date.now(), slowestCount: this.settings?.slowestCount }).slowest.map((b) => b.jobId);
    const ids = new Set([...slowJobs, ...jobs.filter((j) => isFailure(j.conclusion)).map((j) => j.id)]);
    if (this.route.jobId) ids.add(this.route.jobId);
    return ids;
  }

  private jobUrl(job: Job): string {
    return job.htmlUrl ?? `https://github.com/${this.route.owner}/${this.route.repo}/actions/runs/${this.route.runId}/job/${job.id}`;
  }

  // ---- Rendering -----------------------------------------------------------

  private render(): void {
    const { data } = this;
    const target = data ? findFailureTarget(data.jobs, this.route.jobId) : null;

    const actions: HTMLElement[] = [];
    if (target) {
      actions.push(
        h('button', {
          class: 'al-btn al-btn-danger',
          text: 'Jump to first error',
          attrs: { type: 'button', 'data-action': 'jump', disabled: this.busy, title: 'Open the failing step and scroll to its first error line' },
          on: { click: () => void this.jumpToFirstError() },
        }),
        h('button', {
          class: 'al-btn',
          text: 'Copy failure context',
          attrs: { type: 'button', 'data-action': 'copy', disabled: this.busy, title: 'Copy step name, ~40 log lines, workflow path and commit SHA as Markdown' },
          on: { click: () => void this.copyFailureContext() },
        }),
      );
    }

    let subtitle = 'Loading run…';
    if (data) {
      const tl = buildTimeline(data.jobs, { now: Date.now(), slowestCount: this.settings?.slowestCount });
      const parts = [`Run #${data.run.runNumber}`];
      if (data.attempt > 1) parts.push(`attempt ${data.attempt}`);
      parts.push(`${data.jobs.length} job${data.jobs.length === 1 ? '' : 's'}`);
      if (tl.totalMs > 0) parts.push(formatDuration(tl.totalMs));
      subtitle = parts.join(' · ');
    } else if (this.error) {
      subtitle = 'Could not load timing data';
    }

    this.shell.setHeader(subtitle, actions);
    this.shell.setBody(this.renderBody());
  }

  private renderBody(): HTMLElement {
    if (!this.data) {
      if (this.error) return this.errorBody(this.error);
      return h('div', { attrs: { 'aria-busy': 'true' } }, h('div', { class: 'al-skeleton' }), h('div', { class: 'al-skeleton' }), h('div', { class: 'al-skeleton' }));
    }
    const tl = buildTimeline(this.data.jobs, { now: Date.now(), slowestCount: this.settings?.slowestCount });
    const jobsById = new Map(this.data.jobs.map((j) => [j.id, j]));
    const chart = renderTimeline(tl, {
      expanded: this.expanded,
      currentJobId: this.route.jobId,
      onToggle: (id) => {
        if (this.expanded.has(id)) this.expanded.delete(id);
        else this.expanded.add(id);
        this.shell.setBody(this.renderBody());
      },
      jobUrl: (id) => {
        const job = jobsById.get(id);
        return job ? this.jobUrl(job) : null;
      },
    });
    return h('div', {}, chart, renderLegend(tl.slowest.length > 0));
  }

  private errorBody(message: string): HTMLElement {
    const optionsLink = h('a', {
      class: 'al-link',
      text: 'Open Actions Lens options',
      attrs: { href: '#' },
      on: {
        click: (ev) => {
          ev.preventDefault();
          void openOptions();
        },
      },
    });
    return h('p', { class: 'al-message' }, h('span', { class: 'al-error', text: message }), ' ', optionsLink);
  }

  private setBusy(busy: boolean): void {
    this.busy = busy;
    this.host.root.querySelectorAll<HTMLButtonElement>('[data-action]').forEach((b) => (b.disabled = busy));
  }

  // ---- Jump to first error ------------------------------------------------

  private async maybeAutoJump(): Promise<void> {
    let pending: string | null = null;
    try {
      pending = sessionStorage.getItem(AUTO_JUMP_KEY);
      sessionStorage.removeItem(AUTO_JUMP_KEY);
    } catch {
      return;
    }
    if (pending && this.route.jobId && pending === String(this.route.jobId)) await this.jumpToFirstError();
  }

  async jumpToFirstError(): Promise<void> {
    const target = this.data && findFailureTarget(this.data.jobs, this.route.jobId);
    if (!target) {
      this.shell.setStatus('No failed jobs in this run.', 'ok');
      return;
    }
    const stepNumber = target.step?.number ?? null;
    if (this.route.jobId !== target.job.id) {
      // The log lives on the job page. Navigate there and finish the jump after load.
      try {
        sessionStorage.setItem(AUTO_JUMP_KEY, String(target.job.id));
      } catch {
        /* the hash alone still opens the step */
      }
      this.shell.setStatus(`Opening “${target.job.name}”…`);
      location.assign(`${this.jobUrl(target.job)}${stepNumber ? `#step:${stepNumber}:1` : ''}`);
      return;
    }

    this.setBusy(true);
    this.shell.setStatus('Looking for the first error…');
    try {
      const found = await this.jumpInPage(target);
      if (found) {
        this.shell.setStatus(`Line ${found.lineNumber}${target.step ? ` of “${target.step.name}”` : ''}: ${found.label}`, 'ok');
        return;
      }
      // The page did not give us the log (layout change, or very long log). Use the API log + GitHub's line anchors.
      const viaApi = stepNumber ? await this.locateViaApi(target) : null;
      if (viaApi && stepNumber) {
        location.hash = `step:${stepNumber}:${viaApi.lineNumber}`;
        this.shell.setStatus(`Line ${viaApi.lineNumber} of “${target.step?.name}”: ${viaApi.label}`, 'ok');
        return;
      }
      const stepEl = stepNumber ? findStepElement(stepNumber) : null;
      stepEl?.scrollIntoView({ block: 'start' });
      this.shell.setStatus(
        stepEl ? 'No line matched a known error pattern; showing the failing step.' : 'Could not find the failing step on this page. GitHub’s layout may have changed.',
        'warn',
      );
    } catch (err) {
      this.shell.setStatus(errorMessage(err), 'error');
    } finally {
      this.setBusy(false);
    }
  }

  /** Expands the failing step on the job page and highlights its first error line. */
  private async jumpInPage(target: FailureTarget): Promise<LocatedError | null> {
    const lines = await this.pageLinesFor(target);
    if (!lines) return null;
    const match = findFirstError(searchableTexts(lines));
    if (!match) return null;
    revealLine(lines[match.index].el);
    return { lineNumber: pageLineNumber(lines[match.index], match.index), label: match.label, text: match.line };
  }

  private async pageLinesFor(target: FailureTarget): Promise<PageLine[] | null> {
    if (this.route.jobId !== target.job.id) return null;
    const stepNumber = target.step?.number ?? findFailedStepNumbers()[0];
    if (!stepNumber) return null;
    const stepEl = await waitFor(() => findStepElement(stepNumber), 6000);
    if (!stepEl) return null;
    expandStep(stepEl);
    const lines = await waitForStableLines(stepEl);
    return lines.length ? lines : null;
  }

  private async locateViaApi(target: FailureTarget): Promise<LocatedError | null> {
    const log = await fetchJobLog(this.route.owner, this.route.repo, target.job.id);
    if (!log.ok) return null;
    const all = splitLog(log.data);
    const slice = target.step ? sliceStepLines(all, target.step) : null;
    if (!slice) return null;
    const match = findFirstError(all, slice);
    return match ? { lineNumber: match.index - slice.start + 1, label: match.label, text: match.line } : null;
  }

  // ---- Copy failure context -------------------------------------------------

  async copyFailureContext(): Promise<void> {
    const data = this.data;
    const target = data && findFailureTarget(data.jobs, this.route.jobId);
    if (!data || !target) {
      this.shell.setStatus('No failed jobs in this run.', 'ok');
      return;
    }
    this.setBusy(true);
    this.shell.setStatus('Collecting failure context…');
    try {
      const ctx = await this.buildContext(data, target);
      const md = buildFailureMarkdown(ctx);
      if (await copyText(md)) {
        const what = ctx.lines.length ? `${ctx.lines.length} log lines` : 'no log lines';
        this.shell.setStatus(`Copied failure context as Markdown (${what}).${ctx.note ? ` ${ctx.note}` : ''}`, ctx.lines.length ? 'ok' : 'warn');
      } else {
        showCopyDialog(this.host.mount, md);
        this.shell.setStatus('');
      }
    } catch (err) {
      this.shell.setStatus(err instanceof ExtensionGoneError ? err.message : `Could not build failure context: ${errorMessage(err)}`, 'error');
    } finally {
      this.setBusy(false);
    }
  }

  private async buildContext(data: RunData, target: FailureTarget): Promise<FailureContext> {
    const base: FailureContext = {
      repo: `${this.route.owner}/${this.route.repo}`,
      run: data.run,
      jobName: target.job.name,
      jobUrl: this.jobUrl(target.job),
      stepName: target.step?.name ?? null,
      stepNumber: target.step?.number ?? null,
      error: null,
      lines: [],
      firstLineNumber: 1,
    };

    // 1. Full job log from the API: complete and independent of page layout.
    const log = await fetchJobLog(this.route.owner, this.route.repo, target.job.id);
    if (log.ok) {
      const all = splitLog(log.data);
      const slice = (target.step && sliceStepLines(all, target.step)) || null;
      if (slice) {
        const stepLines = all.slice(slice.start, slice.end).map(cleanLogLine);
        const fromSlice = withContext(base, stepLines, findFirstError(all, slice), slice.start);
        if (fromSlice) return fromSlice;
      }
      const cleaned = all.map(cleanLogLine);
      const fromAll = withContext(base, cleaned, findFirstError(all), 0);
      if (fromAll) return slice ? fromAll : { ...fromAll, note: 'Line numbers refer to the full job log.' };
    }

    // 2. Lines rendered on the job page.
    const pageLines = await this.pageLinesFor(target);
    if (pageLines) {
      const texts = pageLines.map((l) => l.text);
      const numbers = pageLines.map((l, i) => pageLineNumber(l, i));
      const fromPage = withContext(base, texts, findFirstError(searchableTexts(pageLines)), 0);
      if (fromPage) {
        // Use the numbers GitHub shows next to each line.
        const start = fromPage.firstLineNumber - 1;
        const lineNumbers = numbers.slice(start, start + fromPage.lines.length);
        const error = fromPage.error && { ...fromPage.error, lineNumber: numbers[fromPage.error.lineNumber - 1] };
        return { ...fromPage, error, lineNumbers, firstLineNumber: lineNumbers[0] ?? 1 };
      }
    }

    const reason = log.ok ? 'The log was empty.' : `Could not download the job log (${log.error})`;
    const hint = this.route.jobId === target.job.id ? '' : ' Open the failing job’s page and copy again to include log lines.';
    return { ...base, note: `${reason}${hint}` };
  }
}

/** Fills error + context lines into `base`; line numbers are 1-based positions in `lines`. */
function withContext(
  base: FailureContext,
  lines: string[],
  match: { index: number; line: string; label: string } | null,
  indexOffset: number,
): FailureContext | null {
  if (lines.length === 0) return null;
  if (!match) {
    const tail = contextWindow(lines, lines.length - 1, 40);
    return {
      ...base,
      lines: tail.lines,
      firstLineNumber: tail.start + 1,
      note: 'No line matched a known error pattern; these are the last lines of the step.',
    };
  }
  const idx = match.index - indexOffset;
  const win = contextWindow(lines, idx, 40);
  return {
    ...base,
    error: { lineNumber: idx + 1, text: match.line, label: match.label },
    lines: win.lines,
    firstLineNumber: win.start + 1,
  };
}
