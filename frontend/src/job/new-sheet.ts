// Step 4: adding a sheet and comparing sheets.
import { $, byContract, contractsOn, el, onePerPicture, rowTotal } from './basics';
import { saveState } from './saved';
import { bomColumn, devRow, digitsOf, fabricFix, mainRow, oldSlotOf, readFabric, shellRow, slotOf } from './fabrics';
import { CORDURA, renderPatSummary } from './patterns';
import { buildSheets, colorLabel, colorsOfList, fabricKinds, liningAnswer, pcsOfColors, sheetColors, sheetList, slotsOf } from './sheet-list';
import { renderSheetTabs } from './sheet-tabs';
import { claimColors, colorsChanged, movedText } from './sheet-colors';
import { refreshOpenSheets } from './sheet-page';
import { S } from './state';

// The "+ New sheet" form: the fabric, a name and the PO colors. Colors that are in no sheet of that fabric are ticked.
const KIND_NAMES = { shell: ['Shell', 'SHELL'], contrast: ['Contrast', 'CON'], cordura: ['Cordura', 'CORDURA'], inter: ['Interlining', 'INTER'] };
function kindsAvailable() {
  const k = fabricKinds();
  return ['shell', 'contrast', 'cordura', 'inter'].filter((x) => (x === 'shell' ? k.shell : x === 'contrast' ? k.contrast : x === 'cordura' ? k.cordura : liningAnswer() === 'con' ? [] : k.lining).length);
}
function freeName(kind) {
  const taken = new Set([...buildSheets().shown, ...buildSheets().hidden].map((s) => s.name.toLowerCase()));
  for (let n = 2; ; n++) { const name = `${KIND_NAMES[kind][1]} ${n}`; if (!taken.has(name.toLowerCase())) return name; }
}
function uncoveredColors(kind) {
  const list = sheetList().filter((s) => s.kind === kind);
  return colorsOfList(S.pos).filter((c) => !list.some((s) => sheetColors(s).includes(c)));
}
export function openNewForm(kind = kindsAvailable()[0]) {
  if (!kind) { S.colorMsg = 'There is no fabric in the pattern details to make a sheet for.'; return; }
  S.newForm = { kind, name: freeName(kind), named: false, colors: new Set(uncoveredColors(kind)) };
}
// The name always says its fabric (SHELL, CON, CORDURA, INTER), so the sheet gets the right icon and color.
function cleanName(kind, text) {
  let name = String(text || '').replace(/[^\w ().+-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24);
  const word = { shell: /shell/i, contrast: /con/i, cordura: CORDURA, inter: /inter/i }[kind];
  if (name && !word.test(name)) name = `${KIND_NAMES[kind][1]} ${name}`.slice(0, 24);
  return name;
}
export function newSheetForm() {
  const f = S.newForm;
  const kinds = kindsAvailable();
  const free = uncoveredColors(f.kind);
  const owners = (c) => sheetList().filter((s) => s.kind === f.kind && sheetColors(s).includes(c)).map((s) => s.name);
  const err = el('span', { className: 'newerr', role: 'alert' });
  const name = el('input', { value: f.name, maxLength: 24, autocomplete: 'off', 'aria-label': 'Name of the new sheet' });
  name.oninput = () => { f.name = name.value; f.named = true; };
  const create = async () => {
    const clean = cleanName(f.kind, f.name);
    const taken = [...buildSheets().shown, ...buildSheets().hidden].some((s) => s.name.toLowerCase() === clean.toLowerCase());
    if (!clean) err.textContent = 'Type a name for the sheet.';
    else if (taken) err.textContent = `There is already a sheet called ${clean}.`;
    else if (!f.colors.size) err.textContent = 'Click at least one PO color for the sheet.';
    else {
      err.textContent = '';
      const id = `new_${(S.sheetValues.nextnew = (Number(S.sheetValues.nextnew) || 0) + 1)}`;
      S.sheetValues.newsheets = [...(S.sheetValues.newsheets || []), { id, kind: f.kind, name: clean, colors: [...f.colors] }];
      const sheet = sheetList().find((s) => s.id === id);
      const moves = sheet ? await claimColors(sheet, [...f.colors]) : null;
      if (!moves) {   // the user said no, or the sheet has nothing to hold
        S.sheetValues.newsheets = S.sheetValues.newsheets.filter((n) => n.id !== id);
        if (!sheet) err.textContent = 'This sheet has no fabric to hold in the pattern details.';
        return;
      }
      S.colorMsg = `${clean} was made with PO color ${[...f.colors].map(colorLabel).join(', ')}${movedText(moves)}. Click it below to open it.`;
      S.newForm = null;
      colorsChanged();
    }
  };
  return el('div', { className: 'newsheet' },
    el('strong', { textContent: 'New sheet' }),
    el('div', { className: 'newrow' }, el('span', { className: 'newlabel', textContent: 'Fabric' }),
      ...kinds.map((k) => el('label', { className: `newkind${k === f.kind ? ' on' : ''}` },
        el('input', { type: 'radio', name: 'newkind', value: k, checked: k === f.kind,
          onchange: () => { f.kind = k; if (!f.named) f.name = freeName(k); f.colors = new Set(uncoveredColors(k)); renderSheetTabs(sheetList()); } }), KIND_NAMES[k][0]))),
    el('div', { className: 'newrow' }, el('span', { className: 'newlabel', textContent: 'Name' }), name),
    el('div', { className: 'newrow' }, el('span', { className: 'newlabel', textContent: 'Colors' }),
      ...colorsOfList(S.pos).map((c) => el('button', { type: 'button', className: `colpick${f.colors.has(c) ? ' on' : ''}${free.includes(c) ? ' free' : ''}`, 'aria-pressed': String(f.colors.has(c)),
        title: free.includes(c) ? `${colorLabel(c)} is in no ${KIND_NAMES[f.kind][0]} sheet yet` : `${colorLabel(c)} is now in ${owners(c).join(', ')}. It moves to the new sheet.`,
        onclick: () => { if (f.colors.has(c)) f.colors.delete(c); else f.colors.add(c); renderSheetTabs(sheetList()); } },
        el('b', { textContent: `${f.colors.has(c) ? '✓ ' : ''}${colorLabel(c)}` }), el('small', { textContent: `${pcsOfColors([c]).toLocaleString()} pcs · ${free.includes(c) ? 'in no sheet' : `in ${owners(c).join(', ')}`}` })))),
    el('div', { className: 'newrow' }, el('button', { type: 'button', className: 'btn small primary', textContent: 'Make the sheet', onclick: create }),
      el('button', { type: 'button', className: 'btn small', textContent: 'Cancel', onclick: () => { S.newForm = null; renderSheetTabs(sheetList()); } }), err));
}

// The fabrics of one sheet: one box per fabric-color, filled from the BOM. A wrong one is typed over.
export const sheetCols = (sheet) => [...(slotsOf(sheet).includes('shell') ? [{ label: 'Main fabric', slot: 'shell', pick: shellRow, main: true }] : []),
  ...sheet.rows.filter((r) => sheet.kind !== 'shell' && r.kind !== 'shell')
    .filter((r) => !r.fromBom || (sheet.pos || S.pos).some((p) => readFabric(p.color, devRow(r.dev), slotOf(r))))   // from the BOM: only where it is used
    .sort((a, b) => a.dev.localeCompare(b.dev))
    .map((r) => ({ label: r.kind === 'lining' && r.code ? `${r.name} · ${r.code}` : r.name, slot: slotOf(r), pick: devRow(r.dev), main: false, bom: Boolean(r.fromBom) }))];
export function sheetFabricBoxes(sheet) {
  const cols = sheetCols(sheet);
  const list = sheet.pos || S.pos;
  const colors = [...new Set(list.map((p) => String(p.color || '').trim()))].sort();
  const boxes = cols.flatMap((col) => {
    const found = new Map();   // fabric-color -> the PO colors that use it
    for (const color of colors) {
      const read = readFabric(color, col.pick, col.slot);
      const value = read ? `${read.dev}-${read.code}` : '';
      if (!value && col.bom) continue;
      if (!found.has(value)) found.set(value, []);
      found.get(value).push(color);
    }
    return [...found].map(([value, own]) => fabricBox(col, value, own, list));
  });
  return el('div', { className: 'fabboxes' }, ...boxes);
}

function fabricBox(col, value, colors, list) {
  const fixed = colors.some((c) => fabricFix(col.slot, c));
  // The BOM does not say which row is the main fabric, and the user has not confirmed one.
  const guessed = col.main && colors.some((c) => { const at = bomColumn(c); return at && !mainRow(at.rows) && !fabricFix(col.slot, c); });
  const pcs = list.filter((p) => colors.includes(String(p.color || '').trim())).reduce((n, p) => n + rowTotal(p), 0);
  const input = el('input', { value, placeholder: 'Type the code', maxLength: 13, autocomplete: 'off', 'aria-label': `${col.label}, PO color ${colors.join(', ')}` });
  input.onkeydown = (e) => {
    if (e.key === 'Enter') input.blur();
    if (e.key === 'Escape') { input.value = value; input.classList.remove('bad'); input.blur(); }
  };
  input.onchange = () => {
    const typed = input.value.trim();
    const ok = !typed || /^\d{3,6}-\d{3,6}$/.test(typed);
    input.classList.toggle('bad', !ok);
    input.title = ok ? '' : 'Type the article and the color, for example 1812-5300';
    if (ok) setFabric(col, colors, typed);   // empty: back to what the BOM says
  };
  return el('div', { className: `fabbox${fixed ? ' fixed' : ''}${guessed || !value ? ' check' : ''}` },
    el('span', { className: 'fablabel', textContent: col.label }),
    el('div', { className: 'fabrow' }, input,
      ...(fixed ? [el('button', { type: 'button', textContent: '↺', title: 'Back to what the BOM says', 'aria-label': 'Back to what the BOM says', onclick: () => setFabric(col, colors, '') })] : []),
      ...(guessed ? [el('button', { type: 'button', textContent: '✓', title: 'This is right', 'aria-label': 'This is right', onclick: () => setFabric(col, colors, value) })] : [])),
    el('span', { className: 'fabfor', textContent: `PO color ${colors.join(', ')} · ${pcs.toLocaleString()} pcs` }),
    ...(guessed ? [el('span', { className: 'fabwarn', textContent: 'The BOM does not say this is the main fabric. Check it.' })] : []));
}

// A split view: the page shrinks to the left and the PO and BOM screenshots show on the right, so a fabric can be
// changed while the originals are in sight. The right side has its own scroll and size slider for the POs and
// the BOMs, and its width can be dragged.
let compareKey = '';
export const compareOpen = () => document.body.classList.contains('split');
export function showCompare(open) {
  const pane = $('cmpPane');
  if (open) {
    const saved = Number(sessionStorage.getItem('cmpw'));
    if (saved) document.body.style.setProperty('--cmpfull', `${saved}px`);
    drawCompare(true);   // drawn first, so the pane slides in already filled
    void pane.offsetWidth;   // the browser takes note of the starting look, so the content fades in too
  }
  pane.inert = !open;
  document.body.classList.toggle('split', open);   // the page and the pane move with a transition (see the styles)
  document.querySelectorAll('.cmpbtn').forEach((b) => { b.textContent = open ? 'Hide POs and BOMs' : 'View POs and BOMs side by side'; b.setAttribute('aria-pressed', String(open)); });
}
export function drawCompare(force = false) {
  const pane = $('cmpPane');
  const list = [...S.pos].sort(byContract);
  const key = JSON.stringify([list.map((p) => [p.id, p.contract, p.color, p.image]), S.boms.map((b) => [b.id, b.name, b.image])]);
  if (!force && key === compareKey && pane.firstChild) return;
  compareKey = key;
  const shot = (item, caption, alt) => el('figure', { className: 'cmpfig' }, el('figcaption', { textContent: caption }),
    item.image ? el('img', { src: item.image, alt, title: 'Click to enlarge', onclick: () => {
      $('viewerBody').replaceChildren(el('img', { src: item.image, className: 'big', alt }));
      $('viewer').showModal();
    } }) : el('div', { className: 'cmpnone', textContent: 'No screenshot (added by hand)' }));
  const panel = (title, count, kind, figures) => {
    const label = el('span', { textContent: '100%' });
    const range = el('input', { type: 'range', min: 50, max: 250, step: 10, value: 100, 'aria-label': `${title} size` });
    const body = el('div', { className: `cmpbody ${kind}` }, ...figures);
    range.oninput = () => { body.style.setProperty('--z', range.value / 100); label.textContent = `${range.value}%`; };
    return el('section', { className: 'cmppanel' },
      el('div', { className: 'cmphead' }, el('strong', { textContent: `${title} · ${count}` }), el('span', { className: 'cmpzoom' }, 'Size', range, label)), body);
  };
  const grid = el('div', { className: 'cmpgrid' },
    panel('POs', list.length, 'pos', list.length ? onePerPicture(list).map((p) => shot(p, p.picture ? `PO ${contractsOn(p, list)}` : `PO ${p.contract || ''} · color ${p.color || ''}`, `PO ${p.contract}`)) : [el('div', { className: 'cmpnone', textContent: 'No PO yet' })]),
    panel('BOMs', S.boms.length, 'boms', S.boms.length ? S.boms.map((b) => shot(b, b.name, `BOM ${b.name}`)) : [el('div', { className: 'cmpnone', textContent: 'No BOM uploaded' })]));
  const grip = el('div', { className: 'cmpgrip', title: 'Drag to change the width', role: 'separator', 'aria-orientation': 'vertical' });
  const stop = () => { grip.classList.remove('drag'); document.body.classList.remove('dragging'); };
  grip.onpointerdown = (e) => { grip.setPointerCapture(e.pointerId); grip.classList.add('drag'); document.body.classList.add('dragging'); };   // no transition while dragging
  grip.onpointermove = (e) => {
    if (!grip.classList.contains('drag')) return;
    const width = Math.min(window.innerWidth - 268 - 400, Math.max(320, window.innerWidth - e.clientX));
    document.body.style.setProperty('--cmpfull', `${width}px`);
    sessionStorage.setItem('cmpw', String(Math.round(width)));
  };
  grip.onpointerup = stop;
  grip.onpointercancel = stop;
  pane.replaceChildren(grip, el('div', { className: 'cmpinner' },
    el('div', { className: 'cmptop' }, el('strong', { textContent: 'POs and BOMs' }), el('span', { className: 'hint', textContent: 'Click a picture to enlarge it.' }),
      el('button', { type: 'button', className: 'btn small', textContent: 'Close', onclick: () => showCompare(false) })),
    grid));
}

// Keeps the user's fabric for these PO colors ('' or the BOM's own value: nothing to keep), then redraws.
function setFabric(col, colors, value) {
  const fixes = { ...(S.sheetValues.fabfix || {}) };
  const old = oldSlotOf(col.slot);
  for (const color of colors) for (const slot of [col.slot, ...(old ? [old] : [])]) delete fixes[`${slot}|${digitsOf(color)}`];
  for (const color of value ? colors : []) {
    const at = bomColumn(color), read = readFabric(color, col.pick);
    // Confirming the main row where the BOM did not say which is main is kept, so the warning goes.
    const sure = !col.main || !at || Boolean(mainRow(at.rows));
    if (!sure || !read || value !== `${read.dev}-${read.code}`) fixes[`${col.slot}|${digitsOf(color)}`] = value;
  }
  S.sheetValues.fabfix = fixes;
  saveState();
  renderPatSummary();
  refreshOpenSheets();
}
