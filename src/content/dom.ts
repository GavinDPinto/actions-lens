/**
 * Everything that depends on GitHub's page markup lives here, with several
 * selector fallbacks each. Callers must treat every result as optional: when
 * GitHub changes its markup these return null/[] and the features degrade
 * (e.g. the panel floats instead of sitting inline) instead of throwing.
 */

/** Containers to prepend our panel into, best first. */
export const MAIN_ANCHORS = [
  '#repo-content-turbo-frame .PageLayout-content',
  '#repo-content-pjax-container .PageLayout-content',
  'main .PageLayout-content',
  '.PageLayout-content',
  '#repo-content-turbo-frame',
  '#repo-content-pjax-container',
];

export function findAnchor(selectors: readonly string[] = MAIN_ANCHORS, root: ParentNode = document): Element | null {
  for (const sel of selectors) {
    try {
      const el = root.querySelector(sel);
      if (el) return el;
    } catch {
      /* invalid selector in some engine: skip */
    }
  }
  return null;
}

const STEP_SELECTORS = ['check-step[data-number]', '[data-number][data-conclusion]'];

export function findStepElement(stepNumber: number, root: ParentNode = document): HTMLElement | null {
  for (const sel of STEP_SELECTORS) {
    for (const el of root.querySelectorAll<HTMLElement>(sel)) {
      if (el.getAttribute('data-number') === String(stepNumber)) return el;
    }
  }
  return null;
}

/** Steps GitHub marks as failed on the page, in page order. */
export function findFailedStepNumbers(root: ParentNode = document): number[] {
  const out: number[] = [];
  for (const sel of STEP_SELECTORS) {
    for (const el of root.querySelectorAll<HTMLElement>(sel)) {
      const n = Number(el.getAttribute('data-number'));
      if (el.getAttribute('data-conclusion') === 'failure' && Number.isInteger(n) && !out.includes(n)) out.push(n);
    }
    if (out.length) break;
  }
  return out;
}

/** Opens a step's log section if it is collapsed. Returns false if it could not find a way to. */
export function expandStep(stepEl: HTMLElement): boolean {
  const details = stepEl.querySelector('details');
  if (details) {
    if (!details.open) {
      const summary = details.querySelector('summary');
      if (summary) summary.click();
      else details.open = true;
    }
    return true;
  }
  const toggle = stepEl.querySelector<HTMLElement>('summary, [aria-expanded="false"]');
  if (toggle) {
    toggle.click();
    return true;
  }
  return false;
}

const LINE_SELECTORS = '.js-check-step-line, .CheckStep-line, [data-target~="check-step.line"]';
const LINE_CONTENT_SELECTORS = '.js-check-line-content, .CheckStep-line-content';
const LINE_NUMBER_SELECTORS = '.CheckStep-line-number, a[href*="#step:"]';

export interface PageLine {
  el: HTMLElement;
  text: string;
}

export function readStepLines(stepEl: HTMLElement): PageLine[] {
  let els = Array.from(stepEl.querySelectorAll<HTMLElement>(LINE_SELECTORS));
  if (els.length === 0) {
    // Fallback: any element that owns a "#step:N:L" line-number link.
    els = Array.from(stepEl.querySelectorAll<HTMLAnchorElement>('a[href*="#step:"]'))
      .map((a) => a.parentElement)
      .filter((p): p is HTMLElement => p !== null);
  }
  // Nested matches (a line inside a line group) would duplicate text.
  els = els.filter((el) => !els.some((other) => other !== el && other.contains(el)));
  return els.map((el) => ({ el, text: lineText(el) }));
}

function lineText(el: HTMLElement): string {
  const content = el.querySelector(LINE_CONTENT_SELECTORS);
  if (content) return content.textContent ?? '';
  const num = el.querySelector(LINE_NUMBER_SELECTORS);
  const all = el.textContent ?? '';
  const prefix = num?.textContent ?? '';
  return prefix && all.startsWith(prefix) ? all.slice(prefix.length) : all;
}

