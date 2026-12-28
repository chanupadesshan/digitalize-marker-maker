// What a person does in the app, in order: sign in, open a job, check the PO, plan a marker sheet, finish it,
// download the Excel file, sign out. Each step goes on from the one before. Run it with: npm run test:browser
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { openBrowser, sleep } from './browser.mjs';
import { seedJob } from './seed.mjs';

const url = process.env.E2E_URL;
if (!url) throw new Error('These tests need the throwaway copy of the app: run them with "npm run test:browser".');
const fc = '1811_9900';                        // the shell fabric-color of the test job
const failures = fileURLToPath(new URL('failures/', import.meta.url));

let browser, app, sheet;
before(async () => { browser = await openBrowser(); app = browser.page; });
after(async () => { await browser?.close(); });

// A step that fails leaves a picture of the screen in e2e/failures.
const step = (name, run) => test(name, { timeout: 90000 }, async () => {
  try {
    await run();
  } catch (error) {
    mkdirSync(failures, { recursive: true });
    for (const [i, tab] of browser.tabs().entries()) writeFileSync(`${failures}${name.replace(/[^a-z0-9]+/gi, '-')}-${i + 1}.png`, await tab.screenshot().catch(() => ''));
    throw error;
  }
});
const me = () => app.eval(() => fetch('/api/me').then((r) => r.status));
const signIn = async (password) => {
  await app.type('#username', 'tester');
  await app.type('#password', password);
  await app.click('#go');
};

step('a wrong password is refused', async () => {
  await app.goto(`${url}/login`);
  await signIn('not-the-password');
  await app.waitFor('the error message', () => document.getElementById('err').textContent.trim());
  assert.equal(await me(), 401);
});

step('the right password opens the app', async () => {
  await signIn('throwaway-test-only');
  await app.waitFor('the app', () => !location.pathname.startsWith('/login') && document.querySelector('button.signout'));
  assert.equal(await me(), 200);
});

step('a screenshot that cannot be read is reported', async () => {
  await seedJob(app);                          // the BOM check is switched off there too, as the team has it
  await app.goto(`${url}/#/create`);
  await app.click('#singleBtn');
  const picture = await app.eval(() => {
    const c = document.createElement('canvas'); c.width = 700; c.height = 200;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 700, 200); g.fillStyle = '#000'; g.font = '26px Arial';
    g.fillText('Purchase order, but not a readable one', 30, 100);
    return c.toDataURL('image/png').split(',')[1];
  });
  const folder = mkdtempSync(join(tmpdir(), 'markerplan-upload-')), file = join(folder, 'upload.png');
  after(() => rmSync(folder, { recursive: true, force: true }));
  writeFileSync(file, Buffer.from(picture, 'base64'));
  await app.choose('#file', file);
  // The test copy has no API key, so the picture cannot be read: the app must say so, by the file's name, and go on.
  await app.waitFor('the message about the file', () => /upload\.png/.test(document.getElementById('jobs').textContent));
});

step('a saved job is opened from the jobs list', async () => {
  await app.goto(`${url}/#/create`);
  await app.eval(() => { sessionStorage.removeItem('jobMode'); location.reload(); });
  await app.click('#createJobs tr:has(td) button', /^Edit$/);
  await app.waitFor('the job', () => /355800/.test(document.getElementById('checkPos')?.closest('main')?.textContent || ''));
});

step('the PO is checked in the check screen', async () => {
  await app.click('#checkPos');
  await app.waitFor('the check screen', () => document.getElementById('checkDlg').open);
  await app.click('#checkDlg button', /^Correct/);       // "without Gemini": the test copy has no API key
  await app.waitFor('the PO to be checked', () => /The PO is checked/.test(document.getElementById('checkDlg').textContent));
  await app.click('#checkDlg button', /^Next step: BOM/);
  await app.waitFor('the BOM step', () => !document.getElementById('checkDlg').open);
});

step('the marker sheets open, and a sheet opens in its own tab', async () => {
  await app.click('button', /Marker sheets/);
  sheet = await browser.newTab(() => app.click('button', /^SHELL|Open SHELL/));
  assert.equal(await sheet.text('h1'), 'SHELL');
});

