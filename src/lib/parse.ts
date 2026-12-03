/**
 * Defensive parsers for GitHub REST API responses. The API is stable, but we
 * never trust shapes blindly: bad entries are dropped rather than crashing the UI.
 */

export interface Step {
  name: string;
  number: number;
  status: string;
  conclusion: string | null;
  startedAt: string | null;
  completedAt: string | null;
}

export interface Job {
  id: number;
  runId: number;
  runAttempt: number;
  name: string;
  status: string;
  conclusion: string | null;
  startedAt: string | null;
  completedAt: string | null;
  htmlUrl: string | null;
  steps: Step[];
}

export interface Run {
  id: number;
  name: string;
  displayTitle: string;
  runNumber: number;
  runAttempt: number;
  status: string;
  conclusion: string | null;
  event: string;
  headBranch: string | null;
  headSha: string;
  path: string;
  htmlUrl: string;
  createdAt: string | null;
  runStartedAt: string | null;
  updatedAt: string | null;
  workflowId: number | null;
}

export interface Workflow {
  id: number;
  name: string;
  path: string;
  state: string;
}

export class ParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ParseError';
  }
}

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}
function strOrNull(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null;
}
function int(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export function parseStep(raw: unknown): Step | null {
  if (!isObj(raw)) return null;
  const number = int(raw.number);
  if (number === null) return null;
  return {
    name: str(raw.name, `Step ${number}`),
    number,
    status: str(raw.status, 'unknown'),
    conclusion: strOrNull(raw.conclusion),
    startedAt: strOrNull(raw.started_at),
    completedAt: strOrNull(raw.completed_at),
  };
}

export function parseJob(raw: unknown): Job | null {
  if (!isObj(raw)) return null;
  const id = int(raw.id);
  if (id === null) return null;
  const steps = Array.isArray(raw.steps)
    ? raw.steps.map(parseStep).filter((s): s is Step => s !== null).sort((a, b) => a.number - b.number)
    : [];
  return {
    id,
    runId: int(raw.run_id) ?? 0,
    runAttempt: int(raw.run_attempt) ?? 1,
    name: str(raw.name, `Job ${id}`),
    status: str(raw.status, 'unknown'),
    conclusion: strOrNull(raw.conclusion),
    startedAt: strOrNull(raw.started_at),
    completedAt: strOrNull(raw.completed_at),
    htmlUrl: strOrNull(raw.html_url),
    steps,
  };
}

/** `GET /repos/{o}/{r}/actions/runs/{id}/jobs` (and the attempts variant). */
export function parseJobs(json: unknown): { totalCount: number; jobs: Job[] } {
  if (!isObj(json) || !Array.isArray(json.jobs)) throw new ParseError('Expected an object with a "jobs" array');
  const jobs = json.jobs.map(parseJob).filter((j): j is Job => j !== null);
  return { totalCount: int(json.total_count) ?? jobs.length, jobs };
}

export function parseRun(json: unknown): Run | null {
  if (!isObj(json)) return null;
  const id = int(json.id);
  if (id === null) return null;
  return {
    id,
    name: str(json.name, 'Workflow'),
    displayTitle: str(json.display_title, str(json.name)),
    runNumber: int(json.run_number) ?? 0,
    runAttempt: int(json.run_attempt) ?? 1,
    status: str(json.status, 'unknown'),
    conclusion: strOrNull(json.conclusion),
    event: str(json.event),
    headBranch: strOrNull(json.head_branch),
    headSha: str(json.head_sha),
    path: str(json.path),
    htmlUrl: str(json.html_url),
    createdAt: strOrNull(json.created_at),
    runStartedAt: strOrNull(json.run_started_at),
    updatedAt: strOrNull(json.updated_at),
    workflowId: int(json.workflow_id),
  };
}

/** Like parseRun, but throws: used for the single-run endpoint where a bad body is an error. */
export function parseRunStrict(json: unknown): Run {
  const run = parseRun(json);
  if (!run) throw new ParseError('Expected a workflow run object with a numeric "id"');
  return run;
}

/** `GET /repos/{o}/{r}/actions/workflows/{id}/runs`. */
export function parseRuns(json: unknown): { totalCount: number; runs: Run[] } {
  if (!isObj(json) || !Array.isArray(json.workflow_runs)) {
    throw new ParseError('Expected an object with a "workflow_runs" array');
  }
  const runs = json.workflow_runs.map(parseRun).filter((r): r is Run => r !== null);
  return { totalCount: int(json.total_count) ?? runs.length, runs };
}

/** `GET /repos/{o}/{r}/actions/workflows`. */
export function parseWorkflows(json: unknown): Workflow[] {
  if (!isObj(json) || !Array.isArray(json.workflows)) throw new ParseError('Expected an object with a "workflows" array');
  const out: Workflow[] = [];
  for (const raw of json.workflows) {
    if (!isObj(raw)) continue;
    const id = int(raw.id);
    if (id === null) continue;
    out.push({ id, name: str(raw.name, `Workflow ${id}`), path: str(raw.path), state: str(raw.state, 'active') });
  }
  return out;
}

/** The file name GitHub uses in `/actions/workflows/<file>` URLs and accepts as a workflow id. */
export function workflowFileName(path: string): string {
  const clean = path.split('@')[0];
  return clean.slice(clean.lastIndexOf('/') + 1);
}

export interface RateLimit {
  limit: number | null;
  remaining: number | null;
  resetAt: number | null; // epoch ms
}

export function parseRateLimitHeaders(get: (name: string) => string | null): RateLimit {
  const n = (name: string) => {
    const v = get(name);
    if (v === null || v.trim() === '') return null;
    const parsed = Number(v);
    return Number.isFinite(parsed) ? parsed : null;
  };
  const reset = n('x-ratelimit-reset');
  return { limit: n('x-ratelimit-limit'), remaining: n('x-ratelimit-remaining'), resetAt: reset === null ? null : reset * 1000 };
}
