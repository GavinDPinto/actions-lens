import { formatDuration, niceTicks, type Bar, type Timeline } from '../lib/duration';
import { h, statusInfo } from './ui';

export interface ChartOptions {
  expanded: ReadonlySet<number>;
  currentJobId: number | null;
  onToggle: (jobId: number) => void;
  jobUrl: (jobId: number) => string | null;
}

const pct = (part: number, total: number) => `${((part / total) * 100).toFixed(3)}%`;

function tipFor(bar: Bar, parent: Bar | null): string {
  const s = statusInfo(bar.status, bar.conclusion);
  const lines = [bar.label, `${s.label} · ${formatDuration(bar.durationMs)}`];
  if (bar.offsetMs !== null) lines.push(`Started +${formatDuration(bar.offsetMs)} into the run`);
  if (parent && parent.durationMs && bar.durationMs !== null) {
    lines.push(`${Math.round((bar.durationMs / parent.durationMs) * 100)}% of the job`);
  }
  if (bar.slowRank) lines.push(`#${bar.slowRank} slowest step in this run`);
  return lines.join('\n');
}

function barEl(bar: Bar, total: number): HTMLElement {
  const s = statusInfo(bar.status, bar.conclusion);
  if (bar.offsetMs === null || bar.durationMs === null || total <= 0) {
    return h('span', { class: 'al-bar', attrs: { 'data-status': s.key }, style: { left: '0', width: '3px', opacity: '0.35' } });
  }
  return h('span', {
    class: 'al-bar',
    attrs: { 'data-status': s.key },
    style: { left: pct(bar.offsetMs, total), width: `max(3px, ${pct(bar.durationMs, total)})` },
  });
}

function row(bar: Bar, total: number, label: HTMLElement, parent: Bar | null, extraClass = ''): HTMLElement {
  const s = statusInfo(bar.status, bar.conclusion);
  const classes = ['al-row', `al-row--${bar.kind}`, extraClass, bar.slowRank ? 'al-row--slow' : ''].filter(Boolean).join(' ');
  const tip = tipFor(bar, parent);
  label.setAttribute('aria-label', tip.replace(/\n/g, ', '));
  return h(
    'div',
    { class: classes, attrs: { role: 'row', 'data-id': bar.id } },
    label,
    h('div', { class: 'al-track', attrs: { 'data-tip': tip, role: 'cell', 'aria-hidden': 'true' } }, barEl(bar, total)),
    h(
      'div',
      { class: 'al-dur', attrs: { role: 'cell', 'data-tip': tip } },
      bar.slowRank ? h('span', { class: 'al-slow-badge', text: `#${bar.slowRank}`, attrs: { title: `#${bar.slowRank} slowest step` } }) : null,
      h('span', { text: bar.durationMs === null ? s.label : formatDuration(bar.durationMs), style: { 'margin-left': '6px' } }),
    ),
  );
}

function glyph(bar: Bar): HTMLElement {
  const s = statusInfo(bar.status, bar.conclusion);
  return h('span', { class: 'al-glyph', text: s.glyph, attrs: { 'data-status': s.key, 'aria-hidden': 'true' } });
}

export function renderTimeline(tl: Timeline, opts: ChartOptions): HTMLElement {
  const total = Math.max(tl.totalMs, 1000);
  const ticks = niceTicks(total, 5);
  const chart = h('div', {
    class: 'al-chart',
    attrs: { role: 'table', 'aria-label': 'Job and step durations' },
    // Gridlines are a repeating background on each track, one per tick interval.
    style: { '--al-tick': ticks.length > 1 ? pct(ticks[1], total) : '100%' },
  });

  // Axis row
  const axisTrack = h('div', { class: 'al-axis-track', attrs: { 'aria-hidden': 'true' } });
  for (const t of ticks) axisTrack.append(h('span', { class: 'al-tick', text: t === 0 ? '0' : formatDuration(t), style: { left: pct(t, total) } }));
  chart.append(h('div', { class: 'al-axis' }, h('div'), axisTrack, h('div')));

  tl.jobs.forEach(({ bar, steps }, i) => {
    const expanded = opts.expanded.has(bar.jobId);
    const label = h(
      'button',
      {
        class: 'al-row-label',
        attrs: { type: 'button', 'aria-expanded': String(expanded), role: 'rowheader' },
        on: { click: () => opts.onToggle(bar.jobId) },
      },
      h('span', { class: 'al-caret', text: steps.length ? '▶' : '', attrs: { 'aria-hidden': 'true' } }),
      glyph(bar),
      h('span', { class: 'al-name', text: bar.label }),
    );
    const jobRow = row(bar, total, label, null, [i === 0 ? 'al-row--first' : '', bar.jobId === opts.currentJobId ? 'al-row--current' : ''].join(' '));
    if (expanded) jobRow.setAttribute('data-expanded', '');
    chart.append(jobRow);
    if (!expanded) return;
    const url = opts.jobUrl(bar.jobId);
    for (const step of steps) {
      const stepLabel = url
        ? h('a', { class: 'al-row-label', attrs: { href: `${url}#step:${step.stepNumber}:1`, role: 'rowheader' } })
        : h('span', { class: 'al-row-label', attrs: { role: 'rowheader' } });
      stepLabel.append(glyph(step), h('span', { class: 'al-name', text: step.label }));
      chart.append(row(step, total, stepLabel, bar));
      }
  });

  if (tl.jobs.length === 0) {
    return h('p', { class: 'al-message', text: 'No jobs have started yet.' });
  }
  return chart;
}

export function renderLegend(hasSlow: boolean): HTMLElement {
  const item = (status: string, text: string) =>
    h('span', { class: 'al-legend-item' }, h('span', { class: 'al-swatch', attrs: { 'data-status': status } }), text);
  return h(
    'div',
    { class: 'al-legend', attrs: { 'aria-hidden': 'true' } },
    item('success', 'Succeeded'),
    item('failure', 'Failed'),
    item('running', 'Running'),
    item('neutral', 'Skipped / cancelled'),
    hasSlow ? item('slow', 'Slowest steps (#1 = slowest)') : null,
  );
}
