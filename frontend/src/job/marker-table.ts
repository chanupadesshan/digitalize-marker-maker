// Drawing the marker plan table, its tools and the blocks of a sheet.
import { el, rowTotal, sizeName } from './basics';
import { FC_COLORS, devOf, fabricColors, markerLayout, mergedGroups, poTableCopy, sheetMissing, sheetSizes, shellTable } from './fabrics';
import { calcSpan, inSheet, plan, sheetPos } from './marker-plan';
import { coverage, issuesTitle } from './sheet-list';
import { fillKnownLengths, tableLen } from './sheet-tabs';
import { issueItem, issuesSummary } from './sheet-colors';
import { icon } from './overview';
import { S } from './state';

// Puts the worked-out values into a page (this one, or a sheet tab). A text box with a worked-out
// value (LAYER LENGTH) shows it greyed until something is typed.
// Runs fn as if the marker rows held only these ratios and plies (an earlier step of the auto plan, shown by
// the timeline of a sheet tab). The saved values are not changed.
export function withView(view, fn) {
  if (!view) return fn();
  const store = plan(), kept = {};
  for (const k of Object.keys(store)) if (/^mk\|\d+\|(s\d+|pl:.+)$/.test(k)) { kept[k] = store[k]; delete store[k]; }
  Object.assign(store, view);
  try { return fn(); } finally {
    for (const k of Object.keys(view)) delete store[k];
    Object.assign(store, kept);
  }
}

// All columns of the marker plan, in order, with the ones the user added.
function markerColumns(sizes, fcs, lay) {
  const cols = [
    { id: 'name', label: 'MARKER NAME' }, { id: 'width', label: 'MARKER WIDTH' }, { id: 'length', label: 'MARKER LENGTH' },
    { id: 'layer', label: 'LAYER LENGTH', kind: 'layer' }, { id: 'eff', label: 'MARKER EFF' },
    ...sizes.map((s) => ({ id: `s${s}`, label: sizeName(s), size: s, group: 'ratio', groupLabel: 'MARKER RATIO BREAKDOWN', hcls: 'size' })),
    { id: 'pcs', label: 'PCS', kind: 'pcs', hcls: 'pcs' },
    ...fcs.map((f, i) => ({ id: `pl:${f.d}`, label: 'TOTL PLIS', group: `pl:${f.d}`, groupLabel: f.name, fc: f.d, tint: i })),
    ...fcs.flatMap((f, i) => [['cq', 'CUT QTY'], ['mf', 'MAKER FABRIC'], ['uf', 'USED FABRIC']]
      .map(([k, label]) => ({ id: `${k}:${f.d}`, label, block: k, group: `blk:${f.d}`, groupLabel: f.name, fc: f.d, tint: i }))),
  ];
  // An added column goes right after the column it was added to ('^': before the first column);
  // inside a group it joins the group.
  for (const x of lay.cols) {
    let at = x.after === '^' ? -1 : cols.findIndex((c) => c.id === x.after);
    if (at < 0 && x.after !== '^') at = /^s\d+$/.test(x.after) ? cols.findIndex((c) => c.id === 'pcs') - 1 : cols.length - 1;
    const prev = cols[at], next = cols[at + 1];
    const inGroup = prev && next && prev.group && prev.group === next.group;
    cols.splice(at + 1, 0, { id: x.id, label: x.title || 'NEW', custom: true,
      ...(inGroup ? { group: prev.group, groupLabel: prev.groupLabel, fc: prev.fc, tint: prev.tint } : {}) });
  }
  return cols;
}

// A, B, ... Z, AA, AB ... as in Excel.
const colLetter = (i) => { let s = ''; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };

