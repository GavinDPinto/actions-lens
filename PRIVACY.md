# Actions Lens privacy policy

_Effective 5 November 2026_

Actions Lens is a browser extension that adds timing charts, error navigation and copyable failure summaries to GitHub Actions pages on github.com. This policy explains what data it handles. In short: it talks only to GitHub, keeps everything on your device, and the developer receives nothing.

## What the extension reads

- **The address of the github.com page you are viewing.** This is used to tell whether you are on an Actions page, and to find the owner, repository, run, job or workflow it shows. On other github.com pages, nothing else happens.
- **GitHub Actions data from the GitHub REST API** (`api.github.com`): workflow runs, jobs, step names and timings, workflow names, and job logs. These are requested only when you view an Actions page or press one of the extension's buttons.
- **The log lines GitHub shows on a job page**, read when you use "Jump to first error" or "Copy failure context" so the extension can find and highlight the first error.

This data is processed in your browser to draw charts and find errors. API responses are kept in memory for about 20 seconds, and up to three job logs for up to 5 minutes, to avoid repeated requests. None of it is written to disk.

## What the extension stores

These are stored in `chrome.storage.local` on your device only. They are not synced and not sent anywhere except as described below.

- **Your GitHub personal access token**, if you choose to add one. It is sent only to `api.github.com`, in the `Authorization` header of the extension's API requests. It is never sent to github.com pages, to the developer, or to anyone else. You can remove it at any time on the options page.
- **Display preferences:** how many slow steps to highlight, whether the panel is collapsed, and which workflow you last chose for each repository's summary (this stores the repository name and the workflow's ID).

## What the extension sends

- **Requests to `api.github.com`**, as described above. GitHub may redirect log downloads to its own storage service. GitHub's handling of those requests is covered by [GitHub's privacy statement](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement).
- **Your clipboard**, only when you press "Copy failure context". The copied text contains the run details and log lines shown in the panel.

Nothing is sent to the developer or to any other server. There is no analytics, tracking, advertising or remote code.

## Sharing and sale

The developer does not collect, sell, rent or share your data, and does not use it for any purpose other than the extension's single purpose: helping you read GitHub Actions runs.

## Removing your data

Remove the token on the options page, or uninstall the extension, which deletes everything it stored.

## Changes

If this policy changes, the new version will be published at the same address with a new effective date.

## Contact

Questions: open an issue at <https://github.com/GavinDPinto/actions-lens/issues>.
