// Step 2: the bill of materials (BOM).
import { splitTables } from '../splitpo';
import { askBox } from '../askbox';
import { $, el, isApproved } from './basics';
import { dropImages, saveImage, saveState } from './saved';
import { readReply } from './approval';
import { bomMissing } from './fabrics';
import { renderPatSummary } from './patterns';
import { refreshOpenSheets, tellBox } from './sheet-page';
import { renderSteps } from './steps';
import { S } from './state';

// ---- bill of materials (BOM) --------------------------------------------
// Opens once the PO table is approved. Read by the AI reader only, a few at a time.
const BOM_PARALLEL = 8;
let bomRunning = 0;
export const bomWaiting = [];

export function addBoms(files) {
  for (const file of files) {
    if (!/^image\//.test(file.type)) continue;
    const job = { id: S.nextId++, name: file.name || 'pasted screenshot', status: 'waiting', error: '' };
    S.bomJobs.push(job);
    queueBom(file, job);
  }
  renderBom(true);
}

// A picture that holds several BOM tables is cut first, so that each BOM is read on its own.
async function queueBom(file, job) {
  const parts = await splitTables(file);
  if (!S.bomJobs.includes(job)) return;   // the job was cleared in the meantime
  if (parts.length < 2) bomWaiting.push({ file, job });
  else {
    S.bomJobs = S.bomJobs.filter((j) => j !== job);
    for (const part of parts) {
      const own = { id: S.nextId++, name: part.name, status: 'waiting', error: '' };
      S.bomJobs.push(own);
      bomWaiting.push({ file: part, job: own });
    }
    tellBox(`${parts.length} BOMs found in your picture`, 'Each one gets its own screenshot. Check that each has its color columns and that none is missing.', 'info');
  }
  pumpBoms();
  renderBom(true);
}

function pumpBoms() {
  while (bomRunning < BOM_PARALLEL && bomWaiting.length) {
    const { file, job } = bomWaiting.shift();
    bomRunning++;
    job.status = 'reading';
    readBom(file, job).finally(() => { bomRunning--; pumpBoms(); });
  }
}

async function readBom(file, job) {
  try {
    const response = await fetch('/api/bom', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
    const data = await readReply(response);
    if (!response.ok) throw new Error(data.error);
    if (!S.bomJobs.includes(job)) return;   // the job was cleared while this was being read
    const bom = { id: job.id, name: job.name, colors: data.colors, sections: data.sections, image: URL.createObjectURL(file) };
    S.boms.push(bom);
    saveImage(`bom:${bom.id}`, file);
    S.bomJobs = S.bomJobs.filter((j) => j !== job);
  } catch (error) {
    job.status = 'failed';
    job.error = error.message;
  }
  renderBom(true);
}

let bomKey = '';

// The ▸ / ▾ button at the start of a BOM or pattern card: show or hide its screenshot and table.
export const foldButton = (open, name, toggle) => el('button', { type: 'button', className: 'foldbtn', textContent: open ? '▾' : '▸',
  title: open ? 'Hide the details' : 'Show the details', 'aria-expanded': String(open), 'aria-label': `${open ? 'Hide' : 'Show'} ${name}`, onclick: toggle });

// The original screenshot, shown above a table while it is being edited, to compare with.
export const editShot = (item, alt) => (item.image ? [el('div', { className: 'editshot' }, el('img', { src: item.image, alt, title: 'Click to enlarge', onclick: () => {
  $('viewerBody').replaceChildren(el('img', { src: item.image, className: 'big', alt }));
  $('viewer').showModal();
} }))] : []);

// The BOM table with every cell as a text box. Typing changes the BOM at once (and withdraws its approval);
// only adding and deleting a row or a color draws the card again.
function bomEditor(bom) {
  const box = (value, label, set, lines = 0, placeholder = '') => {
    const field: any = el(lines ? 'textarea' : 'input', { placeholder, 'aria-label': label });
    if (lines) field.rows = Math.max(lines, String(value || '').split('\n').length);
    field.value = value || '';
    field.oninput = () => { set(field.value); renderBom(); };
    return field;
  };
  const redraw = () => renderBom(true);
  const addColor = () => {
    bom.colors.push({ code: '', name: '' });
    for (const section of bom.sections) for (const row of section.rows) row.cells.push({ code: '', name: '' });
    redraw();
  };
  const dropColor = async (i) => {
    const color = bom.colors[i];
    if (!(await askBox({ title: `Delete color ${color.code || i + 1}?`, text: 'The column and everything in it is removed from this BOM.', icon: 'trash', tone: 'danger', ok: 'Delete' }))) return;
    const at = bom.colors.indexOf(color);
    if (at < 0) return;
    bom.colors.splice(at, 1);
    for (const section of bom.sections) for (const row of section.rows) row.cells.splice(at, 1);
    redraw();
  };
  const addRow = (section) => {
    if (!section) bom.sections.push(section = { name: 'Wovens', rows: [] });
    section.rows.push({ devNo: '', description: '', composition: '', placement: '', qty: '', cells: bom.colors.map(() => ({ code: '', name: '' })) });
    redraw();
  };
  const dropRow = async (section, row) => {
    const dev = String(row.devNo || '').split('\n')[0].trim();
    if (!(await askBox({ title: dev ? `Delete row ${dev}?` : 'Delete this row?', text: 'The row is removed from this BOM.', icon: 'trash', tone: 'danger', ok: 'Delete' }))) return;
    section.rows = section.rows.filter((r) => r !== row);
    redraw();
  };
  for (const section of bom.sections) for (const row of section.rows) while (row.cells.length < bom.colors.length) row.cells.push({ code: '', name: '' });
  const head = el('tr', {}, ...['Dev No', 'Description', 'Composition', 'Placement', 'Qty'].map((t) => el('th', { textContent: t })),
    ...bom.colors.map((c, i) => el('th', { className: 'col' }, el('div', { className: 'coledit' },
      box(c.code, `Number of color ${i + 1}`, (v) => { c.code = v; }, 0, 'Color number'),
      box(c.name, `Name of color ${i + 1}`, (v) => { c.name = v; }, 0, 'Color name'),
      el('button', { type: 'button', className: 'coldel', textContent: 'Delete color', onclick: () => dropColor(i) })))),
    el('th', { className: 'drop' }));
  const body = bom.sections.flatMap((section) => [
    el('tr', {}, el('td', { className: 'sec', colSpan: 6 + bom.colors.length }, el('div', { className: 'secedit' },
      box(section.name, 'Section name', (v) => { section.name = v; }, 0, 'Section, for example Wovens'),
      el('button', { type: 'button', className: 'btn small', textContent: '+ Add row', onclick: () => addRow(section) })))),
    ...section.rows.map((row) => el('tr', {},
      el('td', {}, box(row.devNo, 'Dev No', (v) => { row.devNo = v; }, 2, 'R1514')),
      el('td', {}, box(row.description, 'Description', (v) => { row.description = v; }, 3)),
      el('td', {}, box(row.composition, 'Composition', (v) => { row.composition = v; }, 3)),
      el('td', {}, box(row.placement, 'Placement', (v) => { row.placement = v; }, 3)),
      el('td', { className: 'qty' }, box(row.qty, 'Qty', (v) => { row.qty = v; }, 0, '0.55 m')),
      ...bom.colors.map((c, i) => el('td', { className: 'cc' }, el('div', { className: 'coledit' },
        box(row.cells[i].code, `Fabric color number for ${c.code}`, (v) => { row.cells[i].code = v; }, 0, 'Number'),
        box(row.cells[i].name, `Fabric color name for ${c.code}`, (v) => { row.cells[i].name = v; }, 2, 'Name')))),
      el('td', { className: 'drop' }, el('button', { type: 'button', className: 'rowx', textContent: '\u00d7', title: 'Delete this row', 'aria-label': 'Delete this row', onclick: () => dropRow(section, row) })))),
  ]);
  return el('div', {}, ...editShot(bom, `BOM ${bom.name}`),
    el('div', { className: 'bomscroll' }, el('table', { className: 'bomtable editing' }, el('thead', {}, head), el('tbody', {}, ...body))),
    el('div', { className: 'editrow' },
      ...(bom.sections.length ? [] : [el('button', { type: 'button', className: 'btn small', textContent: '+ Add row', onclick: () => addRow(null) })]),
      el('button', { type: 'button', className: 'btn small', textContent: '+ Add color', onclick: addColor }),
      el('span', { className: 'hint', textContent: 'Changes are saved as you type. Press Done editing, then approve the BOMs again.' })));
}

function bomCard(bom) {
  const editing = Boolean(bom.editing);
  // The details view is text only. Colors stay in the original screenshot.
  // A text block whose first line is the main one and the rest are secondary.
  const lines = (text, cls = '') => el('div', { className: cls }, ...String(text || '').split('\n').map((s) => s.trim()).filter(Boolean)
    .map((s, i) => el('div', { className: i ? 'l2' : 'l1', textContent: s })));
  const head = el('tr', {}, el('th', { textContent: 'Dev No' }), el('th', { textContent: 'Description' }),
    el('th', { textContent: 'Composition' }), el('th', { textContent: 'Placement' }), el('th', { className: 'qtyh', textContent: 'Qty' }),
    ...bom.colors.map((c) => el('th', { className: 'col' }, el('div', { className: 'l1', textContent: c.code }), el('div', { className: 'colname', textContent: c.name }))));
  const width = 5 + bom.colors.length;
  const body = bom.sections.flatMap((section) => [
    ...(section.name ? [el('tr', {}, el('td', { className: 'sec', colSpan: width, textContent: section.name }))] : []),
    ...section.rows.map((row) => el('tr', {},
      el('td', {}, lines(row.devNo)), el('td', {}, lines(row.description)), el('td', {}, lines(row.composition)),
      el('td', {}, lines(row.placement)), el('td', { className: 'qty' }, row.qty ? el('span', { className: 'pill', textContent: row.qty }) : ''),
      ...bom.colors.map((_, i) => {
        const cell = row.cells[i] || {};
        return el('td', { className: 'cc' }, cell.code ? el('div', { className: 'l1', textContent: cell.code }) : '', lines(cell.name));
      }))),
  ]);
  // The original screenshot is shown first; the extracted data is one click away.
  const details = bom.showDetails || !bom.image;
  const rowCount = bom.sections.reduce((n, s) => n + s.rows.length, 0);
  const tab = (label, on, value) => el('button', { className: `seg${on ? ' on' : ''}`, textContent: label, onclick: () => {
    bom.showDetails = value;
    renderBom(true);
  } });
  const buttons = [
    ...(bom.image && !editing ? [el('div', { className: 'segs', role: 'group', 'aria-label': 'BOM view' },
      tab('Original', !details, false), tab('Details', details, true))] : []),
    el('button', { className: `btn small${editing ? ' active' : ''}`, textContent: editing ? 'Done editing' : 'Edit', onclick: () => {
      bom.editing = !editing;
      bom.showDetails = true;
      renderBom(true);
      if (editing) refreshOpenSheets();
    } }),
    el('button', { className: 'iconbtn', textContent: '×', title: 'Remove this BOM', 'aria-label': `Remove ${bom.name}`, onclick: async () => {
      if (!(await askBox({ title: 'Remove this BOM?', text: `"${bom.name}" is removed.`, icon: 'trash', tone: 'danger', ok: 'Remove' }))) return;
      S.boms = S.boms.filter((b) => b !== bom);
      if (bom.image) URL.revokeObjectURL(bom.image);
      dropImages([`bom:${bom.id}`]);
      renderBom(true);
    } }),
  ];
  // Folded to one line when there are several, so the merged table stays in view.
  const open = editing || (bom.open ?? true);   // open until the user folds it
  return el('div', { className: `bom${open ? '' : ' folded'}` },
    el('div', { className: 'bomhead' },
      foldButton(open, bom.name, () => { bom.open = !open; renderBom(true); }),
      el('div', { className: 'bomtitle' }, el('strong', { textContent: bom.name }),
        el('span', { className: 'chipmeta', textContent: `${rowCount} rows` }),
        el('span', { className: 'chipmeta', textContent: `${bom.colors.length} colors` })),
      ...buttons),
    editing ? bomEditor(bom) : details
      ? el('div', { className: 'bomscroll' }, el('table', { className: 'bomtable' }, el('thead', {}, head), el('tbody', {}, ...body)))
      : el('div', { className: 'bomview' }, el('img', { src: bom.image, className: 'bomimg', alt: `BOM ${bom.name}`, title: 'Click to enlarge', onclick: () => {
        $('viewerBody').replaceChildren(el('img', { src: bom.image, className: 'big', alt: `BOM ${bom.name}` }));
        $('viewer').showModal();
      } })));
}

export function renderBom(force = false) {
  const show = isApproved();
  $('bomSection').hidden = !show;
  // Other pages (nesting.html) need to know that the BOMs cover every PO color.
  if (show && S.boms.length && !bomMissing().length) sessionStorage.setItem('bomReady', 'yes');
  else sessionStorage.removeItem('bomReady');
  if (!show) { bomKey = 'hidden'; return saveState(); }   // never a real key ('' is "no BOMs"): the list is drawn again when it opens
  const key = String(S.boms.map((b) => b.id));
  if (force || key !== bomKey) {
    bomKey = key;
    $('bomList').replaceChildren(...S.boms.map(bomCard));
    $('bomJobs').replaceChildren(...S.bomJobs.map((job) => el('div', { className: `job ${job.status}` },
      job.status === 'reading' ? el('span', { className: 'spinner' }) : '',
      el('span', { textContent: job.status === 'failed' ? `${job.name}: ${job.error}`
        : job.status === 'reading' ? `Reading ${job.name}...` : `${job.name}: waiting` }),
      job.status === 'failed' ? el('button', { textContent: '×', title: 'Dismiss', onclick: () => { S.bomJobs = S.bomJobs.filter((j) => j !== job); renderBom(true); } }) : '')));
  }
  const missing = show && S.boms.length ? [...new Set(bomMissing().map((p) => p.color || '(no color)'))] : [];
  $('bomMissing').hidden = !missing.length;
  $('bomMissing').textContent = missing.length
    ? `No uploaded BOM shows the shell fabric for PO color ${missing.join(', ')}. Upload that BOM, or check the color in step 1.` : '';
  renderPatSummary();
  saveState();
  renderSteps();
}
