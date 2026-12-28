// Fabric-colors read from the BOM, and the shell fabrics table.
import { el, inOrder, rowTotal, sizeName } from './basics';
import { groups } from './po-table';
import { calcSpan, plan, sharedMarkers, sheetPos } from './marker-plan';
import { patternRows } from './sheet-list';
import { tableLen, tableText } from './sheet-tabs';
import { S } from './state';

// ---- fabric-colors, read from the BOM ----
// The fabric-color of a PO is the Dev No of a BOM row plus the color printed in that row under the PO's color,
// for example row R1648, PO color 8933 -> 1648-8904 (see knowledge/fabric-sheets.md).
export const digitsOf = (v) => String(v ?? '').replace(/\D/g, '');
export const devOf = (row) => digitsOf(String(row?.devNo || '').split('\n')[0]);
// The main fabric row: "Shell 1", or else "Main fabric" / "Shell" without a number. null when the BOM says neither.
export const mainRow = (rows) => rows.find((r) => /shell\s*1/i.test(r.placement || ''))
  || rows.find((r) => /main\s*fabric|\bshell\b(?![\s_-]*\d)/i.test(r.placement || '')) || null;
export const shellRow = (rows) => mainRow(rows) || rows[0];
// The row of a fabric by its Dev No. A number used twice (1811) is the other row, not the main one.
// The BOM is right (knowledge/fabric-sheets.md): when this row is NOT USED for the PO color, the row of another article
// with the same placement, which the pattern details do not have, is the fabric (1845 for 1800).
const placeKey = (row) => String(row?.placement || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export const usedAt = (row, col) => Boolean(digitsOf(row?.cells?.[col]?.code));
export const replacementRow = (rows, col, own, devs) => {
  const key = placeKey(own);
  return key ? rows.find((r) => r !== own && !devs.has(devOf(r)) && usedAt(r, col) && placeKey(r) === key) : undefined;
};
export const devRow = (dev) => (rows, col?) => {
  const main = mainRow(rows), same = rows.filter((r) => devOf(r) === dev);
  const own = same.find((r) => r !== main) || same[0];
  if (col === undefined || !own || usedAt(own, col)) return own;
  return replacementRow(rows, col, own, new Set(patternRows().map((f) => f.dev))) || own;
};

// Fabrics the user changed on step 4: 'slot|PO color' -> '1812-5300'. The slot is the fabric of the pattern details.
export const slotOf = (row) => (row.kind === 'shell' ? 'shell' : row.kind === 'lining' ? `int:${row.dev}:${row.code}` : `con:${row.dev}`);
export const oldSlotOf = (slot) => (slot?.startsWith('int:') && patternRows().find((f) => f.was && slotOf(f) === slot)?.was) || '';
export const fabricFix = (slot, color) => {
  if (!slot) return '';
  const fixes = S.sheetValues.fabfix || {}, old = oldSlotOf(slot);
  return fixes[`${slot}|${digitsOf(color)}`] || (old && fixes[`${old}|${digitsOf(color)}`]) || '';
};

// The BOM column of a PO color (the number may be printed with its name), or null when no BOM has it.
export function bomColumn(color) {
  const want = digitsOf(color);
  if (!want) return null;
  for (const bom of S.boms) {
    const col = bom.colors.findIndex((c) => digitsOf(c.code) === want || String(c.name || '').includes(want));
    if (col >= 0) return { col, rows: bom.sections.flatMap((s) => s.rows) };
  }
  return null;
}

// The fabric of a PO color: as the user set it for this slot, or else read from the BOM row `pick` chooses.
export function readFabric(color, pick, slot = '') {
  const at = bomColumn(color);
  const codeOf = (r) => digitsOf(r.cells[at.col]?.code);
  let row = at && pick(at.rows, at.col), dev = '', code = '';
  const fix = fabricFix(slot, color);
  if (fix) {
    [dev, code] = fix.split('-');
    const same = at ? at.rows.filter((r) => devOf(r) === dev) : [];
    row = same.find((r) => codeOf(r) === code) || same[0] || row;   // its Qty comes from that row
  } else if (row) {
    dev = devOf(row);
    code = codeOf(row);
  }
  return dev && code ? { dev, code, qty: String(row?.qty || '').trim() } : null;
}

// The POs grouped by the fabric-color of one fabric: key -> { name, colors, contracts, sizes, qty (m) }.
// missing: the POs for which no BOM gives that fabric-color.
function fabricGroups(list, pick, slot, suffix = '') {
  const groups = new Map(), missing = [];
  for (const p of list) {
    const found = readFabric(p.color, pick, slot);
    if (!found) { missing.push(p); continue; }
    const key = `${found.dev}_${found.code}${suffix ? `_${suffix}` : ''}`;
    if (!groups.has(key)) groups.set(key, { name: `${found.dev}-${found.code}`, colors: new Set(), contracts: new Set(), sizes: {}, qty: 0 });
    const group = groups.get(key);
    group.qty = Math.max(group.qty, qtyMeters(found.qty));
    if (p.color) group.colors.add(String(p.color).trim());
    if (p.contract) group.contracts.add(p.contract);
    for (const [s, q] of Object.entries(p.sizes)) group.sizes[s] = (group.sizes[s] || 0) + (Number(q) || 0);
  }
  return { groups, missing };
}

// The shell fabric-colors of the order.
export const mergedGroups = () => fabricGroups(S.pos, shellRow, 'shell').groups;
export const shellGroups = (list) => fabricGroups(list, shellRow, 'shell').groups;
export const bomMissing = () => fabricGroups(S.pos, shellRow, 'shell').missing;

// A read-only copy of the approved PO table, with its Total row.
export function poTableCopy() {
  const [group] = groups();
  if (!group) return el('p', { className: 'hint', textContent: 'No PO table yet.' });
  const cell = (text, cls = '') => el('td', { className: cls, textContent: text });
  const own = sheetPos();
  group.rows = group.rows.filter((p) => own.includes(p));
  const sum = (s) => group.rows.reduce((n, p) => n + (Number(p.sizes[s]) || 0), 0);
  return el('table', { className: 'mtable potable' },
    el('thead', {}, el('tr', {}, el('th', { textContent: 'Contract' }), el('th', { textContent: 'Color' }),
      ...group.sizes.map((s) => el('th', { textContent: sizeName(s) })), el('th', { className: 'total', textContent: 'Total' }))),
    el('tbody', {}, ...group.rows.map((p) => el('tr', {}, cell(p.contract, 'id'), cell(p.color, 'id'),
      ...group.sizes.map((s) => cell(p.sizes[s] ?? '')), cell(rowTotal(p), 'total')))),
    el('tfoot', {}, el('tr', {}, el('td', { colSpan: 2, textContent: 'Total' }),
      ...group.sizes.map((s) => cell(sum(s) || '')), cell(group.rows.reduce((n, p) => n + rowTotal(p), 0), 'total'))));
}

// One row per fabric-color of the sheet: type | <fabric>-<color> | pieces | ... (SHELL also has the order arrows).
export function shellTable() {
  const fcs = fabricColors();
  const cell = (text, cls = '') => el('td', { className: cls, textContent: text });
  const shells = fcs.filter((fc) => fc.type === 'SH').length;   // they come first
  const arrows = sharedMarkers() || (S.sheetCtx.kind === 'mixed' && shells > 0);
  const rows = fcs.map((fc, i) => {
    const total = (Object.values(fc.order) as number[]).reduce((a, b) => a + b, 0);
    const key = `len|${fc.d}`;
    const input = el('input', { className: 'lenin', placeholder: '0.00', value: plan()[key] || '' });
    input.setAttribute('value', plan()[key] || '');   // kept when the table is copied into the new tab
    input.dataset.key = key;
    const auto = Boolean(plan()[`tla|${fc.d}`]);
    const tl = el('input', { className: `lenin tlin${tableLen(fc.d) ? '' : ' empty'}${auto ? ' auto' : ''}`, title: auto ? 'Filled in from the last time this fabric was used. Check it.' : '', placeholder: 'e.g. 8', inputMode: 'decimal', value: tableText(fc.d) });
    tl.setAttribute('value', tableText(fc.d));
    tl.setAttribute('aria-label', `Table length in meters for ${fc.name}`);
    tl.dataset.key = `tl|${fc.d}`;
    const tr = el('tr', { title: `Colors ${fc.colors.join(', ')}` },
      ...(arrows ? [fc.type !== 'SH' && !sharedMarkers() ? el('td', { className: 'move' }) : el('td', { className: 'move' },
        el('button', { type: 'button', className: 'mv up', textContent: '▲', title: 'Move up', disabled: i === 0, 'aria-label': `Move ${fc.name} up` }),
        el('button', { type: 'button', className: 'mv down', textContent: '▼', title: 'Move down', disabled: i === (sharedMarkers() ? fcs.length : shells) - 1, 'aria-label': `Move ${fc.name} down` }))] : []),
      cell(fc.type, 'typ'), cell(fc.name, 'fab'), cell(total, 'qty'),
      el('td', { className: 'len tlcol' }, tl),
      el('td', { className: 'len' }, input),
      cell(fc.qty ? `${fc.qty} m` : '-', 'bomqty'),
      ...['mf', 'uf', 'mpc', 'upc'].map((k) => el('td', { className: 'calc' }, calcSpan(`sh|${k}:${fc.d}`))));
    tr.dataset.fc = fc.d;
    return tr;
  });
  const table = el('table', { className: 'shtable' },
    el('thead', {}, el('tr', {}, ...(arrows ? [el('th', { textContent: 'Order' })] : []), el('th', { textContent: 'Type' }), el('th', { textContent: 'Fabric - color' }),
      el('th', { textContent: 'Pieces' }), el('th', { className: 'tlcol' }, 'Table length (m)', ...(fcs.some((fc) => plan()[`tla|${fc.d}`]) ? [el('small', { textContent: 'green = from last time' })] : [])), el('th', { textContent: 'Fabric length' }), el('th', { textContent: 'Qty (BOM)' }),
      el('th', { textContent: 'Maker fabric' }), el('th', { textContent: 'Used fabric' }),
      el('th', { textContent: 'Maker / pc' }), el('th', { textContent: 'Used / pc' }))),
    el('tbody', {}, ...rows));
  applyCalc(table);
  return table;
}

// The marker plan. Size columns come from the PO table and one column group per fabric-color
// (for example 1812-5300) from the shell fabrics table. Typed cells are text boxes; the rest are
// worked out the same way as the SHELL-INT sheet (see markerCalc).
const MARKER_ROWS = 12;
export const FC_COLORS = ['#dcebf3', '#e6dcc8', '#fbd8bd', '#c9d6ea', '#e3d7ef', '#d6ebcf', '#f3e0e6', '#e0e0e0'];

// The order of the shell fabric-colors, as the user set it with the arrows. It is used by
// the shell fabrics table and every part of the marker plan. New fabric-colors go last, by number.
export function fabricOrder(merged) {
  const saved = String(plan().fcorder || '').split(',').filter(Boolean);
  const rank = (d) => (saved.includes(d) ? saved.indexOf(d) : saved.length);
  return [...merged.keys()].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

// The layout of the marker plan: its marker rows (ids, in order), the columns the user added, and
// the hidden rows and columns. Values are keyed by row id ('mk|7|s50'), so they stay with their row.
export function markerLayout() {
  let l: any = {};
  try { l = JSON.parse(plan().mklayout || '{}') || {}; } catch { l = {}; }
  const list = (a) => (Array.isArray(a) ? a.map(String).filter((x) => /^[\w:?-]{1,40}$/.test(x)) : []);
  const saved = Array.isArray(l.rows) ? l.rows.filter((r) => Number.isInteger(r) && r >= 0) : [];
  const rows = saved.length ? saved : [...Array(MARKER_ROWS).keys()];
  const cols = Array.isArray(l.cols) ? l.cols.filter((c) => c && /^x\d+$/.test(c.id))
    .map((c) => ({ id: c.id, after: String(c.after || ''), title: String(c.title || '').slice(0, 30) })) : [];
  return { rows, next: Math.max(Number(l.next) || 0, ...rows.map((r) => r + 1)),
    cols, nextCol: Math.max(Number(l.nextCol) || 1, ...cols.map((c) => Number(c.id.slice(1)) + 1)),
    hideRows: list(l.hideRows), hideCols: list(l.hideCols) };
}

// The BOM quantity in meters: '0.55 m' -> 0.55, '55 cm' -> 0.55; 0 when there is none.
export function qtyMeters(text) {
  const m = String(text || '').replace(',', '.').match(/(\d+(?:\.\d+)?)\s*(cm|mm|m)?/i);
  if (!m) return 0;
  const unit = (m[2] || 'm').toLowerCase();
  return Number(m[1]) / (unit === 'cm' ? 100 : unit === 'mm' ? 1000 : 1);
}

// The table-length rule: PCS x Qty (BOM) must not be longer than the table. A marker row is checked with
// the largest Qty of the fabric-colors it has plies for (all fabric-colors when no plies are typed yet).
export function tableCheck(pcs, plied, fcs) {
  const fabrics = (plied.length ? plied : fcs).filter((fc) => fc.qty > 0 && tableLen(fc.d));
  if (!pcs || !fabrics.length) return null;
  // Each fabric has its own table length: the one with the least room decides.
  const room = (fc) => tableLen(fc.d) - pcs * fc.qty;
  const tight = fabrics.reduce((a, b) => (room(b) < room(a) ? b : a));
  const table = tableLen(tight.d), length = pcs * tight.qty;
  return { table, qty: tight.qty, fabric: tight.name, length, ok: length <= table + 1e-9 };
}

// The fabric-colors (columns) of the sheet being worked on: { d (key), name, type, qty (m), order, contracts, colors }.
export function fabricColors() {
  if (S.sheetCtx && S.sheetCtx.kind === 'mixed') return mixedFabrics(S.sheetCtx);
  if (S.sheetCtx && S.sheetCtx.kind !== 'shell') return sheetFabrics(S.sheetCtx);
  const merged = S.sheetCtx ? shellGroups(S.sheetCtx.pos) : mergedGroups();
  return fabricOrder(merged).map((d) => fabricEntry(d, merged.get(d), 'SH'));
}
// A sheet shows only the sizes it cuts: those its fabric-colors have an order for, and any a marker row has a ratio in.
export function sheetSizes() {
  const fcs = fabricColors(), rows = markerLayout().rows, cells = plan();
  const typed = Object.keys(cells).flatMap((key) => key.match(/^mk\|\d+\|s(\d+)$/)?.slice(1) || []).map(Number);
  const all = inOrder([...new Set([...groups()[0].sizes, ...typed])]);
  const used = all.filter((s) => fcs.some((f) => Number(f.order[s]) > 0) || rows.some((r) => Number(cells[`mk|${r}|s${s}`]) > 0));
  return used.length ? used : all;   // no fabric-colors yet: every size
}
const fabricEntry = (d, g, type, name = g.name) =>
  ({ d, name, type, qty: g.qty, order: g.sizes, contracts: [...g.contracts].sort(), colors: [...g.colors].sort() });

// CON and INTER sheets: one column per fabric-color of each of their pattern rows, in order of the article number.
// `taken`: columns the sheet has already (the shell fabric-colors of a mixed sheet). A contrast fabric with the same
// number and color as one of them still gets its own column.
function sheetFabrics(sheet, taken = []) {
  const out = [];
  const several = sheet.rows.filter((r) => r.kind === 'lining').length > 1;
  for (const row of [...sheet.rows].sort((a, b) => a.dev.localeCompare(b.dev))) {
    const suffix = several && row.kind === 'lining' ? (row.code.replace(/\W/g, '') || String(sheet.rows.indexOf(row) + 1)).slice(0, 8) : '';
    for (const [key, g] of [...fabricGroups(sheet.pos || S.pos, devRow(row.dev), slotOf(row), suffix).groups].sort((a, b) => a[0].localeCompare(b[0]))) {
      const clash = taken.some((f) => f.d === key);
      const d = clash ? `${key}_${row.type}` : key;
      const name = suffix ? `${g.name} · ${suffix}` : clash ? `${g.name} · ${row.type}` : g.name;
      if (!out.some((f) => f.d === d)) out.push({ ...fabricEntry(d, g, row.type, name), dev: row.dev, pat: row.code });
    }
  }
  return out;
}
// A sheet the team made with several kinds of fabric: the shell fabric-colors first, then the other fabrics.
function mixedFabrics(sheet) {
  let shell = [];
  if (sheet.rows.some((r) => r.kind === 'shell')) {
    const merged = shellGroups(sheet.pos);
    shell = fabricOrder(merged).map((d) => fabricEntry(d, merged.get(d), 'SH'));
  }
  return [...shell, ...sheetFabrics({ ...sheet, rows: sheet.rows.filter((r) => r.kind !== 'shell') }, shell)];
}

// What the BOMs do not give for this sheet, one line per fabric.
export function sheetMissing() {
  const main = { name: 'Main fabric', pick: shellRow, slot: 'shell' };
  const rows = !S.sheetCtx || S.sheetCtx.kind === 'shell' ? [main]
    : [...(S.sheetCtx.rows.some((r) => r.kind === 'shell') ? [main] : []), ...S.sheetCtx.rows.filter((r) => r.kind !== 'shell' && !r.fromBom)];
  return rows.flatMap((row) => {
    const colors = [...new Set(fabricGroups(sheetPos(), row.pick || devRow(row.dev), row.slot || slotOf(row)).missing.map((p) => p.color || '(no color)'))];
    return colors.length ? [`${row.name}: no BOM row gives its color for PO color ${colors.join(', ')}.`] : [];
  });
}
