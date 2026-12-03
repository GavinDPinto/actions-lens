import { formatDuration, summarizeRuns, timeAgo, type Trend, type WorkflowSummary } from '../lib/duration';
import { STORAGE_KEYS } from '../lib/messages';
import { parseRuns, parseWorkflows, workflowFileName, type Workflow } from '../lib/parse';
import type { Route } from '../lib/routes';
import { apiGet, errorMessage, openOptions } from './api';
import { panelShell, type PanelShell } from './shell';
import { h, installTooltip, PanelHost, statusInfo } from './ui';

type WorkflowRoute = Extract<Route, { kind: 'workflow' | 'actions' }>;

const RUN_COUNT = 20;

/** Success rate, median duration and trend over the last 20 runs of one workflow. */
export class WorkflowFeature {
  private readonly host = new PanelHost('workflow');
  private shell: PanelShell;
  private workflows: Workflow[] | null = null;
  private selected: string | null;
  private summary: WorkflowSummary | null = null;
  private error: string | null = null;
  private destroyed = false;
  private loadSeq = 0;

  constructor(private readonly route: WorkflowRoute) {
    this.selected = route.kind === 'workflow' ? route.workflow : null;
    this.shell = panelShell(this.host, { onRefresh: () => void this.load(true) });
    installTooltip(this.host.root, this.host.mount);
  }

  private get repoKey(): string {
    return `${this.route.owner}/${this.route.repo}`;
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
    this.host.destroy();
  }

  private async load(fresh: boolean): Promise<void> {
    const seq = ++this.loadSeq;
    const base = `/repos/${this.route.owner}/${this.route.repo}/actions`;
    try {
      if (this.route.kind === 'actions' && (!this.workflows || fresh)) {
        this.workflows = await apiGet(`${base}/workflows?per_page=100`, parseWorkflows, fresh);
        this.selected ??= await this.initialSelection(this.workflows);
      }
      if (!this.selected) {
        this.summary = null;
        this.error = null;
        this.render();
        return;
      }
      const res = await apiGet(
        `${base}/workflows/${encodeURIComponent(this.selected)}/runs?per_page=${RUN_COUNT}&exclude_pull_requests=true`,
        parseRuns,
        fresh,
      );
      if (this.destroyed || seq !== this.loadSeq) return;
      this.summary = summarizeRuns(res.runs);
      this.error = null;
    } catch (err) {
      if (this.destroyed || seq !== this.loadSeq) return;
      this.error = errorMessage(err);
    }
    this.render();
  }

  private async initialSelection(workflows: Workflow[]): Promise<string | null> {
    const active = workflows.filter((w) => w.state === 'active');
    try {
      const stored = await chrome.storage.local.get(STORAGE_KEYS.selectedWorkflows);
      const map = (stored[STORAGE_KEYS.selectedWorkflows] ?? {}) as Record<string, unknown>;
      const saved = map[this.repoKey];
      if (typeof saved === 'string' && workflows.some((w) => String(w.id) === saved)) return saved;
    } catch {
      /* ignore */
    }
    const first = active[0] ?? workflows[0];
    return first ? String(first.id) : null;
  }

  private async select(id: string): Promise<void> {
    this.selected = id;
    this.summary = null;
    this.render();
    try {
      const stored = await chrome.storage.local.get(STORAGE_KEYS.selectedWorkflows);
      const map = { ...(stored[STORAGE_KEYS.selectedWorkflows] ?? {}), [this.repoKey]: id };
      await chrome.storage.local.set({ [STORAGE_KEYS.selectedWorkflows]: map });
    } catch {
      /* not persisted; fine */
    }
    await this.load(false);
  }

  // ---- Rendering -----------------------------------------------------------

  private render(): void {
    const subtitle = h('span', {}, `Last ${RUN_COUNT} runs`);
    const actions: HTMLElement[] = [];
    if (this.route.kind === 'actions' && this.workflows && this.workflows.length > 0) {
      const select = h('select', {
        class: 'al-select',
        attrs: { 'aria-label': 'Workflow to summarize' },
        on: { change: (ev) => void this.select((ev.target as HTMLSelectElement).value) },
      });
      for (const w of this.workflows) {
        const opt = h('option', { text: w.state === 'active' ? w.name : `${w.name} (${w.state.replace(/_/g, ' ')})`, attrs: { value: String(w.id) } });
        opt.selected = String(w.id) === this.selected;
        select.append(opt);
      }
      actions.push(select);
    } else if (this.route.kind === 'workflow') {
      subtitle.append(` of ${workflowFileName(this.route.workflow)}`);
    }
    this.shell.setHeader(subtitle, actions);
    this.shell.setBody(this.renderBody());
  }

