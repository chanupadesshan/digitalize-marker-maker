// Download Excel (top right): this sheet, or all sheets in one file.
document.addEventListener('click', async (e) => {
  const b = e.target.closest('.dlbtn');
  if (!b || b.disabled) return;
  if (!window.opener || window.opener.closed || !window.opener.downloadSheets) {
    askBox({ title: 'The main page is closed', text: 'The Excel file is made from the main page. Open it again, then open this sheet from there.', cancel: null, tone: 'amber', icon: 'warn' });
    return;
  }
  const all = b.dataset.dl === 'all';
  const label = b.querySelector('.dltext'), was = label.textContent;
  document.querySelectorAll('.dlbtn').forEach((x) => { x.disabled = true; });
  label.textContent = 'Making the file…';
  const res = await window.opener.downloadSheets(window, all);
  document.querySelectorAll('.dlbtn').forEach((x) => { x.disabled = false; });
  label.textContent = res.ok ? 'Downloaded ✓' : was;
  if (res.ok) setTimeout(() => { label.textContent = was; }, 1800);
  else askBox({ title: 'Download failed', text: res.msg, cancel: null, tone: 'amber', icon: 'warn' });
});
// Done on this sheet, and Finish job: the main page does it.
document.addEventListener('click', (e) => {
  const b = e.target.closest('.donebtn');
  if (!b) return;
  if (!window.opener || window.opener.closed || !window.opener.sheetDone) {
    askBox({ title: 'The main page is closed', text: 'Open the main page again, then open this sheet from there.', cancel: null, tone: 'amber', icon: 'warn' });
    return;
  }
  if (window.planBusy && window.planBusy()) return;   // Auto plan is still filling the plan
  window.opener.sheetDone(window, b.dataset.done);
});
// The sheet tabs at the top: show another sheet in this same tab.
document.addEventListener('click', (e) => {
  const b = e.target.closest('.sheetnav button');
  if (!b || b.classList.contains('on')) return;
  if (!window.opener || window.opener.closed || !window.showSheet) { document.title = 'Main page closed: open the sheet from the main page'; return; }
  if (window.planBusy && window.planBusy()) return;   // Auto plan is still filling the plan
  window.showSheet(Number(b.dataset.sheet));
});
// Back: close this tab and show the main page again (every value is saved there as it is typed).
// Home (the logo tile or "Marker Making"): the same, with the main page on step 1.
function leaveSheet(home) {
  if (window.planBusy && window.planBusy()) return;   // Auto plan is still filling the plan
  const main = window.opener;
  if (main && !main.closed) {
    if (home && main.goStep) main.goStep(1);
    try { main.focus(); } catch (err) { /* another tab may not take focus */ }
  }
  window.close();
  // A tab the browser will not close (opened by hand): go to the main page in this tab.
  setTimeout(() => { if (!window.closed) location.href = '/'; }, 300);
}
document.addEventListener('click', (e) => {
  if (!e.target.closest('.shhome') || e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  leaveSheet(true);
});
document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.closest && e.target.closest('span.shhome')) leaveSheet(true); });
document.addEventListener('click', (e) => { if (e.target.closest('.shback')) leaveSheet(false); });
// The boxes of the fabrics table (Table length, Fabric length): the arrow keys and Enter move between them, as in
// Excel. Left and Right leave a box only from the end of its text, so that the text can still be edited.
document.addEventListener('keydown', (e) => {
  const input = e.target, k = e.key;
  if (!input.matches || !input.matches('table.shtable td input') || e.ctrlKey || e.metaKey || e.altKey || (e.shiftKey && k !== 'Enter')) return;
  const all = input.selectionStart === 0 && input.selectionEnd === input.value.length;
  const rows = [...input.closest('table').querySelectorAll('tbody tr')];
  let r = rows.indexOf(input.closest('tr')), c = [...input.closest('tr').querySelectorAll('td input')].indexOf(input);
  if (k === 'ArrowUp' || (k === 'Enter' && e.shiftKey)) r--;
  else if (k === 'ArrowDown' || k === 'Enter') r++;
  else if (k === 'ArrowLeft' && (all || input.selectionEnd === 0)) c--;
  else if (k === 'ArrowRight' && (all || input.selectionStart === input.value.length)) c++;
  else return;
  e.preventDefault();
  const next = rows[r] && rows[r].querySelectorAll('td input')[c];
  if (next) { next.focus(); next.select(); }
});
// Expand / collapse a reference table (Quantities by size, the merged table).
document.addEventListener('click', (e) => {
  const head = e.target.closest('.sblock.foldable > .sbhead');
  if (!head) return;
  const block = head.parentElement;
  const open = block.classList.contains('folded');
  block.classList.toggle('folded', !open);
  const btn = head.querySelector('.sbfold');
  btn.setAttribute('aria-expanded', String(open));
  btn.querySelector('span').textContent = open ? 'Collapse' : 'Expand';
  if (window.opener && !window.opener.closed && window.opener.setSheetFold) window.opener.setSheetFold(block.getAttribute('data-fold'), open);
  if (open) block.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
});
document.addEventListener('input', (e) => {
  const key = e.target.dataset && e.target.dataset.key;
  if (!key) return;
  if (window.opener && !window.opener.closed && window.sheetMain) {
    window.sheetMain.setSheetValue(key, e.target.value);
    window.sheetMain.applyCalc(document);
    if (key.startsWith('tl|')) {
      const boxes = [...document.querySelectorAll('input.tlin')];
      e.target.classList.remove('auto');
      e.target.title = '';
      for (const box of boxes) box.classList.toggle('empty', !(Number(box.value.trim().replace(',', '.')) > 0));
      const ok = !boxes.some((box) => box.classList.contains('empty'));
      const area = document.querySelector('.mplan');
      if (area) {
        area.classList.toggle('locked', !ok);
        area.querySelectorAll('.mlockable').forEach((n) => n.toggleAttribute('inert', !ok));
      }
    }
  } else document.title = 'Not saved: main page closed';
  showFormula(e.target.closest('td'));
});
// The formula bar: click or double-click a cell to see how it is worked out.
function showFormula(td) {
  document.querySelectorAll('td.fsel, td.fref').forEach((c) => c.classList.remove('fsel', 'fref'));
  const card = td && td.closest('.sblock');
  const bar = (card && card.querySelector('.fbar')) || document.querySelector('.fbar');
  const node = td && td.querySelector('[data-calc], [data-key]');
  const key = node && (node.dataset.calc || node.dataset.key);
  if (!key || !window.opener || window.opener.closed || !window.sheetMain) return;
  const f = window.sheetMain.cellFormula(key, window.planView || null);
  if (!f || !bar) return;
  td.classList.add('fsel');
  bar.querySelector('.fname').textContent = f.name;
  bar.querySelector('.ftext').textContent = f.text;
  for (const ref of f.refs) {
    const cell = document.querySelector('[data-key="' + CSS.escape(ref) + '"], [data-calc="' + CSS.escape(ref) + '"]');
    if (cell) cell.closest('td').classList.add('fref');
  }
}
document.addEventListener('click', (e) => {
  const mv = e.target.closest('button.mv');
  if (mv) {
    if (!window.opener || window.opener.closed || !window.sheetMain) { document.title = 'Not saved: main page closed'; return; }
    const fc = mv.closest('tr').dataset.fc, up = mv.classList.contains('up');
    // Remember where each row was, so the rows can slide to their new place.
    const rowsNow = () => [...document.querySelectorAll('table.shtable tbody tr')];
    const was = Object.fromEntries(rowsNow().map((tr) => [tr.dataset.fc, tr.getBoundingClientRect().top]));
    window.sheetMain.moveFabric(fc, up ? -1 : 1);
    document.querySelector('.tabpanel').innerHTML = window.sheetPanel();
    for (const tr of rowsNow()) {
      const dy = (was[tr.dataset.fc] ?? 0) - tr.getBoundingClientRect().top;
      if (!dy) continue;
      tr.animate([{ transform: 'translateY(' + dy + 'px)' }, { transform: 'none' }], { duration: 450, easing: 'ease-out' });
    }
    // Flash the moved fabric-color in every place it appears.
    const sel = '[data-fc="' + fc + '"], [data-key$=":' + fc + '"], [data-calc$=":' + fc + '"], [data-calc^="mk|bal:' + fc + '|"]';
    document.querySelectorAll(sel).forEach((node) => {
      const cell = node.matches('tr, th, td') ? node : node.closest('td');
      cell.classList.remove('moved'); void cell.offsetWidth; cell.classList.add('moved');
    });
    const names = rowsNow().map((tr) => tr.querySelector('td.fab').textContent);
    const shell = document.querySelector('table.shtable').closest('.sblock');
    const bar = (shell && shell.querySelector('.fbar')) || document.querySelector('.fbar');
    bar.querySelector('.fname').textContent = 'Moved ' + document.querySelector('table.shtable tr[data-fc="' + fc + '"] td.fab').textContent + (up ? ' up' : ' down');
    bar.querySelector('.ftext').textContent = 'New order: ' + names.join('  →  ') + '  (the marker plan uses this order too)';
    bar.classList.remove('moved'); void bar.offsetWidth; bar.classList.add('moved');
    const button = document.querySelector('table.shtable tr[data-fc="' + fc + '"] button.' + (up ? 'up' : 'down'));
    if (button && !button.disabled) button.focus();
    return;
  }
  showFormula(e.target.closest('td'));
});
document.addEventListener('dblclick', (e) => showFormula(e.target.closest('td')));