// Takes the screenshots of the compliance cockpit mock-up used in the FDS document.
// Usage: node scripts/mockup-screenshots.mjs  →  docs/mockups/screenshots/*.png
// Needs Playwright with Chromium (light theme, 1440 × 1000, 2× pixel ratio).
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const page_ = pathToFileURL(path.join(root, 'docs/mockups/compliance-cockpit.html')).href;
const out = path.join(root, 'docs/mockups/screenshots');
mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2, colorScheme: 'light' });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const shot = async (name, full = false) => {
  await page.evaluate(() => document.querySelector('#toast')?.classList.remove('on'));
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(out, name + '.png'), fullPage: full });
  console.log('✓', name);
};
const go = async (hash) => { await page.evaluate((h) => { location.hash = h; }, hash); await page.waitForTimeout(200); };

await page.goto(page_);
await page.waitForTimeout(600);
await shot('01-production-overview', true);

await page.click('#ovTable tr[data-line="L1"]');
await page.click('tr[data-mi="MI-003"]');
await shot('02-item-routing-details');

await page.click('[data-docs="RT-003"]');
await shot('03-document-compliance-routing');
await page.click('#docModeLine');
await shot('03b-document-compliance-line', true);
await page.click('#docModeRt');

// Correction in the MES (simulated), then a new check: the alert is resolved by the check, not by hand.
await page.click('[data-sync="DOC-007"]');
await page.click('#docCheck');
await go('history');
await page.check('input[name="cmpA"][value="C-0001"]');
await page.check('input[name="cmpB"][value="C-0002"]');
await shot('04-change-history');

await go('alerts');
await page.selectOption('#alFilter', 'all');
await shot('05-alerts');

await go('schedule');
await shot('06-control-schedule');

await page.uncheck('#sim3dx');
await page.click('#scRun');
await go('overview');
await shot('07-incomplete-check');

await browser.close();
if (errors.length) { console.error('Page errors:', errors); process.exit(1); }
