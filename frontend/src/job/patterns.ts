// Step 3: the pattern details.
import { askBox } from '../askbox';
import { $, el, isApproved, rowTotal } from './basics';
import { dropImages, saveImage, saveState } from './saved';
import { readReply } from './approval';
import { editShot, foldButton } from './bom';
import { buildSheets, conForLining, cordQuestion, interliningAsked, interliningQuestion, liningAnswer, liningText, patAnswered, sheetList } from './sheet-list';
import { renderSheetTabs } from './sheet-tabs';
import { renderSteps } from './steps';
import { S } from './state';

// ---- pattern details ------------------------------------------------------
// One row per fabric. Each row needs its own sheet, except that the interlining rows
// can be merged into one sheet if the user says so.
const PAT_PARALLEL = 8;
let patRunning = 0;
export const patWaiting = [];
export const INTERLINING = /\bint[a-z]*lin|\binte?r?\.?[\s-]+lin/i;   // INTERLINING, INTRLINING, INTER LINING, INTER-LINING, INT. LINING
export const isInterlining = (row) => row.some((c) => INTERLINING.test(c));
// What was recognized before 2026-12-17. A row that is interlining only since then was a contrast fabric in jobs
// saved earlier, and what those jobs keep for it (manual sheets, typed fabrics) is under its contrast slot.
export const INTERLINING_BEFORE = /\bint[a-z]*lin/i;
export const CORDURA = /\bcor?dur?a/i;   // CORDURA, and the ways it gets misspelled: CODURA, CORDUA
// The rows that need a sheet: they have a fabric article and are not a copy of the header row.
export function fabricRows(pat) {
  const col = pat.headers.findIndex((h) => /artic/i.test(h));
  const head = pat.headers.join('|').toLowerCase();
  return pat.rows.filter((row) => row.join('|').toLowerCase() !== head
    && (col >= 0 ? Boolean(String(row[col] || '').trim()) : row.some((c) => /\d/.test(c))));
}

