// Table lengths and the list of sheets on step 4.
import { $, el } from './basics';
import { saveState } from './saved';
import { fabricColors, markerLayout } from './fabrics';
import { inSheet, plan } from './marker-plan';
import { buildSheets, cordQuestion, coverage, interliningAsked, interliningQuestion, liningAnswer, manualMode, sheetList } from './sheet-list';
import { freshManForm, manualSheetForm, modeSwitch, sheetTone } from './manual-sheets';
import { colorLine, coverageBox, restoreSheet } from './sheet-colors';
import { compareOpen, newSheetForm, openNewForm, sheetFabricBoxes, showCompare } from './new-sheet';
import { sheetIsDone } from './finish';
import { openSheet } from './sheet-window';
import { icon } from './overview';
import { renderSteps } from './steps';
import { goStep } from './next-task';
import { S } from './state';

// Only the sheet names are shown here; clicking one opens that sheet in a pop-up window.
// The cutting table length (in meters) is typed for each fabric of a sheet (see knowledge/marker-making-process.md).
// A job saved when there was one length for the whole job shows that one until a fabric gets its own.
export const tableText = (d) => String(plan()[`tl|${d}`] ?? S.sheetValues.tablelen ?? '');
export const tableLen = (d) => {
  const n = Number(tableText(d).replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : 0;
};
// The length last typed for each fabric-color is remembered on the server, and filled in on the next sheet that has
// that fabric-color (shown in green, to be checked). The job keeps its own copy, so a later change leaves it alone.
let knownLengths: Record<string, number> = {};
export const loadLengths = () => fetch('/api/table-lengths').then((r) => (r.ok ? r.json() : null))
  .then((reply) => { if (reply) knownLengths = reply.lengths; }).catch(() => {});
const lengthName = (fc) => fc.name.split(' · ')[0];
export function fillKnownLengths() {
  let filled = false;
  for (const fc of fabricColors()) {
    const known = knownLengths[lengthName(fc)];
    if (!known || S.sheetValues.tablelen || plan()[`tl|${fc.d}`] !== undefined) continue;
    Object.assign(plan(), { [`tl|${fc.d}`]: String(known), [`tla|${fc.d}`]: '1' });
    filled = true;
  }
  if (filled) queueMicrotask(saveState);
}
// Saved shortly after the typing stops, so that "1" on the way to "12" is not what is remembered.
const lengthTimers = new Map<string, number>();
export function rememberLength(d) {
  const fc = fabricColors().find((f) => f.d === d), length = tableLen(d);
  if (!fc || !length || /\?/.test(lengthName(fc))) return;
  const fabric = lengthName(fc);
  clearTimeout(lengthTimers.get(fabric));
  lengthTimers.set(fabric, window.setTimeout(() => {
    knownLengths[fabric] = length;
    fetch('/api/table-lengths', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fabric, length }) }).catch(() => {});
  }, 1500));
}
// The table lengths of a sheet in words, for its Excel file: "8 m", or one per fabric when they differ.
export const sheetTables = (sheet) => inSheet(sheet, () => {
  const fcs = fabricColors(), typed = fcs.filter((fc) => tableLen(fc.d));
  if (!typed.length) return '';
  const lengths = [...new Set(typed.map((fc) => tableLen(fc.d)))];
  return lengths.length === 1 && typed.length === fcs.length ? `${lengths[0]} m` : typed.map((fc) => `${fc.name} ${tableLen(fc.d)} m`).join(', ');
});

// The marker rows of the current sheet that have sizes or plies.
export const markersMade = () => markerLayout().rows.filter((r) => Object.keys(plan())
  .some((k) => k.startsWith(`mk|${r}|`) && (/\|s\d+$/.test(k) || /\|pl:/.test(k)))).length;

