import { test } from 'node:test';
import assert from 'node:assert';
import { chromium } from 'playwright';

// Browser-level regression: loading the page and pressing New game must not
// throw console errors. This catches page-load ReferenceErrors (e.g.
// missing shellMounted or $) that the Node-only test cannot see because it
// shims document/getElementById.
test('loading page and pressing New game produces no console errors', async (t) => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !msg.text().includes('409')) {
      errors.push(`console: ${msg.text()}`);
    }
  });

  await page.goto('http://localhost:3331/', { waitUntil: 'networkidle' });

  // Press New game.
  await page.click('#new-game');
  await page.waitForTimeout(1000);

  await browser.close();

  const joined = errors.join('\n');
  assert.ok(!joined.includes('ReferenceError'), `ReferenceError on page:\n${joined}`);
  assert.equal(errors.length, 0, `Unexpected console errors on page load / new game:\n${joined}`);
});