export function addPats(files) {
  for (const file of files) {
    if (!/^image\//.test(file.type)) continue;
    const job = { id: S.nextId++, name: file.name || 'pasted screenshot', status: 'waiting', error: '' };
    S.patJobs.push(job);
    patWaiting.push({ file, job });
  }
  pumpPats();
  renderPats(true);
}

function pumpPats() {
  while (patRunning < PAT_PARALLEL && patWaiting.length) {
    const { file, job } = patWaiting.shift();
    patRunning++;
    job.status = 'reading';
    readPat(file, job).finally(() => { patRunning--; pumpPats(); });
  }
}

async function readPat(file, job) {
  try {
    const response = await fetch('/api/pattern', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
    const data = await readReply(response);
    if (!response.ok) throw new Error(data.error);
    if (!S.patJobs.includes(job)) return;   // the job was cleared while this was being read
    const pat = { id: job.id, name: job.name, headers: data.headers, rows: data.rows, check: data.check || '', image: URL.createObjectURL(file) };
    S.pats.push(pat);
    saveImage(`pat:${pat.id}`, file);
    S.patJobs = S.patJobs.filter((j) => j !== job);
  } catch (error) {
    job.status = 'failed';
    job.error = error.message;
  }
  renderPats(true);
}

// What is wrong with the pattern details as they are now, or ''. A row whose FABRIC ARTICAL is its VARIANT was misread.
function patWarning(pat) {
  const art = pat.headers.findIndex((h) => /artic/i.test(h)), vary = pat.headers.findIndex((h) => /variant/i.test(h));
  const plain = (v) => String(v ?? '').replace(/\W/g, '').toLowerCase();
  if (art >= 0 && vary >= 0 && fabricRows(pat).some((row) => plain(row[art]) === plain(row[vary]))) {
    return 'The FABRIC ARTICAL numbers look like a copy of the VARIANT column. Compare with the original, and check that no row is missing.';
  }
  return /copy of the VARIANT/.test(pat.check || '') ? '' : pat.check || '';
}

function patCard(pat) {
  const details = pat.showDetails || !pat.image;
  const counted = fabricRows(pat);
  const lining = counted.filter(isInterlining).length;
  const tab = (label, on, value) => el('button', { className: `seg${on ? ' on' : ''}`, textContent: label, onclick: () => {
    pat.showDetails = value;
    renderPats(true);
  } });
  // In edit mode every cell is a text box. Typing updates the sheet count; leaving a box redraws the card.
  const editing = Boolean(pat.editing);
  const cellOf = (row, j) => (editing
    ? el('td', { className: 'ed' }, el('input', { value: row[j], 'aria-label': pat.headers[j] || `Column ${j + 1}`,
      oninput: (e) => { row[j] = (e.target as any).value; pat.check = ''; renderPatSummary(); }, onchange: () => renderPats(true) }))
    : el('td', { textContent: row[j] }));
  const table = el('table', { className: `pattable${editing ? ' editing' : ''}` },
    el('thead', {}, el('tr', {}, el('th', { textContent: '#' }), ...pat.headers.map((h) => el('th', { textContent: h })),
      ...(editing ? [el('th')] : []))),
    el('tbody', {}, ...pat.rows.map((row, i) => el('tr', { className: !counted.includes(row) ? 'skip' : isInterlining(row) ? 'lining' : '', title: counted.includes(row) ? '' : 'Not counted: no fabric article' },
      el('td', { className: 'n', textContent: i + 1 }), ...row.map((_, j) => cellOf(row, j)),
      ...(editing ? [el('td', { className: 'ed' }, el('button', { className: 'rowx', textContent: '\u00d7', title: `Delete row ${i + 1}`, onclick: async () => {
        if (!(await askBox({ title: `Delete row ${i + 1}?`, text: 'The row is removed from the pattern details.', icon: 'trash', tone: 'danger', ok: 'Delete' }))) return;
        pat.rows.splice(i, 1);
        pat.check = '';
        renderPats(true);
      } }))] : [])))));
  const open = editing || (pat.open ?? true);   // open until the user folds it
  return el('div', { className: `bom${open ? '' : ' folded'}` },
    el('div', { className: 'bomhead' },
      foldButton(open, pat.name, () => { pat.open = !open; renderPats(true); }),
      el('div', { className: 'bomtitle' }, el('strong', { textContent: pat.name }),
        el('span', { className: 'chipmeta', textContent: `${counted.length} fabric rows` }),
        el('span', { className: 'chipmeta', textContent: `${lining} interlining` })),
      ...(pat.image && !editing ? [el('div', { className: 'segs', role: 'group', 'aria-label': 'Pattern view' },
        tab('Original', !details, false), tab('Details', details, true))] : []),
      el('button', { className: `btn small${editing ? ' active' : ''}`, textContent: editing ? 'Done editing' : 'Edit', onclick: () => {
        pat.editing = !editing;
        if (pat.editing) pat.showDetails = true;
        renderPats(true);
      } }),
      el('button', { className: 'iconbtn', textContent: '×', title: 'Remove this pattern details', 'aria-label': `Remove ${pat.name}`, onclick: async () => {
        if (!(await askBox({ title: 'Remove these pattern details?', text: `"${pat.name}" is removed.`, icon: 'trash', tone: 'danger', ok: 'Remove' }))) return;
        S.pats = S.pats.filter((t) => t !== pat);
        if (pat.image) URL.revokeObjectURL(pat.image);
        dropImages([`pat:${pat.id}`]);
        renderPats(true);
      } })),
    ...(patWarning(pat) ? [el('div', { className: 'patwarn', textContent: `${patWarning(pat)} Press Edit to correct a cell, or to add or delete a row.` })] : []),
    details || editing
      ? el('div', {}, ...(editing ? editShot(pat, `Pattern details ${pat.name}`) : []), el('div', { className: 'bomscroll' }, table),
        ...(editing ? [el('div', { className: 'editrow' }, el('button', { className: 'btn small', textContent: '+ Add row', onclick: () => {
          pat.rows.push(pat.headers.map(() => ''));
          renderPats(true);
        } }), el('span', { className: 'hint', textContent: 'The sheet count updates as you type. Rows without a FABRIC ARTICAL are not counted.' }))] : []))
      : el('div', { className: 'bomview' }, el('img', { src: pat.image, className: 'bomimg', alt: `Pattern details ${pat.name}`, title: 'Click to enlarge', onclick: () => {
        $('viewerBody').replaceChildren(el('img', { src: pat.image, className: 'big', alt: `Pattern details ${pat.name}` }));
        $('viewer').showModal();
      } })));
}

let patKey = '';
export function renderPats(force = false) {
  const show = isApproved();
  $('patSection').hidden = !show;
  if (!show) { patKey = 'hidden'; return; }   // never a real key ('' is "no pattern files"): the list is drawn again when it opens
  const key = String(S.pats.map((t) => t.id));
  if (force || key !== patKey) {
    patKey = key;
    $('patList').replaceChildren(...S.pats.map(patCard));
    $('patJobs').replaceChildren(...S.patJobs.map((job) => el('div', { className: `job ${job.status}` },
      job.status === 'reading' ? el('span', { className: 'spinner' }) : '',
      el('span', { textContent: job.status === 'failed' ? `${job.name}: ${job.error}`
        : job.status === 'reading' ? `Reading ${job.name}...` : `${job.name}: waiting` }),
      job.status === 'failed' ? el('button', { textContent: '×', title: 'Dismiss', onclick: () => { S.patJobs = S.patJobs.filter((j) => j !== job); renderPats(true); } }) : '')));
  }
  renderPatSummary();
}

// The interlining question and the sheet count. Called on every edit, so it never redraws the tables.
export function renderPatSummary() {
  // Two or more interlining rows must be answered. With one, its own sheet is the default and the CON sheets can be chosen.
  const needsAsk = interliningAsked(), several = interliningQuestion(), withCon = conForLining();
  const modes = several ? ['yes', 'no', ...(withCon ? ['con'] : [])] : ['no', 'con'];
  $('patAsk').hidden = !needsAsk;
  $('patAsk').classList.toggle('needed', needsAsk && !liningAnswer());
  document.querySelectorAll('input[name="patMerge"]').forEach((r) => {
    r.checked = r.value === liningAnswer();
    r.closest('label').hidden = !modes.includes(r.value);
    r.closest('label').querySelector('.optlabel').textContent = several
      ? { yes: 'Merge them into one INTER sheet', no: 'Keep them separate', con: 'Merge them with the CON sheets' }[r.value]
      : { yes: '', no: 'Its own INTER sheet', con: 'Merge with the CON sheets' }[r.value];
  });
  $('patAskSub').textContent = several ? 'How do you make the interlining sheets? Each answer shows the sheets it makes.'
    : 'Does the interlining get its own sheet, or go on the contrast sheets? Each answer shows the sheets it makes.';
  const showSheets = (box, list) => $(box).replaceChildren(el('span', { className: 'optcount', textContent: `${list.length} sheet${list.length === 1 ? '' : 's'}` }),
    ...list.map((sh) => el('span', { className: `optsheet${sh.lining ? ' lining' : sh.kind === 'cordura' ? ' cordura' : ''}`, textContent: sh.name,
      title: sh.merged ? `${sh.merged} interlining rows in one sheet` : '' })));
  if (needsAsk) for (const mode of modes) showSheets(`patOpt_${mode}`, buildSheets(mode).shown);
  $('patAskNote').textContent = liningAnswer() ? `Selected: ${liningText()}.` : 'Required. Choose one to see the sheet count.';
  // Cordura: connected with the CON sheets (a column in each), or its own sheet.
  const cordAsk = cordQuestion();
  $('cordAsk').hidden = !cordAsk;
  $('cordAsk').classList.toggle('needed', cordAsk && !S.cordMerge);
  document.querySelectorAll('input[name="cordMerge"]').forEach((r) => { r.checked = r.value === S.cordMerge; });
  if (cordAsk) for (const cord of ['yes', 'no']) showSheets(`cordOpt_${cord}`, buildSheets(S.patMerge, cord).shown);
  $('cordAskNote').textContent = S.cordMerge ? `Selected: ${S.cordMerge === 'yes' ? 'Cordura is connected with the CON sheets' : 'Cordura has its own sheet'}.` : 'Required. Choose one to see the sheet count.';

  const ready = S.pats.length && patAnswered();
  $('patResult').hidden = !ready;
  setTimeout(renderSteps);
  if (ready) {
    const sheets = buildSheets().shown;
    const holds = (s) => (s.kind === 'contrast' || s.kind === 'cordura'
      ? `${s.rows.map((r) => r.name).join(', ')} · ${(s.pos || S.pos).reduce((n, p) => n + rowTotal(p), 0).toLocaleString()} pcs`
      : s.rows.map((r) => r.name).join(', '));
    $('patResult').replaceChildren(
      el('div', { className: 'sheetbig' }, el('b', { textContent: sheets.length }), el('span', { textContent: sheets.length === 1 ? 'sheet needed' : 'sheets needed' })),
      el('ul', { className: 'sheetlist' }, ...sheets.map((s) => el('li', {},
        el('strong', { textContent: s.name }), el('span', { textContent: holds(s) })))));
  }
  renderSheetTabs(ready ? sheetList() : null);
  saveState();
}