export function renderSheetTabs(sheets) {
  const manual = manualMode();
  $('patTabs').hidden = !sheets || (!sheets.length && !manual && !buildSheets().hidden.length);
  if ($('patTabs').hidden) return;
  if (!manual) S.manForm = null;
  else if (!sheets.length && !S.manForm) S.manForm = freshManForm();
  const blocks = sheets.map((s, i) => {
    const [tone, kind] = sheetTone(s);
    const card = el('button', { className: `stab sheetcard ${tone}${sheetIsDone(s) ? ' done' : ''}`, title: `Open ${s.name} in a new tab`, onclick: () => openSheet(s) },
      el('span', { className: 'scicon', innerHTML: icon(kind === 'Interlining' ? 'layers' : 'step4') }),
      el('span', { className: 'sctext' }, el('span', { className: 'scname', textContent: s.name }),
        el('span', { className: 'scmeta', textContent: `${kind}${s.merged ? ` · ${s.merged} rows merged` : ''} · sheet ${i + 1}${s.added ? ' · added by you' : s.edited ? ' · colors changed' : ''} · ${sheetIsDone(s) ? 'done' : 'open'}` })),
      el('span', { className: 'scgo', innerHTML: icon('arrow') }));
    const [made, how] = inSheet(s, () => [markersMade(), window.planMode() === 'auto' ? 'auto plan' : 'by hand']);
    card.insertBefore(el('span', { className: `scplan${made ? ' has' : ''}`, textContent: made ? `${made} marker${made === 1 ? '' : 's'} · ${how}` : 'No plan yet' }), card.lastElementChild);
    return el('section', { className: 'sheetblock' }, card, colorLine(s), sheetFabricBoxes(s));
  });
  const hidden = manual ? [] : buildSheets().hidden;
  const issues = coverage(sheets);
  // What was answered in step 3, in one row: a chip per answer and one button to go back and change them.
  const answered = (what, answer) => el('span', { className: 'choicechip' }, el('span', { textContent: what }), el('b', { textContent: answer }));
  const chips = [
    ...(interliningAsked() && liningAnswer() ? [answered('Interlining', liningAnswer() === 'con' ? 'Merged with the CON sheets'
      : !interliningQuestion() ? 'On its own sheet' : liningAnswer() === 'yes' ? 'Merged into one sheet' : 'Separate sheets')] : []),
    ...(cordQuestion() && S.cordMerge ? [answered('Cordura', S.cordMerge === 'yes' ? 'With the CON sheets' : 'On its own sheet')] : []),
  ];
  const choice = !chips.length ? '' : el('div', { className: 'choicebar' },
    el('span', { className: 'choicehead', textContent: 'Your choices in step 3' }), ...chips,
    el('button', { type: 'button', className: 'btn small choicechange', textContent: 'Change', onclick: () => goStep(3) }));
  const formOpen = manual ? Boolean(S.manForm) : Boolean(S.newForm);
  $('patTabs').replaceChildren(
    modeSwitch(),
    manual ? '' : choice,
    el('div', { className: 'fabtop' }, el('p', { className: 'hint', textContent: 'To change a fabric, click its box, type the right code and press Enter. To change the colors of a sheet, use its Colors line.' }),
      manual && !sheets.length ? '' : el('button', { type: 'button', className: 'btn small', textContent: formOpen ? 'Cancel new sheet' : '+ New sheet', 'aria-expanded': String(formOpen),
        title: manual ? 'Make another marker sheet and choose its fabrics and colors' : 'Make another marker sheet and choose its colors',
        onclick: () => { if (manual) S.manForm = S.manForm ? null : freshManForm(); else if (S.newForm) S.newForm = null; else openNewForm(); renderSheetTabs(sheetList()); } }),
      el('button', { type: 'button', className: 'btn small cmpbtn', 'aria-pressed': String(compareOpen()), textContent: compareOpen() ? 'Hide POs and BOMs' : 'View POs and BOMs side by side',
        title: 'This page moves to the left and the PO and BOM screenshots show on the right', onclick: () => showCompare(!compareOpen()) })),
    S.colorMsg ? el('p', { className: 'colormsg', role: 'status', textContent: S.colorMsg }) : '',
    manual && !sheets.length ? '' : coverageBox(issues),
    manual ? (S.manForm ? manualSheetForm() : '') : S.newForm ? newSheetForm() : '',
    el('div', { className: 'sheetblocks', 'aria-label': 'Sheets', role: 'group' }, ...blocks),
    hidden.length ? el('div', { className: 'hiddensheets' }, el('span', { textContent: 'Taken out:' }),
      ...hidden.map((s) => el('button', { type: 'button', className: 'btn small', textContent: `Bring back ${s.name}`, title: `Put ${s.name} back with the colors the app suggested`, onclick: () => restoreSheet(s) }))) : '');
  renderSteps();
}
