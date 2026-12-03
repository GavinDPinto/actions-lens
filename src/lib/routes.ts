/** Which GitHub page we are on, derived from the URL path alone. */
export type Route =
  | { kind: 'run'; owner: string; repo: string; runId: number; attempt: number | null; jobId: number | null }
  | { kind: 'workflow'; owner: string; repo: string; workflow: string }
  | { kind: 'actions'; owner: string; repo: string }
  | { kind: 'none' };

// Top-level github.com paths that look like /owner/repo but are not repositories.
const RESERVED_OWNERS = new Set([
  'orgs', 'settings', 'marketplace', 'sponsors', 'features', 'enterprise', 'topics',
  'apps', 'notifications', 'search', 'explore', 'login', 'logout', 'new', 'organizations',
  'codespaces', 'pulls', 'issues', 'collections', 'trending', 'about', 'pricing', 'site',
]);

const NAME = /^[A-Za-z0-9_.-]+$/;
const ID = /^\d+$/;

export function parseRoute(pathname: string): Route {
  const parts = pathname.split('/').filter(Boolean).map(safeDecode);
  if (parts.length < 3) return { kind: 'none' };
  const [owner, repo, section, ...rest] = parts;
  if (!NAME.test(owner) || !NAME.test(repo) || RESERVED_OWNERS.has(owner.toLowerCase())) return { kind: 'none' };
  if (section !== 'actions') return { kind: 'none' };

  if (rest.length === 0) return { kind: 'actions', owner, repo };

  if (rest[0] === 'workflows' && rest.length === 2 && rest[1]) {
    return { kind: 'workflow', owner, repo, workflow: rest[1] };
  }

  if (rest[0] === 'runs' && rest[1] && ID.test(rest[1])) {
    const runId = Number(rest[1]);
    const tail = rest.slice(2);
    if (tail.length === 0) return { kind: 'run', owner, repo, runId, attempt: null, jobId: null };
    if (tail.length === 2 && tail[0] === 'attempts' && ID.test(tail[1])) {
      return { kind: 'run', owner, repo, runId, attempt: Number(tail[1]), jobId: null };
    }
    if (tail.length === 2 && tail[0] === 'job' && ID.test(tail[1])) {
      return { kind: 'run', owner, repo, runId, attempt: null, jobId: Number(tail[1]) };
    }
  }
  return { kind: 'none' };
}

/** Stable identity for a route; a change means "tear down and rebuild the UI". */
export function routeKey(route: Route): string {
  switch (route.kind) {
    case 'run':
      return `run:${route.owner}/${route.repo}/${route.runId}/a${route.attempt ?? ''}/j${route.jobId ?? ''}`;
    case 'workflow':
      return `workflow:${route.owner}/${route.repo}/${route.workflow}`;
    case 'actions':
      return `actions:${route.owner}/${route.repo}`;
    default:
      return 'none';
  }
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
