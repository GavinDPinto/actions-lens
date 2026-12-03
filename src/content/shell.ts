import { STORAGE_KEYS } from '../lib/messages';
import { h, type PanelHost } from './ui';

export type StatusKind = 'info' | 'ok' | 'warn' | 'error';

export interface PanelShell {
  setHeader(subtitle: string | Node, actions: HTMLElement[]): void;
  setStatus(text: string, kind?: StatusKind): void;
  setBody(body: Node): void;
}

const LOGO_SVG = `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="currentColor"><rect x="1" y="3" width="8" height="2" rx="1"/><rect x="1" y="7" width="12" height="2" rx="1"/><rect x="1" y="11" width="5" height="2" rx="1"/><circle cx="12" cy="11.5" r="2.4" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M13.7 13.2l1.6 1.6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`;

/** Shared frame for every panel: header with title/actions, a status line and a body. */
export function panelShell(host: PanelHost, opts: { onRefresh: () => void; title?: string }): PanelShell {
  const panel = h('section', { class: 'al-panel', attrs: { 'aria-label': 'Actions Lens' } });
  const logo = h('span', { class: 'al-logo' });
  logo.innerHTML = LOGO_SVG; // static, trusted markup
  const sub = h('span', { class: 'al-sub' });
  const extra = h('span', { class: 'al-actions' });
  const status = h('div', { class: 'al-status', attrs: { role: 'status', 'aria-live': 'polite' } });
  const body = h('div', { class: 'al-body' });

  const collapseBtn = h('button', {
    class: 'al-btn al-btn-icon',
    attrs: { type: 'button', 'aria-label': 'Collapse Actions Lens panel', 'aria-expanded': 'true', title: 'Collapse' },
    text: '−',
  });
  const setCollapsed = (collapsed: boolean, persist: boolean) => {
    panel.toggleAttribute('data-collapsed', collapsed);
    collapseBtn.textContent = collapsed ? '+' : '−';
    collapseBtn.setAttribute('aria-expanded', String(!collapsed));
    collapseBtn.setAttribute('aria-label', `${collapsed ? 'Expand' : 'Collapse'} Actions Lens panel`);
    collapseBtn.title = collapsed ? 'Expand' : 'Collapse';
    if (persist) {
      try {
        void chrome.storage.local.set({ [STORAGE_KEYS.collapsed]: collapsed });
      } catch {
        /* extension context gone */
      }
    }
  };
  collapseBtn.addEventListener('click', () => setCollapsed(!panel.hasAttribute('data-collapsed'), true));
  try {
    chrome.storage.local.get(STORAGE_KEYS.collapsed).then(
      (s) => setCollapsed(s[STORAGE_KEYS.collapsed] === true, false),
      () => {},
    );
  } catch {
    /* extension context gone */
  }

  const refreshBtn = h('button', {
    class: 'al-btn al-btn-icon',
    text: '↻',
    attrs: { type: 'button', 'aria-label': 'Refresh data', title: 'Refresh' },
    on: { click: opts.onRefresh },
  });

  panel.append(
    h(
      'header',
      { class: 'al-header' },
      h('div', { class: 'al-title' }, logo, h('strong', { text: opts.title ?? 'Actions Lens' }), sub),
      h('div', { class: 'al-actions' }, extra, refreshBtn, collapseBtn),
    ),
    status,
    body,
  );
  host.mount.append(panel);

  return {
    setHeader(subtitle, actions) {
      sub.replaceChildren(subtitle);
      extra.replaceChildren(...actions);
    },
    setStatus(text, kind = 'info') {
      status.textContent = text;
      status.setAttribute('data-kind', kind);
    },
    setBody(node) {
      body.replaceChildren(node);
    },
  };
}
