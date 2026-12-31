// The job page: what runs when it opens. The work itself is in job/, one file per part.
import { addSignOut } from './auth';
import { connectJobs, detach, leaveJob, openJobId } from './jobstore';
import './shell';
import './splitpo';
import { openPoCheck } from './pocheck';
import { watchGuide } from './guide';
import './hints';
import './shell.css';
import './insights.css';
import './theme.css';
import './responsive.css';   // phones and tablets: last, so that it wins
import './common';
import { askBox } from './askbox';
import { fileName, inputSheets, readSheetForExcel, saveXlsx } from './excel';
import './sheet-grid';
import './sheet-tab.js?raw';
import { S } from './job/state';
import { $, bomSig, byContract, contractsOn, el, isApproved, onePerPicture, patSig, rowTotal } from './job/basics';
import { STATE_KEY, dropImages, markerSummary, restore, saveState } from './job/saved';
import { addFiles, applyJobMode, singleJob, tellOnePo, waiting } from './job/upload';
import { DETAILS, downloadExcel, post, problems, refresh, render, values } from './job/po-table';
import { approveTable, columnName, readReply, stamp } from './job/approval';
import { addBoms, bomWaiting } from './job/bom';
import { fabricColors, fabricOrder, markerLayout, mergedGroups, sheetSizes, shellGroups } from './job/fabrics';
import { cellFormulaNow, fillPlan, inSheet, markerCalc, plan, resetPlan, sharedMarkers, sheetPos } from './job/marker-plan';
import { FOLDABLE, TOOL_ICONS, sheetContents, sheetFolds, withView } from './job/marker-table';
import { addPats, patWaiting, renderPats } from './job/patterns';
import { buildSheets, interliningQuestion, liningAnswer, sheetList, slotsOf } from './job/sheet-list';
import { loadLengths, rememberLength, renderSheetTabs, tableLen } from './job/sheet-tabs';
import './job/manual-sheets';
import './job/sheet-colors';
import { compareOpen, showCompare } from './job/new-sheet';
import { openTabs, tellBox } from './job/sheet-page';
import { askToFinish, finishing, markJob, sheetIsDone, tooLongMarkers } from './job/finish';
import { excelPictures, markerData, withJob } from './job/excel-data';
import { sheetOfTab, sheetSub, writeSheet } from './job/sheet-window';
import { icon } from './job/overview';
import { loadChecks, renderSteps, stepStates } from './job/steps';
import { goStep, nextTask, pageSpots, reading } from './job/next-task';

