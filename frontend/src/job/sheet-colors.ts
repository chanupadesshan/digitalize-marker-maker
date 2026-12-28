// Step 4: changing the colors of a sheet.
import { askBox } from '../askbox';
import { el } from './basics';
import { saveState } from './saved';
import { renderPatSummary } from './patterns';
import { colorLabel, colorsOfList, issuesTitle, pcsOfColors, shareSlot, sheetColors, sheetList } from './sheet-list';
import { renderSheetTabs } from './sheet-tabs';
import { editManForm } from './manual-sheets';
import { refreshOpenSheets } from './sheet-page';
import { goStep } from './next-task';
import { S } from './state';

// ---- changing the colors of a sheet, and adding sheets (step 4) ----
// A sheet holds PO colors. The app suggests them; the user can remove a color, add one, make a new sheet or take a
// sheet out. A color moves: adding it to a sheet takes it out of the other sheet of that fabric, so it is not cut
// twice. coverage() then checks that no PO color is left out.
export let addOpen = new Set();   // sheets whose "+ Add color" choices are open

export function colorLine(sheet) {
  const own = sheetColors(sheet);
  const chip = (c) => el('span', { className: 'colchip' }, el('span', { textContent: `${colorLabel(c)} · ${pcsOfColors([c], sheet.pos || S.pos).toLocaleString()} pcs` }),
    el('button', { type: 'button', textContent: '×', title: `Take PO color ${colorLabel(c)} out of ${sheet.name}`, 'aria-label': `Take PO color ${colorLabel(c)} out of ${sheet.name}`, onclick: () => removeColor(sheet, c) }));
  const open = addOpen.has(sheet.id);
  const peers = sheetList().filter((s) => s.id !== sheet.id && shareSlot(s, sheet));
  const choices = colorsOfList(S.pos).filter((c) => !own.includes(c)).map((c) => {
    const from = peers.filter((s) => sheetColors(s).includes(c)).map((s) => s.name);
    return { c, from };
  }).sort((a, b) => (a.from.length ? 1 : 0) - (b.from.length ? 1 : 0) || String(a.c).localeCompare(String(b.c)));
  return el('div', { className: 'colline' },
    el('div', { className: 'colrow' }, el('strong', { textContent: 'Colors' }), ...own.map(chip),
      el('button', { type: 'button', className: 'btn small coladd', textContent: open ? 'Done' : '+ Add color', 'aria-expanded': String(open),
        onclick: () => { if (open) addOpen.delete(sheet.id); else addOpen.add(sheet.id); renderSheetTabs(sheetList()); } }),
      sheet.manual ? el('button', { type: 'button', className: 'link', textContent: 'Change fabrics or name', onclick: () => editManForm(sheet) }) : '',
      sheet.added ? el('button', { type: 'button', className: 'link', textContent: 'Delete this sheet', onclick: () => removeSheet(sheet) })
        : sheet.edited ? el('button', { type: 'button', className: 'link', textContent: 'Back to the colors the app suggested', onclick: () => restoreSheet(sheet) }) : ''),
    open ? el('div', { className: 'colrow colchoices' },
      el('span', { className: 'hint', textContent: choices.length ? 'Click a color to add it:' : 'Every PO color is already in this sheet.' }),
      ...choices.map(({ c, from }) => el('button', { type: 'button', className: `colpick${from.length ? '' : ' free'}`, onclick: () => addColors(sheet, [c]),
        title: from.length ? `${colorLabel(c)} is now in ${from.join(', ')}. It moves here.` : `${colorLabel(c)} is in no sheet of this fabric yet.` },
        el('b', { textContent: `+ ${colorLabel(c)}` }), el('small', { textContent: `${pcsOfColors([c]).toLocaleString()} pcs · ${from.length ? `in ${from.join(', ')}` : 'in no sheet'}` }))),
      el('span', { className: 'colnew' }, 'A color that is not in the POs? Add a row for it in ',
        el('button', { type: 'button', className: 'link', textContent: 'step 1 (+ Add row)', onclick: () => goStep(1) }), ', with its sizes, and upload the BOM that has that color. Then it shows here.')) : '');
}

// The safety check, on screen: everything is fine, or what would be missed or cut twice.
export function coverageBox(issues) {
  if (!issues.length) return el('div', { className: 'covok', role: 'status', textContent: '✓ Every PO color is in exactly one sheet for each fabric.' });
  return el('div', { className: 'covwarn', role: 'alert' }, el('strong', { textContent: issuesTitle(issues) }),
    el('p', { className: 'cvsum', textContent: issuesSummary(issues) }), el('ul', { className: 'cvlist' }, ...issues.map((line) => issueItem(line, true))));
}

// One card for each thing to check: what is wrong, why it matters, the facts, and what to do (with a button to the step).
export const issuesSummary = (issues) => `${issues.length === 1 ? '1 thing' : `${issues.length} things`} to check. They are warnings: you can go on, but what they name would be left out or cut twice.`;
export function issueItem(line, canGo) {
  if (!line.head) return el('li', {}, el('span', { textContent: line.text }));
  return el('li', { className: 'cvi' },
    el('b', { className: 'cvhead', textContent: line.head }),
    el('p', { className: 'cvwhy', textContent: line.why }),
    el('dl', { className: 'cvfacts' }, ...line.facts.flatMap(([name, value]) => [el('dt', { textContent: name }), el('dd', { textContent: value })])),
    el('div', { className: 'cvdo' }, el('span', {}, el('b', { textContent: 'What to do: ' }), line.todo),
      ...(canGo ? [...(line.sheets || []).slice(0, 3).map((s) => el('button', { type: 'button', className: 'btn small', textContent: `Add to ${s.name}`, onclick: () => addColors(s, line.colors) })),
        ...(line.go && line.go !== 4 ? [el('button', { type: 'button', className: 'btn small', textContent: `Go to step ${line.go}`, onclick: () => goStep(line.go) })] : []),
        ...(line.action ? [el('button', { type: 'button', className: 'btn small', textContent: line.action[0], onclick: line.action[1] })] : [])] : [])));
}

