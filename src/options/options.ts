import { DEFAULT_SLOWEST_COUNT, STORAGE_KEYS, type ApiResult } from '../lib/messages';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const form = $<HTMLFormElement>('token-form');
const input = $<HTMLInputElement>('token');
const toggle = $<HTMLButtonElement>('toggle');
const testBtn = $<HTMLButtonElement>('test');
const clearBtn = $<HTMLButtonElement>('clear');
const tokenStatus = $<HTMLParagraphElement>('token-status');
const slowest = $<HTMLSelectElement>('slowest');
const displayStatus = $<HTMLParagraphElement>('display-status');

const TOKEN_SHAPE = /^(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})$/;

function setStatus(el: HTMLElement, text: string, kind: 'ok' | 'warn' | 'error' | 'info' = 'info'): void {
  el.textContent = text;
  el.dataset.kind = kind;
}

async function refresh(): Promise<void> {
  const stored = await chrome.storage.local.get([STORAGE_KEYS.token, STORAGE_KEYS.slowestCount]);
  const has = typeof stored[STORAGE_KEYS.token] === 'string' && stored[STORAGE_KEYS.token] !== '';
  // Never echo the saved token back into the page.
  input.value = '';
  input.placeholder = has ? '•••••••• (a token is saved — paste a new one to replace it)' : 'github_pat_… or ghp_…';
  clearBtn.disabled = !has;
  testBtn.textContent = has ? 'Test saved token' : 'Test (no token)';
  const n = Number(stored[STORAGE_KEYS.slowestCount] ?? DEFAULT_SLOWEST_COUNT);
  slowest.value = [...slowest.options].some((o) => o.value === String(n)) ? String(n) : String(DEFAULT_SLOWEST_COUNT);
}

form.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const token = input.value.trim();
  if (!token) {
    setStatus(tokenStatus, 'Paste a token first.', 'warn');
    return;
  }
  await chrome.storage.local.set({ [STORAGE_KEYS.token]: token });
  await refresh();
  setStatus(
    tokenStatus,
    TOKEN_SHAPE.test(token) ? 'Token saved. Testing…' : 'Saved, but this does not look like a GitHub token. Testing…',
    TOKEN_SHAPE.test(token) ? 'info' : 'warn',
  );
  await test();
});

clearBtn.addEventListener('click', async () => {
  await chrome.storage.local.remove(STORAGE_KEYS.token);
  await refresh();
  setStatus(tokenStatus, 'Token removed. Actions Lens now uses anonymous access (public repositories only).', 'ok');
});

toggle.addEventListener('click', () => {
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  toggle.textContent = show ? 'Hide' : 'Show';
  toggle.setAttribute('aria-pressed', String(show));
});

async function test(): Promise<void> {
  testBtn.disabled = true;
  try {
    const res = (await chrome.runtime.sendMessage({ type: 'api', path: '/rate_limit', fresh: true })) as ApiResult<{
      resources?: { core?: { limit?: number; remaining?: number; reset?: number } };
    }>;
    const stored = await chrome.storage.local.get(STORAGE_KEYS.token);
    const has = typeof stored[STORAGE_KEYS.token] === 'string';
    if (!res.ok) {
      setStatus(tokenStatus, res.error, 'error');
      return;
    }
    const core = res.data.resources?.core;
    const limit = core?.limit ?? res.rateLimit?.limit ?? null;
    const remaining = core?.remaining ?? res.rateLimit?.remaining ?? null;
    const usage = limit !== null ? ` ${remaining ?? '?'} of ${limit} requests left this hour.` : '';
    if (has && limit !== null && limit <= 60) {
      setStatus(tokenStatus, `GitHub accepted the request but did not apply the token (anonymous limit).${usage}`, 'warn');
    } else {
      setStatus(tokenStatus, has ? `Token works.${usage}` : `Anonymous access works.${usage}`, 'ok');
    }
  } catch (err) {
    setStatus(tokenStatus, `Test failed: ${String(err)}`, 'error');
  } finally {
    testBtn.disabled = false;
  }
}
testBtn.addEventListener('click', () => void test());

slowest.addEventListener('change', async () => {
  await chrome.storage.local.set({ [STORAGE_KEYS.slowestCount]: Number(slowest.value) });
  setStatus(displayStatus, 'Saved. Reload the GitHub tab to apply.', 'ok');
});

void refresh();