// What jobstore.ts saves on the server, and what the jobs table shows about the job.
connectJobs(() => {
  const state = S.restored ? JSON.parse(sessionStorage.getItem(STATE_KEY) || 'null') : null;
  if (!state) return null;
  const st = stepStates();
  const list = (values) => [...new Set(values.map((v) => String(v || '').trim()).filter(Boolean))].sort().join(', ');
  const images = (items, prefix) => items.filter((x) => x.image).map((x) => [`${prefix}-${x.id}`, x.image] as [string, string]);
  return { state, empty: !S.pos.length,
    summary: { contracts: list(S.pos.map((p) => p.contract)), colors: list(S.pos.map((p) => p.color)), model: list(S.pos.map((p) => p.model)),
      pieces: S.pos.reduce((n, p) => n + rowTotal(p), 0),
      stage: !st[1].done ? 'Checking POs' : !st[2].done ? 'BOM' : !st[3].done ? 'Pattern details' : 'Marker sheets',
      metrics: st[1].done && st[2].done && st[3].done ? markerSummary() : null },
    images: [...images(S.pos, 'po'), ...images(S.boms, 'bom'), ...images(S.pats, 'pat')] };
});
window.askBox = askBox;
window.closeSheetTabs = () => {
  for (const tab of openTabs) tab.close();
  openTabs.clear();
};
window.addEventListener('jobmode', applyJobMode);
applyJobMode();
// Called by the Single PO and Multiple POs buttons: a new job every time. The job that was open leaves the page completely,
// with no question (user, 2026-12-16): POs, BOMs, pattern details, the answers, the sheets and everything typed in them.
// It was saved first (see shell.ts) and can be opened again from the jobs table.
// False: not ready yet, try again.
window.startNewJob = () => {
  if (!S.restored) return false;
  S.pos.forEach((p) => URL.revokeObjectURL(p.image));
  S.boms.forEach((b) => b.image && URL.revokeObjectURL(b.image));
  S.pats.forEach((t) => t.image && URL.revokeObjectURL(t.image));
  dropImages([...S.pos.map((p) => p.id), ...S.boms.map((b) => `bom:${b.id}`), ...S.pats.map((t) => `pat:${t.id}`)]);
  waiting.length = 0; bomWaiting.length = 0; patWaiting.length = 0;
  S.pos = []; S.jobs = []; S.boms = []; S.bomJobs = []; S.pats = []; S.patJobs = [];
  S.patMerge = ''; S.cordMerge = ''; S.sheetValues = {};
  S.approval = null; S.bomApproval = null; S.patApproval = null;
  S.approvalNote = ''; S.bomNote = ''; S.patNote = ''; S.editing = false; S.step = 1;
  for (const tab of openTabs) tab.close();
  openTabs.clear();
  if (compareOpen()) showCompare(false);
  render();
  return true;
};
$('export').onclick = downloadExcel;
$('dlgDownload').onclick = downloadExcel;
$('dlgClose').onclick = () => $('excelDlg').close();
$('preview').onclick = async () => {
  $('preview').disabled = true;
  try {
    const response = await post('/api/preview');
    if (!response.ok) throw new Error('Could not build the preview.');
    const { rows } = await response.json();
    const columns = Math.max(...rows.map((r) => r.cells.length + (r.kind === 'data' ? 1 : 0)));
    const head = el('tr', {}, el('th', { className: 'rownum' }), ...Array.from({ length: columns }, (_, i) => el('th', { textContent: columnName(i) })));
    const body = rows.map((row, i) => {
      // Like Excel, a caption runs on across the empty cells beside it instead of widening column A.
      if (row.kind === 'caption' || row.kind === 'approval') {
        return el('tr', {}, el('th', { className: 'rownum', textContent: i + 1 }),
          el('td', { className: 'cap', colSpan: columns, textContent: row.cells[0] }));
      }
      const tds = Array.from({ length: columns }, (_, c) => {
        const inGrid = row.cells.length > c;
        const value = inGrid ? row.cells[c] : (row.kind === 'data' && c === row.cells.length ? row.total : null);
        const className = row.kind === 'caption' && c === 0 ? 'cap'
          : (row.kind === 'header' || row.kind === 'data') && inGrid ? 'box'
          : row.kind === 'data' && c === row.cells.length ? 'out' : '';
        return el('td', { className, textContent: value === null || value === undefined ? '' : String(value) });
      });
      return el('tr', {}, el('th', { className: 'rownum', textContent: i + 1 }), ...tds);
    });
    $('sheet').replaceChildren(el('thead', {}, head), el('tbody', {}, ...body));
    $('sheetNote').textContent = isApproved() ? '' : 'Not checked yet. Check the table to download this file.';
    $('dlgDownload').disabled = !isApproved();
    $('excelDlg').showModal();
  } catch (error) {
    tellBox('Something went wrong', error.message, 'amber');
  }
  $('preview').disabled = false;
};

$('edit').onclick = () => { S.editing = !S.editing; render(); };
$('checkPos').onclick = () => openPoCheck({ list: () => S.pos, problems, changed: refresh, closed: render,
  approve: approveTable, approved: isApproved, next: () => goStep(2), auto: () => S.checks?.poCheck === 'auto',
  about: () => Object.keys(DETAILS).map((k) => `${DETAILS[k][0]} ${values(k).join(' / ') || '?'}`).join('  ·  ') });
$('addRow').onclick = () => {
  if (singleJob() && S.pos.length) return void tellOnePo();
  S.pos.push({ id: S.nextId++, contract: '', color: '', techpack: '', model: '', quality: '', statedTotal: null,
    sizes: {}, warnings: [], image: '', name: 'added by hand' });
  render();
  const inputs = $('table').querySelectorAll('tbody tr:last-child input');
  (inputs[0] || document.body).focus();
};

