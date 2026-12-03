import css from './styles.css?inline';
import { findAnchor, MAIN_ANCHORS } from './dom';

type Child = Node | string | number | null | undefined | false;
type Props = {
  class?: string;
  text?: string;
  attrs?: Record<string, string | number | boolean | null | undefined>;
  style?: Record<string, string>;
  on?: Partial<{ [K in keyof HTMLElementEventMap]: (ev: HTMLElementEventMap[K]) => void }>;
};

/** Tiny element builder. Text is always set via textContent, never parsed as HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props.class) el.className = props.class;
  if (props.text !== undefined) el.textContent = props.text;
  for (const [k, v] of Object.entries(props.attrs ?? {})) {
    if (v === null || v === undefined || v === false) continue;
    el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const [k, v] of Object.entries(props.style ?? {})) el.style.setProperty(k, v);
  for (const [k, fn] of Object.entries(props.on ?? {})) el.addEventListener(k, fn as EventListener);
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(typeof c === 'number' ? String(c) : c);
  }
  return el;
}

// ---- Theme ---------------------------------------------------------------

export type Theme = 'light' | 'dark';

/** Mirrors GitHub's own theme choice: html[data-color-mode], or the OS setting when it is "auto". */
export function detectTheme(doc: Document = document): Theme {
  const html = doc.documentElement;
  const mode = html.getAttribute('data-color-mode');
  if (mode === 'dark' || mode === 'light') return mode;
  const prefersDark = typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;
  return prefersDark ? 'dark' : 'light';
}

const themedHosts = new Set<HTMLElement>();
let themeWatching = false;

function applyTheme(): void {
  const theme = detectTheme();
  for (const host of themedHosts) host.setAttribute('data-theme', theme);
}

function watchTheme(): void {
  if (themeWatching) return;
  themeWatching = true;
  new MutationObserver(applyTheme).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-color-mode', 'data-light-theme', 'data-dark-theme'],
  });
  try {
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
  } catch {
    /* very old engines */
  }
}

// ---- Panel host ----------------------------------------------------------

/**
 * A shadow-DOM container for one of our panels. Shadow DOM keeps GitHub's CSS
 * out and ours in, while GitHub's theme custom properties still inherit
 * through, so the panel follows light/dark/dimmed/high-contrast themes.
 */
export class PanelHost {
  readonly host: HTMLElement;
  readonly root: ShadowRoot;
  readonly mount: HTMLElement;
  floating = false;

  constructor(name: string) {
    this.host = h('div', { attrs: { id: `actions-lens-${name}`, 'data-actions-lens': name } });
    this.root = this.host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = css;
    this.mount = h('div', { class: 'al-root' });
    this.root.append(style, this.mount);
    themedHosts.add(this.host);
    watchTheme();
    applyTheme();
  }

  /** Inserts the panel at the top of GitHub's main column, or floats it if that column cannot be found. */
  attach(anchors: readonly string[] = MAIN_ANCHORS): void {
    const anchor = findAnchor(anchors);
    if (anchor) {
      anchor.prepend(this.host);
      this.floating = false;
    } else {
      (document.body ?? document.documentElement).append(this.host);
      this.floating = true;
    }
    this.host.toggleAttribute('data-floating', this.floating);
    applyTheme();
  }

  get attached(): boolean {
    return this.host.isConnected;
  }

  destroy(): void {
    themedHosts.delete(this.host);
    this.host.remove();
  }
}

// ---- Tooltip -------------------------------------------------------------

