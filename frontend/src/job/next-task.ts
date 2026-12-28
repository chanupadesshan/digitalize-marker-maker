// The Hint button: the next thing to do on the screen that is open (see guide.ts).
import { openJobId } from '../jobstore';
import { pageHints } from '../hints';
import { $ } from './basics';
import { bomMissing } from './fabrics';
import { inSheet } from './marker-plan';
import { liningAnswer, patAnswered, sheetList } from './sheet-list';
import { loadLengths, markersMade } from './sheet-tabs';
import { sheetIsDone } from './finish';
import { loadChecks, renderSteps, stepStates } from './steps';
import { S } from './state';

// ---- the Hint button: the next thing to do on the screen that is open (see guide.ts) ----
const showing = (node) => Boolean(node) && [node].flat().some((n) => n.getClientRects().length);
const task = (id, target, title, text) => (showing(target) ? { id, target, title, text } : null);
let sheetWaysShown = '';   // the job whose Auto suggestion / Manual switch has been pointed out
export function nextTask() {
  const page = location.hash.replace(/^#\/?/, '');
  if (page === 'dashboard') {
    return task('dashboard', document.querySelector('.navlink[data-page="create"]:not([hidden])'), 'Start here', 'Open Create job to make a new marker job, or to go on with one.');
  }
  if (page !== 'create' || !S.restored) return null;
  if (!$('chooser').hidden) {
    return task('choose', [$('singleBtn'), $('multiBtn')], 'Start a job', 'Choose Single PO or Multiple POs. To go on with an old job, press Edit under Your jobs.');
  }
  const st = stepStates();
  if (S.step === 1) {
    if (!S.pos.length) return task('po-upload', $('drop'), 'Add your PO screenshots', 'Click here to choose them, drag them in, or press Ctrl+V to paste.');
    if (!st[1].done) return task('po-check', $('checkPos'), 'Check the table', 'Press here and compare each PO with its screenshot.');
    return task('po-next', $('next1'), 'Go to the BOM', 'The PO table is checked. Press Next step.');
  }
  if (S.step === 2) {
    if (!S.boms.length) return task('bom-upload', $('bomDrop'), 'Add the BOM screenshots', 'Click here to choose them, drag them in, or press Ctrl+V to paste.');
    const missing = [...new Set(bomMissing().map((p) => p.color || '(no color)'))];
    if (missing.length) return task('bom-missing', $('bomDrop'), 'One more BOM is needed', `No BOM shows the color ${missing.join(', ')}. Add the BOM that has it.`);
    if (!st[2].done) return task('bom-approve', $('approveBom'), 'Check the BOMs', 'Compare them with your screenshots. When they are right, press Approve BOMs.');
    return task('bom-next', $('next2'), 'Go to the pattern details', 'The BOMs are ready. Press Next step.');
  }
  if (S.step === 3) {
    if (!S.pats.length) return task('pat-upload', $('patDrop'), 'Add the pattern details', 'Click here to choose the screenshot, or drag it in.');
    if (!patAnswered()) {
      return task('pat-ask', !liningAnswer() && showing($('patAsk')) ? $('patAsk') : $('cordAsk'), 'Answer this question', 'Choose one. It decides how many sheets are made.');
    }
    if (!st[3].done) return task('pat-approve', $('approvePat'), 'Check the pattern details', 'Look at the list of sheets needed. When it is right, press Approve pattern details.');
    return task('pat-next', $('next3'), 'Go to the marker sheets', 'Press Next step.');
  }
  const tabs = $('patTabs');
  // Before any sheet is worked on: the two ways of making them.
  const job = String(openJobId() || '-');
  if (sheetWaysShown !== job && !sheetList().some((s) => sheetIsDone(s) || inSheet(s, markersMade))) {
    const ways = task('sheet-ways', tabs.querySelector('.modeswitch'), 'Choose who makes the sheets',
      'Auto suggestion: the app makes them from the pattern and the BOM. Manual: you make them yourself. Start with Auto suggestion.');
    if (ways) return { ...ways, seen: () => { sheetWaysShown = job; } };
  }
  if (!sheetList().length) {
    return task('sheet-new', tabs.querySelector('.manform') || tabs.querySelector('.fabtop .btn'), 'Make a sheet', 'Choose its fabrics and colors, then add it.');
  }
  const code = [...tabs.querySelectorAll('.fabboxes input')].find((input) => !input.value.trim());
  if (code) return task('sheet-code', code, 'Type the fabric code', 'The BOM did not give this fabric. Type its code and press Enter.');
  const cards = [...tabs.querySelectorAll('.sheetcard')];
  const open = cards.findIndex((card) => !card.classList.contains('done'));
  if (open >= 0) return task(`sheet-open-${open}`, cards[open], 'Open this sheet', 'It opens in a new tab. Make the marker plan there, then press Done.');
  return task('sheet-finish', cards[0], 'All sheets are done', 'Open any sheet and press Finish job.');
}
// Reading screenshots: nothing to do but wait.
export const reading = () => [...S.jobs, ...S.bomJobs, ...S.patJobs].some((job) => job.status !== 'failed');
// Everything on the page that is open (the lists are in hints.ts).
export function pageSpots() {
  const page = location.hash.replace(/^#\/?/, '') || 'create';
  if (page !== 'create') return pageHints(document, page);
  if (!S.restored) return null;
  return pageHints(document, $('chooser').hidden ? `step${S.step}` : 'chooser');
}

// The same on a marker sheet tab.
export function nextSheetTask(tab) {
  const list = sheetList(), sheet = list.find((s) => s.id === tab.sheetId);
  if (!sheet) return null;
  const d = tab.document, on = (name, target, title, text) => (target && target.getClientRects().length ? { id: `${sheet.id} ${name}`, target, title, text } : null);
  const empty = [...d.querySelectorAll('.tlin')].find((input) => !input.value.trim());
  if (empty) return on('length', empty, 'Type the table length', 'Type the table length of this fabric in metres, for example 8.');
  if (!inSheet(sheet, markersMade)) {
    const both = d.querySelector('[data-act="autoplan"]')?.parentElement;   // the Auto plan / Manual switch
    return on('plan', both, 'Make the marker plan', 'Auto plan: the app fills it in for you. Manual: you type the ratios and TOTL PLIS in the table yourself.');
  }
  const wrong = d.querySelector('table.markertable .left, table.markertable td.over');
  if (wrong) return on('left', wrong.closest('tr'), 'The plan is not complete', 'Orange is still left to cut, red is too many. Change the plan until they are all 0.');
  if (!sheetIsDone(sheet)) return on('done', d.querySelector('.donebar .donebtn[data-done="sheet"]'), 'Press Done', 'When the plan of this sheet is finished, press Done.');
  const other = d.querySelector('.sheetnav .stab:not(.done)');
  if (other) return on('other', other, 'Open the next sheet', 'This sheet is done. Press here to work on the next one.');
  return on('finish', d.querySelector('.donebar .donebtn[data-done="finish"]'), 'Finish the job', 'All sheets are done. Press Finish job.');
}
// Auto plan is running, or its timeline is being played.
export const sheetBusy = (tab) => Boolean(tab.planBusy?.()) || Boolean(tab.document.querySelector('.mtimeline [data-tl="play"]')?.textContent.startsWith('⏸'));
export function goStep(n) {
  const st = stepStates();
  if (!st[n] || !st[n].open) return;
  if (n === 4) loadLengths();   // another user may have typed some since this page was opened
  loadChecks();                  // or an administrator changed how checking works
  S.step = n;
  renderSteps();
  window.scrollTo({ top: 0 });
}