export function colorsChanged() {
  saveState();
  renderPatSummary();
  refreshOpenSheets();
}
// Keeps the colors of a sheet (an empty list takes an app sheet out, and deletes one the user added).
function storeColors(sheet, colors) {
  const keep = [...new Set(colors)];
  if (sheet.manual) {
    S.sheetValues.mansheets = (S.sheetValues.mansheets || []).filter((m) => m.id !== sheet.id || keep.length);
    const m = S.sheetValues.mansheets.find((x) => x.id === sheet.id);
    if (m) m.colors = keep; else if (S.sheetValues.plans) delete S.sheetValues.plans[sheet.id];
    return;
  }
  if (sheet.added) {
    S.sheetValues.newsheets = (S.sheetValues.newsheets || []).filter((n) => n.id !== sheet.id || keep.length);
    const n = S.sheetValues.newsheets.find((x) => x.id === sheet.id);
    if (n) n.colors = keep; else if (S.sheetValues.plans) delete S.sheetValues.plans[sheet.id];
    return;
  }
  const edits = { ...(S.sheetValues.sheetedit || {}) };
  const same = keep.length === sheet.autoColors.length && sheet.autoColors.every((c) => keep.includes(c));
  if (same) delete edits[sheet.id]; else edits[sheet.id] = keep;
  S.sheetValues.sheetedit = edits;
}
// Takes `colors` out of the other sheets of the same fabric. Returns what moved, or null when the user said no.
export async function claimColors(target, colors) {
  const moves = sheetList().filter((s) => s.id !== target.id && shareSlot(s, target))
    .map((s) => ({ s, out: sheetColors(s).filter((c) => colors.includes(c)) })).filter((m) => m.out.length);
  const empty = moves.filter((m) => m.out.length === sheetColors(m.s).length);
  if (empty.length) {
    const names = empty.map((m) => m.s.name).join(', ');
    const ok = await askBox({ title: 'This empties a sheet', tone: 'amber', icon: 'warn', ok: 'Go on', cancel: 'Cancel',
      text: `${names} would have no color left. ${empty.some((m) => m.s.added) ? 'A sheet you added is deleted. ' : ''}A sheet from the app is taken out of the list, and you can bring it back.` });
    if (!ok) return null;
  }
  for (const m of moves) storeColors(m.s, sheetColors(m.s).filter((c) => !colors.includes(c)));
  return moves;
}
export const movedText = (moves) => (moves.length ? `, taken out of ${moves.map((m) => m.s.name).join(', ')}` : '');

async function addColors(sheet, colors) {
  S.colorMsg = '';
  const moves = await claimColors(sheet, colors);
  if (!moves) return;
  const own = sheetColors(sheet);
  storeColors(sheet, [...own, ...colors]);
  S.colorMsg = `PO color ${colors.map(colorLabel).join(', ')} added to ${sheet.name}${movedText(moves)}.`;
  colorsChanged();
}
async function removeColor(sheet, color) {
  S.colorMsg = '';
  const left = sheetColors(sheet).filter((c) => c !== color);
  if (!left.length) {
    const ok = await askBox({ title: sheet.added ? 'Delete this sheet?' : 'Take this sheet out?', tone: 'amber', icon: 'trash', ok: sheet.added ? 'Delete the sheet' : 'Take it out', cancel: 'Keep it',
      text: `${colorLabel(color)} is the only color of ${sheet.name}. ${sheet.added ? 'The sheet is deleted, with its marker plan.' : 'The sheet is taken out of the list. You can bring it back.'}` });
    if (!ok) return;
  }
  storeColors(sheet, left);
  S.colorMsg = left.length ? `PO color ${colorLabel(color)} taken out of ${sheet.name}. Add it to another sheet, or it will not be cut.` : `${sheet.name} is ${sheet.added ? 'deleted' : 'taken out'}.`;
  colorsChanged();
}
async function removeSheet(sheet) {
  S.colorMsg = '';
  const ok = await askBox({ title: 'Delete this sheet?', tone: 'amber', icon: 'trash', ok: 'Delete the sheet', cancel: 'Keep it',
    text: `${sheet.name} is deleted, with its marker plan. Its PO colors will be in no sheet of this fabric until you add them to another sheet.` });
  if (!ok) return;
  storeColors(sheet, []);
  S.colorMsg = `${sheet.name} is deleted.`;
  colorsChanged();
}
// Back to the colors the app suggested (also brings back a sheet that was taken out).
export async function restoreSheet(sheet) {
  S.colorMsg = '';
  const moves = await claimColors(sheet, sheet.autoColors);
  if (!moves) return;
  S.sheetValues.sheetedit = { ...(S.sheetValues.sheetedit || {}) };
  delete S.sheetValues.sheetedit[sheet.id];
  S.colorMsg = `${sheet.name} has the colors the app suggested again${movedText(moves)}.`;
  colorsChanged();
}