/** One hover/focus tooltip for every descendant carrying a `data-tip` attribute. */
export function installTooltip(root: ShadowRoot, container: HTMLElement): void {
  const tip = h('div', { class: 'al-tip', attrs: { role: 'tooltip', hidden: true } });
  container.append(tip);
  let current: HTMLElement | null = null;

  const show = (target: HTMLElement, x?: number, y?: number) => {
    const text = target.getAttribute('data-tip');
    if (!text) return;
    current = target;
    tip.textContent = text;
    tip.hidden = false;
    const r = target.getBoundingClientRect();
    const px = x ?? r.left + r.width / 2;
    const py = y ?? r.top;
    const w = tip.offsetWidth;
    const hgt = tip.offsetHeight;
    const left = Math.min(Math.max(8, px - w / 2), window.innerWidth - w - 8);
    const top = py - hgt - 12 > 8 ? py - hgt - 12 : (y ?? r.bottom) + 16;
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
  };
  const hide = () => {
    current = null;
    tip.hidden = true;
  };
  const tipTarget = (ev: Event) => (ev.target instanceof Element ? ev.target.closest<HTMLElement>('[data-tip]') : null);

  container.addEventListener('pointermove', (ev) => {
    const t = tipTarget(ev);
    if (t) show(t, ev.clientX, ev.clientY);
    else if (current) hide();
  });
  container.addEventListener('pointerleave', hide);
  container.addEventListener('focusin', (ev) => {
    const t = tipTarget(ev);
    if (t) show(t);
  });
  container.addEventListener('focusout', hide);
  root.addEventListener('scroll', hide, true);
  window.addEventListener('scroll', hide, { passive: true });
}

// ---- Clipboard -----------------------------------------------------------

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    /* fall back below */
  }
  try {
    const ta = h('textarea', { attrs: { readonly: true }, style: { position: 'fixed', top: '-1000px', opacity: '0' } });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/** Shown when the browser refuses clipboard access: lets the user copy by hand. */
export function showCopyDialog(container: HTMLElement, text: string): void {
  container.querySelector('.al-dialog')?.remove();
  const ta = h('textarea', { class: 'al-dialog-text', attrs: { readonly: true, 'aria-label': 'Failure context' } });
  ta.value = text;
  const close = () => dialog.remove();
  const dialog = h(
    'div',
    { class: 'al-dialog', attrs: { role: 'dialog', 'aria-label': 'Copy failure context' } },
    h('p', { text: 'Your browser blocked automatic copying. Press Ctrl+C / ⌘C, or use the button.' }),
    ta,
    h(
      'div',
      { class: 'al-dialog-actions' },
      h('button', {
        class: 'al-btn al-btn-primary',
        text: 'Copy',
        attrs: { type: 'button' },
        on: {
          click: async () => {
            if (await copyText(text)) close();
          },
        },
      }),
      h('button', { class: 'al-btn', text: 'Close', attrs: { type: 'button' }, on: { click: close } }),
    ),
  );
  dialog.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') close();
  });
  container.append(dialog);
  ta.focus();
  ta.select();
}

// ---- Status glyphs ---------------------------------------------------------

export interface StatusInfo {
  key: 'success' | 'failure' | 'cancelled' | 'skipped' | 'running' | 'queued' | 'neutral';
  glyph: string;
  label: string;
}

export function statusInfo(status: string, conclusion: string | null): StatusInfo {
  if (status !== 'completed') {
    return status === 'in_progress'
      ? { key: 'running', glyph: '●', label: 'In progress' }
      : { key: 'queued', glyph: '○', label: status === 'waiting' ? 'Waiting' : 'Queued' };
  }
  switch (conclusion) {
    case 'success':
      return { key: 'success', glyph: '✓', label: 'Succeeded' };
    case 'failure':
    case 'startup_failure':
      return { key: 'failure', glyph: '✕', label: 'Failed' };
    case 'timed_out':
      return { key: 'failure', glyph: '✕', label: 'Timed out' };
    case 'cancelled':
      return { key: 'cancelled', glyph: '⊘', label: 'Cancelled' };
    case 'skipped':
      return { key: 'skipped', glyph: '⤼', label: 'Skipped' };
    default:
      return { key: 'neutral', glyph: '–', label: conclusion ? conclusion.replace(/_/g, ' ') : 'Unknown' };
  }
}
