// Step 4: auto suggestion or manual sheets.
import { el } from './basics';
import { buildSheets, colorLabel, colorsOfList, manualFabrics, manualMode, manualSheets, pcsOfColors, sheetColors, sheetList, slotsOf } from './sheet-list';
import { renderSheetTabs } from './sheet-tabs';
import { addOpen, colorsChanged } from './sheet-colors';
import { sheetKind } from './overview';
import { S } from './state';

const KIND_TONES = { shell: ['green', 'Shell'], contrast: ['blue', 'Contrast'], cordura: ['amber', 'Cordura'], inter: ['purple', 'Interlining'], mixed: ['green', 'Mixed fabrics'] };
// The icon color and label of a sheet. A manual sheet can have any name, so it goes by its fabrics.
export const sheetTone = (sheet) => (sheet.manual ? KIND_TONES[sheet.kind] : sheetKind(sheet.name));

export function modeSwitch() {
  const manual = manualMode();
  const option = (on, value, title, text) => el('button', { type: 'button', className: `modecard${on ? ' on' : ''}`, 'aria-pressed': String(on),
    onclick: () => {
      if (on) return;
      if (value) S.sheetValues.sheetmode = value; else delete S.sheetValues.sheetmode;
      S.newForm = null; S.manForm = null; S.colorMsg = ''; addOpen.clear();
      colorsChanged();
    } },
    el('span', { className: 'modedot' }), el('span', { className: 'modetext' }, el('b', { textContent: title }), el('small', { textContent: text })));
  const n = buildSheets().shown.length, mine = manualSheets().length;
  return el('div', { className: 'modeswitch', role: 'group', 'aria-label': 'How the sheets are made' },
    option(!manual, '', 'Auto suggestion', `The app makes the sheets from the pattern and the BOM (${n} sheet${n === 1 ? '' : 's'}).`),
    option(manual, 'manual', 'Manual', `You make the sheets. Put any fabrics together, or all in one sheet${mine ? ` (${mine} made)` : ''}.`));
}

