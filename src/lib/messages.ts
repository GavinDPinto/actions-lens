import type { RateLimit } from './parse';

/** Messages from the content script / options page to the background worker. */
export type Request =
  | { type: 'api'; path: string; fresh?: boolean }
  | { type: 'log'; owner: string; repo: string; jobId: number }
  | { type: 'settings' }
  | { type: 'open-options' };

export type ErrorCode = 'rate-limit' | 'unauthorized' | 'forbidden' | 'not-found' | 'gone' | 'network' | 'bad-request' | 'other';

export type ApiResult<T = unknown> =
  | { ok: true; status: number; data: T; rateLimit: RateLimit | null }
  | { ok: false; status: number; code: ErrorCode; error: string; rateLimit: RateLimit | null };

export interface PublicSettings {
  hasToken: boolean;
  slowestCount: number;
}

export const STORAGE_KEYS = {
  token: 'githubToken',
  slowestCount: 'slowestCount',
  selectedWorkflows: 'selectedWorkflows',
  collapsed: 'panelCollapsed',
} as const;

export const DEFAULT_SLOWEST_COUNT = 3;

const SEGMENT = '[A-Za-z0-9_.-]+';
const ALLOWED_PATHS = [
  new RegExp(`^/repos/${SEGMENT}/${SEGMENT}/actions/(?:runs|jobs|workflows)(?:/[A-Za-z0-9_.%-]+)*(?:\\?[A-Za-z0-9_=&%.-]*)?$`),
  /^\/rate_limit$/,
];

/**
 * The background worker only proxies read-only Actions endpoints (and the
 * rate-limit endpoint used by the options page). Anything else is refused.
 */
export function isAllowedApiPath(path: string): boolean {
  if (path.includes('..') || path.includes('//')) return false;
  return ALLOWED_PATHS.some((re) => re.test(path));
}

export function describeApiError(status: number, rateLimit: RateLimit | null, hasToken: boolean, message?: string): { code: ErrorCode; error: string } {
  if (status === 0) return { code: 'network', error: 'Could not reach api.github.com. Check your connection.' };
  if (status === 429 || (status === 403 && rateLimit?.remaining === 0)) {
    const reset = rateLimit?.resetAt ? ` Resets at ${new Date(rateLimit.resetAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.` : '';
    const hint = hasToken ? '' : ' Add a personal access token in Actions Lens options for a higher limit.';
    return { code: 'rate-limit', error: `GitHub API rate limit reached.${reset}${hint}` };
  }
  if (status === 401) return { code: 'unauthorized', error: 'GitHub rejected the access token. Update it in Actions Lens options.' };
  if (status === 403) {
    return { code: 'forbidden', error: `GitHub refused access${message ? ` (${message})` : ''}. The token may need "Actions: read" permission or SSO authorization.` };
  }
  if (status === 404) {
    return {
      code: 'not-found',
      error: hasToken
        ? 'Not found. Check that your token can read this repository\'s Actions.'
        : 'Not found. For private repositories, add a personal access token in Actions Lens options.',
    };
  }
  if (status === 410) return { code: 'gone', error: 'These logs have expired or been deleted.' };
  if (status === 400 || status === 422) return { code: 'bad-request', error: `GitHub rejected the request (${status}).` };
  return { code: 'other', error: `GitHub API error (${status})${message ? `: ${message}` : ''}.` };
}
