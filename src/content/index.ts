/**
 * Content script entry. GitHub is a single-page app (Turbo, with older pjax
 * and React routes mixed in), so the script is injected once per tab and must
 * notice URL changes and DOM swaps on its own:
 *  - Turbo/pjax/soft-nav events and popstate trigger a re-sync;
 *  - a MutationObserver catches everything else (new routes, and GitHub
 *    replacing the container our panel lived in).
 * Every sync is wrapped so a markup change on GitHub's side can never break the page.
 */
import { parseRoute, routeKey } from '../lib/routes';
import { RunFeature } from './run';
import { WorkflowFeature } from './workflow';

interface Feature {
  start(): void;
  readonly mounted: boolean;
  ensureMounted(): void;
  destroy(): void;
}

let current: { key: string; feature: Feature } | null = null;
let lastHref = '';
let timer: ReturnType<typeof setTimeout> | null = null;

function sync(): void {
  timer = null;
  lastHref = location.href;
  try {
    const route = parseRoute(location.pathname);
    const key = routeKey(route);
    if (current && current.key === key) {
      current.feature.ensureMounted();
      return;
    }
    current?.feature.destroy();
    current = null;
    let feature: Feature | null = null;
    if (route.kind === 'run') feature = new RunFeature(route);
    else if (route.kind === 'workflow' || route.kind === 'actions') feature = new WorkflowFeature(route);
    if (feature) {
      current = { key, feature };
      feature.start();
    }
  } catch (err) {
    console.warn('[Actions Lens] could not update the page:', err);
  }
}

function schedule(delay = 150): void {
  // Never push a pending sync back: a streaming log mutates the DOM constantly
  // and would otherwise starve it forever.
  if (timer) return;
  timer = setTimeout(sync, delay);
}

function onMutations(): void {
  // Cheap checks only: this runs on every DOM change, including streaming logs.
  if (location.href !== lastHref) schedule(100);
  else if (current && !current.feature.mounted) schedule(250);
}

function init(): void {
  if ((window as unknown as { __actionsLens?: boolean }).__actionsLens) return; // injected twice
  (window as unknown as { __actionsLens?: boolean }).__actionsLens = true;

  for (const ev of ['turbo:load', 'turbo:render', 'pjax:end', 'soft-nav:end', 'soft-nav:react-done']) {
    document.addEventListener(ev, () => schedule(50));
  }
  window.addEventListener('popstate', () => schedule(50));
  new MutationObserver(onMutations).observe(document.documentElement, { childList: true, subtree: true });
  sync();
}

init();
