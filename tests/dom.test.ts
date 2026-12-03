// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { expandStep, findAnchor, findFailedStepNumbers, findStepElement, pageLineNumber, readStepLines, revealLine, searchableTexts } from '../src/content/dom';
import { findFirstError } from '../src/lib/errors';
import { detectTheme, PanelHost } from '../src/content/ui';

// Trimmed-down copy of the markup GitHub renders for a job's steps.
const JOB_PAGE = `
<div id="repo-content-turbo-frame"><div class="PageLayout-content">
  <check-steps>
    <check-step data-name="Set up job" data-number="1" data-conclusion="success">
      <details class="CheckStep"><summary class="CheckStep-header">Set up job</summary>
        <div class="js-checks-log-display-container"></div>
      </details>
    </check-step>
    <check-step data-name="Run tests" data-number="5" data-conclusion="failure">
      <details class="CheckStep"><summary class="CheckStep-header">Run tests</summary>
        <div class="js-checks-log-display-container">
          <details class="CheckStep-line-group">
            <summary><div class="js-check-step-line CheckStep-line"><a class="CheckStep-line-number" href="#step:5:1">1</a><span class="CheckStep-line-content">Run npm test || echo "Error: nope"</span></div></summary>
            <div class="js-check-step-line CheckStep-line"><a class="CheckStep-line-number" href="#step:5:2">2</a><span class="CheckStep-line-content">npm test || echo "Error: nope"</span></div>
          </details>
          <div class="js-check-step-line CheckStep-line"><a class="CheckStep-line-number" href="#step:5:3">3</a><span class="CheckStep-line-content">&gt; vitest run</span></div>
          <div class="js-check-step-line CheckStep-line"><a class="CheckStep-line-number" href="#step:5:4">4</a><span class="CheckStep-line-content"> FAIL  src/math.test.ts</span></div>
        </div>
      </details>
    </check-step>
  </check-steps>
</div></div>`;

beforeEach(() => {
  document.body.innerHTML = JOB_PAGE;
  document.documentElement.removeAttribute('data-color-mode');
});

describe('GitHub DOM helpers', () => {
  it('finds the main column anchor', () => {
    expect(findAnchor()?.className).toBe('PageLayout-content');
  });

  it('finds steps and failed steps', () => {
    expect(findStepElement(5)?.getAttribute('data-name')).toBe('Run tests');
    expect(findStepElement(9)).toBeNull();
    expect(findFailedStepNumbers()).toEqual([5]);
  });

  it('expands a collapsed step via its summary', () => {
    const step = findStepElement(5)!;
    const details = step.querySelector('details')!;
    expect(details.open).toBe(false);
    expect(expandStep(step)).toBe(true);
    expect(details.open).toBe(true);
  });

  it('reads line text without the line number and finds the error', () => {
    const lines = readStepLines(findStepElement(5)!);
    expect(lines.map((l) => l.text)).toEqual([
      'Run npm test || echo "Error: nope"',
      'npm test || echo "Error: nope"',
      '> vitest run',
      ' FAIL  src/math.test.ts',
    ]);
  });

  it('ignores the "Run …" command echo when searching, keeping line numbers', () => {
    const lines = readStepLines(findStepElement(5)!);
    const texts = searchableTexts(lines);
    expect(texts.slice(0, 2)).toEqual(['', '']);
    const m = findFirstError(texts)!;
    expect(m.line).toBe(' FAIL  src/math.test.ts');
    expect(pageLineNumber(lines[m.index], m.index)).toBe(4);
  });

  it('does not blank a whole step whose wrapper title starts with "Run"', () => {
    document.body.innerHTML = `
      <div data-number="3" data-conclusion="failure"><details><summary>Run tests</summary>
        <div class="CheckStep-line"><span class="CheckStep-line-content">Error: real failure</span></div>
      </details></div>`;
    const lines = readStepLines(findStepElement(3)!);
    expect(searchableTexts(lines)).toEqual(['Error: real failure']);
    expect(pageLineNumber(lines[0], 0)).toBe(1);
  });

  it('falls back to line-number links when line classes change', () => {
    document.body.innerHTML = `
      <check-step data-number="2" data-conclusion="failure">
        <div class="NewLine"><a href="#step:2:1">1</a>ok</div>
        <div class="NewLine"><a href="#step:2:2">2</a>Error: boom</div>
      </check-step>`;
    const lines = readStepLines(findStepElement(2)!);
    expect(lines.map((l) => l.text)).toEqual(['ok', 'Error: boom']);
    expect(findFirstError(lines.map((l) => l.text))?.index).toBe(1);
  });

  it('reveals a line inside a collapsed group and highlights only it', () => {
    const lines = readStepLines(findStepElement(5)!);
    Element.prototype.scrollIntoView = function () {};
    revealLine(lines[1].el);
    expect(lines[1].el.closest('details')!.open).toBe(true);
    revealLine(lines[3].el);
    expect(document.querySelectorAll('.actions-lens-hit')).toHaveLength(1);
    expect(lines[3].el.classList.contains('actions-lens-hit')).toBe(true);
  });

  it('degrades to empty results when the markup is unrecognisable', () => {
    document.body.innerHTML = '<main><div class="something-new">log</div></main>';
    expect(findAnchor()).toBeNull();
    expect(findStepElement(1)).toBeNull();
    expect(findFailedStepNumbers()).toEqual([]);
    expect(readStepLines(document.body)).toEqual([]);
    expect(expandStep(document.body)).toBe(false);
  });
});

describe('PanelHost', () => {
  it('mounts inline at the top of the main column', () => {
    const host = new PanelHost('test');
    host.attach();
    expect(host.floating).toBe(false);
    expect(document.querySelector('.PageLayout-content')!.firstElementChild).toBe(host.host);
    expect(host.root.querySelector('.al-root')).not.toBeNull();
    host.destroy();
    expect(host.attached).toBe(false);
  });

  it('floats when GitHub’s layout cannot be found', () => {
    document.body.innerHTML = '<div>unknown layout</div>';
    const host = new PanelHost('test');
    host.attach();
    expect(host.floating).toBe(true);
    expect(host.host.hasAttribute('data-floating')).toBe(true);
    expect(host.host.parentElement).toBe(document.body);
    host.destroy();
  });

  it('follows GitHub’s colour mode', () => {
    document.documentElement.setAttribute('data-color-mode', 'dark');
    expect(detectTheme()).toBe('dark');
    const host = new PanelHost('theme');
    expect(host.host.getAttribute('data-theme')).toBe('dark');
    document.documentElement.setAttribute('data-color-mode', 'light');
    expect(detectTheme()).toBe('light');
    host.destroy();
  });
});