$('clear').onclick = async () => {
  if (!(await askBox({ title: 'Remove all POs?', text: 'The table is emptied for a new job. The job as it is now stays saved in Your jobs.', icon: 'trash', tone: 'danger', ok: 'Remove all' }))) return;
  if (!(await leaveJob())) return;
  window.closeSheetTabs();
  detach();
  S.pos.forEach((p) => URL.revokeObjectURL(p.image));
  S.boms.forEach((b) => b.image && URL.revokeObjectURL(b.image));
  S.pats.forEach((t) => t.image && URL.revokeObjectURL(t.image));
  dropImages([...S.pos.map((p) => p.id), ...S.boms.map((b) => `bom:${b.id}`), ...S.pats.map((t) => `pat:${t.id}`)]);
  S.boms = []; S.bomJobs = []; S.pats = []; S.patJobs = []; S.patMerge = ''; S.cordMerge = '';
  S.bomApproval = null; S.patApproval = null; S.bomNote = ''; S.patNote = '';
  S.pos = []; S.jobs = [];
  render();
};

// One place to look at every uploaded screenshot; click one to enlarge it.
$('viewAll').onclick = () => {
  const sorted = S.pos.filter((p) => p.image).sort(byContract);
  if (!sorted.length) return tellBox('Nothing to show', 'There are no screenshots to show.');
  $('viewerBody').replaceChildren(el('div', { className: 'gallery' }, ...onePerPicture(sorted).map((po) =>
    el('figure', {}, el('figcaption', { textContent: contractsOn(po, sorted) || po.name }),
      el('img', { src: po.image, alt: `PO ${po.contract}`, onclick: () => {
        $('viewerBody').replaceChildren(el('img', { src: po.image, className: 'big', alt: `PO ${po.contract}` }));
      } })))));
  $('viewer').showModal();
};
$('viewer').querySelector('button').onclick = () => $('viewer').close();
$('drop').onclick = () => $('file').click();
$('drop').onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('file').click(); } };
$('file').onchange = (e) => { addFiles([...(e.target as any).files]); (e.target as any).value = ''; };
for (const type of ['dragover', 'drop', 'dragleave']) {
  window.addEventListener(type, (e) => {
    e.preventDefault();
    // A drop on the BOM or pattern area goes there; a drop anywhere else is a PO.
    const inside = (id) => Boolean((e.target as any).closest && (e.target as any).closest(`#${id}`)) && !$(id).hidden;
    const inBom = inside('bomSection');
    const inPat = inside('patSection');
    $('drop').classList.toggle('over', type === 'dragover' && !inBom && !inPat);
    $('bomDrop').classList.toggle('over', type === 'dragover' && inBom);
    $('patDrop').classList.toggle('over', type === 'dragover' && inPat);
    if (type === 'drop') (inBom ? addBoms : inPat ? addPats : addFiles)([...(e as any).dataTransfer.files]);
  });
}
// Ctrl+V adds to the step that is open. Nothing is added from other pages, the job type choice or the marker sheets.
window.addEventListener('paste', (e) => {
  const files = [...e.clipboardData.files];
  if (!files.length || $('page-create').hidden || $('flow').hidden) return;
  // A value copied from Excel comes with a picture of the cell too: pasted into a box, it is only the value.
  if ((e.target as any).closest?.('input, textarea') && e.clipboardData.getData('text/plain')) return;
  if (S.step === 1) addFiles(files);
  else if (S.step === 2) addBoms(files);
  else if (S.step === 3) addPats(files);
});

// Moves a fabric-color one place up (-1) or down (+1).
window.moveFabric = (digits, step) => {
  const order = fabricOrder(S.sheetCtx ? shellGroups(sheetPos()) : mergedGroups());
  const i = order.indexOf(String(digits)), j = i + Number(step);
  if (i < 0 || j < 0 || j >= order.length) return;
  [order[i], order[j]] = [order[j], order[i]];
  plan().fcorder = order.join(',');
  saveState();
};

window.markerLayout = markerLayout;   // the sheet tab calls this
window.layoutText = () => plan().mklayout || '';