function markerTable() {
  const sizes = sheetSizes();
  const fcs = fabricColors();
  const lay = markerLayout();
  const th = (text, props = {}) => el('th', { textContent: text, ...props });
  const td = (props = {}, ...children) => el('td', props, ...children);
  const tint = (i) => `background:${FC_COLORS[i % FC_COLORS.length]}`;
  const look = (c) => (c.tint == null ? {} : { style: tint(c.tint) });
  const all = markerColumns(sizes, fcs, lay);
  const hidCol = new Set(lay.hideCols), hidRow = new Set(lay.hideRows);
  const cols = all.filter((c) => !hidCol.has(c.id));
  const headText = (h, c) => {
    if (!c.custom) { h.textContent = c.label; return h; }
    const input = el('input', { className: 'coltitle', value: c.label, title: 'Column name: click to rename', 'aria-label': 'Column name' });
    input.setAttribute('value', c.label);
    input.dataset.coltitle = c.id;
    h.append(input);
    return h;
  };

  // Column letters, as in Excel. A gap in the letters shows hidden columns.
  const letters = el('tr', { className: 'letters' }, th('', { className: 'corner', title: 'Select everything' }),
    ...cols.map((c) => {
      const i = all.indexOf(c);
      const h = th(colLetter(i), { className: `colhead${i > 0 && hidCol.has(all[i - 1].id) ? ' hidbefore' : ''}`, title: 'Select the column' });
      h.dataset.col = c.id;
      return h;
    }));
  // The two header rows: a column of its own spans both; a group (sizes, a fabric-color) has its name on top.
  const head1 = el('tr', {}, th('', { className: 'corner', rowSpan: 2, title: 'Select everything' }));
  const head2 = el('tr', {});
  for (let i = 0; i < cols.length;) {
    const c = cols[i];
    if (!c.group) {
      const h = headText(el('th', { rowSpan: 2, className: c.hcls || 'fx', ...look(c) }), c);
      h.dataset.col = c.id;
      head1.append(h);
      i++;
      continue;
    }
    let j = i;
    while (j < cols.length && cols[j].group === c.group) j++;
    const g = th(c.groupLabel, { colSpan: j - i, className: c.group === 'ratio' ? 'ratio' : '', ...look(c) });
    if (c.fc) g.dataset.fc = c.fc;
    head1.append(g);
    for (const x of cols.slice(i, j)) {
      const h = headText(el('th', { className: x.hcls || '', ...look(x) }), x);
      if (x.fc) h.dataset.fc = x.fc;
      head2.append(h);
    }
    i = j;
  }

  // A typed cell: its key names the row and the column (not their position), so a value stays
  // with its row and column: 'mk|3|s50', 'mk|3|pl:53'.
  const box = (rowId, colId, props = {}, calc = false) => {
    const key = `mk|${rowId}|${colId}`;
    const input = el('input', { value: plan()[key] || '' });
    input.setAttribute('value', plan()[key] || '');   // kept when the table is copied into the new tab
    input.dataset.key = key;
    if (calc) input.dataset.calc = key;
    return td(props, input);
  };
  // A worked-out cell: filled by applyCalc.
  const out = (key, props: any = {}) => td({ ...props, className: `calc ${props.className || ''}`.trim() }, calcSpan(key));
  const tagged = (node, c) => { node.dataset.col = c.id; return node; };
  const cellFor = (r, c) => tagged(
    c.kind === 'layer' ? box(r, 'layer', { className: 'layer' }, true)
      : c.id === 'name' ? box(r, 'name', { ...look(c), className: 'mname' }, true)
      : c.kind === 'pcs' ? out(`mk|${r}|pcs`, { className: 'pcs' })
        : c.block ? out(`mk|${r}|${c.block}:${c.fc}`, look(c))
          : box(r, c.id, look(c)), c);

  // Row numbers, as in Excel: every row has its number, so hidden rows leave a gap.
  const allRows = [...lay.rows.map(String), 'tot', ...fcs.map((f) => `bal:${f.d}`)];
  const line = (id, cls, cells) => {
    const i = allRows.indexOf(id);
    const tr = el('tr', { className: cls },
      th(String(i + 1), { className: `rowhead${i > 0 && hidRow.has(allRows[i - 1]) ? ' hidbefore' : ''}`, title: 'Select the row' }), ...cells);
    tr.dataset.row = id;
    return tr;
  };
  const body = lay.rows.filter((r) => !hidRow.has(String(r))).map((r) => line(String(r), '', cols.map((c) => cellFor(r, c))));
  // Totals row, then one row per fabric-color with what is still left to cut, per size.
  if (!hidRow.has('tot')) body.push(line('tot', 'mtotal', cols.map((c) => tagged(c.block ? out(`mk|tot|${c.block}:${c.fc}`) : td(), c))));
  const firstSize = cols.findIndex((c) => c.size != null);
  for (const [i, f] of fcs.entries()) {
    if (hidRow.has(`bal:${f.d}`)) continue;
    body.push(line(`bal:${f.d}`, 'msum', cols.map((c, k) => {
      if (c.size != null) return tagged(out(`mk|bal:${f.d}|s${c.size}`, { style: tint(i) }), c);
      if (c.kind === 'pcs') return tagged(out(`mk|bal:${f.d}|pcs`, { style: tint(i) }), c);
      if (k === firstSize - 1) {
        const label = th(f.name, { style: tint(i), title: 'Order quantity still not in a marker' });
        label.dataset.fc = f.d;
        return tagged(label, c);
      }
      return tagged(td({ className: 'blank' }), c);
    })));
  }
  const table = el('table', { className: 'markertable' }, el('thead', {}, letters, head1, head2), el('tbody', {}, ...body));
  // Fill colors the user gave cells ('clr|mk|3|s50' -> '#ffe27a'). The cell's own style is kept in
  // data-base, so a color can be cleared again.
  table.querySelectorAll('tbody [data-key], tbody [data-calc]').forEach((node) => {
    const cell = node.closest('td');
    cell.dataset.base = cell.getAttribute('style') || '';
    const color = plan()[`clr|${node.dataset.key || node.dataset.calc}`];
    if (color) { cell.style.setProperty('background-color', color, 'important'); cell.dataset.color = color; }
  });
  applyCalc(table);
  return table;
}

