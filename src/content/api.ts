import type { ApiResult, PublicSettings, Request } from '../lib/messages';
import { DEFAULT_SLOWEST_COUNT } from '../lib/messages';

/** Thrown when the extension was reloaded/updated under a still-open tab. */
export class ExtensionGoneError extends Error {
  constructor() {
    super('Actions Lens was updated or reloaded. Refresh the page to keep using it.');
  }
}

export class ApiError extends Error {
  constructor(readonly result: Extract<ApiResult, { ok: false }>) {
    super(result.error);
  }
}

async function send<T>(msg: Request): Promise<T> {
  if (typeof chrome === 'undefined' || !chrome.runtime?.id) throw new ExtensionGoneError();
  try {
    return (await chrome.runtime.sendMessage(msg)) as T;
  } catch (err) {
    if (String(err).includes('context invalidated') || !chrome.runtime?.id) throw new ExtensionGoneError();
    throw err;
  }
}

/** GET an API path through the background worker and parse the JSON body. */
export async function apiGet<T>(path: string, parse: (json: unknown) => T, fresh = false): Promise<T> {
  const res = await send<ApiResult>({ type: 'api', path, fresh });
  if (!res || typeof res !== 'object') throw new Error('No response from Actions Lens background worker.');
  if (!res.ok) throw new ApiError(res);
  return parse(res.data);
}

export async function fetchJobLog(owner: string, repo: string, jobId: number): Promise<ApiResult<string>> {
  try {
    return await send<ApiResult<string>>({ type: 'log', owner, repo, jobId });
  } catch (err) {
    if (err instanceof ExtensionGoneError) throw err;
    return { ok: false, status: 0, code: 'other', error: String(err), rateLimit: null };
  }
}

export async function getSettings(): Promise<PublicSettings> {
  try {
    const s = await send<PublicSettings>({ type: 'settings' });
    if (s && typeof s.hasToken === 'boolean') return s;
  } catch {
    /* fall through to defaults */
  }
  return { hasToken: false, slowestCount: DEFAULT_SLOWEST_COUNT };
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

export async function openOptions(): Promise<void> {
  try {
    await send({ type: 'open-options' });
  } catch {
    /* extension gone: nothing to open */
  }
}