// Add, delete, hide or show rows and columns of the marker plan (called from the sheet tab).
// Returns a short message for the user.
window.changeLayout = (action, arg: any = {}) => {
  const l = markerLayout();
  const ids = Array.isArray(arg.ids) ? arg.ids.map(String) : [];
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const dropValues = (test) => {
    for (const k of Object.keys(plan())) {
      const m = k.match(/^(?:clr\|)?mk\|([^|]+)\|(.+)$/);
      if (m && test(m[1], m[2])) delete plan()[k];
    }
  };
  let msg = '';
  if (action === 'addRow') {
    const id = l.next++;
    let pos;   // where the new row goes, counted from 0
    if (arg.before != null) { const at = l.rows.indexOf(Number(arg.before)); pos = at < 0 ? 0 : at; }
    else { const at = arg.after == null ? -1 : l.rows.indexOf(Number(arg.after)); pos = at < 0 ? l.rows.length : at + 1; }
    l.rows.splice(pos, 0, id);
    msg = `Row ${pos + 1} added${arg.before != null ? ' above' : ''}`;
  } else if (action === 'delRows') {
    const del = ids.filter((x) => /^\d+$/.test(x)).map(Number).filter((r) => l.rows.includes(r));
    if (!del.length) return 'Only marker rows can be deleted. The totals and left-to-cut rows can be hidden.';
    if (del.length >= l.rows.length) return 'At least one marker row must stay.';
    l.rows = l.rows.filter((r) => !del.includes(r));
    l.hideRows = l.hideRows.filter((r) => !del.includes(Number(r)));
    dropValues((r) => /^\d+$/.test(r) && del.includes(Number(r)));
    msg = `${plural(del.length, 'row')} deleted${del.length < ids.length ? ' (the totals and left-to-cut rows stay)' : ''}`;
  } else if (action === 'addCol') {
    const id = `x${l.nextCol++}`;
    l.cols.push({ id, after: String(arg.after || 'eff'), title: 'NEW' });
    msg = 'Column added. Click its name (NEW) to rename it.';
  } else if (action === 'delCols') {
    const del = ids.filter((x) => l.cols.some((c) => c.id === x));
    if (!del.length) return 'Only columns you added can be deleted. Columns from the PO and BOM can be hidden instead.';
    for (const id of del) {
      const gone = l.cols.find((c) => c.id === id);
      l.cols = l.cols.filter((c) => c.id !== id);
      l.cols.forEach((c) => { if (c.after === id) c.after = gone.after; });
    }
    l.hideCols = l.hideCols.filter((c) => !del.includes(c));
    dropValues((r, c) => del.includes(c));
    msg = `${plural(del.length, 'column')} deleted${del.length < ids.length ? ' (columns from the PO and BOM can only be hidden)' : ''}`;
  } else if (action === 'hideRows' || action === 'hideCols') {
    const key = action === 'hideRows' ? 'hideRows' : 'hideCols';
    l[key] = [...new Set([...l[key], ...ids])];
    msg = `${plural(ids.length, action === 'hideRows' ? 'row' : 'column')} hidden. "Unhide all" shows them again.`;
  } else if (action === 'unhide') {
    msg = l.hideRows.length || l.hideCols.length ? 'All rows and columns are shown again' : 'Nothing is hidden';
    l.hideRows = []; l.hideCols = [];
  } else if (action === 'rename') {
    const c = l.cols.find((x) => x.id === String(arg.id));
    if (c) c.title = String(arg.title || '').trim().slice(0, 30) || 'NEW';
  } else return '';
  plan().mklayout = JSON.stringify(l);
  saveState();
  return msg;
};

// Whether any marker row has a typed ratio or plies (the auto plan would replace them).
window.planHasValues = () => markerLayout().rows.some((r) => Object.keys(plan())
  .some((k) => k.startsWith(`mk|${r}|`) && (/\|s\d+$/.test(k) || /\|pl:/.test(k))));

// Manual: empties the ratios and TOTL PLIS of every marker row, so the marker maker types the plan by hand.
// Names, lengths, colors and the rows themselves stay. Returns how many values were cleared.
// The way the plan is made: 'auto' (Auto plan) or 'manual' (typed by hand, the default).
window.planMode = () => (plan().mkmode === 'auto' ? 'auto' : 'manual');

// Whether the marker plan holds anything at all: typed values, fill colors, or rows and columns changed.
window.planHasAnything = () => Boolean(plan().mklayout) || Object.keys(plan()).some((k) => /^(clr\|)?mk\|/.test(k));
window.planShared = () => sharedMarkers() || (S.sheetCtx.kind === 'mixed' && S.sheetCtx.rows.some((r) => r.kind === 'shell'));
window.switchToManual = () => {
  resetPlan();
  plan().mkmode = 'manual';
  saveState();
};
window.planMethod = () => (plan().mkmethod === 'order' ? 'order' : 'compare');