// A new form starts with everything that is not in a sheet yet. With no sheets: all fabrics, all colors.
export function freshManForm() {
  const sheets = manualSheets(), all = colorsOfList(S.pos);
  const free = (slot, c) => !sheets.some((s) => slotsOf(s).includes(slot) && sheetColors(s).includes(c));
  const slots = manualFabrics().map((f) => f.slot).filter((slot) => all.some((c) => free(slot, c)));
  return { id: '', name: '', named: false, slots: new Set(slots), colors: new Set(all.filter((c) => slots.some((slot) => free(slot, c)))) };
}
export function editManForm(sheet) {
  S.manForm = { id: sheet.id, name: sheet.name, named: true, slots: new Set(slotsOf(sheet)), colors: new Set(sheetColors(sheet)) };
  S.colorMsg = '';
  renderSheetTabs(sheetList());
  document.querySelector('.manform')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
function manName(f) {
  if (f.named) return f.name;
  const taken = new Set(manualSheets().filter((s) => s.id !== f.id).map((s) => s.name.toLowerCase()));
  const fabrics = manualFabrics();
  if (fabrics.length > 1 && fabrics.every((x) => f.slots.has(x.slot)) && !taken.has('all fabrics')) return 'ALL FABRICS';
  for (let n = 1; ; n++) if (!taken.has(`sheet ${n}`)) return `SHEET ${n}`;
}
export function manualSheetForm() {
  const f = S.manForm;
  const fabrics = manualFabrics(), all = colorsOfList(S.pos);
  const others = manualSheets().filter((s) => s.id !== f.id);
  const clashes = fabrics.filter((x) => f.slots.has(x.slot)).flatMap((x) => others
    .filter((s) => slotsOf(s).includes(x.slot) && sheetColors(s).some((c) => f.colors.has(c)))
    .map((s) => `${x.label}, PO color ${sheetColors(s).filter((c) => f.colors.has(c)).map(colorLabel).join(', ')} is already in ${s.name}.`));
  const err = el('span', { className: 'newerr', role: 'alert' });
  const name = el('input', { value: manName(f), maxLength: 24, autocomplete: 'off', 'aria-label': 'Name of the sheet' });
  name.oninput = () => { f.name = name.value; f.named = true; };
  const redraw = () => renderSheetTabs(sheetList());
  const pick = (set, key, title, small) => el('button', { type: 'button', className: `colpick${set.has(key) ? ' on' : ''}`, 'aria-pressed': String(set.has(key)),
    onclick: () => { if (set.has(key)) set.delete(key); else set.add(key); redraw(); } },
    el('b', { textContent: `${set.has(key) ? '✓ ' : ''}${title}` }), el('small', { textContent: small }));
  const allButton = (set, keys, what) => {
    const full = keys.every((k) => set.has(k));
    return el('button', { type: 'button', className: 'link', textContent: full ? 'Untick all' : `All ${what}`,
      onclick: () => { keys.forEach((k) => { if (full) set.delete(k); else set.add(k); }); redraw(); } });
  };
  const save = () => {
    const clean = String(manName(f) || '').replace(/[^\w ().+-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24);
    if (!f.slots.size) err.textContent = 'Tick at least one fabric.';
    else if (!f.colors.size) err.textContent = 'Tick at least one PO color.';
    else if (clashes.length) err.textContent = 'Untick what is already in another sheet (see above).';
    else if (!clean) err.textContent = 'Type a name for the sheet.';
    else if (others.some((s) => s.name.toLowerCase() === clean.toLowerCase())) err.textContent = `There is already a sheet called ${clean}.`;
    else {
      const list = Array.isArray(S.sheetValues.mansheets) ? S.sheetValues.mansheets : [];
      const entry = { id: f.id || `man_${(S.sheetValues.nextman = (Number(S.sheetValues.nextman) || 0) + 1)}`, name: clean, slots: [...f.slots], colors: [...f.colors] };
      S.sheetValues.mansheets = f.id ? list.map((m) => (m.id === f.id ? entry : m)) : [...list, entry];
      S.colorMsg = f.id ? `${clean} is saved.` : `${clean} was made. Click it below to open it.`;
      S.manForm = null;
      colorsChanged();
    }
  };
  const slots = fabrics.map((x) => x.slot);
  return el('div', { className: 'newsheet manform' },
    el('strong', { textContent: f.id ? 'Change this sheet' : 'Make a sheet' }),
    el('span', { className: 'hint', textContent: 'Tick the fabrics that go in this sheet. All ticked = one sheet with everything.' }),
    el('div', { className: 'newrow' }, el('span', { className: 'newlabel', textContent: 'Fabrics' }),
      ...fabrics.map((x) => pick(f.slots, x.slot, x.label, KIND_TONES[x.row.kind === 'lining' ? 'inter' : x.row.kind][1])), allButton(f.slots, slots, 'fabrics')),
    el('div', { className: 'newrow' }, el('span', { className: 'newlabel', textContent: 'Colors' }),
      ...all.map((c) => pick(f.colors, c, colorLabel(c), `${pcsOfColors([c]).toLocaleString()} pcs`)), allButton(f.colors, all, 'colors')),
    el('div', { className: 'newrow' }, el('span', { className: 'newlabel', textContent: 'Name' }), name),
    clashes.length ? el('ul', { className: 'manclash', role: 'alert' }, ...clashes.map((t) => el('li', { textContent: t }))) : '',
    el('div', { className: 'newrow' }, el('button', { type: 'button', className: 'btn small primary', textContent: f.id ? 'Save the sheet' : 'Make the sheet', onclick: save }),
      manualSheets().length ? el('button', { type: 'button', className: 'btn small', textContent: 'Cancel', onclick: () => { S.manForm = null; redraw(); } }) : '', err));
}
