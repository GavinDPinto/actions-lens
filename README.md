# Actions Lens

A Chrome extension that makes GitHub Actions run pages faster to read and debug.

![Timing panel on a workflow run](store/screenshots/1-timing-light.png)

## Features

**On a workflow run or job page**

- **Timing panel**: a horizontal bar chart of every job and step on one shared time axis, so you can see what ran in parallel and what took longest. The slowest steps in the run are tinted and ranked (#1 is the slowest). Hover a bar for exact timings; click a step to open it in GitHub's log view.
- **Jump to first error**: opens the failing job, expands the failing step, and scrolls to the first line that looks like an error. It recognises `Error:` (and `TypeError:` etc.), `FAILED`/`FAIL`, `npm ERR!`/`npm error`, non-zero `exit code`, Python `Traceback`, Go/Rust `panic`, compiler `error:`, `[ERROR]` and `fatal:`. The `Run …` command echo at the top of each step is skipped, so a script that merely contains `echo "Error: …"` is not reported as the error.
- **Copy failure context**: copies Markdown with the failing job and step, about 40 numbered log lines around the first error (marked with `>`), the workflow file path, the commit SHA, the branch and event, and links to the run and job. Paste it into an issue or a chat with an AI assistant.

**On the Actions tab**

- **Last 20 runs** of a workflow: success rate, median duration, whether runs are getting faster or slower and passing more or less often (newer half compared with older half), and a column chart of each run, where height is duration and colour is outcome. On the "All workflows" page, pick the workflow from the dropdown; the choice is remembered per repository.

The panels follow GitHub's theme (light, dark, dimmed, high contrast) by using GitHub's own colour variables.

| Jump to first error | Workflow summary | Dark theme |
| --- | --- | --- |
| ![](store/screenshots/2-jump-to-error.png) | ![](store/screenshots/3-workflow-summary.png) | ![](store/screenshots/4-timing-dark.png) |

## Install

### From source

```bash
npm ci
```

```bash
npm run build
```

Then open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and choose the `dist/` folder.

### Access token (optional)

Without a token, Actions Lens works on **public repositories** with GitHub's anonymous limit of 60 API requests per hour. A run page uses 2–3 requests; copying failure context uses 1 more for the log.

To read private repositories, or to raise the limit to 5,000 per hour, click the toolbar icon (or go to the extension's **Options**) and paste a token:

- **Fine-grained token (recommended):** choose the repositories, then grant *Repository permissions → Actions: Read-only*. Nothing else is needed.
- **Classic token:** no scopes for public repositories, or `repo` for private ones.
- If your organization uses SAML SSO, authorize the token for it.

The token is stored in `chrome.storage.local` on your machine. Only the background service worker reads it, and it is sent only to `api.github.com`. Content scripts on github.com never see it. With a token, in-progress runs also refresh every 30 seconds.

## Permissions

| Permission | Why |
| --- | --- |
| `storage` | Saves your token and display preferences locally. |
| Host `https://api.github.com/*` | Reads workflow runs, jobs, step timings and job logs through the GitHub REST API. |
| Content script on `https://github.com/*` | Draws the panels on Actions pages. It matches all of github.com because GitHub navigates between pages without reloading, so a tab that starts on a repository's home page can move to its Actions tab later. On any other page the script only watches the URL. |

There is no other network access, no analytics and no remote code. See [PRIVACY.md](PRIVACY.md).

## How it works

```
github.com tab                                    extension
┌──────────────────────────────┐   message    ┌─────────────────────────────┐
│ content script               │ ───────────▶ │ background service worker   │
│  • watches URL / DOM changes │              │  • adds the token           │──▶ api.github.com
│  • draws panels (shadow DOM) │ ◀─────────── │  • allow-lists API paths    │
│  • reads/highlights log DOM  │   JSON/text  │  • 20 s response cache      │
└──────────────────────────────┘              └─────────────────────────────┘
```

- **SPA navigation.** GitHub swaps pages with Turbo (and some React routes) rather than reloading. The content script listens for `turbo:load`, `turbo:render`, `pjax:end`, `soft-nav:*` and `popstate`, and a `MutationObserver` catches anything else: a changed URL, or GitHub replacing the container the panel lived in, which triggers a re-mount from cached data.
- **Failing gracefully.** Everything that depends on GitHub's markup is in [`src/content/dom.ts`](src/content/dom.ts), with fallback selectors. If the main column cannot be found, the panel floats in the corner instead. If step or log-line elements cannot be found, jump-to-error falls back to the API log and GitHub's `#step:N:L` line anchors. Every route change runs inside `try/catch`, so a markup change can disable a feature but cannot break the page.
- **Logs.** The full job log comes from `GET /repos/{owner}/{repo}/actions/jobs/{id}/logs`. GitHub answers that request by redirecting to a signed storage URL on another host. If Chrome refuses that redirect (the extension deliberately has no permission for storage hosts), Actions Lens reads the lines GitHub renders on the job page instead, expanding the failing step itself. On the run summary page, where no log is rendered, the copied Markdown then says to open the job page and copy again.
- **Step boundaries in the raw log** come from the API's step timestamps (1-second precision), refined using the `##[group]Run …` header and the `Post job cleanup.` line that start each step.
- **Pure logic** (error detection, duration math, API parsing, Markdown) is in `src/lib/` with no browser dependencies, which is what the unit tests cover.

```
src/
  lib/          routes, parse (API), duration (timing/stats), errors (log scanning), failure (Markdown), messages
  background/   service worker: API proxy and token handling
  content/      entry/router, run page, workflow summary, chart, DOM helpers, UI + styles
  options/      options page
tests/          Vitest unit tests + fixtures (API JSON, a raw job log)
scripts/        build, zip, smoke test, image generation
store/          Web Store listing text, screenshots, promo tile
```

## Development

| Command | What it does |
| --- | --- |
| `npm test` | Unit tests (Vitest): log error detection, duration math, API parsing, Markdown, routes, DOM helpers (jsdom). |
| `npm run typecheck` | TypeScript, for the extension and the tests. |
| `npm run build` | Builds `dist/`: `content.js` (one IIFE file, as content scripts cannot be ES modules), `background.js`, and the options page. |
| `npm run smoke` | Loads the built `content.js` into Chromium on mock GitHub pages with stubbed extension APIs, then checks mounting, the chart, jump, copy, SPA navigation and theming. Needs Playwright (`npm i -D playwright && npx playwright install chromium`). |
| `npm run screenshots` | The smoke test, also saving `store/screenshots/*.png` (1280×800). |
| `npm run zip` | Packs `dist/` into `release/actions-lens-<version>.zip`. |
| `npm run package` | Typecheck, test, build and zip in one go. |
| `node scripts/make-images.mjs` | Re-renders the icons and promo tile from `art/icon.svg`. |

The smoke test uses mock pages modelled on GitHub's markup. Before a release, also load `dist/` unpacked and try a few real runs: public repositories with failed runs, a matrix build, and a run that is still in progress.

## Publishing to the Chrome Web Store

1. Bump `version` in `public/manifest.json` (and `package.json`).
2. Run `npm run package`, and upload `release/actions-lens-<version>.zip` in the [developer dashboard](https://chrome.google.com/webstore/devconsole).
3. Copy the listing text, permission justifications and privacy answers from [`store/listing.md`](store/listing.md); upload the images from `store/`.
4. Host [PRIVACY.md](PRIVACY.md) at a public URL (for example, its GitHub page) and enter it as the privacy policy URL.

## Limitations

- GitHub changes its markup without notice. When that happens, the panel may float instead of sitting inline, or jump-to-error may land on the failing step rather than on the exact line, until the selectors in `src/content/dom.ts` are updated.
- Line numbers in copied context are counted from the step's raw log. Around collapsed log groups they may differ by a line or two from the numbers GitHub shows.
- Without a token, browsing many runs quickly can hit the 60 requests/hour limit. The panel says when that happens and when the limit resets.
- Run durations in the Actions-tab summary are wall-clock times (start of the attempt to last update), so time spent waiting for a runner counts.