/** Resolves with fn()'s first truthy value, or null after `timeoutMs`. */
export function waitFor<T>(fn: () => T | null | undefined | false, timeoutMs = 8000, intervalMs = 150): Promise<T | null> {
  return new Promise((resolve) => {
    const deadline = Date.now() + timeoutMs;
    const tick = () => {
      let value: T | null | undefined | false = null;
      try {
        value = fn();
      } catch {
        value = null;
      }
      if (value) return resolve(value);
      if (Date.now() >= deadline) return resolve(null);
      setTimeout(tick, intervalMs);
    };
    tick();
  });
}

/** Waits until a step's rendered log stops growing (lines load in chunks). */
export async function waitForStableLines(stepEl: HTMLElement, timeoutMs = 8000): Promise<PageLine[]> {
  let last = -1;
  let stableTicks = 0;
  await waitFor(() => {
    const n = readStepLines(stepEl).length;
    if (n > 0 && n === last) stableTicks++;
    else stableTicks = 0;
    last = n;
    return stableTicks >= 2;
  }, timeoutMs, 200);
  return readStepLines(stepEl);
}

/**
 * Line texts for error matching, with the step's "Run …" command echo blanked
 * (indices are kept) so a script that merely mentions "Error:" is not a hit.
 * The echo is a log group whose header line starts with "Run "; the step's own
 * collapsible wrapper is never treated as one because its header holds no log line.
 */
export function searchableTexts(lines: readonly PageLine[]): string[] {
  return lines.map((l) => (isInRunEcho(l.el) ? '' : l.text));
}

function isInRunEcho(el: HTMLElement): boolean {
  for (let group = el.closest('details'); group; group = group.parentElement?.closest('details') ?? null) {
    const summary = group.querySelector(':scope > summary');
    const header = summary?.querySelector<HTMLElement>(LINE_SELECTORS) ?? summary?.querySelector<HTMLElement>('a[href*="#step:"]')?.parentElement;
    if (!summary || !header) continue; // not a log group (e.g. the step wrapper)
    return /^\s*Run /.test(lineText(header));
  }
  return false;
}

/** The line number GitHub shows next to a line, else the 1-based position. */
export function pageLineNumber(line: PageLine, index: number): number {
  const n = Number(line.el.querySelector(LINE_NUMBER_SELECTORS)?.textContent?.trim());
  return Number.isInteger(n) && n > 0 ? n : index + 1;
}

const HIGHLIGHT_CLASS = 'actions-lens-hit';

/** Scrolls a log line into view, opening collapsed groups around it, and flashes it. */
export function revealLine(el: HTMLElement): void {
  for (let d = el.closest('details'); d; d = d.parentElement?.closest('details') ?? null) {
    if (!d.open) d.open = true;
  }
  ensureGlobalStyle();
  document.querySelectorAll(`.${HIGHLIGHT_CLASS}`).forEach((n) => n.classList.remove(HIGHLIGHT_CLASS));
  el.classList.add(HIGHLIGHT_CLASS);
  const reduceMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView({ block: 'center', behavior: reduceMotion ? 'auto' : 'smooth' });
}

let globalStyleAdded = false;
function ensureGlobalStyle(): void {
  if (globalStyleAdded && document.getElementById('actions-lens-global-style')) return;
  const style = document.createElement('style');
  style.id = 'actions-lens-global-style';
  style.textContent = `
.${HIGHLIGHT_CLASS} {
  outline: 2px solid var(--fgColor-danger, var(--color-danger-fg, #d1242f)) !important;
  outline-offset: -2px;
  background: var(--bgColor-danger-muted, var(--color-danger-subtle, rgba(255, 129, 130, 0.2))) !important;
  scroll-margin: 120px;
  animation: actions-lens-flash 1.2s ease-out 2;
}
@keyframes actions-lens-flash { 50% { outline-color: transparent; } }
@media (prefers-reduced-motion: reduce) { .${HIGHLIGHT_CLASS} { animation: none; } }`;
  (document.head ?? document.documentElement).append(style);
  globalStyleAdded = true;
}
