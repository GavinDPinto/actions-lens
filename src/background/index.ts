/**
 * Background service worker: the only place that talks to api.github.com and
 * the only place that reads the access token. Content scripts ask for data by
 * message; the token never enters the github.com page.
 */
import { describeApiError, isAllowedApiPath, STORAGE_KEYS, DEFAULT_SLOWEST_COUNT, type ApiResult, type PublicSettings, type Request } from '../lib/messages';
import { parseRateLimitHeaders, type RateLimit } from '../lib/parse';

const API = 'https://api.github.com';
const CACHE_TTL_MS = 20_000;
const MAX_LOG_CHARS = 20_000_000;

const cache = new Map<string, { expires: number; result: ApiResult }>();
const logCache = new Map<string, { expires: number; result: ApiResult<string> }>();

async function getToken(): Promise<string | null> {
  const stored = await chrome.storage.local.get(STORAGE_KEYS.token);
  const token = stored[STORAGE_KEYS.token];
  return typeof token === 'string' && token.trim() ? token.trim() : null;
}

async function getSettings(): Promise<PublicSettings> {
  const stored = await chrome.storage.local.get([STORAGE_KEYS.token, STORAGE_KEYS.slowestCount]);
  const n = Number(stored[STORAGE_KEYS.slowestCount]);
  const token: unknown = stored[STORAGE_KEYS.token];
  return {
    hasToken: typeof token === 'string' && token.trim() !== '',
    slowestCount: Number.isInteger(n) && n >= 0 && n <= 10 ? n : DEFAULT_SLOWEST_COUNT,
  };
}

function headers(token: string | null): HeadersInit {
  const h: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

async function failure<T>(res: Response | null, token: string | null): Promise<ApiResult<T>> {
  const rateLimit: RateLimit | null = res ? parseRateLimitHeaders((n) => res.headers.get(n)) : null;
  let message: string | undefined;
  if (res) {
    try {
      const body = await res.json();
      if (body && typeof body.message === 'string') message = body.message;
    } catch {
      /* not JSON */
    }
  }
  return { ok: false, status: res?.status ?? 0, rateLimit, ...describeApiError(res?.status ?? 0, rateLimit, token !== null, message) };
}

async function apiGet(path: string, fresh = false): Promise<ApiResult> {
  if (!isAllowedApiPath(path)) {
    return { ok: false, status: 0, code: 'bad-request', error: 'Request not allowed.', rateLimit: null };
  }
  const hit = cache.get(path);
  if (!fresh && hit && hit.expires > Date.now()) return hit.result;

  const token = await getToken();
  let res: Response;
  try {
    res = await fetch(API + path, { headers: headers(token), credentials: 'omit', cache: 'no-store' });
  } catch {
    return failure(null, token);
  }
  if (!res.ok) return failure(res, token);
  const rateLimit = parseRateLimitHeaders((n) => res.headers.get(n));
  let data: unknown;
  try {
    data = await res.json();
  } catch {
    return { ok: false, status: res.status, code: 'other', error: 'GitHub returned an unreadable response.', rateLimit };
  }
  const result: ApiResult = { ok: true, status: res.status, data, rateLimit };
  cache.set(path, { expires: Date.now() + CACHE_TTL_MS, result });
  if (cache.size > 100) cache.delete(cache.keys().next().value as string);
  return result;
}

/**
 * Full plain-text log of one job. GitHub answers with a redirect to signed
 * blob storage; if that hop is refused (it is outside our host permissions),
 * the caller falls back to reading the log lines rendered on the page.
 */
async function jobLog(owner: string, repo: string, jobId: number): Promise<ApiResult<string>> {
  const path = `/repos/${owner}/${repo}/actions/jobs/${jobId}/logs`;
  if (!Number.isInteger(jobId) || !isAllowedApiPath(path)) {
    return { ok: false, status: 0, code: 'bad-request', error: 'Request not allowed.', rateLimit: null };
  }
  const hit = logCache.get(path);
  if (hit && hit.expires > Date.now()) return hit.result;

  const token = await getToken();
  let res: Response;
  try {
    res = await fetch(API + path, { headers: headers(token), credentials: 'omit', redirect: 'follow' });
  } catch {
    return { ok: false, status: 0, code: 'network', error: 'The log download was blocked or failed.', rateLimit: null };
  }
  if (!res.ok) return failure(res, token);
  let text = await res.text();
  if (text.length > MAX_LOG_CHARS) text = text.slice(0, MAX_LOG_CHARS);
  const result: ApiResult<string> = { ok: true, status: res.status, data: text, rateLimit: null };
  logCache.set(path, { expires: Date.now() + 5 * 60_000, result });
  while (logCache.size > 3) logCache.delete(logCache.keys().next().value as string);
  return result;
}

async function handle(msg: Request): Promise<unknown> {
  switch (msg?.type) {
    case 'api':
      return apiGet(String(msg.path), Boolean(msg.fresh));
    case 'log':
      return jobLog(String(msg.owner), String(msg.repo), Number(msg.jobId));
    case 'settings':
      return getSettings();
    case 'open-options':
      await chrome.runtime.openOptionsPage();
      return { ok: true };
    default:
      return { ok: false, status: 0, code: 'bad-request', error: 'Unknown request.', rateLimit: null };
  }
}

chrome.runtime.onMessage.addListener((msg: Request, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  handle(msg).then(sendResponse, (err: unknown) =>
    sendResponse({ ok: false, status: 0, code: 'other', error: String(err), rateLimit: null }),
  );
  return true; // async response
});

chrome.storage.onChanged.addListener((changes, area) => {
  // A new token can change what is visible; drop cached responses.
  if (area === 'local' && STORAGE_KEYS.token in changes) {
    cache.clear();
    logCache.clear();
  }
});

chrome.action.onClicked.addListener(() => {
  void chrome.runtime.openOptionsPage();
});