// The toolbar above the marker plan (used by markerGrid in the sheet tab).
const FILL_COLORS = ['#ffe27a', '#ffc9c9', '#c6efce', '#cfe3ff', '#e4d4f7', '#ffd8a8', '#d9d9d9', '#ffffff'];
// The marker plan: its tools and table. Rule: nothing can be drawn in it before the cutting table length
// of every fabric is typed; the ribbon and the table are inert (no clicks, no typing) until then.
// The formula bar of a table card: a click on a cell of that card shows its formula here (see showFormula).
function formulaBar() {
  return el('div', { className: 'fbar' }, el('span', { className: 'fx', textContent: 'fx' }),
    el('span', { className: 'fname', textContent: 'Click a cell' }),
    el('span', { className: 'ftext', textContent: 'Its formula shows here, with the numbers it uses.' }));
}
function markerPlanArea() {
  const locked = !fabricColors().every((fc) => tableLen(fc.d));
  const area = el('div', { className: `mplan${locked ? ' locked' : ''}` }, markerTools(),
    el('div', { className: 'mlock', role: 'status' },
      el('b', { textContent: 'Type the table length of each fabric first.' }),
      el('span', { textContent: ' The marker plan opens when every fabric in the table above has its length (in meters).' })),
    formulaBar(),
    el('div', { className: 'scroll mlockable' }, markerTable()));
  if (locked) area.querySelectorAll('.mlockable').forEach((n) => n.setAttribute('inert', ''));
  return area;
}
function markerTools() {
  const tools = markerToolsBody();
  applyCalc(tools);
  return tools;
}
// Small line icons for the toolbar (24x24, drawn with the text color).
export const TOOL_ICONS: Record<string, string> = {
  autoplan: '<path d="m3 21 9-9"/><path d="M15 4V2M15 16v-2M8 9h2M20 9h2M17.8 11.8 19 13M17.8 6.2 19 5M12.2 6.2 11 5"/>',
  manual: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  cells: '<path d="m19 11-8-8-8.6 8.6a2 2 0 0 0 0 2.8l5.2 5.2c.8.8 2 .8 2.8 0L19 11Z"/><path d="m5 2 5 5"/><path d="M2 13h15"/><path d="M22 20a2 2 0 1 1-4 0c0-1.6 1.7-2.4 2-4 .3 1.6 2 2.4 2 4Z"/>',
  rows: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18"/>',
  cols: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18M15 3v18"/>',
  nocolor: '<path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"/><path d="M22 21H7"/><path d="m5 11 9 9"/>',
  clear: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="m15 9-6 6M9 9l6 6"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  addRow: '<rect x="3" y="4" width="18" height="6" rx="1.5"/><path d="M12 14v6M9 17h6"/>',
  addRowAbove: '<rect x="3" y="14" width="18" height="6" rx="1.5"/><path d="M12 4v6M9 7h6"/>',
  delRows: '<rect x="3" y="4" width="18" height="6" rx="1.5"/><path d="M8 17h8"/>',
  hideRows: '<path d="M9.9 4.2A10 10 0 0 1 12 4c7 0 10 8 10 8a13 13 0 0 1-1.7 2.7M6.6 6.6A13.5 13.5 0 0 0 2 12s3 8 10 8a9.7 9.7 0 0 0 5.4-1.6"/><path d="m2 2 20 20"/><path d="M14.1 14.1a3 3 0 1 1-4.2-4.2"/>',
  addCol: '<rect x="4" y="3" width="6" height="18" rx="1.5"/><path d="M14 12h6M17 9v6"/>',
  addColLeft: '<rect x="14" y="3" width="6" height="18" rx="1.5"/><path d="M4 12h6M7 9v6"/>',
  delCols: '<rect x="4" y="3" width="6" height="18" rx="1.5"/><path d="M14 12h6"/>',
  unhide: '<path d="M2 12s3-8 10-8 10 8 10 8-3 8-10 8-10-8-10-8Z"/><circle cx="12" cy="12" r="3"/>',
};
// The timeline of the auto plan has a fixed place in the ribbon, so nothing moves when it is ready.
// It waits here, greyed, until Auto plan has run in this sheet tab (markerGrid makeTimeline turns it on).
const TIMELINE_IDLE = 'Run Auto plan, then replay it here step by step.';
function timelineGroup() {
  const button = (text, act, title) => { const b = el('button', { type: 'button', className: 'tl', textContent: text, title, disabled: true }); b.dataset.tl = act; return b; };
  const range = el('input', { type: 'range', className: 'tlrange', title: 'Drag to any step of the auto plan', disabled: true });
  ['min', 'max', 'value'].forEach((a) => range.setAttribute(a, '0'));
  range.setAttribute('list', 'tlticks');
  return el('div', { className: 'rgroup rtimeline' },
    el('div', { className: 'rbody' }, el('div', { className: 'mtimeline idle' },
      button('⏮', 'first', 'Go to the start'), button('◀', 'prev', 'One step back'),
      button('▶ Play', 'play', 'Replay the plan step by step'), button('▶', 'next', 'One step forward'),
      button('⏭', 'last', 'Go to the end: the real plan, editable'), range, el('datalist', { id: 'tlticks' }),
      el('span', { className: 'tlstep', textContent: TIMELINE_IDLE }))),
    el('div', { className: 'rcap', textContent: 'Timeline' }));
}
function markerToolsBody() {
  // A ribbon like Excel: groups of buttons with a caption under each. data-act tells the sheet tab what to do.
  const act = (text, action, title, extra = '') => {
    const b = el('button', { type: 'button', className: `mt ${extra}`.trim(), title });
    b.innerHTML = `<span class="ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${TOOL_ICONS[action] || ''}</svg></span><span>${text}</span>`;
    b.dataset.act = action;
    return b;
  };
  const group = (caption, ...body) => el('div', { className: 'rgroup' },
    el('div', { className: 'rbody' }, ...body), el('div', { className: 'rcap', textContent: caption }));
  const stack = (...buttons) => el('div', { className: 'rstack' }, ...buttons);
  const swatch = (color, i) => {
    const b = el('button', { type: 'button', className: `sw${i === 0 ? ' on' : ''}`, title: `Fill color ${color}`, 'aria-label': `Fill color ${color}` });
    b.style.background = color; b.dataset.color = color; return b;
  };
  const mode = plan().mkmode === 'auto' ? 'auto' : 'manual';
  const pick = el('input', { type: 'color', className: 'swpick', title: 'Any other color' });
  pick.setAttribute('value', FILL_COLORS[0]);   // an attribute, so it survives the copy into the sheet tab
  return el('div', { className: 'mtools' },
    el('div', { className: 'mstatusrow' }, el('div', { className: 'mlimit' }, calcSpan('mk|limits')), el('span', { className: 'gstatus' })),
    el('div', { className: 'ribbon mlockable' },
      group('Fill color',
        el('div', { className: 'swatches' }, ...FILL_COLORS.map(swatch)), pick,
        el('div', { className: 'rgrid' },
          act('Cells', 'cells', 'Fill the selected cells'), act('Rows', 'rows', 'Fill the whole rows of the selection'),
          act('Columns', 'cols', 'Fill the whole columns of the selection'), act('No fill', 'nocolor', 'Remove the fill color of the selection'))),
      group('Edit', stack(act('Undo', 'undo', 'Undo (Ctrl+Z)'), act('Clear values', 'clear', 'Clear the typed values in the selection (Delete)'))),
      group('Rows', stack(act('Add above', 'addRowAbove', 'Add a row above the selected row (row 1 selected: a new first row)'),
        act('Add below', 'addRow', 'Add a row below the selected row')),
        stack(act('Delete', 'delRows', 'Delete the selected rows'), act('Hide', 'hideRows', 'Hide the selected rows'))),
      group('Columns', stack(act('Add left', 'addColLeft', 'Add a column to the left of the selected column (column A selected: a new first column)'),
        act('Add right', 'addCol', 'Add a column to the right of the selected column')),
        stack(act('Delete', 'delCols', 'Delete the selected columns you added'), act('Hide', 'hideCols', 'Hide the selected columns'))),
      group('View', stack(act('Unhide all', 'unhide', 'Show all hidden rows and columns'))),
      timelineGroup(),
      // Auto plan and Manual sit at the right end of the ribbon, as a switch: the way the plan was made is lit.
      Object.assign(group(`Mode: ${mode === 'auto' ? 'Auto plan' : 'Manual'}`, el('div', { className: 'modeswitch' },
        act('Auto plan', 'autoplan', mode === 'auto' ? 'This plan was made by Auto plan. Click to make it again, with any of the three methods (replaces the ratios and TOTL PLIS).'
          : 'Switch to Auto plan: choose a method; the marker plan is reset and filled with full markers and few plies', `big${mode === 'auto' ? ' on' : ''}`),
        act('Manual', 'manual', mode === 'auto' ? 'Switch to Manual: the marker plan is reset, to type the whole plan by hand'
          : 'Manual mode: type the ratios and TOTL PLIS yourself', `big${mode === 'auto' ? '' : ' on'}`))),
      { className: 'rgroup rplan' })),
    el('details', { className: 'mthelp' }, el('summary', { textContent: 'Keyboard and mouse tips' }),
      el('div', { textContent: 'Click a cell, drag or Shift+click to select. Arrow keys, Enter and Tab move. '
      + 'Delete clears. Ctrl+C / Ctrl+V copy and paste (also from Excel). Ctrl+D fills down. Ctrl+Z undoes. '
      + 'Click a row number or column letter to select it (Shift+click for a range, Ctrl+click to add more), the corner for everything. Right-click for more options.' })));
}