step('typed figures are worked out: pieces, cut quantity and fabric used', async () => {
  await sheet.type(`input[data-key="tl|${fc}"]`, '8');
  await sheet.type('input[data-key="mk|0|s48"]', '1');
  await sheet.type('input[data-key="mk|0|s50"]', '2');
  await sheet.type('input[data-key="mk|0|length"]', '400');
  await sheet.type(`input[data-key="mk|0|pl:${fc}"]`, '30');
  const shown = (key) => sheet.text(`[data-calc="${key}"]`);
  await sheet.waitFor('the figures', (key) => document.querySelector(`[data-calc="${key}"]`)?.textContent === '90', `mk|0|cq:${fc}`);
  assert.equal(await shown('mk|0|pcs'), '3');                 // 1 + 2
  assert.equal(await shown(`mk|0|mf:${fc}`), '120');          // 30 plies x 400 / 100
  assert.equal(await shown(`mk|0|uf:${fc}`), '120.3');        // 30 plies x 401 / 100
  assert.equal(await shown(`mk|bal:${fc}|s48`), '0');         // 30 ordered, 30 cut
});

step('Auto plan fills the markers and cuts the whole order', async () => {
  await sheet.click('.mtools button.mt', /Auto plan/);
  await sheet.click('.askwrap button.askok');
  await sheet.waitFor('the plan', (keys) => keys.every((k) => Number(document.querySelector(`[data-calc="${k}"]`)?.textContent) <= 0)
    && !document.querySelector('.gstatus.busy'), [48, 50, 52].map((s) => `mk|bal:${fc}|s${s}`));
});

step('typed values are saved on the server, and are still there after the tab is reloaded', async () => {
  const box = (c) => document.querySelector(`input[data-key="mk|0|pl:${c}"]`).value;
  const typed = await sheet.eval(box, fc);
  assert.ok(typed, 'the box is empty');
  // saving happens shortly after the last change
  await app.waitFor('the job to be saved', async (c, value) => {
    const { state } = await (await fetch('/api/jobs/1')).json();
    return state.sheetValues[`mk|0|pl:${c}`] === value;
  }, fc, typed);
  await sheet.eval(() => location.reload());
  await sleep(1000);
  await sheet.waitFor('the sheet again', () => document.querySelector('h1')?.textContent === 'SHELL');
  assert.equal(await sheet.eval(box, fc), typed);
});

step('this sheet downloads as an Excel file', async () => {
  const file = await browser.download(() => sheet.click('.dlbtn[data-dl="one"]'));
  assert.match(file.name, /\.xlsx$/);
  assert.equal(file.bytes.subarray(0, 2).toString(), 'PK');   // an .xlsx file is a zip file
});

step('all sheets download as one Excel file', async () => {
  const file = await browser.download(() => sheet.click('.dlbtn[data-dl="all"]'));
  assert.equal(file.name, 'All sheets.xlsx');
  assert.equal(file.bytes.subarray(0, 2).toString(), 'PK');
});

step('Done asks what to do next, and the next sheet opens', async () => {
  await sheet.click('.donebtn[data-done="sheet"]');
  await sheet.waitFor('the question', () => /SHELL is done/.test(document.querySelector('.askwrap')?.textContent || ''));
  await sheet.click('.askwrap button.askok');
  await sheet.waitFor('the INTER sheet', () => document.querySelector('h1').textContent === 'INTER');
});

step('Finish job puts the job in the list as done', async () => {
  await sheet.click('.donebtn[data-done="sheet"]');
  await sheet.waitFor('the question', () => document.querySelector('.askwrap'));
  await sheet.click('.askwrap label', /Finish without downloading/);
  await sheet.click('.askwrap button.askok');
  await app.waitFor('the job to be done', () => fetch('/api/jobs').then((r) => r.json()).then((list) => JSON.stringify(list).includes('"done":true')));
});

step('the Dashboard has an Overview tab and an Insights tab', async () => {
  await app.eval(() => { location.hash = '#/dashboard'; });
  await app.waitFor('the numbers', () => document.querySelector('#dxTiles .dx-tile'));
  await app.click('#dashTabs button', /Insights/);
  await app.waitFor('the answers', () => document.querySelectorAll('#dashInsights .dx-answer').length === 3);
  assert.equal(await app.eval(() => document.getElementById('dashOverview').offsetParent), null);   // the charts are put away
  assert.match(await app.text('#dashInsights'), /1 of 1 job is done/);
  await app.click('#dashTabs button', /Overview/);
  await app.waitFor('the charts again', () => document.getElementById('dashOverview').offsetParent && document.getElementById('dashInsights').offsetParent === null);
});

step('signing out ends the session', async () => {
  await app.goto(`${url}/#/create`);
  await app.click('button.signout');
  await app.waitFor('the sign-in page', () => location.pathname.startsWith('/login'));
  assert.equal(await me(), 401);
});

step('no page had an error along the way', async () => {
  assert.deepEqual([...new Set(browser.errors)], []);
});
