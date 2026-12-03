# Chrome Web Store listing: Actions Lens

Copy these into the developer dashboard. Images are in this folder.

## Store listing tab

**Name**
Actions Lens

**Summary** (at most 132 characters; this one is 93)
Timing charts, jump-to-first-error and copyable failure context for GitHub Actions run pages.

**Category**
Developer Tools

**Language**
English

**Description**

```
Actions Lens makes GitHub Actions runs on github.com faster to read and debug.

ON A WORKFLOW RUN OR JOB PAGE
• Timing panel: every job and step as a bar on one shared timeline, so you can see what ran in parallel and what took longest. The slowest steps are highlighted and ranked. Hover for exact timings; click a step to open its log.
• Jump to first error: opens the failing job, expands the failing step and scrolls straight to the first error line. It recognises Error:, FAILED, npm ERR!, non-zero exit codes, Python tracebacks, Go and Rust panics, compiler errors and more, and ignores the command echo at the top of each step.
• Copy failure context: one click copies a Markdown summary with the failing step, about 40 log lines around the error, the workflow file path, the commit SHA and links to the run. Paste it into an issue or a chat with an AI assistant.

ON THE ACTIONS TAB
• A summary of a workflow's last 20 runs: success rate, median duration, whether runs are getting slower or failing more often, and a chart of each run.

DESIGNED TO FIT IN
• Follows your GitHub theme: light, dark, dimmed and high contrast.
• Works with GitHub's in-page navigation, and steps aside gracefully if GitHub changes its layout.

PRIVATE BY DESIGN
• Works on public repositories with no setup.
• For private repositories or higher rate limits, add a fine-grained personal access token with read-only Actions permission. It is stored only in your browser and sent only to api.github.com.
• No analytics, no tracking and no servers of its own: the extension talks only to GitHub.
```

**Graphic assets**
- Icon: `public/icons/icon-128.png`
- Screenshots (1280×800): `store/screenshots/1-timing-light.png`, `2-jump-to-error.png`, `3-workflow-summary.png`, `4-timing-dark.png`
- Small promo tile (440×280): `store/promo-440x280.png`

## Privacy practices tab

**Single purpose**
Helps developers read and debug GitHub Actions workflow runs on github.com, by adding job and step timing charts, navigation to the first error in a failed job's log, copyable failure summaries, and run statistics for a workflow.

**Permission justifications**

- `storage`: Stores the user's optional GitHub personal access token and display preferences (number of slow steps to highlight, panel collapsed state, last selected workflow per repository) locally on the device.
- Host permission `https://api.github.com/*`: Reads workflow runs, jobs, step timings, workflow lists and job logs from the GitHub REST API, which is how the extension gets the data it charts and searches. No other API hosts are used.
- Content script on `https://github.com/*`: Adds the timing panel, error navigation and run summary to GitHub Actions pages. It must match all of github.com because GitHub navigates between pages without reloading, so a tab opened on a repository page can later move to its Actions tab. On other pages the script only checks the URL and does nothing else.

**Remote code**
No, I am not using remote code. All JavaScript is included in the package.

**Data usage**

Data types handled (all processed locally; nothing is sent to the developer):

- **Authentication information**: the user's optional GitHub personal access token. Stored locally and sent only to api.github.com to authorize requests.
- **Website content**: GitHub Actions run data and job logs from api.github.com and the github.com page, used to draw charts and find errors.

All other categories: not collected.

Certifications (all apply):
- I do not sell or transfer user data to third parties, outside of the approved use cases.
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

**Privacy policy URL**
The public URL of `PRIVACY.md`, for example
`https://github.com/GavinDPinto/actions-lens/blob/main/PRIVACY.md`

## Distribution tab

- Visibility: Public
- Regions: All regions
- Pricing: Free

## Notes for reviewers (optional field)

```
To test: open any public repository's Actions tab on github.com (for example https://github.com/microsoft/vscode/actions), open a failed run, and use "Jump to first error" or "Copy failure context" in the Actions Lens panel at the top of the page. No account or token is needed for public repositories.
```
