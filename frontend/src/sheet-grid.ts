// Copied into the sheet tabs with toString() (see openSheet in job/sheet-window.ts): it must not use anything outside itself.
declare const askBox: (o: any) => Promise<any>;   // in the sheet tab, askBox is written out next to this function
// Excel-like use of the marker plan, run inside the sheet tab: move with the keys, select a block,
// clear, copy and paste many cells, fill colors, undo. Every change is saved through the main page.
export function markerGrid() {
  const main = window.sheetMain;
  const live = () => window.opener && !window.opener.closed && main;
  const table = () => document.querySelector('table.markertable');
  let cells = [], anchor = null, active = null, dragging = false, start = '', area = null;
  let extra = [];   // blocks added before with Ctrl+click (the current block is anchor/active or area)
  let color = '#ffe27a';
  const undo = [];

  // Where every cell of the table sits (row, first column, columns it spans).
  function layout() {
    cells = [];
    const t = table();
    if (!t) return;
    const taken = [];
    [...t.rows].forEach((tr, r) => {
      let c = 0;
      for (const td of tr.cells) {
        while (taken[r] && taken[r][c]) c++;
        for (let i = 0; i < td.rowSpan; i++) for (let j = 0; j < td.colSpan; j++) (taken[r + i] = taken[r + i] || [])[c + j] = true;
        const node = td.querySelector('[data-key], [data-calc]');
        cells.push({ td, r, c, cs: td.colSpan, head: tr.parentNode.tagName === 'THEAD', node, input: td.querySelector('input'),
          key: node ? (node.dataset.key || node.dataset.calc) : null });
        c += td.colSpan;
      }
    });
  }
  function fresh() {
    if (cells.length && cells[0].td.isConnected) return;
    const keep = (x) => x && grid().find((y) => y.key === x.key);
    layout(); anchor = keep(anchor); active = keep(active);
  }
  const grid = () => cells.filter((x) => x.key && !x.head);
  const byTd = (td) => { fresh(); return cells.find((x) => x.td === td); };
  const rect = () => {
    if (area) return area;
    if (!anchor || !active) return null;
    return { r1: Math.min(anchor.r, active.r), r2: Math.max(anchor.r, active.r),
      c1: Math.min(anchor.c, active.c), c2: Math.max(anchor.c + anchor.cs, active.c + active.cs) - 1 };
  };
  const rects = () => { const q = rect(); return q ? [...extra, q] : [...extra]; };
  const inRect = (x, q) => x.r >= q.r1 && x.r <= q.r2 && x.c + x.cs - 1 >= q.c1 && x.c <= q.c2;
  const selection = () => { const qs = rects(); return qs.length ? grid().filter((x) => qs.some((q) => inRect(x, q))) : []; };
  const keepBlock = () => { const q = rect(); if (q) extra.push(q); };
  const text = (x) => (x.input ? x.input.value || x.input.placeholder : x.node.textContent);

  function paint() {
    document.querySelectorAll('td.gsel, td.gact, th.hsel').forEach((td) => td.classList.remove('gsel', 'gact', 'hsel'));
    placeHandle();
    const sel = selection();
    // Light up the row numbers and column letters of the selection, as Excel does.
    for (const q of rects()) cells.forEach((x) => {
      if (x.td.classList.contains('colhead') && x.c + x.cs - 1 >= q.c1 && x.c <= q.c2) x.td.classList.add('hsel');
      if (x.td.classList.contains('rowhead') && !x.head && x.r >= q.r1 && x.r <= q.r2) x.td.classList.add('hsel');
    });
    if (sel.length > 1) sel.forEach((x) => x.td.classList.add('gsel'));
    if (active) active.td.classList.add('gact');
    // Several cells selected: no cell looks like it is being typed in (no caret, no highlighted text), as in Excel.
    const t = table();
    if (t) t.classList.toggle('multi', sel.length > 1);
    const f: any = document.activeElement;
    if (sel.length > 1 && f && f.tagName === 'INPUT' && t && t.contains(f) && f.selectionStart !== f.selectionEnd)
      f.setSelectionRange(f.value.length, f.value.length);
    const status = document.querySelector('.gstatus');
    if (!status) return;
    const nums = sel.map(text).filter((v) => v !== '' && !isNaN(Number(v))).map(Number);
    const sum = nums.reduce((a, b) => a + b, 0);
    status.textContent = sel.length > 1
      ? `${sel.length} cells · Count ${nums.length}${nums.length ? ` · Sum ${Math.round(sum * 100) / 100} · Average ${Math.round(sum / nums.length * 100) / 100}` : ''}`
      : '';
  }
  function select(cell, extend, focus = true, add = false) {
    if (!cell) return;
    if (add) keepBlock(); else if (!extend) extra = [];
    area = null;
    if (!extend || !anchor) anchor = cell;
    active = cell;
    paint();
    if (!focus) return;
    const target = extend ? anchor : cell;
    if (target.input) { if (document.activeElement !== target.input) { target.input.focus(); target.input.select(); } }
    else (document.activeElement as HTMLElement)?.blur?.();
    active.td.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  function move(dr, dc, extend) {
    fresh();
    const from = active;
    if (!from) return;
    area = null;
    let to = null;
    if (dr) {
      const rows = [...new Set(grid().map((x) => x.r))].sort((a, b) => a - b);
      for (let i = rows.indexOf(from.r) + dr; i >= 0 && i < rows.length && !to; i += dr)
        to = grid().find((x) => x.r === rows[i] && from.c >= x.c && from.c < x.c + x.cs);
    } else {
      const row = grid().filter((x) => x.r === from.r && (dc > 0 ? x.c > from.c : x.c < from.c));
      to = row.sort((a, b) => (dc > 0 ? a.c - b.c : b.c - a.c))[0];
    }
    if (to) select(to, extend);
  }

  // Changes go through here, so they are saved, calculated and can be undone.
  function setValues(changes, record = true) {
    if (!live()) { document.title = 'Not saved: main page closed'; return; }
    if (inPast()) { say('This is an earlier step of the auto plan. Move the timeline to the end (⏭) to edit.'); return; }
    if (tl && !planning && changes.some(({ cell }) => /^mk\|\d+\|(s\d+|pl:)/.test(cell.key || ''))) dropTimeline();
    const batch = [];
    for (const { cell, value } of changes) {
      if (!cell.input || cell.input.value === value) continue;
      batch.push({ type: 'val', key: cell.key, old: cell.input.value });
      cell.input.value = value;
      main.setSheetValue(cell.key, value);
    }
    if (record && batch.length) undo.push(batch);
    main.applyCalc(document);
    paint();
  }
  function paintColor(td, value) {
    if (!('base' in td.dataset)) td.dataset.base = td.getAttribute('style') || '';
    td.setAttribute('style', td.dataset.base);
    if (value) td.style.setProperty('background-color', value, 'important');
    td.dataset.color = value || '';
  }
  function setColors(list, value, record = true) {
    if (!live()) { document.title = 'Not saved: main page closed'; return; }
    const batch = [];
    for (const cell of list) {
      const now = typeof value === 'function' ? value(cell) : value;
      batch.push({ type: 'clr', key: cell.key, old: cell.td.dataset.color || '' });
      paintColor(cell.td, now);
      main.setSheetValue('clr|' + cell.key, now || '');
    }
    if (record && batch.length) undo.push(batch);
  }
  function doUndo() {
    if (inPast()) return say('This is an earlier step of the auto plan. Move the timeline to the end (⏭) to edit.');
    fresh();
    if (active && active.input && active.input.value !== start && !untouched(active.input) && document.activeElement === active.input) {
      setValues([{ cell: active, value: start }], false);
      active.input.select();
      return;
    }
    const batch = undo.pop();
    if (!batch) return;
    const find = (key) => grid().find((x) => x.key === key);
    for (const step of batch.reverse()) {
      const cell = find(step.key);
      if (!cell) continue;
      if (step.type === 'val') setValues([{ cell, value: step.old }], false);
      else setColors([cell], step.old, false);
    }
  }
  const sameRows = (sel) => grid().filter((x) => sel.some((y) => y.r === x.r));
  const sameCols = (_sel?) => { const qs = rects(); return grid().filter((x) => qs.some((q) => x.c + x.cs - 1 >= q.c1 && x.c <= q.c2)); };
  const clearSel = () => setValues(selection().filter((x) => x.input).map((cell) => ({ cell, value: '' })));
  // Select whole rows, whole columns or everything (an area, so the cells in between count too).
  function selectArea(q, add = false) {
    if (add) keepBlock(); else extra = [];
    const inside = grid().filter((x) => x.r >= q.r1 && x.r <= q.r2 && x.c + x.cs - 1 >= q.c1 && x.c <= q.c2)
      .sort((a, b) => a.r - b.r || a.c - b.c);
    if (!inside.length) return;
    area = q; anchor = active = inside[0];
    (document.activeElement as HTMLElement)?.blur?.();
    paint();
  }
  const bounds = () => { const g = grid(); return { r1: Math.min(...g.map((x) => x.r)), r2: Math.max(...g.map((x) => x.r)),
    c1: Math.min(...g.map((x) => x.c)), c2: Math.max(...g.map((x) => x.c + x.cs - 1)) }; };
  function selectColumns(c1, c2, extend?, add?) {
    const kept = extra;
    if (extend && area) { c1 = Math.min(c1, area.c1); c2 = Math.max(c2, area.c2); }
    const b = bounds();
    selectArea({ r1: b.r1, r2: b.r2, c1, c2 }, add);
    if (extend) { extra = kept; paint(); }
  }
  function selectRows(r1, r2, extend?, add?) {
    const kept = extra;
    if (extend && area) { r1 = Math.min(r1, area.r1); r2 = Math.max(r2, area.r2); }
    const b = bounds();
    selectArea({ r1, r2, c1: b.c1, c2: b.c2 }, add);
    if (extend) { extra = kept; paint(); }
  }
  const selectAll = () => selectArea(bounds());

  // ---- fill handle: the small square at the corner of the selection, as in Excel ----
  // Drag it down (or up, left, right) to continue the selected values: "marker 01" → marker 02, 03…;
  // 2 and 4 → 6, 8…; anything else is copied. Ctrl while dragging switches between counting and copying
  // (one number is copied unless Ctrl is held). Double-click it to fill down to the last marker row in use.
  // Only typed cells of marker rows are filled; one Ctrl+Z undoes the whole fill.
  const markerRow = (x) => /^\d+$/.test(x.td.closest('tr').dataset.row || '');
  const fillable = (x) => x.input && markerRow(x) && !x.input.readOnly;
  function series(values, count, step1, toggle) {
    const nums = values.map((v) => (String(v).trim() !== '' && !isNaN(Number(v)) ? Number(v) : null));
    const tails = values.map((v) => String(v).match(/^(.*?)(\d+)(\D*)$/));
    const allNum = nums.every((n) => n !== null);
    const allTail = !allNum && tails.every((m) => m && m[1] === tails[0][1] && m[3] === tails[0][3]);
    const n = values.length;
    const round = (x) => String(Math.round(x * 1e6) / 1e6);
    const out = [];
    for (let k = 1; k <= count; k++) {
      if (allNum && (n > 1) !== Boolean(toggle)) {
        const step = n > 1 ? (nums[n - 1] - nums[0]) / (n - 1) : step1;
        out.push(round(nums[n - 1] + step * k));
      } else if (allTail && !toggle) {
        const t = tails.map((m) => Number(m[2]));
        const step = n > 1 ? (t[n - 1] - t[0]) / (n - 1) : step1;
        const next = Math.round(t[n - 1] + step * k);
        const last = tails[n - 1];
        out.push(next < 0 ? values[(k - 1) % n] : last[1] + String(next).padStart(last[2].length, '0') + last[3]);
      } else out.push(values[(k - 1) % n]);
    }
    return out;
  }
  // The changes a fill makes: from block q to row r (down/up) or column c (right/left).
  function fillPlan(q, to, toggle) {
    const changes = [];
    const g = grid();
    const at = (r, c) => g.find((x) => x.r === r && c >= x.c && c < x.c + x.cs);
    if (to.r != null) {
      const down = to.r > q.r2;
      const rowsIn = [...new Set(g.filter(markerRow).map((x) => x.r))].sort((a, b) => a - b);
      const targets = rowsIn.filter((r) => (down ? r > q.r2 && r <= to.r : r < q.r1 && r >= to.r));
      if (!down) targets.reverse();
      for (let c = q.c1; c <= q.c2; c++) {
        const src = rowsIn.filter((r) => r >= q.r1 && r <= q.r2).map((r) => at(r, c)).filter((x) => x && x.c === c && fillable(x));
        if (!src.length) continue;
        const values = (down ? src : [...src].reverse()).map((x) => x.input.value);
        const cellsTo = targets.map((r) => at(r, c)).filter((x) => x && x.c === c && fillable(x));
        series(values, cellsTo.length, down ? 1 : -1, toggle).forEach((value, i) => changes.push({ cell: cellsTo[i], value }));
      }
    } else {
      const right = to.c > q.c2;
      for (let r = q.r1; r <= q.r2; r++) {
        const row = g.filter((x) => x.r === r && fillable(x)).sort((a, b) => a.c - b.c);
        const src = row.filter((x) => x.c >= q.c1 && x.c <= q.c2);
        if (!src.length) continue;
        const cellsTo = row.filter((x) => (right ? x.c > q.c2 && x.c <= to.c : x.c < q.c1 && x.c >= to.c));
        if (!right) cellsTo.reverse();
        const values = (right ? src : [...src].reverse()).map((x) => x.input.value);
        series(values, cellsTo.length, right ? 1 : -1, toggle).forEach((value, i) => changes.push({ cell: cellsTo[i], value }));
      }
    }
    return changes;
  }
  let handle = null, tip = null, fill = null;
  function placeHandle() {
    const t = table();
    if (!t) return;
    const box = t.closest('.scroll') || t.parentNode;
    if (getComputedStyle(box).position === 'static') box.style.position = 'relative';
    if (!handle || !box.contains(handle)) {
      handle = document.createElement('div');
      handle.className = 'fillhandle';
      handle.title = 'Drag to fill (Ctrl: copy or count). Double-click: fill down to the last marker row in use.';
      box.append(handle);
    }
    const q = rect();
    const corner = q && !extra.length && grid().filter((x) => inRect(x, q) && fillable(x))
      .sort((a, b) => b.r - a.r || (b.c + b.cs) - (a.c + a.cs))[0];
    if (!corner || inPast() || planning) { handle.hidden = true; return; }
    const cr = corner.td.getBoundingClientRect(), br = box.getBoundingClientRect();
    handle.hidden = false;
    handle.style.left = `${cr.right - br.left + box.scrollLeft - 4}px`;
    handle.style.top = `${cr.bottom - br.top + box.scrollTop - 4}px`;
  }
  function showFill(changes, x, y, toggle) {
    document.querySelectorAll('td.gfill').forEach((td) => td.classList.remove('gfill'));
    changes.forEach(({ cell }) => cell.td.classList.add('gfill'));
    if (!tip) { tip = document.createElement('div'); tip.className = 'filltip'; document.body.append(tip); }
    const last = changes[changes.length - 1];
    tip.hidden = !last;
    if (!last) return;
    tip.textContent = `${last.value || '(empty)'}${toggle ? '  · Ctrl' : ''}`;
    tip.style.left = `${x + 14}px`; tip.style.top = `${y + 14}px`;
  }
  function endFill(apply) {
    document.querySelectorAll('td.gfill').forEach((td) => td.classList.remove('gfill'));
    if (tip) tip.hidden = true;
    document.body.classList.remove('gfilling');
    const f = fill; fill = null;
    if (!f || !apply || !f.changes.length) return;
    finishFill(f.q, f.to, f.changes);
  }
  function finishFill(q, to, changes) {
    setValues(changes);
    // Select the whole filled block, as Excel does.
    const all = [...changes.map((x) => x.cell), ...grid().filter((x) => inRect(x, q))];
    const r1 = Math.min(...all.map((x) => x.r)), r2 = Math.max(...all.map((x) => x.r));
    const c1 = Math.min(...all.map((x) => x.c)), c2 = Math.max(...all.map((x) => x.c + x.cs - 1));
    selectArea({ r1, r2, c1, c2 });
    const vals = changes.map((x) => x.value).filter(Boolean);
    say(`Filled ${changes.length} cell${changes.length === 1 ? '' : 's'}${vals.length ? `: ${vals[0]}${vals.length > 1 ? ` … ${vals[vals.length - 1]}` : ''}` : ''}. Ctrl+Z undoes it.`);
  }
  document.addEventListener('mousedown', (e) => {
    if (!(e.target as any).classList || !(e.target as any).classList.contains('fillhandle') || e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    fresh();
    const q = rect();
    if (!q || inPast()) return;
    fill = { q, to: null, changes: [] };
    document.body.classList.add('gfilling');
  }, true);
  document.addEventListener('mousemove', (e) => {
    if (!fill) return;
    const td = document.elementFromPoint(e.clientX, e.clientY);
    const cell = td && td.closest && td.closest('table.markertable td') && byTd(td.closest('table.markertable td'));
    if (!cell || cell.head) return;
    const q = fill.q;
    const down = cell.r - q.r2, up = q.r1 - cell.r, right = cell.c - q.c2, left = q.c1 - (cell.c + cell.cs - 1);
    let to = null;
    if (Math.max(down, up) > 0 && Math.max(down, up) >= Math.max(right, left)) to = { r: cell.r };
    else if (Math.max(right, left) > 0) to = { c: right > 0 ? cell.c + cell.cs - 1 : cell.c };
    const toggle = e.ctrlKey || e.metaKey;
    fill.to = to; fill.changes = to ? fillPlan(q, to, toggle) : [];
    showFill(fill.changes, e.clientX, e.clientY, toggle);
  });
  document.addEventListener('mouseup', (e) => {
    if (!fill) return;
    if (fill.to) fill.changes = fillPlan(fill.q, fill.to, e.ctrlKey || e.metaKey);
    endFill(true);
  });
  document.addEventListener('keydown', (e) => { if (fill && e.key === 'Escape') { e.stopPropagation(); endFill(false); } }, true);
  document.addEventListener('dblclick', (e) => {
    if (!(e.target as any).classList || !(e.target as any).classList.contains('fillhandle')) return;
    e.preventDefault(); e.stopPropagation();
    fresh();
    const q = rect();
    if (!q || inPast()) return;
    // Down to the last marker row below that has anything typed (for example the rows of the plan).
    const used = grid().filter((x) => markerRow(x) && x.r > q.r2 && x.input && x.input.value !== '').map((x) => x.r);
    if (!used.length) return say('Nothing below to fill along: drag the square down instead.');
    const changes = fillPlan(q, { r: Math.max(...used) }, e.ctrlKey || e.metaKey);
    if (changes.length) finishFill(q, { r: Math.max(...used) }, changes);
  }, true);
  addEventListener('resize', () => placeHandle());

  // ---- mouse ----
  document.addEventListener('mousedown', (e) => {
    const td = (e.target as any).closest('table.markertable td, table.markertable th');
    if (!td) return;
    const cell = byTd(td);
    if (!cell) return;
    if (e.button === 2) return;   // right-click: the menu decides
    if (td.classList.contains('corner')) { e.preventDefault(); selectAll(); return; }
    const ctrl = e.ctrlKey || e.metaKey;   // Ctrl+click adds to the selection, as in Excel
    if (td.classList.contains('rowhead')) { e.preventDefault(); selectRows(cell.r, cell.r, e.shiftKey, ctrl && !e.shiftKey); return; }
    if (cell.head) {
      if ((e.target as any).matches('input')) return;   // renaming an added column
      e.preventDefault(); selectColumns(cell.c, cell.c + cell.cs - 1, e.shiftKey, ctrl && !e.shiftKey); return;
    }
    if (!cell.key) return;
    if (e.shiftKey) { e.preventDefault(); select(cell, true); }
    else if (ctrl) { e.preventDefault(); select(cell, false, true, true); }
    else { select(cell, false, !cell.input); }
    dragging = true;
  });
  document.addEventListener('mouseover', (e) => {
    if (!dragging) return;
    const td = (e.target as any).closest('table.markertable td');
    const cell = td && byTd(td);
    if (cell && cell.key && cell !== active) { select(cell, true, false); document.body.classList.add('gdrag'); }
  });
  document.addEventListener('mouseup', () => { dragging = false; document.body.classList.remove('gdrag'); });

  // ---- editing: remember the value a cell had, for Escape and Ctrl+Z ----
  document.addEventListener('focusin', (e) => {
    const input = (e.target as any).closest && (e.target as any).closest('table.markertable input[data-key]');
    if (!input) return;
    start = input.value;
    const cell = byTd(input.closest('td'));
    if (cell && cell !== active && !dragging) select(cell, false, false);
  });
  // A generated marker name is only shown in its box (as a placeholder). While the box is in use it becomes real
  // text, so that one character of it can be changed. Left as it was, nothing is kept and it stays generated.
  const nameBox = (e) => (e.target as any).closest && (e.target as any).closest('table.markertable td.mname input');
  const untouched = (i) => Boolean(i.closest('td.mname')) && !start && i.value === i.placeholder;
  document.addEventListener('focusin', (e) => {   // after the one above, so that `start` is still the typed value
    const input = nameBox(e);
    if (input && !input.value) input.value = input.placeholder;
  });
  document.addEventListener('input', (e) => { const input = nameBox(e); if (input) input.dataset.typed = '1'; });
  document.addEventListener('focusout', (e) => {
    const input = nameBox(e);
    if (!input || !input.value || input.value !== input.placeholder) return;
    input.value = '';
    // Changed back to the generated name: forget the typed one. Saved directly, so the formula bar stays on the new cell.
    if (input.dataset.typed && live()) { main.setSheetValue(input.dataset.key, ''); main.applyCalc(document); }
  });
  document.addEventListener('change', (e) => {
    if ((e.target as any).matches && (e.target as any).matches('input[data-coltitle]')) {
      if (live()) main.changeLayout('rename', { id: (e.target as any).dataset.coltitle, title: (e.target as any).value });
      return;
    }
    const input = (e.target as any).closest && (e.target as any).closest('table.markertable input[data-key]');
    if (!input || input.value === start) return;
    undo.push([{ type: 'val', key: input.dataset.key, old: start }]);
    start = input.value;
  });

  // ---- keys ----
  document.addEventListener('keydown', (e) => {
    const t = table();
    if (!t || !active || !(t.contains((e.target as any)) || (e.target as any) === document.body)) return;
    if ((e.target as any).matches && (e.target as any).matches('input[data-coltitle]')) return;
    fresh();
    const input = (e.target as any).tagName === 'INPUT' ? (e.target as any) : null;
    const all = input && input.selectionStart === 0 && input.selectionEnd === input.value.length;
    const ctrl = e.ctrlKey || e.metaKey, k = e.key;
    const many = selection().length > 1;
    const stop = () => e.preventDefault();
    if (k === 'ArrowUp' || k === 'ArrowDown') { stop(); move(k === 'ArrowUp' ? -1 : 1, 0, e.shiftKey); }
    else if (k === 'ArrowLeft' && (e.shiftKey || !input || all || input.selectionEnd === 0)) { stop(); move(0, -1, e.shiftKey); }
    else if (k === 'ArrowRight' && (e.shiftKey || !input || all || input.selectionStart === input.value.length)) { stop(); move(0, 1, e.shiftKey); }
    else if (k === 'Enter') { stop(); move(e.shiftKey ? -1 : 1, 0, false); }
    else if (k === 'Tab') { stop(); move(0, e.shiftKey ? -1 : 1, false); }
    else if ((k === 'Delete' || k === 'Backspace') && (many || !input)) { stop(); clearSel(); }
    else if (k === 'Escape' && input && input.value !== start && !untouched(input)) { stop(); setValues([{ cell: active, value: start }], false); input.select(); }
    else if (ctrl && (k === 'z' || k === 'Z')) { stop(); doUndo(); }
    else if (ctrl && (k === 'a' || k === 'A')) { stop(); selectAll(); }
    else if (ctrl && (k === 'd' || k === 'D')) {
      stop();
      const sel = selection(), changes = [];
      for (const x of sel) {
        const top = sel.filter((y) => y.c === x.c).sort((a, b) => a.r - b.r)[0];
        if (top && top !== x && x.input) changes.push({ cell: x, value: top.input ? top.input.value : top.node.textContent });
      }
      setValues(changes);
    }
    else if (k === ' ' && e.shiftKey && !ctrl) { stop(); selectRows(active.r, active.r); }
    else if (k === ' ' && ctrl) { stop(); selectColumns(active.c, active.c + active.cs - 1); }
  });

  // ---- copy and paste blocks (tab-separated, the same as Excel) ----
  document.addEventListener('copy', (e) => {
    const sel = selection();
    if (sel.length < 2 || !table() || !(table().contains(document.activeElement) || document.activeElement === document.body)) return;
    const rows = [...new Set(sel.map((x) => x.r))].sort((a, b) => a - b);
    const tsv = rows.map((r) => sel.filter((x) => x.r === r).sort((a, b) => a.c - b.c).map(text).join('\t')).join('\n');
    e.clipboardData.setData('text/plain', tsv);
    e.preventDefault();
  });
  document.addEventListener('paste', (e) => {
    const t = table();
    if (!t || !active || !(t.contains((e.target as any)) || (e.target as any) === document.body)) return;
    fresh();
    const data = (e.clipboardData.getData('text/plain') || '').replace(/\r/g, '').replace(/\n$/, '');
    const sel = selection();
    const block = !/[\t\n]/.test(data) ? null : data.split('\n').map((line) => line.split('\t'));
    if (!block && sel.length < 2) return;   // one value into one cell: the normal paste
    e.preventDefault();
    if (!block) { setValues(sel.filter((x) => x.input).map((cell) => ({ cell, value: data.trim() }))); return; }
    const q = rect();
    const rows = [...new Set(grid().map((x) => x.r))].sort((a, b) => a - b).filter((r) => r >= q.r1);
    const changes = [];
    block.forEach((values, i) => {
      if (i >= rows.length) return;
      const row = grid().filter((x) => x.r === rows[i] && x.c + x.cs - 1 >= q.c1).sort((a, b) => a.c - b.c);
      values.forEach((value, j) => { if (row[j] && row[j].input) changes.push({ cell: row[j], value: value.trim() }); });
    });
    setValues(changes);
  });

  // ---- rows and columns ----
  const say = (msg) => { const s = document.querySelector('.gstatus'); if (s) s.textContent = msg; };
  async function structure(act) {
    fresh();
    if (!live()) { document.title = 'Not saved: main page closed'; return; }
    const sel = selection();
    const rows = [...new Set(sel.map((x) => x.td.closest('tr').dataset.row))];
    const qs = rects();
    const cols = [...new Set(cells.filter((x) => x.td.classList.contains('colhead') && qs.some((q) => x.c + x.cs - 1 >= q.c1 && x.c <= q.c2))
      .sort((a, b) => a.c - b.c).map((x) => x.td.dataset.col))];
    let arg = {};
    if (act === 'addRow') { const nums = rows.filter((r) => /^\d+$/.test(r)); arg = { after: nums.length ? nums[nums.length - 1] : null }; }
    else if (act === 'addRowAbove') {
      // Above the first selected marker row; with nothing selected, at the very top.
      const nums = rows.filter((r) => /^\d+$/.test(r));
      const first = nums.length ? nums[0] : main.markerLayout().rows[0];
      act = 'addRow'; arg = { before: first };
    }
    else if (act === 'addCol') arg = { after: cols.length ? cols[cols.length - 1] : null };
    else if (act === 'addColLeft') {
      // Left of the first selected column = right after the column before it; before column A: '^'.
      const heads = cells.filter((x) => x.td.classList.contains('colhead')).sort((a, b) => a.c - b.c).map((x) => x.td.dataset.col);
      const i = cols.length ? heads.indexOf(cols[0]) : 0;
      act = 'addCol'; arg = { after: i > 0 ? heads[i - 1] : '^' };
    }
    else if (act !== 'unhide') {
      const ids = act.endsWith('Rows') ? rows : cols;
      if (!ids.length) return say(`Select ${act.endsWith('Rows') ? 'a row' : 'a column'} first`);
      if (act === 'delRows' || act === 'delCols') {
        const what = act === 'delRows' ? (ids.length === 1 ? 'this row' : `${ids.length} rows`) : (ids.length === 1 ? 'this column' : `${ids.length} columns`);
        if (!(await askBox({ title: `Delete ${what}?`, icon: 'trash', tone: 'danger',
          text: `Everything typed in ${ids.length === 1 ? 'it' : 'them'} is deleted too.`, ok: 'Delete' }))) return;
      }
      arg = { ids };
    }
    const before = main.layoutText();
    const msg = main.changeLayout(act, arg);
    if (main.layoutText() === before) return say(msg || '');   // refused or nothing to do: keep the selection
    dropTimeline();
    document.querySelector('.tabpanel').innerHTML = window.sheetPanel();
    cells = []; anchor = active = null; area = null; extra = [];
    fresh(); paint(); say(msg || '');
  }
  async function manualTab() {
    if (!live()) { document.title = 'Not saved: main page closed'; return; }
    if (main.planMode() === 'manual') return say('Already in Manual mode: type the ratios and TOTL PLIS yourself.');
    if (main.planHasAnything() && !(await askBox({ title: 'Switch to Manual?', icon: 'switch', tone: 'amber',
      text: 'The marker plan is emptied, so you can type the whole plan yourself.',
      listTitle: 'This will be cleared', list: ['Every typed value: names, widths, lengths, ratios, TOTL PLIS…', 'Every fill color', 'Added, deleted and hidden rows and columns'], ok: 'Reset and switch', cancel: 'Keep my plan' }))) return;
    dropTimeline();
    main.switchToManual();
    undo.length = 0;   // nothing to undo into: the plan started again
    document.querySelector('.tabpanel').innerHTML = window.sheetPanel();
    cells = []; anchor = active = null; area = null; extra = [];
    fresh(); paint(); say('Manual mode: the marker plan was reset. Type the ratios and TOTL PLIS yourself.');
  }
  // Auto plan: while the server searches, the status line says so; then the markers are filled in one by
  // one (each cell pops green, the row is outlined), and the left-to-cut rows count down to 0 as it goes.
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const lockTools = (on) => document.querySelectorAll('.mtools button.mt').forEach((x) => { x.disabled = on; });
  let planning = false;
  async function autoPlanTab(button) {
    if (planning) return;
    if (!live()) { document.title = 'Not saved: main page closed'; return; }
    const switching = main.planMode() !== 'auto';
    // One dialog: choose the method, and see what is replaced.
    const clears = switching ? main.planHasAnything() : main.planHasValues();
    const shared = main.planShared();
    const method = !shared ? (await askBox({ title: 'Make the Auto plan?', icon: 'auto', tone: 'green', ok: 'Make the plan',
      hint: 'Press Make the plan and the app fills in the marker plan for you. Cancel keeps the plan as it is.',
      text: 'Each fabric gets its own markers, limited by the table length and its Qty in the BOM.',
      listTitle: clears ? 'This will be replaced' : '',
      list: !clears ? [] : switching ? ['Every typed value: names, widths, lengths, ratios, TOTL PLIS…', 'Every fill color', 'Added, deleted and hidden rows and columns']
        : ['The ratios and TOTL PLIS. Marker names, lengths and colors stay.'] }) ? 'order' : '')
      : await askBox({ title: 'Auto plan: choose a method', icon: 'auto', tone: 'green', ok: 'Make the plan', value: main.planMethod(),
      hint: 'Not sure? Choose Compare all colour orders: it tries every order and keeps the best one. Then press Make the plan.',
      choices: [
        { value: 'order', title: 'My colour order', text: 'Uses the order set with the ▲ ▼ arrows.' },
        { value: 'compare', title: 'Compare all colour orders', text: 'Makes a plan for every order and keeps the best one.' }],
      listTitle: clears ? 'This will be replaced' : '',
      list: !clears ? [] : switching ? ['Every typed value: names, widths, lengths, ratios, TOTL PLIS…', 'Every fill color', 'Added, deleted and hidden rows and columns']
        : ['The ratios and TOTL PLIS. Marker names, lengths and colors stay.'] });
    if (!method) return;
    dropTimeline();
    planning = true;
    lockTools(true); button.classList.add('busy');
    const status = document.querySelector('.gstatus');
    status.classList.add('busy'); say('Finding the plan with the fewest markers' + (shared && method === 'marker' ? ' (about 20 seconds)' : ''));
    let res;
    try { res = await main.autoPlan(switching, method); } catch (error) { res = { msg: `The plan could not be made: ${error.message}` }; }
    document.querySelector('.tabpanel').innerHTML = window.sheetPanel();
    cells = []; anchor = active = null; area = null; extra = [];
    if (switching && res.steps) undo.length = 0;
    fresh(); paint(); lockTools(true);
    const plan = res.steps || [];
    const total = plan.reduce((a, row) => a + row.length, 0);
    const delay = total ? Math.max(25, Math.min(80, 2600 / total)) : 0;
    for (let i = 0; i < plan.length && live(); i++) {
      let text = `Marker ${i + 1} of ${plan.length}`;
      const note = () => { say(text); document.querySelector('.gstatus').classList.add('busy'); };
      note();
      fresh();
      const tr = plan[i].length && (cells.find((c) => c.key === plan[i][0].key) || {}).td;
      const row = tr && tr.closest('tr');
      if (row) { row.classList.add('planrow'); row.scrollIntoView({ block: 'nearest' }); }
      for (const [j, { key, value, note: step }] of plan[i].entries()) {
        const cell = cells.find((c) => c.key === key);
        if (!cell) continue;
        // A short pause where the marker maker moves on: after the plies, and before the other fabric-colors.
        if (step !== text) { if (j) await sleep(delay * 3); text = step || text; }
        cell.td.scrollIntoView({ block: 'nearest', inline: 'nearest' });   // follow the cell on a narrow screen
        setValues([{ cell, value }], false);
        note();   // setValues repaints the selection status, so put the progress back
        cell.td.classList.remove('filled'); void cell.td.offsetWidth; cell.td.classList.add('filled');
        await sleep(delay);
      }
      await sleep(delay * 3);
      if (row) row.classList.remove('planrow');
    }
    if (plan.length) document.querySelectorAll('table.markertable tr[data-row^="bal"]').forEach((x) => {
      x.classList.remove('baldone'); void x.offsetWidth; x.classList.add('baldone');
    });
    document.querySelector('.gstatus').classList.remove('busy');
    lockTools(false); planning = false;
    say(res.msg);
    if (plan.length && live()) makeTimeline(plan, res.msg);
  }

  // ---- timeline of the auto plan ----
  // After an auto plan, a bar under the toolbar replays it: drag the slider, step back and forward, or play.
  // Each step is one thing a marker maker does (the TOTL PLIS, the ratio, the same marker for another
  // fabric-color). On an earlier step the table shows the plan up to that step, with the left-to-cut rows as
  // they were then, and nothing can be edited. At the end it is the real plan again. Editing the plan,
  // Manual or a new auto plan closes the timeline.
  let tl = null, playing: any = false, playRun = 0;
  window.planView = null;
  const inPast = () => { const bar = document.querySelector('.mtimeline'); return Boolean(bar && bar.dataset.past === '1'); };
  function makeTimeline(plan, final) {
    const bar = document.querySelector('.mtimeline');
    if (!bar) return;
    const phases = [];
    plan.forEach((items, m) => items.forEach(({ key, value, note }) => {
      const last = phases[phases.length - 1];
      if (last && last.note === note && last.marker === m) last.items.push({ key, value });
      else phases.push({ note, marker: m, items: [{ key, value }] });
    }));
    tl = { phases, final, keys: plan.flat().map((x) => x.key) };
    const P = phases.length;
    const range = bar.querySelector('.tlrange');
    range.max = P; range.value = P;
    const ticks = bar.querySelector('datalist');
    ticks.replaceChildren();
    phases.forEach((ph, k) => { if (!k || phases[k - 1].marker !== ph.marker) { const o = document.createElement('option'); o.value = String(k); ticks.append(o); } });
    const end = document.createElement('option'); end.value = String(P); ticks.append(end);
    bar.querySelectorAll('button.tl, .tlrange').forEach((x) => { x.disabled = false; });
    bar.classList.remove('idle');
    bar.classList.remove('ready'); void bar.offsetWidth; bar.classList.add('ready');   // a short glow: it is ready
    showAt(P);
  }
  function dropTimeline() {
    playing = false;
    const bar = document.querySelector('.mtimeline');
    if (bar && tl) showAt(tl.phases.length);
    if (bar) {
      bar.querySelectorAll('button.tl, .tlrange').forEach((x) => { x.disabled = true; });
      bar.querySelector('[data-tl="play"]').textContent = '▶ Play';
      bar.querySelector('.tlrange').max = 0;
      bar.querySelector('.tlstep').textContent = 'Timeline closed: the plan was changed. Run Auto plan again to replay it.';
      bar.classList.add('idle'); bar.classList.remove('ready'); bar.dataset.past = '';
    }
    tl = null; window.planView = null;
  }
  // The values of the plan after the first k steps.
  const valuesAt = (k) => Object.fromEntries(tl.phases.slice(0, k).flatMap((ph) => ph.items.map((x) => [x.key, x.value])));
  function showAt(k, pop = true) {
    const bar = document.querySelector('.mtimeline');
    if (!tl || !bar) return;
    const P = tl.phases.length, past = k < P, values = valuesAt(k);
    fresh();
    for (const cell of cells) {
      if (!cell.input || !tl.keys.includes(cell.key)) continue;
      cell.input.value = values[cell.key] || '';
      cell.input.readOnly = past;
    }
    window.planView = past ? values : null;
    main.applyCalc(document, window.planView);
    table().classList.toggle('pastview', past);
    bar.dataset.past = past ? '1' : '';
    bar.querySelector('.tlrange').value = k;
    const where = k === 0 ? 'Start: nothing planned yet, everything is left to cut.'
      : k === P ? 'End: the real plan (editable).' : tl.phases[k - 1].note;
    const text = `Step ${k} of ${P} · ${where}${past ? ' · editing locked' : ''}`;
    bar.querySelector('.tlstep').textContent = text;
    bar.querySelector('.tlstep').title = k === P ? `${text} ${tl.final}` : text;
    document.querySelectorAll('table.markertable tr.planrow').forEach((x) => x.classList.remove('planrow'));
    if (k > 0 && k < P) {
      const ph = tl.phases[k - 1];
      const now = cells.filter((c) => ph.items.some((x) => x.key === c.key));
      const row = now[0] && now[0].td.closest('tr');
      if (row) row.classList.add('planrow');
      if (pop) now.forEach((c) => { c.td.classList.remove('filled'); void c.td.offsetWidth; c.td.classList.add('filled'); });
      if (now[0]) now[0].td.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }
  async function play() {
    if (!tl) return;
    const bar = document.querySelector('.mtimeline');
    const P = tl.phases.length;
    let k = Number(bar.querySelector('.tlrange').value);
    if (k >= P) { k = 0; showAt(0, false); await sleep(400); }
    const me = ++playRun;   // a newer Play or a Pause stops this one
    playing = me;
    bar.querySelector('[data-tl="play"]').textContent = '⏸ Pause';
    while (playing === me && k < P && document.contains(bar)) {
      // Fill this step one cell at a time, like the first run, then move on.
      const ph = tl.phases[k], shown = valuesAt(k);
      showAt(k, false);
      bar.querySelector('.tlstep').textContent = `Step ${k + 1} of ${P} · ${ph.note}`;
      for (const { key, value } of ph.items) {
        if (playing !== me) break;
        const cell = cells.find((c) => c.key === key);
        shown[key] = value;
        if (cell) {
          cell.input.value = value;
          cell.td.classList.remove('filled'); void cell.td.offsetWidth; cell.td.classList.add('filled');
          cell.td.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          const row = cell.td.closest('tr');
          document.querySelectorAll('table.markertable tr.planrow').forEach((x) => { if (x !== row) x.classList.remove('planrow'); });
          row.classList.add('planrow');
        }
        main.applyCalc(document, shown);
        await sleep(110);
      }
      if (playing !== me) break;
      k += 1;
      showAt(k, false);
      await sleep(k < P && tl.phases[k].marker !== ph.marker ? 650 : 350);
    }
    if (playing !== me) return;
    playing = false;
    if (document.contains(bar)) bar.querySelector('[data-tl="play"]').textContent = '▶ Play';
  }
  document.addEventListener('click', (e) => {
    const b = (e.target as any).closest('.mtimeline button.tl');
    if (!b || !tl) return;
    const P = tl.phases.length, k = Number(document.querySelector('.mtimeline .tlrange').value);
    if (b.dataset.tl === 'play') {
      if (!playing) return play();
      playing = false; b.textContent = '▶ Play'; showAt(k, false);   // pause: show the last whole step
      return;
    }
    playing = false; b.closest('.mtimeline').querySelector('[data-tl="play"]').textContent = '▶ Play';
    if (b.dataset.tl === 'first') showAt(0);
    if (b.dataset.tl === 'prev') showAt(Math.max(0, k - 1));
    if (b.dataset.tl === 'next') showAt(Math.min(P, k + 1));
    if (b.dataset.tl === 'last') showAt(P);
  });
  document.addEventListener('input', (e) => {
    if ((e.target as any).matches('.mtimeline .tlrange')) {
      playing = false; (e.target as any).closest('.mtimeline').querySelector('[data-tl="play"]').textContent = '▶ Play';
      showAt(Number((e.target as any).value)); return;
    }
    // Typing with several cells selected: the selection goes back to the cell being typed in.
    if ((e.target as any).matches('table.markertable input[data-key]') && selection().length > 1) {
      const cell = byTd((e.target as any).closest('td'));
      if (cell) select(cell, false, false);
    }
    // Typing a ratio or plies after the auto plan changes the plan, so its timeline no longer fits.
    if (tl && !planning && /^mk\|\d+\|(s\d+|pl:)/.test(((e.target as any).dataset && (e.target as any).dataset.key) || '')) dropTimeline();
  });
  const STRUCTURE = ['addRow', 'addRowAbove', 'delRows', 'hideRows', 'addCol', 'addColLeft', 'delCols', 'hideCols', 'unhide'];

  let menu = null;
  const closeMenu = () => { if (menu) menu.hidden = true; };
  document.addEventListener('contextmenu', (e) => {
    const td = (e.target as any).closest('table.markertable td, table.markertable th');
    const cell = td && byTd(td);
    if (!cell) return;
    e.preventDefault();
    // Right-click outside the selection selects what was clicked first.
    const inside = rects().some((q) => inRect(cell, q));
    const onCol = td.classList.contains('colhead') || (cell.head && !td.classList.contains('corner'));
    if (td.classList.contains('corner')) selectAll();
    else if (td.classList.contains('rowhead')) { if (!inside) selectRows(cell.r, cell.r); }
    else if (onCol) { if (!inside) selectColumns(cell.c, cell.c + cell.cs - 1); }
    else if (cell.key && !inside) select(cell, false, false);
    if (!menu) {
      menu = document.createElement('div');
      menu.className = 'gmenu';
      const item = (label, act) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'mt'; b.textContent = label; b.dataset.act = act; return b; };
      const line = () => { const h = document.createElement('hr'); return h; };
      menu.append(item('Insert row above', 'addRowAbove'), item('Insert row below', 'addRow'), item('Delete row', 'delRows'), item('Hide row', 'hideRows'), line(),
        item('Insert column left', 'addColLeft'), item('Insert column right', 'addCol'), item('Delete column', 'delCols'), item('Hide column', 'hideCols'), line(),
        item('Clear values', 'clear'), item('Clear color', 'nocolor'), item('Unhide all', 'unhide'));
      document.body.append(menu);
    }
    menu.hidden = false;
    menu.style.left = Math.min(e.clientX, innerWidth - 200) + 'px';
    menu.style.top = Math.min(e.clientY, innerHeight - 390) + 'px';
  });
  document.addEventListener('mousedown', (e) => { if (menu && !menu.hidden && !(e.target as any).closest('.gmenu')) closeMenu(); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });
  addEventListener('scroll', closeMenu, true);

  // ---- toolbar ----
  document.addEventListener('mousedown', (e) => { if ((e.target as any).closest('.mtools button, .gmenu button')) e.preventDefault(); });
  document.addEventListener('input', (e) => {
    if (!(e.target as any).matches('.swpick')) return;
    color = (e.target as any).value;
    document.querySelectorAll('.mtools .sw').forEach((b) => b.classList.remove('on'));
  });
  document.addEventListener('click', (e) => {
    const sw = (e.target as any).closest('.mtools .sw');
    if (sw) {
      color = sw.dataset.color;
      document.querySelectorAll('.mtools .sw').forEach((b) => b.classList.toggle('on', b === sw));
      return;
    }
    const b = (e.target as any).closest('.mtools button.mt, .gmenu button.mt');
    if (!b) return;
    closeMenu();
    if (STRUCTURE.includes(b.dataset.act)) return structure(b.dataset.act);
    if (b.dataset.act === 'autoplan') return autoPlanTab(b);
    if (b.dataset.act === 'manual') return manualTab();
    fresh();
    const sel = selection();
    if (b.dataset.act === 'undo') return doUndo();
    if (!sel.length) { const s = document.querySelector('.gstatus'); if (s) s.textContent = 'Select cells first'; return; }
    if (b.dataset.act === 'cells') setColors(sel, color);
    if (b.dataset.act === 'rows') setColors(sameRows(sel), color);
    if (b.dataset.act === 'cols') setColors(sameCols(sel), color);
    if (b.dataset.act === 'nocolor') setColors(sel, '');
    if (b.dataset.act === 'clear') clearSel();
  });

  // Another sheet was shown in this tab (the sheet tabs at the top): start fresh, with no timeline or undo.
  window.planBusy = () => planning;
  window.sheetChanged = () => {
    playing = false; playRun++; tl = null; window.planView = null;
    undo.length = 0; cells = []; anchor = active = area = null; extra = [];
    if (tip) tip.hidden = true;
    closeMenu(); fresh(); paint();
  };
}
