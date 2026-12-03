// Playwright is only needed by the dev-only scripts (icons, screenshots, smoke test),
// so it is not a dependency. Use a local install if there is one, else a global one.
import { createRequire } from 'node:module';

export async function loadPlaywright() {
  try {
    return await import('playwright');
  } catch {
    try {
      return createRequire(import.meta.url)('playwright');
    } catch {
      console.error('This script needs Playwright: npm i -D playwright && npx playwright install chromium');
      process.exit(1);
    }
  }
}