// Creates the marker plan automatically (marker_planner.py on the server): the fewest markers that cut
// every size of every fabric-color to exactly 0, with PCS x Qty within the table length.
// Replaces the ratios and plies of the marker rows; names, lengths and colors are kept. Returns a message.
window.autoPlan = async (reset = false, method = planMethod()) => {
  const sheet = S.sheetCtx;   // kept: after waiting for the server, the same sheet is filled
  const sizes = sheetSizes();
  const fcs = fabricColors();
  if (!fcs.length) return { msg: 'There are no fabric-colors to plan.' };
  const noLength = fcs.filter((fc) => !tableLen(fc.d));
  if (noLength.length) return { msg: `Type the table length of ${noLength.map((fc) => fc.name).join(', ')} first (in the table above the marker plan).` };
  const orders = fcs.map((fc) => sizes.map((s) => Math.max(0, Math.round(Number(fc.order[s]) || 0))));
  // Read now: after waiting for the server, the sheet is no longer the one being worked on, and plan() would give
  // another sheet's lengths.
  const lengths = new Map(fcs.map((fc) => [fc.d, tableLen(fc.d)]));
  const most = (fc) => Math.min(200, Math.floor((lengths.get(fc.d) + 1e-9) / fc.qty));
  const tooShort = (fc) => `The ${lengths.get(fc.d)} m table is shorter than one piece of ${fc.name} (${fc.qty} m).`;
  const ask = async (body) => {
    const response = await fetch('/api/plan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const answer = await readReply(response);
    return response.ok ? answer : { error: answer.error || 'The plan could not be made.' };
  };
  let reply, maxPcs = 0;
  if (sharedMarkers()) {
    const qty = Math.max(0, ...fcs.map((fc) => fc.qty));
    if (!qty) return { msg: S.sheetCtx?.share ? 'The BOM row of this fabric has no Qty, so the most PCS per marker is not known.' : 'The BOM shell row has no Qty, so the most PCS per marker is not known.' };
    const withQty = fcs.filter((fc) => fc.qty > 0);
    const short = withQty.find((fc) => most(fc) < 1);
    if (short) return { msg: tooShort(short) };
    maxPcs = Math.min(...withQty.map(most));   // the markers are shared, so every fabric's table counts
    reply = await ask({ orders, max_pcs: maxPcs, seconds: 10, method, split: true });
    if (reply.error) return { msg: reply.error };
  } else {
    // Each fabric is planned on its own, with the table length and its own Qty. Equal requests are sent once.
    reply = { markers: [], lays: 0, finished: true, searched_all: true };
    const answers = new Map();
    // On a sheet with several kinds of fabric, the shell fabric-colors are planned together: they share markers.
    const shells = fcs.map((fc, i) => i).filter((i) => fcs[i].type === 'SH');
    if (shells.length) {
      const qty = Math.max(...shells.map((i) => fcs[i].qty));
      if (!qty) return { msg: 'The BOM shell row has no Qty, so the most PCS per marker is not known.' };
      const withQty = shells.map((i) => fcs[i]).filter((fc) => fc.qty > 0);
      const short = withQty.find((fc) => most(fc) < 1);
      if (short) return { msg: tooShort(short) };
      const answer = await ask({ orders: shells.map((i) => orders[i]), max_pcs: Math.min(...withQty.map(most)), seconds: 10, method, split: true });
      if (answer.error) return { msg: answer.error };
      for (const m of answer.markers) reply.markers.push({ ratio: m.ratio, split: m.split, plies: fcs.map((_, j) => (shells.includes(j) ? m.plies[shells.indexOf(j)] : 0)), focus: shells[m.focus] });
      reply.lays += answer.lays;
      reply.finished = answer.finished;
      reply.searched_all = answer.searched_all;
    }
    for (const [i, fc] of fcs.entries()) {
      if (shells.includes(i)) continue;
      if (!fc.qty) return { msg: `The BOM gives no Qty for ${fc.name}, so the most PCS per marker is not known.` };
      if (most(fc) < 1) return { msg: tooShort(fc) };
      if (!orders[i].some(Boolean)) continue;
      const body = { orders: [orders[i]], max_pcs: most(fc), seconds: 6, method: 'order' };
      const key = JSON.stringify(body);
      if (!answers.has(key)) answers.set(key, await ask(body));
      const answer = answers.get(key);
      if (answer.error) return { msg: answer.error };
      for (const m of answer.markers) reply.markers.push({ ratio: m.ratio, plies: fcs.map((_, j) => (j === i ? m.plies[0] : 0)), focus: i });
      reply.lays += answer.lays;
      reply.finished = reply.finished && answer.finished;
      reply.searched_all = reply.searched_all && answer.searched_all;
    }
  }
  return inSheet(sheet, () => fillPlan(reply, { reset, method, sizes, fcs, maxPcs }));
};

// The formula of one cell, written out with its numbers, for the formula bar of a sheet tab.
// Returns { name, text, refs }: refs are the keys of the cells it is calculated from.
window.cellFormula = (key, view) => withView(view, () => cellFormulaNow(key));

window.applyCalc = (root, view) => {
  const calc = withView(view, markerCalc);
  root.querySelectorAll('table.markertable tr[data-row]').forEach((tr) => tr.classList.toggle('sep', Boolean(calc[`sep|${tr.dataset.row}`])));
  root.querySelectorAll('[data-calc]').forEach((node) => {
    const value = calc[node.dataset.calc] ?? '';
    if (node.tagName === 'INPUT') node.setAttribute('placeholder', value);
    else {
      node.textContent = value;
      node.classList.toggle('neg', value !== '' && Number(value) < 0);
      node.classList.toggle('left', node.dataset.calc.startsWith('mk|bal') && Number(value) > 0);
    }
    const pcs = node.dataset.calc.match(/^mk\|(\d+)\|pcs$/);
    if (pcs) {
      const problem = calc[`lim|${pcs[1]}`];
      node.closest('td').classList.toggle('over', Boolean(problem));
      node.closest('td').title = problem || '';
    }
    if (node.dataset.calc === 'mk|limits') node.parentNode.classList.toggle('bad', value.startsWith('⚠'));
  });
};
TOOL_ICONS.hideCols = TOOL_ICONS.hideRows;
window.setSheetFold = (key, open) => {
  if (!FOLDABLE.some(([, k]) => k === key)) return;
  sheetFolds[key] = Boolean(open);
  sessionStorage.setItem('sheetFolds', JSON.stringify(sheetFolds));
};
loadLengths();
loadChecks();
// It closes when the user leaves the Create job page, or goes back to the single / multiple choice.
window.addEventListener('hashchange', () => { if (compareOpen() && !/^#\/?create$/.test(location.hash)) showCompare(false); });
window.addEventListener('jobmode', () => { if (compareOpen() && $('flow').hidden) showCompare(false); });


window.setSheetValue = (key, value) => {
  if (!/^((len|tl)\|\w{1,30}|(clr\|)?mk\|[\w:?-]{1,40}\|[\w:?-]{1,40})$/.test(key)) return;
  value = String(value ?? '').slice(0, 20).trim();
  if (key.startsWith('clr|') && value && !/^#[0-9a-f]{6}$/i.test(value)) return;
  const store = plan();
  // An emptied table length stays empty, so that a remembered or older one does not come back.
  const isLength = key.startsWith('tl|');
  if (value === '' && !isLength) delete store[key]; else store[key] = value;
  if (isLength) {
    delete store[`tla|${key.slice(3)}`];   // typed by a person now
    rememberLength(key.slice(3));
  }
  saveState();
};
// Called from a sheet tab: act is 'sheet' (Done, or Undo) or 'finish'.
window.sheetDone = async (tab, act) => {
  if (finishing) return;
  const list = sheetList();
  const i = list.findIndex((s) => s.id === tab.sheetId);
  if (i < 0) return;
  const sheet = list[i];
  if (act === 'finish') {
    if (list.every(sheetIsDone)) await askToFinish(tab, list);
    return;
  }
  const done = (S.sheetValues.sheetsdone ||= {});
  const was = Boolean(done[sheet.id]);
  const long = was ? [] : tooLongMarkers(sheet);
  if (long.length && !(await tab.askBox({ title: 'A marker is longer than the table', text: 'Fix it first, or mark this sheet done as it is.',
    listTitle: 'Check this', list: long, ok: 'Done anyway', cancel: 'Fix it', safe: true, tone: 'amber', icon: 'warn',
    hint: 'Press Fix it. Then check the table length, or make the marker smaller. Done anyway keeps it as it is.' }))) {
    tab.document.querySelector('table.markertable td.over')?.scrollIntoView({ block: 'center' });   // to the red row
    return;
  }
  if (was) delete done[sheet.id]; else done[sheet.id] = true;
  saveState();
  renderSheetTabs(sheetList());
  tab.showSheet(i);
  if (was) { if (openJobId()) markJob(false).catch(() => {}); return; }
  const next = [...list.keys()].map((k) => (i + 1 + k) % list.length).find((k) => !sheetIsDone(list[k]));
  if (next === undefined) {
    await askToFinish(tab, list);
  } else if (await tab.askBox({ title: `${sheet.name} is done`, text: `Next sheet: ${list[next].name}`, ok: 'Open next sheet', cancel: 'Stay here', tone: 'green',
    hint: `Press Open next sheet to work on ${list[next].name}. Stay here keeps this sheet open.` })) {
    tab.showSheet(next);
  }
};

// Download in the jobs table: all sheets of a job as one Excel file, the same file as "Download all sheets"
// inside a sheet, without opening the job.
window.downloadJob = async (id) => {
  const build = () => ({
    sheets: sheetList().map((sheet) => inSheet(sheet, () => (S.boms.length && fabricColors().length ? { title: sheet.name, marker: markerData() } : null))).filter(Boolean),
    pictures: excelPictures(),
    contracts: values('contract'),
  });
  let made;
  if (String(id) === openJobId()) made = build();   // it is on this page already
  else {
    const res = await fetch(`/api/jobs/${id}?for=download`);
    const job = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(job.error || `The job could not be read (${res.status}).`);
    made = withJob(job, build);
  }
  if (!made.sheets.length) throw new Error('This job has no marker sheets yet.');
  const [first, ...more] = made.contracts.sort();
  const about = first ? `PO ${first}${more.length ? ` +${more.length}` : ''}` : `Job ${id}`;
  await saveXlsx(document, [...made.sheets, ...await inputSheets(...made.pictures)], `${fileName(about)} - All sheets.xlsx`);
};

// Called from a sheet tab: this sheet or all of them, drawn out of sight in that tab (so its styles apply),
// read, sent to the server and downloaded there. Returns { ok, msg }.
window.downloadSheets = async (tab, all) => {
  try {
    const list = sheetList();
    const now = Math.min(tab.currentSheet || 0, list.length - 1);
    const which = all ? list.map((_, i) => i) : [now];
    const d = tab.document;
    const box = d.createElement('div');
    box.className = 'xlsxread';
    box.style.cssText = 'position:absolute;left:-200000px;top:0;width:2400px;visibility:hidden';
    d.querySelector('section.card').append(box);
    const sheets = [];
    try {
      for (const i of which) {
        const marker = inSheet(list[i], () => (S.boms.length && fabricColors().length ? markerData() : null));
        if (marker) {
          sheets.push({ title: list[i].name, marker });
          continue;
        }
        box.innerHTML = sheetContents(list[i]).map((node) => node.outerHTML).join('');
        sheets.push(readSheetForExcel(box, list[i].name, sheetSub(list[i], i, list.length, true)));
      }
    } finally { box.remove(); }
    if (all) sheets.push(...await inputSheets(...excelPictures()));   // after the marker sheets
    const name = all ? 'All sheets.xlsx' : `${fileName(list[now].name)}.xlsx`;
    await saveXlsx(d, sheets, name);
    return { ok: true, msg: name };
  } catch (error) {
    return { ok: false, msg: error.message || 'The Excel file could not be made.' };
  }
};
window.fillSheetTab = (tab) => {
  const list = sheetList(), i = list.findIndex((s) => s.id === sheetOfTab.get(tab));
  if (i < 0) return false;
  writeSheet(tab, list[i], i, list.length);
  return true;
};

document.querySelectorAll('input[name="patMerge"]').forEach((r) => {
  r.onchange = async () => {
    const before = liningAnswer();
    let changed = [];
    if (before && before !== r.value) {
      const now = buildSheets(before).shown, next = buildSheets(r.value).shown;
      changed = next.filter((s) => now.some((x) => x.id === s.id && slotsOf(x).join() !== slotsOf(s).join()));
      const ok = await askBox({ title: r.value === 'con' ? 'Merge interlining with the CON sheets?' : !interliningQuestion() ? 'Give interlining its own sheet?' : r.value === 'yes' ? 'Merge the interlining sheets?' : 'Keep the interlining sheets separate?',
        text: `The sheets change from ${now.length} to ${next.length}. Sheet tabs that are open show the new list when you switch sheets.`,
        listTitle: 'The sheets after the change', list: next.map((sh) => sh.name),
        ok: 'Change the sheets', cancel: 'Keep as it is', tone: 'amber', icon: 'warn' });
      if (!ok) { document.querySelectorAll('input[name="patMerge"]').forEach((x) => { x.checked = x.value === before; }); return; }
    }
    for (const s of changed) delete S.sheetValues.sheetsdone?.[s.id];
    S.patMerge = r.value; renderPats();
  };
});
document.querySelectorAll('input[name="cordMerge"]').forEach((r) => {
  r.onchange = async () => {
    const before = S.cordMerge;
    if (before && before !== r.value) {
      const now = buildSheets(S.patMerge, before).shown, next = buildSheets(S.patMerge, r.value).shown;
      const ok = await askBox({ title: r.value === 'yes' ? 'Connect Cordura with the CON sheets?' : 'Give Cordura its own sheet?',
        text: `The sheets change from ${now.length} to ${next.length}. Sheet tabs that are open show the new list when you switch sheets.`,
        listTitle: 'The sheets after the change', list: next.map((sh) => sh.name),
        ok: 'Change the sheets', cancel: 'Keep as it is', tone: 'amber', icon: 'warn' });
      if (!ok) { document.querySelectorAll('input[name="cordMerge"]').forEach((x) => { x.checked = x.value === before; }); return; }
    }
    S.cordMerge = r.value; renderPats();
  };
});
$('patDrop').onclick = () => $('patFile').click();
$('patDrop').onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('patFile').click(); } };
$('patFile').onchange = (e) => { addPats([...(e.target as any).files]); (e.target as any).value = ''; };

$('bomDrop').onclick = () => $('bomFile').click();
$('bomDrop').onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('bomFile').click(); } };
$('bomFile').onchange = (e) => { addBoms([...(e.target as any).files]); (e.target as any).value = ''; };

// Tell the user which reader is active, since the AI reader sends images to OpenRouter.
fetch('/api/status').then((r) => r.json()).then(({ reader, workers: n }) => {
  if (n > 0) S.workers = n;
  const chip = $('reader');
  chip.hidden = false;
  chip.className = `chip ${reader === 'openrouter' ? 'ai' : 'ocr'}`;
  chip.textContent = reader === 'openrouter' ? 'Reading with AI (OpenRouter)' : 'Reading with offline OCR';
}).catch(() => {});
document.querySelectorAll('[data-icon]').forEach((n) => { n.innerHTML = icon(n.dataset.icon); });
window.addEventListener('checks-changed', loadChecks);
// Approving the BOMs and the pattern details: a person checks them against the originals, like the PO table.
$('approveBom').onclick = () => { if (!stepStates()[2].read) return; S.bomApproval = { at: stamp(), sig: bomSig() }; S.bomNote = ''; renderSteps(); saveState(); };
$('revokeBom').onclick = () => { S.bomApproval = null; S.bomNote = 'Approval withdrawn.'; renderSteps(); saveState(); };
$('approvePat').onclick = () => { if (!stepStates()[3].read) return; S.patApproval = { at: stamp(), sig: patSig() }; S.patNote = ''; renderSteps(); saveState(); };
$('revokePat').onclick = () => { S.patApproval = null; S.patNote = 'Approval withdrawn.'; renderSteps(); saveState(); };
watchGuide(window, nextTask, reading, pageSpots);

// The logo and "Marker Making": home, the first step (the page itself, so no reload).
document.querySelectorAll('.homelink').forEach((a) => a.addEventListener('click', (e) => {
  if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;   // a new tab: let the browser open it
  e.preventDefault();
  goStep(1);
}));
window.goStep = goStep;   // Home on a sheet tab calls this
document.querySelector('.steps').addEventListener('click', (e) => { const b = (e.target as any).closest('.stepbtn'); if (b) goStep(Number(b.dataset.step)); });
document.querySelectorAll('[data-go]').forEach((b) => { b.onclick = () => goStep(Number(b.dataset.go)); });

restore().then(render);


addSignOut(document.querySelector('.sidefoot'));

export {};
