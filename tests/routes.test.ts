import { describe, expect, it } from 'vitest';
import { describeApiError, isAllowedApiPath } from '../src/lib/messages';
import { parseRoute, routeKey } from '../src/lib/routes';

describe('parseRoute', () => {
  it.each([
    ['/octo/app/actions/runs/123', { kind: 'run', owner: 'octo', repo: 'app', runId: 123, attempt: null, jobId: null }],
    ['/octo/app/actions/runs/123/', { kind: 'run', owner: 'octo', repo: 'app', runId: 123, attempt: null, jobId: null }],
    ['/octo/app/actions/runs/123/attempts/2', { kind: 'run', owner: 'octo', repo: 'app', runId: 123, attempt: 2, jobId: null }],
    ['/octo/app/actions/runs/123/job/456', { kind: 'run', owner: 'octo', repo: 'app', runId: 123, attempt: null, jobId: 456 }],
    ['/octo/my.app-2/actions/workflows/ci.yml', { kind: 'workflow', owner: 'octo', repo: 'my.app-2', workflow: 'ci.yml' }],
    ['/octo/app/actions', { kind: 'actions', owner: 'octo', repo: 'app' }],
  ])('%s', (path, route) => {
    expect(parseRoute(path)).toEqual(route);
  });

  it.each([
    '/',
    '/octo/app',
    '/octo/app/pulls',
    '/octo/app/actions/runs/abc',
    '/octo/app/actions/runs/123/usage',
    '/octo/app/actions/runs/123/workflow',
    '/orgs/octo/actions',
    '/settings/actions/runs/1',
    '/octo/app/actions/new',
  ])('ignores %s', (path) => {
    expect(parseRoute(path).kind).toBe('none');
  });

  it('gives distinct keys per page', () => {
    const keys = ['/o/r/actions/runs/1', '/o/r/actions/runs/1/attempts/2', '/o/r/actions/runs/1/job/5', '/o/r/actions', '/o/r/actions/workflows/a.yml'].map(
      (p) => routeKey(parseRoute(p)),
    );
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('isAllowedApiPath', () => {
  it.each([
    '/repos/octo/app/actions/runs/123',
    '/repos/octo/app/actions/runs/123/attempts/2/jobs?per_page=100&page=1',
    '/repos/octo/app/actions/runs/123/jobs?filter=all&per_page=100&page=1',
    '/repos/octo/app/actions/jobs/456/logs',
    '/repos/octo/app/actions/workflows?per_page=100',
    '/repos/octo/my.app/actions/workflows/ci.yml/runs?per_page=20&exclude_pull_requests=true',
    '/rate_limit',
  ])('allows %s', (p) => expect(isAllowedApiPath(p)).toBe(true));

  it.each([
    '/user',
    '/repos/octo/app/contents/secret.txt',
    '/repos/octo/app/actions/secrets',
    '/repos/octo/app/actions/../../../user',
    '//evil.example/repos/a/b/actions/runs',
    'https://evil.example/repos/a/b/actions/runs/1',
    '/repos/octo/app/actions/runs/1#x',
  ])('refuses %s', (p) => expect(isAllowedApiPath(p)).toBe(false));
});

describe('describeApiError', () => {
  it('explains rate limits with and without a token', () => {
    const rl = { limit: 60, remaining: 0, resetAt: Date.UTC(2026, 9, 1, 13) };
    expect(describeApiError(403, rl, false)).toMatchObject({ code: 'rate-limit' });
    expect(describeApiError(403, rl, false).error).toContain('personal access token');
    expect(describeApiError(429, null, true).error).not.toContain('personal access token');
  });
  it('maps other statuses', () => {
    expect(describeApiError(401, null, true).code).toBe('unauthorized');
    expect(describeApiError(403, { limit: 5000, remaining: 10, resetAt: null }, true).code).toBe('forbidden');
    expect(describeApiError(404, null, false).error).toContain('private repositories');
    expect(describeApiError(410, null, false).code).toBe('gone');
    expect(describeApiError(0, null, false).code).toBe('network');
    expect(describeApiError(500, null, false, 'Server Error')).toMatchObject({ code: 'other', error: 'GitHub API error (500): Server Error.' });
  });
});