// When the BOMs do not give a fabric-color, say which, and what each BOM has.
function shellNotes() {
  const missing = sheetMissing();
  if (!missing.length) return [];
  return [el('div', { className: 'shnote' },
    el('strong', { textContent: 'Fabric-color not found in the BOM' }),
    el('ul', {}, ...missing.map((line) => el('li', { textContent: line }))),
    el('div', { textContent: S.boms.length ? 'Uploaded BOMs (as read):' : 'No BOM is uploaded.' }),
    el('ul', {}, ...S.boms.map((b) => el('li', { textContent:
      `${b.name}: colors ${b.colors.map((c) => c.code).join(', ') || 'none'}; Dev Nos ${[...new Set(b.sections.flatMap((s) => s.rows).map(devOf))].filter(Boolean).join(', ') || 'none'}` }))))];
}

// What a sheet tab shows. Only the SHELL sheet has contents so far.
// A sheet's contents as cards: each heading starts a card with its icon. The Excel reader
// (readSheetForExcel) reads the headings and tables inside the cards.
// The reference tables of a sheet can be folded; open or closed is kept while the main page is open
// (and in this browser session). [heading test, key, summary]
export const FOLDABLE: [RegExp, string, () => string][] = [
  [/quantit/i, 'qty', () => {
    const list = sheetPos();
    const sizes = new Set(list.flatMap((p) => Object.keys(p.sizes)));
    return `${list.length} PO${list.length === 1 ? '' : 's'} · ${list.reduce((n, p) => n + rowTotal(p), 0).toLocaleString()} pcs · ${sizes.size} sizes`;
  }],
  [/merged/i, 'merged', () => {
    const n = mergedGroups().size;
    return `${n} group${n === 1 ? '' : 's'} · by the shell fabric-color`;
  }],
];
export const sheetFolds = JSON.parse(sessionStorage.getItem('sheetFolds') || '{}');
const BLOCK_ICONS: [RegExp, string, string][] = [[/^(shell|contrast|interlining) /i, 'layers', 'green'], [/marker plan/i, 'step4', 'blue'], [/quantit/i, 'table', 'purple'], [/merged|color/i, 'palette', 'amber']];
export const sheetContents = (sheet) => inSheet(sheet, () => sheetBlocks(sheet));
function sheetBlocks(sheet) {
  fillKnownLengths();   // first: the marker plan is locked or open by these
  const blocks = [];
  let block = null;
  for (const node of sheetContentsRaw(sheet)) {
    if (!node) continue;
    if (node.matches && node.matches('h4.subhead')) {
      const [, name, tone] = BLOCK_ICONS.find(([re]) => re.test(node.textContent)) || [null, 'table', 'gray'];
      block = el('section', { className: 'sblock' }, el('div', { className: 'sbhead' }, el('span', { className: `sbicon ${tone}`, innerHTML: icon(name) }), node));
      const fold = FOLDABLE.find(([re]) => re.test(node.textContent));
      if (fold) {
        // A reference table: folded until opened, with a short summary in its heading.
        const [, key, summary] = fold;
        const open = Boolean(sheetFolds[key]);
        block.classList.add('foldable');
        if (!open) block.classList.add('folded');
        block.setAttribute('data-fold', key);
        block.firstChild.append(el('span', { className: 'sbsum', textContent: summary() }),
          el('button', { type: 'button', className: 'sbfold', 'aria-expanded': String(open), innerHTML: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>' },
            el('span', { textContent: open ? 'Collapse' : 'Expand' })));
      }
      blocks.push(block);
    } else if (block) block.append(node);
    else blocks.push(node);
  }
  const issues = coverage();
  if (issues.length) blocks.unshift(el('div', { className: 'covwarn', role: 'alert' }, el('strong', { textContent: issuesTitle(issues) }),
    el('p', { className: 'cvsum', textContent: issuesSummary(issues) }), el('ul', { className: 'cvlist' }, ...issues.map((line) => issueItem(line, false))),
    el('span', { textContent: 'You fix this on the main page, in the step named on each card.' })));
  return blocks;
}
function sheetContentsRaw(sheet) {
  const ready = S.boms.length && fabricColors().length;
  const title = { shell: 'Shell fabrics', contrast: 'Contrast fabrics', cordura: 'Cordura fabrics', inter: 'Interlining fabrics', mixed: 'Fabrics' }[sheet.kind];
  const wait = () => el('p', { className: 'hint', textContent: 'Upload the BOM with this fabric to see this table.' });
  return [
    el('h4', { className: 'subhead', textContent: title }),
    ready ? el('div', { className: 'scroll' }, shellTable(), ...shellNotes()) : el('div', {}, wait(), ...shellNotes()),
    el('h4', { className: 'subhead', textContent: 'Marker plan' }),
    ready ? markerPlanArea() : wait(),
    el('h4', { className: 'subhead', textContent: 'Quantities by size' }),
    el('div', { className: 'scroll' }, poTableCopy()),
  ];
}
