// End-to-end smoke test of the built content script (dist/content.js) in Chromium.
//
// github.com and the extension APIs are mocked: pages are served from fixtures
// that imitate GitHub's markup, and chrome.runtime.sendMessage answers from the
// test fixtures. This checks the wiring (mounting, chart, jump, copy, SPA
// navigation, theming) — it is not a substitute for trying the extension on
// the real site, whose markup can change at any time.
//
// Usage: npm run build && node scripts/smoke.mjs [--screenshots]
import { readFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { loadPlaywright } from './playwright.mjs';

const root = resolve(fileURLToPath(import.meta.url), '../..');
const fx = (p) => readFile(resolve(root, 'tests/fixtures', p), 'utf8');
const SCREENSHOTS = process.argv.includes('--screenshots');
const shotDir = resolve(root, 'store/screenshots');

const [contentJs, runJson, jobsJson, runsJson, workflowsJson, jobLog] = await Promise.all([
  readFile(resolve(root, 'dist/content.js'), 'utf8'),
  fx('run.json'),
  fx('jobs.json'),
  fx('workflow-runs.json'),
  fx('workflows.json'),
  fx('logs/job-1002.log'),
]);

const REPO = 'octo-org/demo-app';
const RUN = 9876543210;
const jobs = JSON.parse(jobsJson).jobs;

// ---- Mock GitHub pages ------------------------------------------------------

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const strip = (l) => l.replace(/^﻿?\d{4}-\d\d-\d\dT[\d:.]+Z ?/, '').replace(/\u001b\[[0-9;]*m/g, '');
const logLines = jobLog.replace(/^﻿/, '').split(/\r?\n/).filter(Boolean).map(strip);

function stepLogHtml(step) {
  // Step 5's real lines (from the fixture log), a few generic lines for the others.
  const raw = step.number === 5 ? logLines.slice(24, 86) : [`##[group]${step.name}`, 'working…', '##[endgroup]', 'done'];
  let html = '';
  let n = 0;
  let inGroup = false;
  for (const text of raw) {
    if (text.startsWith('##[endgroup]')) {
      // Not shown, but assumed to keep its number, as in the raw log.
      n++;
      if (inGroup) html += '</details>';
      inGroup = false;
      continue;
    }
    n++;
    const line = (t) =>
      `<div class="js-check-step-line CheckStep-line"><a class="CheckStep-line-number" href="#step:${step.number}:${n}" id="step:${step.number}:${n}">${n}</a><span class="CheckStep-line-content">${esc(t)}</span></div>`;
    if (text.startsWith('##[group]')) {
      html += `<details class="CheckStep-line-group"><summary>${line(text.slice(9))}</summary>`;
      inGroup = true;
    } else {
      html += line(text.replace(/^##\[error\]/, 'Error: '));
    }
  }
  return html + (inGroup ? '</details>' : '');
}

const PRIMER = `
  :root, [data-color-mode=light] { --bgColor-default:#ffffff; --bgColor-muted:#f6f8fa; --fgColor-default:#1f2328; --fgColor-muted:#59636e; --borderColor-default:#d1d9e0; }
  [data-color-mode=dark] { --bgColor-default:#0d1117; --bgColor-muted:#151b23; --fgColor-default:#f0f6fc; --fgColor-muted:#9198a1; --borderColor-default:#3d444d; }
  body { margin:0; background:var(--bgColor-default); color:var(--fgColor-default); font:14px -apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans",Helvetica,Arial,sans-serif; }
  .hdr { height:64px; background:var(--bgColor-muted); border-bottom:1px solid var(--borderColor-default); display:flex; align-items:center; padding:0 24px; gap:12px; font-weight:600; }
  .hdr .dot { width:32px; height:32px; border-radius:50%; background:var(--fgColor-default); }
  .tabs { padding:0 24px; border-bottom:1px solid var(--borderColor-default); background:var(--bgColor-muted); height:48px; display:flex; gap:24px; align-items:center; color:var(--fgColor-muted); }
  .tabs b { color:var(--fgColor-default); border-bottom:2px solid #fd8c73; padding:12px 0; }
  .PageLayout { display:flex; gap:24px; padding:24px; max-width:1280px; margin:0 auto; box-sizing:border-box; }
  .PageLayout-pane { width:260px; flex:none; color:var(--fgColor-muted); }
  .PageLayout-pane div { padding:6px 8px; border-radius:6px; }
  .PageLayout-pane .sel { background:var(--bgColor-muted); color:var(--fgColor-default); font-weight:600; }
  .PageLayout-content { flex:1; min-width:0; }
  h2 { font-size:20px; margin:0 0 12px; }
  .log { background:#010409; color:#f0f6fc; border-radius:6px; padding:8px 0; font:12px ui-monospace,SFMono-Regular,Menlo,monospace; }
  .log summary { padding:6px 16px; cursor:pointer; }
  .CheckStep-line { display:flex; gap:16px; padding:0 16px 0 40px; white-space:pre; }
  .CheckStep-line-number { color:#6e7681; width:24px; text-align:right; text-decoration:none; }
  .CheckStep-line-group > summary .CheckStep-line { display:inline-flex; padding-left:24px; }
  .card { border:1px solid var(--borderColor-default); border-radius:6px; padding:16px; color:var(--fgColor-muted); }
  .runs div { border-top:1px solid var(--borderColor-default); padding:12px 16px; }`;

function page(path, theme) {
  let pane = '';
  let main = '';
  if (path.includes('/job/')) {
    const jobId = Number(path.split('/job/')[1]);
    const job = jobs.find((j) => j.id === jobId) ?? jobs[0];
    pane = ['Summary', ...jobs.map((j) => j.name)].map((n) => `<div class="${n === job.name ? 'sel' : ''}">${esc(n)}</div>`).join('');
    const steps = job.steps
      .map(
        (s) => `<check-step data-name="${esc(s.name)}" data-number="${s.number}" data-conclusion="${s.conclusion}">
          <details class="CheckStep"><summary class="CheckStep-header">${s.conclusion === 'failure' ? '✕' : '✓'} ${esc(s.name)}</summary>
          <div class="js-checks-log-display-container">${stepLogHtml(s)}</div></details></check-step>`,
      )
      .join('');
    main = `<h2>${esc(job.name)}</h2><div class="log"><check-steps>${steps}</check-steps></div>`;
  } else if (path.includes('/runs/')) {
    pane = ['Summary', ...jobs.map((j) => j.name)].map((n, i) => `<div class="${i === 0 ? 'sel' : ''}">${esc(n)}</div>`).join('');
    main = `<h2>Fix flaky math test · CI #482</h2><div class="card" style="height:260px">Workflow graph</div>`;
  } else {
    pane = ['All workflows', 'CI', 'Release', 'pages-build-deployment'].map((n, i) => `<div class="${i === 0 ? 'sel' : ''}">${n}</div>`).join('');
    main = `<h2>All workflows</h2><div class="card runs">${Array.from({ length: 8 }, (_, i) => `<div>CI #${120 - i} · Commit ${120 - i}</div>`).join('')}</div>`;
  }
  return `<!doctype html><html data-color-mode="${theme}" data-light-theme="light" data-dark-theme="dark"><head><meta charset="utf-8"><title>mock</title><style>${PRIMER}</style></head>
  <body><div class="hdr"><span class="dot"></span>${REPO}</div><div class="tabs"><span>Code</span><span>Issues</span><span>Pull requests</span><b>Actions</b></div>
  <div id="repo-content-turbo-frame"><div class="PageLayout"><div class="PageLayout-pane">${pane}</div><div class="PageLayout-content">${main}</div></div></div></body></html>`;
}

// ---- Mock extension APIs ----------------------------------------------------

function stub({ runJson, jobsJson, runsJson, workflowsJson, jobLog }) {
  const store = {};
  const ok = (data) => ({ ok: true, status: 200, data, rateLimit: null });
  window.__requests = [];
  window.__blockLog = false;
  window.chrome = {
    runtime: {
      id: 'smoke-test',
      async sendMessage(msg) {
        window.__requests.push(msg);
        await new Promise((r) => setTimeout(r, 20));
        if (msg.type === 'settings') return { hasToken: false, slowestCount: 3 };
        if (msg.type === 'log') {
          return window.__blockLog ? { ok: false, status: 0, code: 'network', error: 'The log download was blocked or failed.', rateLimit: null } : ok(jobLog);
        }
        if (msg.type === 'api') {
          const p = msg.path;
          if (/\/actions\/runs\/\d+\/jobs/.test(p)) return ok(JSON.parse(jobsJson));
          if (/\/actions\/runs\/\d+$/.test(p)) return ok(JSON.parse(runJson));
          if (/\/actions\/workflows\?/.test(p)) return ok(JSON.parse(workflowsJson));
          if (/\/actions\/workflows\/[^/]+\/runs/.test(p)) return ok(JSON.parse(runsJson));
        }
        return { ok: false, status: 404, code: 'not-found', error: 'Not found.', rateLimit: null };
      },
    },
    storage: {
      local: {
        async get(keys) {
          const out = {};
          for (const k of [].concat(keys)) if (k in store) out[k] = store[k];
          return out;
        },
        async set(obj) {
          Object.assign(store, obj);
        },
        async remove(k) {
          delete store[k];
        },
      },
      onChanged: { addListener() {} },
    },
  };
}

// ---- Test run ------------------------------------------------------------------

const { chromium } = await loadPlaywright();
const browser = await chromium.launch();
const failures = [];
async function check(name, fn) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failures.push(name);
    console.log(`  ✗ ${name}\n    ${String(err.message ?? err).split('\n').join('\n    ')}`);
  }
}

async function newPage(theme = 'light') {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://github.com' });
  await context.route('https://github.com/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: page(new URL(route.request().url()).pathname, theme) }),
  );
  await context.addInitScript(stub, { runJson, jobsJson, runsJson, workflowsJson, jobLog });
  // Like Chrome's run_at: document_idle — run once the DOM is ready.
  await context.addInitScript(`document.addEventListener('DOMContentLoaded', () => { ${contentJs} });`);
  const p = await context.newPage();
  p.on('pageerror', (e) => failures.push(`page error: ${e.message}`));
  return p;
}

const panel = (p, name = 'run') => p.locator(`#actions-lens-${name}`);
const status = (p, name = 'run') => panel(p, name).locator('.al-status');

console.log('Run summary page');
let p = await newPage();
await p.goto(`https://github.com/${REPO}/actions/runs/${RUN}`);
await check('panel mounts inline at the top of the main column', async () => {
  await panel(p).locator('.al-chart').waitFor({ timeout: 5000 });
  assert.equal(await p.evaluate(() => document.querySelector('.PageLayout-content').firstElementChild.id), 'actions-lens-run');
});
await check('header summarises the run', async () => {
  assert.match(await panel(p).locator('.al-sub').innerText(), /Run #482 · 4 jobs · 3m 6s/);
});
await check('timing chart lists jobs (start order) and the three slowest steps', async () => {
  const jobsShown = await panel(p).locator('.al-row--job .al-name').allInnerTexts();
  assert.deepEqual(jobsShown, ['build', 'lint', 'test (ubuntu-latest, 20)', 'deploy']);
  const slow = await panel(p).locator('.al-row--slow .al-name').allInnerTexts();
  assert.deepEqual(slow, ['Run npm ci', 'Run npm ci', 'Run tests']);
  const badges = await panel(p).locator('.al-slow-badge').allInnerTexts();
  assert.deepEqual(badges.sort(), ['#1', '#2', '#3']);
});
await check('job rows collapse and expand', async () => {
  const before = await panel(p).locator('.al-row--step').count();
  await panel(p).locator('.al-row--job .al-row-label', { hasText: 'build' }).click();
  const after = await panel(p).locator('.al-row--step').count();
  assert.equal(before - after, 7, 'build starts expanded because it holds a slowest step');
});
await check('tooltip appears on hover', async () => {
  await panel(p).locator('.al-row--slow .al-track').first().hover();
  assert.match(await panel(p).locator('.al-tip').innerText(), /slowest step in this run/);
});
if (SCREENSHOTS) {
  await mkdir(shotDir, { recursive: true });
  await panel(p).locator('.al-row--job .al-row-label', { hasText: 'build' }).click();
  await p.mouse.move(0, 0);
  await p.screenshot({ path: resolve(shotDir, '1-timing-light.png') });
}
await check('copy failure context puts Markdown with log lines on the clipboard', async () => {
  await panel(p).locator('[data-action=copy]').click();
  await status(p).filter({ hasText: 'Copied' }).waitFor({ timeout: 5000 });
  const text = await p.evaluate(() => navigator.clipboard.readText());
  assert.match(text, /### GitHub Actions failure: CI — test \(ubuntu-latest, 20\) › Run tests/);
  assert.match(text, /\*\*Workflow file:\*\* `\.github\/workflows\/ci\.yml`/);
  assert.match(text, /8f3c2a1d9e7b6c5a4f3e2d1c0b9a8f7e6d5c4b3a/);
  assert.match(text, /> 43 \| {2}FAIL {2}src\/math\.test\.ts/);
  assert.equal((text.match(/^[> ] +\d+ \|/gm) ?? []).length, 40);
});
await check('jump to first error opens the failing job and highlights the line', async () => {
  await Promise.all([p.waitForURL(/\/job\/1002#step:5:1$/), panel(p).locator('[data-action=jump]').click()]);
  await p.locator('.actions-lens-hit').waitFor({ timeout: 8000 });
  assert.equal(await p.locator('.actions-lens-hit .CheckStep-line-content').innerText(), ' FAIL  src/math.test.ts > add > adds numbers');
  assert.match(await status(p).innerText(), /Line 43 of “Run tests”/);
  const visible = await p.locator('.actions-lens-hit').evaluate((el) => {
    const r = el.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= innerHeight;
  });
  assert.ok(visible, 'highlighted line is scrolled into view');
});
if (SCREENSHOTS) {
  await p.waitForTimeout(2600); // let the flash animation finish
  await p.screenshot({ path: resolve(shotDir, '2-jump-to-error.png') });
}
await check('copy falls back to the page log when the log download is blocked', async () => {
  await p.evaluate(() => {
    window.__blockLog = true;
  });
  await p.evaluate(() => navigator.clipboard.writeText(''));
  await panel(p).locator('[data-action=copy]').click();
  await status(p).filter({ hasText: 'Copied' }).waitFor({ timeout: 8000 });
  const text = await p.evaluate(() => navigator.clipboard.readText());
  assert.match(text, /> 43 \| {2}FAIL {2}src\/math\.test\.ts/);
  assert.doesNotMatch(text, /unit tests failed"/, 'command echo is not reported as the error');
});

console.log('SPA navigation');
await check('Turbo-style navigation swaps the run panel for the workflow summary', async () => {
  await p.evaluate((html) => {
    history.pushState({}, '', '/octo-org/demo-app/actions');
    document.querySelector('#repo-content-turbo-frame').outerHTML = new DOMParser()
      .parseFromString(html, 'text/html')
      .querySelector('#repo-content-turbo-frame').outerHTML;
    document.dispatchEvent(new Event('turbo:load'));
  }, page('/octo-org/demo-app/actions', 'light'));
  await panel(p, 'workflow').locator('.al-summary').waitFor({ timeout: 5000 });
  assert.equal(await panel(p).count(), 0);
});
await check('navigation without any events is caught by the MutationObserver', async () => {
  await p.evaluate((html) => {
    history.pushState({}, '', '/octo-org/demo-app/actions/runs/9876543210');
    document.querySelector('#repo-content-turbo-frame').outerHTML = new DOMParser()
      .parseFromString(html, 'text/html')
      .querySelector('#repo-content-turbo-frame').outerHTML;
  }, page('/octo-org/demo-app/actions/runs/9876543210', 'light'));
  await panel(p).locator('.al-chart').waitFor({ timeout: 5000 });
  assert.equal(await panel(p, 'workflow').count(), 0);
});
await check('panel is re-mounted when GitHub replaces its container', async () => {
  await p.evaluate(() => {
    const c = document.querySelector('.PageLayout-content');
    c.replaceWith(c.cloneNode(false));
    document.querySelector('.PageLayout-content').innerHTML = '<h2>re-rendered</h2>';
  });
  await panel(p).locator('.al-chart').waitFor({ timeout: 5000 });
  assert.equal(await panel(p).count(), 1);
});
await p.context().close();

console.log('Actions tab');
p = await newPage();
await p.goto(`https://github.com/${REPO}/actions`);
await check('workflow summary shows success rate, median and trends', async () => {
  const wf = panel(p, 'workflow');
  await wf.locator('.al-summary').waitFor({ timeout: 5000 });
  const values = await wf.locator('.al-stat-value').allInnerTexts();
  assert.deepEqual(values, ['78%', '3m 3s']);
  const text = await wf.locator('.al-summary').innerText();
  assert.match(text, /14 of 18 passed/);
  assert.match(text, /▼ 22 pts lately/);
  assert.match(text, /▲ 33% slower lately/);
  assert.equal(await wf.locator('.al-col').count(), 20);
  assert.deepEqual(await wf.locator('select option').allInnerTexts(), ['CI', 'Release (disabled manually)', 'pages-build-deployment']);
});
if (SCREENSHOTS) await p.screenshot({ path: resolve(shotDir, '3-workflow-summary.png') });
await p.context().close();

console.log('Dark theme');
p = await newPage('dark');
await p.goto(`https://github.com/${REPO}/actions/runs/${RUN}/job/1002`);
await check('panel follows GitHub dark mode', async () => {
  await panel(p).locator('.al-chart').waitFor({ timeout: 5000 });
  assert.equal(await panel(p).getAttribute('data-theme'), 'dark');
  const bg = await panel(p).locator('.al-panel').evaluate((el) => getComputedStyle(el).backgroundColor);
  assert.equal(bg, 'rgb(13, 17, 23)');
  await p.evaluate(() => document.documentElement.setAttribute('data-color-mode', 'light'));
  await p.waitForFunction(() => document.querySelector('#actions-lens-run').getAttribute('data-theme') === 'light');
  await p.evaluate(() => document.documentElement.setAttribute('data-color-mode', 'dark'));
});
if (SCREENSHOTS) {
  await p.waitForFunction(() => document.querySelector('#actions-lens-run').getAttribute('data-theme') === 'dark');
  await p.screenshot({ path: resolve(shotDir, '4-timing-dark.png') });
}
await p.context().close();

await browser.close();
if (failures.length) {
  console.error(`\n${failures.length} smoke check(s) failed:\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
console.log('\nAll smoke checks passed.');