  private renderBody(): Node {
    if (this.error) {
      return h(
        'p',
        { class: 'al-message' },
        h('span', { class: 'al-error', text: this.error }),
        ' ',
        h('a', { class: 'al-link', text: 'Open Actions Lens options', attrs: { href: '#' }, on: { click: (ev) => (ev.preventDefault(), void openOptions()) } }),
      );
    }
    if (this.route.kind === 'actions' && this.workflows && this.workflows.length === 0) {
      return h('p', { class: 'al-message', text: 'This repository has no workflows yet.' });
    }
    const s = this.summary;
    if (!s) return h('div', { attrs: { 'aria-busy': 'true' } }, h('div', { class: 'al-skeleton' }), h('div', { class: 'al-skeleton' }));
    if (s.total === 0) return h('p', { class: 'al-message', text: 'No runs for this workflow yet.' });

    const counted = s.successes + s.failures;
    const rateTile = tile(
      'Success rate',
      s.successRate === null ? '—' : `${Math.round(s.successRate * 100)}%`,
      h('span', {}, counted ? `${s.successes} of ${counted} passed` : 'No finished runs', trendText(s.successTrend, 'success')),
    );
    const durTile = tile(
      'Median duration',
      formatDuration(s.medianMs),
      h('span', {}, s.medianMs === null ? 'No finished runs' : `of ${counted} finished runs`, trendText(s.durationTrend, 'duration')),
    );
    const others = s.completed - counted;
    const running = s.total - s.completed;
    const footnote = [others ? `${others} cancelled/skipped not counted` : '', running ? `${running} in progress` : ''].filter(Boolean).join(' · ');

    return h(
      'div',
      { class: 'al-summary' },
      rateTile,
      durTile,
      h(
        'div',
        { class: 'al-stat al-stat--wide' },
        h('div', { class: 'al-stat-label', text: 'Runs (oldest → newest, height = duration)' }),
        columns(s),
        h('div', { class: 'al-cols-caption' }, h('span', { text: timeAgo(s.points[0]?.createdAt) }), h('span', { text: footnote }), h('span', { text: 'latest' })),
      ),
    );
  }
}

function tile(label: string, value: string, sub: Node): HTMLElement {
  return h(
    'div',
    { class: 'al-stat' },
    h('div', { class: 'al-stat-label', text: label }),
    h('div', { class: 'al-stat-value', text: value }),
    h('div', { class: 'al-stat-sub' }, sub),
  );
}

/** "▲ 12% slower" / "▼ 20 pts" with good/bad colouring; text carries the meaning, colour only reinforces it. */
function trendText(t: Trend, kind: 'duration' | 'success'): Node | string {
  if (t.direction === 'unknown' || t.change === null) return '';
  if (t.direction === 'flat') return h('span', { class: 'al-trend', text: ' · steady' });
  const up = t.direction === 'up';
  const magnitude = Math.abs(Math.round(t.change));
  const text =
    kind === 'duration'
      ? ` · ${up ? '▲' : '▼'} ${magnitude}% ${up ? 'slower' : 'faster'} lately`
      : ` · ${up ? '▲' : '▼'} ${magnitude} pts lately`;
  const good = kind === 'duration' ? !up : up;
  return h('span', {
    class: 'al-trend',
    text,
    attrs: { 'data-good': String(good), title: 'Newer half of these runs compared with the older half' },
  });
}

function columns(s: WorkflowSummary): HTMLElement {
  const max = Math.max(1, ...s.points.map((p) => p.durationMs ?? 0));
  const wrap = h('div', { class: 'al-cols', attrs: { role: 'list', 'aria-label': 'Recent runs' } });
  for (const p of s.points) {
    const st = statusInfo(p.status, p.conclusion);
    const tip = [
      `#${p.runNumber} · ${st.label}`,
      p.durationMs !== null ? formatDuration(p.durationMs) : p.status === 'completed' ? '' : 'still running',
      [p.headBranch, timeAgo(p.createdAt)].filter(Boolean).join(' · '),
    ]
      .filter(Boolean)
      .join('\n');
    const height = p.durationMs === null ? 12 : Math.max(6, (p.durationMs / max) * 100);
    wrap.append(
      h(
        'a',
        { class: 'al-col', attrs: { href: p.htmlUrl, role: 'listitem', 'data-status': st.key, 'data-tip': tip, 'aria-label': tip.replace(/\n/g, ', ') } },
        h('span', { class: 'al-col-bar', style: { height: `${height}%` } }),
      ),
    );
  }
  return wrap;
}
