import { addSignOut } from './auth';
import { connectJobs, detach, flush, isSwitching, jobChanged, leaveJob, openJobId } from './jobstore';
import './shell';
import { splitPicture, splitTables } from './splitpo';
import { differences, isChecked, openPoCheck, sortSizes } from './pocheck';
import { showHint, watchGuide } from './guide';
import { pageHints } from './hints';
import './shell.css';
import './theme.css';
const STANDARD_SIZES = [44, 46, 48, 50, 52, 54, 56, 58, 60, 62, 64];
let pos = [];
let jobs = [];
let editing = false;
let footCells = {};        // total row of the PO table: one cell per size
let grandCell = null;
let boms = [];             // bills of materials read from screenshots, shown once the table is approved
let bomJobs = [];
let pats = [];             // pattern details read from screenshots
let patJobs = [];
let patMerge = '';         // the interlining answer: 'yes' one INTER sheet, 'no' separate sheets, 'con' on the CON sheets
let cordMerge = '';        // 'yes' or 'no': is Cordura connected with the CON sheets (a column in each), or on its own sheet?
let sheetValues: Record<string, any> = {};       // typed in on a sheet tab: 'len|53' -> fabric length, 'fab|55' -> fabric number
let approval = null;       // { name, at, sig } once a person has approved the table
let approvalNote = '';
let bomApproval = null;     // { at, sig } once a person has checked the BOMs against the originals
let patApproval = null;     // the same for the pattern details (and the interlining answer)
let bomNote = '', patNote = '';
let checks = null;          // Settings, tab Checking: { poCheck, bomCheck, patCheck }; null until it is loaded
// What the approver saw; if it changes, the approval no longer applies.
const bomSig = () => JSON.stringify(boms.map((b) => [b.id, b.colors, b.sections]));
const patSig = () => JSON.stringify([pats.map((t) => [t.id, t.headers, t.rows]), patMerge, cordMerge]);
const isBomApproved = () => Boolean(bomApproval) && bomApproval.sig === bomSig();
const isPatApproved = () => Boolean(patApproval) && patApproval.sig === patSig();
// What the approver saw. If this changes, the approval no longer applies.
const signature = () => JSON.stringify([...pos].sort((a, b) => (a.contract || '').localeCompare(b.contract || '')).map(
  ({ contract, color, sizes }) => [contract, color, Object.entries(sizes).sort((a, b) => Number(a[0]) - Number(b[0]))]));
const isApproved = () => Boolean(approval) && approval.sig === signature();
// Rows with no contract number yet (just added) go last.
const byContract = (a, b) => (a.contract || '￿').localeCompare(b.contract || '￿');
// POs read from one picture share it: it is shown once, named by all their contracts.
const onePerPicture = (list) => list.filter((p, i) => !p.picture || list.findIndex((q) => q.picture === p.picture) === i);
const contractsOn = (po, list) => (po.picture ? list.filter((q) => q.picture === po.picture).map((q) => q.contract || '?').join(', ') : po.contract);
let nextId = 1;
const $ = (id: string): any => document.getElementById(id);

function el(tag: string, props: Record<string, any> = {}, ...children: any[]): any {
  // aria-* and role must be set as attributes; everything else is a property.
  const attrs = Object.entries(props).filter(([k]) => k.startsWith('aria-') || k === 'role');
  const node = Object.assign(document.createElement(tag), Object.fromEntries(Object.entries(props).filter(([k]) => !k.startsWith('aria-') && k !== 'role')));
  for (const [k, v] of attrs) node.setAttribute(k, v);
  node.append(...children);
  return node;
}

// A size by its full name as the POs print it (C48, D88, XL); the bare number when no PO has it.
const sizeName = (s) => pos.find((p) => p.sizeNames?.[s])?.sizeNames[s] || String(s);
const inOrder = (sizes) => sortSizes(sizes, sizeName);
const rowTotal = (po) => (Object.values(po.sizes) as any[]).reduce((sum, q) => sum + (Number(q) || 0), 0);

// ---- keeping the table between pages and refreshes ------------------------
// The open job's table and approvals live in this browser tab (sessionStorage); its screenshots, which are too big
// for that, live in IndexedDB. Every change is also saved on the server (jobstore.ts), so the job is in the table on Create job.
const STATE_KEY = 'poState';
let restored = false;

const openDb = () => new Promise((resolve, reject) => {
  const request = indexedDB.open('markerMaking', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('screens');
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
async function idb(mode: IDBTransactionMode, work: (store: IDBObjectStore) => any): Promise<any> {
  const db: any = await openDb();
  return new Promise<any>((resolve, reject) => {
    const tx = db.transaction('screens', mode);
    const request = work(tx.objectStore('screens'));
    tx.oncomplete = () => { db.close(); resolve(request && request.result); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}
const saveImage = (id, blob) => idb('readwrite', (s) => s.put(blob, id)).catch(() => {});
const dropImages = (ids) => idb('readwrite', (s) => { ids.forEach((id) => s.delete(id)); }).catch(() => {});

function saveState() {
  if (!restored || isSwitching()) return;
  sessionStorage.setItem(STATE_KEY, JSON.stringify({
    nextId, approval, bomApproval, patApproval, patMerge, cordMerge, sheetValues,
    pats: pats.map(({ id, name, headers, rows, check, image }) => ({ id, name, headers, rows, check, hasImage: Boolean(image) })),
    boms: boms.map(({ id, name, colors, sections, image }) => ({ id, name, colors, sections, hasImage: Boolean(image) })),
    pos: pos.map(({ id, contract, color, techpack, model, quality, statedTotal, sizes, sizeNames, warnings, name, image, picture, checked, second, auto }) =>
      ({ id, contract, color, techpack, model, quality, statedTotal, sizes, sizeNames, warnings, name, picture, checked, second, auto, hasImage: Boolean(image) })),
  }));
  jobChanged();
}

// What the Dashboard shows about the marker sheets: one entry per fabric-color of each sheet, worked out with the
// same calculations as the sheets (see knowledge/saved-jobs.md). null until the sheets exist, or if it fails: a
// number for the Dashboard must never stop a job from being saved.
function markerSummary() {
  try {
    const n = (x) => { const f = parseFloat(String(x ?? '').replace(',', '.')); return Number.isFinite(f) ? f : 0; };
    const r2 = (x) => Math.round(x * 100) / 100;
    const list = sheetList();
    const fabrics = [];
    for (const sheet of list) inSheet(sheet, () => {
      const calc = markerCalc(), sizes = sheetSizes(), rows = markerLayout().rows;
      const typed = (r, c) => plan()[`mk|${r}|${c}`] || '';
      for (const fc of fabricColors()) {
        const f = { sheet: String(sheet.name), fabric: String(fc.name), bom: fc.qty || 0, order: 0, left: 0, over: 0,
          markers: 0, plies: 0, cut: 0, used: 0, usedCut: 0, eff: 0, effCut: 0 };
        for (const r of rows) {
          const plies = n(typed(r, `pl:${fc.d}`)), cut = plies * n(calc[`mk|${r}|pcs`]);
          if (!cut) continue;
          f.markers++; f.plies += plies; f.cut += cut;
          if (n(typed(r, 'length')) > 0) { f.used += n(calc[`mk|${r}|uf:${fc.d}`]); f.usedCut += cut; }
          const eff = n(typed(r, 'eff'));
          if (eff > 0 && eff <= 100) { f.eff += eff * cut; f.effCut += cut; }
        }
        for (const s of sizes) {
          const left = n(calc[`mk|bal:${fc.d}|s${s}`]);
          f.order += Number(fc.order[s]) || 0;
          if (left > 0) f.left += left; else f.over -= left;
        }
        f.used = r2(f.used); f.eff = f.effCut ? r2(f.eff / f.effCut) : 0;
        fabrics.push(f);
      }
    });
    return { fabrics, issues: coverage(list).map((line) => line.text.slice(0, 400)).slice(0, 20) };
  } catch { return null; }
}

// What jobstore.ts saves on the server, and what the jobs table shows about the job.
connectJobs(() => {
  const state = restored ? JSON.parse(sessionStorage.getItem(STATE_KEY) || 'null') : null;
  if (!state) return null;
  const st = stepStates();
  const list = (values) => [...new Set(values.map((v) => String(v || '').trim()).filter(Boolean))].sort().join(', ');
  const images = (items, prefix) => items.filter((x) => x.image).map((x) => [`${prefix}-${x.id}`, x.image] as [string, string]);
  return { state, empty: !pos.length,
    summary: { contracts: list(pos.map((p) => p.contract)), colors: list(pos.map((p) => p.color)), model: list(pos.map((p) => p.model)),
      pieces: pos.reduce((n, p) => n + rowTotal(p), 0),
      stage: !st[1].done ? 'Checking POs' : !st[2].done ? 'BOM' : !st[3].done ? 'Pattern details' : 'Marker sheets',
      metrics: st[1].done && st[2].done && st[3].done ? markerSummary() : null },
    images: [...images(pos, 'po'), ...images(boms, 'bom'), ...images(pats, 'pat')] };
});
window.askBox = askBox;
window.closeSheetTabs = () => {
  for (const tab of openTabs) tab.close();
  openTabs.clear();
};

async function restore() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STATE_KEY) || 'null');
    if (saved) {
      nextId = saved.nextId || nextId;
      approval = saved.approval || null;
      bomApproval = saved.bomApproval || null;
      patApproval = saved.patApproval || null;
      pos = await Promise.all(saved.pos.map(async (p) => {
        let image = '';
        if (p.hasImage) {
          try {
            const blob = await idb('readonly', (s) => s.get(p.id));
            if (blob) image = URL.createObjectURL(blob);
          } catch { /* the screenshot is gone; the numbers are still there */ }
        }
        return { ...p, image };
      }));
    }
    if (saved && Array.isArray(saved.boms)) {
      boms = await Promise.all(saved.boms.map(async (b) => {
        let image = '';
        try {
          const blob = b.hasImage && await idb('readonly', (s) => s.get(`bom:${b.id}`));
          if (blob) image = URL.createObjectURL(blob);
        } catch { /* the original is gone; the extracted table is still there */ }
        return { ...b, image };
      }));
    }
    if (saved && Array.isArray(saved.pats)) {
      patMerge = ['yes', 'no', 'con'].includes(saved.patMerge) ? saved.patMerge : '';
      cordMerge = saved.cordMerge === 'yes' || saved.cordMerge === 'no' ? saved.cordMerge : '';
      sheetValues = saved.sheetValues && typeof saved.sheetValues === 'object' ? saved.sheetValues : {};
      // A job from before the shared fabrics got their own sheet keeps its sheets when it already has work in them.
      if (sheetValues.shared === undefined) {
        const filled = (v) => Object.keys(v || {}).length > 0;
        const planned = Object.values(sheetValues.plans || {}).some((p: any) => Object.keys(p || {}).some((k) => !/^tla?\|/.test(k)))
          || filled(sheetValues.sheetedit) || filled(sheetValues.sheetsdone) || filled(sheetValues.newsheets) || filled(sheetValues.mansheets);
        sheetValues.shared = planned ? 'keep' : 'split';
      }
      pats = await Promise.all(saved.pats.map(async (t) => {
        let image = '';
        try {
          const blob = t.hasImage && await idb('readonly', (s) => s.get(`pat:${t.id}`));
          if (blob) image = URL.createObjectURL(blob);
        } catch { /* the original is gone; the extracted table is still there */ }
        return { ...t, image };
      }));
    }
    const keep = new Set([...pos.map((p) => p.id), ...boms.map((b) => `bom:${b.id}`), ...pats.map((t) => `pat:${t.id}`)]);
    const stale = (await idb('readonly', (s) => s.getAllKeys())).filter((key) => !keep.has(key));
    if (stale.length) await dropImages(stale);
  } catch { /* nothing usable was saved: start with an empty table */ }
  restored = true;
}

// ---- upload -------------------------------------------------------------
// Screenshots are read in parallel by a pool of workers (the server sets how many).
let workers = 8;
let running = 0;
const waiting = [];

// A Single PO job is the same four steps, with one PO.
const singleJob = () => sessionStorage.getItem('jobMode') === 'single';
const tellOnePo = () => tellBox('This is a Single PO job', 'It takes one PO. To use another PO, remove this one first. For several POs together, press Change PO type and choose Multiple POs.', 'amber');
function applyJobMode() {
  const one = singleJob();
  $('jobTitle').textContent = one ? 'Single PO job' : 'Multiple POs job';
  $('step1Sub').textContent = one ? 'Upload the PO screenshot, then press Check table and compare it with the screenshot.'
    : 'Upload one screenshot per PO, then press Check table and go through every PO against its screenshot.';
  $('dropTitle').textContent = one ? 'Drop the PO screenshot here' : 'Drop PO screenshots here';
  $('dropSub').textContent = `or click to choose, or paste with Ctrl+V · ${one ? 'one PO' : 'one or several POs in a picture'} · PNG or JPG`;
  $('file').multiple = !one;
}
window.addEventListener('jobmode', applyJobMode);
applyJobMode();
// Called by the Single PO and Multiple POs buttons: a new job every time. The job that was open leaves the page completely,
// with no question (user, 2026-12-16): POs, BOMs, pattern details, the answers, the sheets and everything typed in them.
// It was saved first (see shell.ts) and can be opened again from the jobs table.
// False: not ready yet, try again.
window.startNewJob = () => {
  if (!restored) return false;
  pos.forEach((p) => URL.revokeObjectURL(p.image));
  boms.forEach((b) => b.image && URL.revokeObjectURL(b.image));
  pats.forEach((t) => t.image && URL.revokeObjectURL(t.image));
  dropImages([...pos.map((p) => p.id), ...boms.map((b) => `bom:${b.id}`), ...pats.map((t) => `pat:${t.id}`)]);
  waiting.length = 0; bomWaiting.length = 0; patWaiting.length = 0;
  pos = []; jobs = []; boms = []; bomJobs = []; pats = []; patJobs = [];
  patMerge = ''; cordMerge = ''; sheetValues = {};
  approval = null; bomApproval = null; patApproval = null;
  approvalNote = ''; bomNote = ''; patNote = ''; editing = false; step = 1;
  for (const tab of openTabs) tab.close();
  openTabs.clear();
  if (compareOpen()) showCompare(false);
  render();
  return true;
};

function addFiles(files) {
  if (singleJob()) {
    const images = files.filter((f) => /^image\//.test(f.type));
    if (images.length && images.length + pos.length + jobs.filter((j) => j.status !== 'failed').length > 1) return void tellOnePo();
  }
  for (const file of files) {
    if (!/^image\//.test(file.type)) continue;
    const job = { id: nextId++, name: file.name || 'pasted screenshot', status: 'waiting', error: '' };
    jobs.push(job);
    if (singleJob()) waiting.push({ file, job });
    else queueCut(file, job);
  }
  pump();
  render();
}

// A picture that holds several POs is cut first, so that each PO gets its own screenshot and is read on its own.
async function queueCut(file, job) {
  const parts = await splitPicture(file);
  if (!jobs.includes(job)) return;   // the job was cleared in the meantime
  if (parts.length < 2) waiting.push({ file, job });
  else {
    jobs = jobs.filter((j) => j !== job);
    for (const part of parts) {
      const own = { id: nextId++, name: part.name, status: 'waiting', error: '' };
      jobs.push(own);
      waiting.push({ file: part, job: own });
    }
    tellBox(`${parts.length} POs found in your picture`, 'Each one gets its own screenshot and row. Check that none is missing.', 'info');
  }
  pump();
  render();
}

function pump() {
  while (running < workers && waiting.length) {
    const { file, job } = waiting.shift();
    running++;
    job.status = 'reading';
    readFile(file, job).finally(() => { running--; pump(); });
  }
}

async function readFile(file, job) {
  try {
    const response = await fetch('/api/read', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
    const reply = await response.json();
    if (!response.ok) throw new Error(reply.error);
    if (!jobs.includes(job)) return;   // the job was cleared while this was being read
    // One picture can hold several POs (copied together from Excel): each becomes its own row.
    const found = reply.orders || [reply];
    const many = found.length > 1;
    if (many && singleJob()) throw new Error(`This picture has ${found.length} POs. A Single PO job takes one: choose Multiple POs.`);
    const picture = many ? `pic${nextId++}` : undefined;
    found.forEach((po, i) => {
      Object.assign(po, { id: nextId++, image: URL.createObjectURL(file), name: many ? `${job.name} · PO ${i + 1}` : job.name, picture });
      pos.push(po);
      saveImage(po.id, file);
    });
    jobs = jobs.filter((j) => j !== job);
    if (many) tellBox(`${found.length} POs read from one picture`,
      `Check that none is missing: ${found.map((po) => po.contract || '?').join(', ')}. Then check the numbers against the picture.`, 'info');
  } catch (error) {
    job.status = 'failed';
    job.error = error.message;
  }
  render();
}

// ---- checks -------------------------------------------------------------
function problems(po) {
  // "Tech pack not found" is not a problem: it is not needed, and jobs read before this was decided still carry it.
  // Also the "not found" ones that were typed in since (or taken from the second reading), which would otherwise stay.
  const filled: Record<string, unknown> = { 'Contract number not found.': po.contract, 'Color ID not found.': po.color, 'Model ID not found.': po.model,
    'Quality ID not found.': po.quality, 'Total quantity not found, so sizes could not be checked.': po.statedTotal };
  const list = po.warnings.filter((w) => w !== 'Tech pack not found.' && !filled[w]);
  if (po.statedTotal !== null && rowTotal(po) !== po.statedTotal) {
    list.push(`Sizes add up to ${rowTotal(po)} but the PO says ${po.statedTotal}.`);
  }
  if (po.contract && pos.filter((p) => p.contract === po.contract).length > 1) list.push('This contract number was uploaded more than once.');
  return list;
}

// A warning of one PO as a card (issueItem): what is wrong, why it matters, the facts and what to do.
function poIssue(po, text) {
  const name = po ? (po.contract ? `PO ${po.contract}` : po.name || 'A PO') : '';
  const check = ['Check the POs', () => $('checkPos').click()];
  const who = po ? [['PO', name]] : [];
  let m;
  if ((m = text.match(/^(Contract number|Color ID|Model ID|Quality ID) not found\.$/)))
    return { text: `${name}: ${text}`, head: `${name}: ${m[1].replace(/^./, (c) => c.toLowerCase())} not found`, action: check,
      why: `It could not be read from the screenshot.${m[1] === 'Contract number' || m[1] === 'Color ID' ? ' The marker plan needs it.' : ''}`, facts: who,
      todo: 'Open Check the POs and click the red Gemini number if it has it, or press Edit table and type it from the screenshot.' };
  if (text.startsWith('Total quantity not found'))
    return { text: `${name}: ${text}`, head: `${name}: the PO total was not read`, why: 'The sizes cannot be checked against the total printed on the PO.', facts: who,
      todo: 'Compare the sizes with the screenshot yourself.', action: check };
  if ((m = text.match(/^Sizes add up to (\d+) but the PO says (\d+)/)))
    return { text: `${name}: ${text}`, head: `${name}: the sizes do not add up to the PO total`, why: 'A size was probably read wrongly or is missing.',
      facts: [...who, ['Sizes add up to', m[1]], ['The PO says', m[2]], ['Difference', String(Math.abs(Number(m[1]) - Number(m[2])))]],
      todo: 'Compare each size with the screenshot and fix the wrong one.', action: check };
  if (text.startsWith('Size table not found'))
    return { text: `${name}: ${text}`, head: `${name}: no sizes were read`, why: 'The size table of the screenshot could not be read.', facts: who,
      todo: 'Upload the screenshot again, or press Edit table and add the sizes by hand.' };
  if (text.startsWith('Could not read'))
    return { text: `${name}: ${text}`, head: `${name}: a size could not be read`, why: text.replace(/\s*\{.*$/, '').replace(/\.$/, '') + '.', facts: who,
      todo: 'Compare with the screenshot and type the number.', action: check };
  if (text.includes('uploaded more than once'))
    return { text: `${name}: ${text}`, head: `${name} was uploaded more than once`, why: 'The same PO would be counted twice.', facts: who,
      todo: 'Remove the extra copy from the table.' };
  if ((m = text.match(/^The second reading \(Gemini\) differs: (.*)\.$/)))
    return { text: `${name}: ${text}`, head: `${name}: Gemini reads it differently`, why: 'The two readings do not agree, so one of them is wrong.',
      facts: [...who, ...m[1].split(', ').map((d) => ['Gemini reads', d])],
      todo: 'Open Check the POs and click the red number if Gemini is right.', action: check };
  if ((m = text.match(/^The uploaded POs have different (.*) numbers/)))
    return { text, head: `The POs have different ${m[1]} numbers`, why: 'POs with different numbers may not belong in one table.',
      facts: [[m[1][0].toUpperCase() + m[1].slice(1), values(Object.keys(DETAILS).find((k) => DETAILS[k][1] === m[1]) || '').join(' / ')]],
      todo: 'Check that these POs belong together. Remove the one that does not.' };
  return { text: name ? `${name}: ${text}` : text };
}

// Where the Check PO screen's second reading differs, until a person has checked that PO.
function secondNote(po) {
  const found = isChecked(po) ? [] : differences(po, pos);
  return found.length ? [`The second reading (Gemini) differs: ${found.map((d) => d.text).join(', ')}.`] : [];
}
const allProblems = (po) => [...problems(po), ...secondNote(po)];

const DETAILS = { techpack: ['Tech pack', 'tech pack'], model: ['Model', 'model'], quality: ['Quality', 'quality'] };
const values = (key) => [...new Set(pos.map((p) => p[key]).filter(Boolean))];

// All uploaded POs go into one table.
function groups() {
  if (!pos.length) return [];
  const rows = [...pos].sort(byContract);
  const used = rows.flatMap((p) => Object.keys(p.sizes).map(Number));
  const sizes = inOrder([...new Set(used.length ? used : STANDARD_SIZES)]);   // no column for a size no PO has
  const caption = Object.keys(DETAILS).map((k) => `${DETAILS[k][0]} ${values(k).join(' / ') || '?'}`).join('  |  ');
  return [{ caption, sizes, rows }];
}

// ---- drawing ------------------------------------------------------------
// Updates numbers and warnings in place, so typing in a cell keeps its focus.
function refresh() {
  // Any change to the table withdraws the approval, so only what a person has seen is ever approved.
  if (approval && approval.sig !== signature()) {
    approval = null;
    approvalNote = 'The table changed, so check it again.';
  }
  const approved = isApproved();
  const busy = jobs.some((j) => j.status !== 'failed');
  $('approvalChip').replaceChildren(...(pos.length ? [el('span', {
    className: `badge ${approved ? 'ok' : 'pending'}`,
    textContent: approved ? `Checked ${approval.at}` : 'Not checked yet',
  })] : []));
  const looked = pos.filter(isChecked).length;
  $('checkPos').textContent = approved ? '✓ Checked · view' : `Check table${looked ? ` (${looked}/${pos.length})` : ''}`;
  $('checkPos').classList.toggle('primary', !approved);
  $('checkPos').disabled = busy || !pos.length;
  $('checkPos').title = pos.length ? '' : 'Upload and read a PO screenshot first';
  $('export').disabled = busy || !approved;
  $('export').title = approved ? '' : 'Check the table first';
  $('export').classList.toggle('primary', approved);
  $('footnote').textContent = approved
    ? 'Checked. Download the Excel file if you need it, then go on to step 2 (BOM). Any change means checking again.'
    : approvalNote || 'Press Check table and go through every PO against its screenshot. Next step and Download unlock when the table is checked.';
  // The approved table is kept for other pages.
  if (approved) {
    sessionStorage.setItem('poRows', JSON.stringify(pos.map(({ contract, color, sizes }) => ({ contract, color, sizes }))));
    sessionStorage.setItem('poApproval', JSON.stringify({ name: approval.name, at: approval.at }));
  } else {
    sessionStorage.removeItem('poRows');
    sessionStorage.removeItem('poApproval');
  }
  saveState();
  renderBom();
  renderPats();
  const issues = [];
  let flagged = 0;
  for (const po of pos) {
    const list = allProblems(po);
    if (list.length) flagged++;
    po.totalCell.textContent = rowTotal(po);
    po.totalCell.classList.toggle('bad', po.statedTotal !== null && rowTotal(po) !== po.statedTotal);
    po.totalCell.title = po.statedTotal !== null ? `The PO says ${po.statedTotal}` : '';
    po.tr.classList.toggle('problem', list.length > 0);
    po.tr.classList.toggle('checked', isChecked(po));
    po.tr.title = list.join('\n');
    for (const text of list) issues.push(poIssue(po, text));
  }
  if (grandCell) {
    for (const [s, cellEl] of Object.entries(footCells) as [string, any][]) {
      const sum = pos.reduce((n, p) => n + (Number(p.sizes[s]) || 0), 0);
      cellEl.textContent = sum || '';
    }
    grandCell.textContent = pos.reduce((n, p) => n + rowTotal(p), 0);
  }
  for (const key of Object.keys(DETAILS)) {
    if (values(key).length > 1) issues.push(poIssue(null, `The uploaded POs have different ${DETAILS[key][1]} numbers. Check that they belong in one table.`));
  }
  $('overall').replaceChildren(...(pos.length ? [flagged
    ? el('span', { className: 'badge check', textContent: `${flagged} to check` })
    : el('span', { className: 'badge ok', textContent: 'All OK' })] : []));
  $('issues').replaceChildren(...(issues.length
    ? [el('div', { className: 'covwarn' }, el('strong', { textContent: 'Needs your attention' }),
        el('p', { className: 'cvsum', textContent: `${issues.length === 1 ? '1 thing' : `${issues.length} things`} to check. Compare ${issues.length === 1 ? 'it' : 'them'} with the screenshot.` }),
        el('ul', { className: 'cvlist' }, ...issues.map((line) => issueItem(line, true))))]
    : []));

  const sizesUsed = new Set(pos.flatMap((p) => Object.keys(p.sizes)));
  const sizeNums = inOrder([...sizesUsed].map(Number).filter(Number.isFinite));
  const piecesAll = pos.reduce((s, p) => s + rowTotal(p), 0);
  $('stats').replaceChildren(...(pos.length ? [
    kpi('step1', 'blue', 'POs', pos.length, [...pos].sort(byContract).map((p) => p.contract).filter(Boolean).join(' · ').slice(0, 60)),
    kpi('pieces', 'green', 'Total pieces', piecesAll.toLocaleString(), `about ${Math.round(piecesAll / pos.length).toLocaleString()} per PO`),
    kpi('sizes', 'purple', 'Sizes used', sizesUsed.size, sizeNums.length ? `size ${sizeName(sizeNums[0])} to ${sizeName(sizeNums[sizeNums.length - 1])}` : ''),
    flagged ? kpi('alert', 'warn', 'Need checking', flagged, 'compare with the screenshots') : kpi('check', 'green', 'Checks', 'All passed', 'totals and sizes match'),
  ] : []));
  if (typeof renderChart === 'function') renderChart();
  renderSteps();
}

function input(value, label, onInput, className?) {
  const box = el('input', { value, inputMode: 'numeric', className, readOnly: !editing });
  box.setAttribute('aria-label', label);
  box.addEventListener('input', () => { onInput(box.value.trim()); refresh(); });
  return box;
}

function render() {
  // The PO screenshots as a strip of small pictures; click one to see it large.
  const shots = pos.filter((p) => p.image).sort(byContract);
  $('thumbs').replaceChildren(...onePerPicture(shots).map((po) => el('button', { type: 'button', className: 'thumb', title: `PO ${contractsOn(po, shots) || po.name}: click to enlarge`,
    onclick: () => { $('viewerBody').replaceChildren(el('img', { src: po.image, className: 'big', alt: `PO ${po.contract}` })); $('viewer').showModal(); } },
  el('img', { src: po.image, alt: '' }), el('span', { textContent: po.picture ? `${shots.filter((q) => q.picture === po.picture).length} POs` : po.contract || po.name }))));
  $('drop').classList.toggle('compact', pos.length > 0);
  $('jobs').replaceChildren(...jobs.map((job) => el('div', { className: `job ${job.status}` },
    job.status === 'reading' ? el('span', { className: 'spinner' }) : '',
    el('span', { textContent: job.status === 'failed' ? `${job.name}: ${job.error}`
      : job.status === 'reading' ? `Reading ${job.name}...` : `${job.name}: waiting` }),
    job.status === 'failed' ? el('button', { textContent: '×', title: 'Dismiss', onclick: () => { jobs = jobs.filter((j) => j !== job); render(); } }) : '')));

  const [group] = groups();
  $('results').hidden = !group;
  $('preview').disabled = jobs.some((j) => j.status !== 'failed');
  if (!group) return refresh();

  $('tags').replaceChildren(...Object.keys(DETAILS).map((k) =>
    el('span', { className: 'tag' }, `${DETAILS[k][0]} `, el('b', { textContent: values(k).join(' / ') || '?' }))));

  // While the table is edited, the standard sizes are there too, to type a missing one into.
  const sizes = editing ? inOrder([...new Set([...STANDARD_SIZES, ...group.sizes])]) : group.sizes;
  const head = el('tr', {}, el('th', { textContent: 'Contract' }), el('th', { textContent: 'Color' }),
    ...sizes.map((s) => el('th', { textContent: sizeName(s) })),
    el('th', { className: 'total', textContent: 'Total' }), ...(editing ? [el('th', { className: 'drop' })] : []));

  const body = group.rows.map((po) => {
    po.totalCell = el('td', { className: 'total' });
    po.tr = el('tr', {},
      el('td', { className: 'id' }, input(po.contract, 'Contract number', (v) => po.contract = v)),
      el('td', { className: 'id' }, input(po.color, 'Color ID', (v) => po.color = v)),
      ...sizes.map((s) => el('td', {}, input(po.sizes[s] ?? '', `Size ${sizeName(s)}`, (v) => {
        if (v === '') delete po.sizes[s];
        else po.sizes[s] = Number(v.replace(/\D/g, '')) || 0;
      }))),
      po.totalCell,
      ...(editing ? [el('td', { className: 'drop' }, el('button', {
        className: 'rowx', textContent: '×', title: `Remove ${po.contract || 'this row'}`,
        onclick: async () => {
          if (!(await askBox({ title: `Remove ${po.contract ? 'PO ' + po.contract : 'this row'}?`, text: 'It is taken out of the PO table.', icon: 'trash', tone: 'danger', ok: 'Remove' }))) return;
          pos = pos.filter((p) => p !== po);
          if (po.image && po.image.startsWith('blob:')) URL.revokeObjectURL(po.image);
          dropImages([po.id]);
          render();
        } }))] : []));
    return po.tr;
  });
  $('table').className = editing ? 'editing' : '';
  $('editbar').classList.toggle('on', editing);
  $('edit').textContent = editing ? 'Done editing' : 'Edit table';
  $('edit').classList.toggle('active', editing);
  // Last row: pieces per size and the grand total. refresh() keeps these numbers current.
  footCells = {};
  grandCell = el('td', { className: 'total' });
  const foot = el('tr', {}, el('td', { colSpan: 2, textContent: 'Total' }),
    ...sizes.map((s) => (footCells[s] = el('td'))), grandCell, ...(editing ? [el('td', { className: 'drop' })] : []));
  $('table').replaceChildren(el('thead', {}, head), el('tbody', {}, ...body), el('tfoot', {}, foot));
  refresh();
}

// ---- actions ------------------------------------------------------------
const sheetData = () => JSON.stringify({
  approval: isApproved() ? { name: approval.name, at: approval.at } : null,
  groups: groups().map((g) => ({
    caption: g.caption, sizes: g.sizes,
    rows: g.rows.map(({ contract, color, sizes }) => ({ contract, color, sizes })),
  })),
});
const post = (url) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: sheetData() });

async function downloadExcel() {
  if (!isApproved()) return tellBox('Check the table first', 'Press Check table and go through the POs, then export.', 'amber');
  const response = await post('/api/export');
  if (!response.ok) return tellBox('Export failed', 'The Excel file could not be made. Try again.', 'amber');
  const link = el('a', { href: URL.createObjectURL(await response.blob()), download: 'po-summary.xlsx' });
  link.click();
  URL.revokeObjectURL(link.href);
}
$('export').onclick = downloadExcel;
$('dlgDownload').onclick = downloadExcel;
$('dlgClose').onclick = () => $('excelDlg').close();

// ---- human approval -----------------------------------------------------
const stamp = () => {
  const d = new Date(), p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

// The table is approved by going through every PO on the Check screen (pocheck.ts); there is no button for it.
function approveTable() {
  if (!pos.length || pos.some((p) => !p.contract || !p.color || rowTotal(p) === 0)) return;
  approval = { name: '', at: stamp(), sig: signature() };
  approvalNote = '';
  refresh();
}

// Shows the spreadsheet exactly as the server would write it, so nothing needs to be downloaded to check it.
const columnName = (i) => { let n = ''; for (i++; i > 0; i = Math.floor((i - 1) / 26)) n = String.fromCharCode(65 + ((i - 1) % 26)) + n; return n; };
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

$('edit').onclick = () => { editing = !editing; render(); };
$('checkPos').onclick = () => openPoCheck({ list: () => pos, problems, changed: refresh, closed: render,
  approve: approveTable, approved: isApproved, next: () => goStep(2), auto: () => checks?.poCheck === 'auto',
  about: () => Object.keys(DETAILS).map((k) => `${DETAILS[k][0]} ${values(k).join(' / ') || '?'}`).join('  ·  ') });
$('addRow').onclick = () => {
  if (singleJob() && pos.length) return void tellOnePo();
  pos.push({ id: nextId++, contract: '', color: '', techpack: '', model: '', quality: '', statedTotal: null,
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
  pos.forEach((p) => URL.revokeObjectURL(p.image));
  boms.forEach((b) => b.image && URL.revokeObjectURL(b.image));
  pats.forEach((t) => t.image && URL.revokeObjectURL(t.image));
  dropImages([...pos.map((p) => p.id), ...boms.map((b) => `bom:${b.id}`), ...pats.map((t) => `pat:${t.id}`)]);
  boms = []; bomJobs = []; pats = []; patJobs = []; patMerge = ''; cordMerge = '';
  bomApproval = null; patApproval = null; bomNote = ''; patNote = '';
  pos = []; jobs = [];
  render();
};

// One place to look at every uploaded screenshot; click one to enlarge it.
$('viewAll').onclick = () => {
  const sorted = pos.filter((p) => p.image).sort(byContract);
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
  if (step === 1) addFiles(files);
  else if (step === 2) addBoms(files);
  else if (step === 3) addPats(files);
});

// A reply that is not JSON usually means the server is an older version without this feature.
async function readReply(response) {
  try {
    return await response.json();
  } catch {
    throw new Error(response.status === 404
      ? 'The server does not know this feature yet. Restart it (Ctrl+C, then run app.py again) and try again.'
      : `The server sent an unexpected reply (${response.status}).`);
  }
}

// ---- bill of materials (BOM) --------------------------------------------
// Opens once the PO table is approved. Read by the AI reader only, a few at a time.
const BOM_PARALLEL = 8;
let bomRunning = 0;
const bomWaiting = [];

function addBoms(files) {
  for (const file of files) {
    if (!/^image\//.test(file.type)) continue;
    const job = { id: nextId++, name: file.name || 'pasted screenshot', status: 'waiting', error: '' };
    bomJobs.push(job);
    queueBom(file, job);
  }
  renderBom(true);
}

// A picture that holds several BOM tables is cut first, so that each BOM is read on its own.
async function queueBom(file, job) {
  const parts = await splitTables(file);
  if (!bomJobs.includes(job)) return;   // the job was cleared in the meantime
  if (parts.length < 2) bomWaiting.push({ file, job });
  else {
    bomJobs = bomJobs.filter((j) => j !== job);
    for (const part of parts) {
      const own = { id: nextId++, name: part.name, status: 'waiting', error: '' };
      bomJobs.push(own);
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
    if (!bomJobs.includes(job)) return;   // the job was cleared while this was being read
    const bom = { id: job.id, name: job.name, colors: data.colors, sections: data.sections, image: URL.createObjectURL(file) };
    boms.push(bom);
    saveImage(`bom:${bom.id}`, file);
    bomJobs = bomJobs.filter((j) => j !== job);
  } catch (error) {
    job.status = 'failed';
    job.error = error.message;
  }
  renderBom(true);
}

let bomKey = '';

// The ▸ / ▾ button at the start of a BOM or pattern card: show or hide its screenshot and table.
const foldButton = (open, name, toggle) => el('button', { type: 'button', className: 'foldbtn', textContent: open ? '▾' : '▸',
  title: open ? 'Hide the details' : 'Show the details', 'aria-expanded': String(open), 'aria-label': `${open ? 'Hide' : 'Show'} ${name}`, onclick: toggle });

// The original screenshot, shown above a table while it is being edited, to compare with.
const editShot = (item, alt) => (item.image ? [el('div', { className: 'editshot' }, el('img', { src: item.image, alt, title: 'Click to enlarge', onclick: () => {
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
      boms = boms.filter((b) => b !== bom);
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

function renderBom(force = false) {
  const show = isApproved();
  $('bomSection').hidden = !show;
  // Other pages (nesting.html) need to know that the BOMs cover every PO color.
  if (show && boms.length && !bomMissing().length) sessionStorage.setItem('bomReady', 'yes');
  else sessionStorage.removeItem('bomReady');
  if (!show) { bomKey = 'hidden'; return saveState(); }   // never a real key ('' is "no BOMs"): the list is drawn again when it opens
  const key = String(boms.map((b) => b.id));
  if (force || key !== bomKey) {
    bomKey = key;
    $('bomList').replaceChildren(...boms.map(bomCard));
    $('bomJobs').replaceChildren(...bomJobs.map((job) => el('div', { className: `job ${job.status}` },
      job.status === 'reading' ? el('span', { className: 'spinner' }) : '',
      el('span', { textContent: job.status === 'failed' ? `${job.name}: ${job.error}`
        : job.status === 'reading' ? `Reading ${job.name}...` : `${job.name}: waiting` }),
      job.status === 'failed' ? el('button', { textContent: '×', title: 'Dismiss', onclick: () => { bomJobs = bomJobs.filter((j) => j !== job); renderBom(true); } }) : '')));
  }
  const missing = show && boms.length ? [...new Set(bomMissing().map((p) => p.color || '(no color)'))] : [];
  $('bomMissing').hidden = !missing.length;
  $('bomMissing').textContent = missing.length
    ? `No uploaded BOM shows the shell fabric for PO color ${missing.join(', ')}. Upload that BOM, or check the color in step 1.` : '';
  renderPatSummary();
  saveState();
  renderSteps();
}

// ---- fabric-colors, read from the BOM ----
// The fabric-color of a PO is the Dev No of a BOM row plus the color printed in that row under the PO's color,
// for example row R1648, PO color 8933 -> 1648-8904 (see knowledge/fabric-sheets.md).
const digitsOf = (v) => String(v ?? '').replace(/\D/g, '');
const devOf = (row) => digitsOf(String(row?.devNo || '').split('\n')[0]);
// The main fabric row: "Shell 1", or else "Main fabric" / "Shell" without a number. null when the BOM says neither.
const mainRow = (rows) => rows.find((r) => /shell\s*1/i.test(r.placement || ''))
  || rows.find((r) => /main\s*fabric|\bshell\b(?![\s_-]*\d)/i.test(r.placement || '')) || null;
const shellRow = (rows) => mainRow(rows) || rows[0];
// The row of a fabric by its Dev No. A number used twice (1811) is the other row, not the main one.
// The BOM is right (knowledge/fabric-sheets.md): when this row is NOT USED for the PO color, the row of another article
// with the same placement, which the pattern details do not have, is the fabric (1845 for 1800).
const placeKey = (row) => String(row?.placement || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const usedAt = (row, col) => Boolean(digitsOf(row?.cells?.[col]?.code));
const replacementRow = (rows, col, own, devs) => {
  const key = placeKey(own);
  return key ? rows.find((r) => r !== own && !devs.has(devOf(r)) && usedAt(r, col) && placeKey(r) === key) : undefined;
};
const devRow = (dev) => (rows, col?) => {
  const main = mainRow(rows), same = rows.filter((r) => devOf(r) === dev);
  const own = same.find((r) => r !== main) || same[0];
  if (col === undefined || !own || usedAt(own, col)) return own;
  return replacementRow(rows, col, own, new Set(patternRows().map((f) => f.dev))) || own;
};

// Fabrics the user changed on step 4: 'slot|PO color' -> '1812-5300'. The slot is the fabric of the pattern details.
const slotOf = (row) => (row.kind === 'shell' ? 'shell' : row.kind === 'lining' ? `int:${row.dev}:${row.code}` : `con:${row.dev}`);
const oldSlotOf = (slot) => (slot?.startsWith('int:') && patternRows().find((f) => f.was && slotOf(f) === slot)?.was) || '';
const fabricFix = (slot, color) => {
  if (!slot) return '';
  const fixes = sheetValues.fabfix || {}, old = oldSlotOf(slot);
  return fixes[`${slot}|${digitsOf(color)}`] || (old && fixes[`${old}|${digitsOf(color)}`]) || '';
};

// The BOM column of a PO color (the number may be printed with its name), or null when no BOM has it.
function bomColumn(color) {
  const want = digitsOf(color);
  if (!want) return null;
  for (const bom of boms) {
    const col = bom.colors.findIndex((c) => digitsOf(c.code) === want || String(c.name || '').includes(want));
    if (col >= 0) return { col, rows: bom.sections.flatMap((s) => s.rows) };
  }
  return null;
}

// The fabric of a PO color: as the user set it for this slot, or else read from the BOM row `pick` chooses.
function readFabric(color, pick, slot = '') {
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
const mergedGroups = () => fabricGroups(pos, shellRow, 'shell').groups;
const shellGroups = (list) => fabricGroups(list, shellRow, 'shell').groups;
const bomMissing = () => fabricGroups(pos, shellRow, 'shell').missing;

// A read-only copy of the approved PO table, with its Total row.
function poTableCopy() {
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
function shellTable() {
  const fcs = fabricColors();
  const cell = (text, cls = '') => el('td', { className: cls, textContent: text });
  const shells = fcs.filter((fc) => fc.type === 'SH').length;   // they come first
  const arrows = sharedMarkers() || (sheetCtx.kind === 'mixed' && shells > 0);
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
const FC_COLORS = ['#dcebf3', '#e6dcc8', '#fbd8bd', '#c9d6ea', '#e3d7ef', '#d6ebcf', '#f3e0e6', '#e0e0e0'];

// The order of the shell fabric-colors, as the user set it with the arrows. It is used by
// the shell fabrics table and every part of the marker plan. New fabric-colors go last, by number.
function fabricOrder(merged) {
  const saved = String(plan().fcorder || '').split(',').filter(Boolean);
  const rank = (d) => (saved.includes(d) ? saved.indexOf(d) : saved.length);
  return [...merged.keys()].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

// Moves a fabric-color one place up (-1) or down (+1).
window.moveFabric = (digits, step) => {
  const order = fabricOrder(sheetCtx ? shellGroups(sheetPos()) : mergedGroups());
  const i = order.indexOf(String(digits)), j = i + Number(step);
  if (i < 0 || j < 0 || j >= order.length) return;
  [order[i], order[j]] = [order[j], order[i]];
  plan().fcorder = order.join(',');
  saveState();
};

// The layout of the marker plan: its marker rows (ids, in order), the columns the user added, and
// the hidden rows and columns. Values are keyed by row id ('mk|7|s50'), so they stay with their row.
function markerLayout() {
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

// The BOM quantity in meters: '0.55 m' -> 0.55, '55 cm' -> 0.55; 0 when there is none.
function qtyMeters(text) {
  const m = String(text || '').replace(',', '.').match(/(\d+(?:\.\d+)?)\s*(cm|mm|m)?/i);
  if (!m) return 0;
  const unit = (m[2] || 'm').toLowerCase();
  return Number(m[1]) / (unit === 'cm' ? 100 : unit === 'mm' ? 1000 : 1);
}

// The table-length rule: PCS x Qty (BOM) must not be longer than the table. A marker row is checked with
// the largest Qty of the fabric-colors it has plies for (all fabric-colors when no plies are typed yet).
function tableCheck(pcs, plied, fcs) {
  const fabrics = (plied.length ? plied : fcs).filter((fc) => fc.qty > 0 && tableLen(fc.d));
  if (!pcs || !fabrics.length) return null;
  // Each fabric has its own table length: the one with the least room decides.
  const room = (fc) => tableLen(fc.d) - pcs * fc.qty;
  const tight = fabrics.reduce((a, b) => (room(b) < room(a) ? b : a));
  const table = tableLen(tight.d), length = pcs * tight.qty;
  return { table, qty: tight.qty, fabric: tight.name, length, ok: length <= table + 1e-9 };
}

// The fabric-colors (columns) of the sheet being worked on: { d (key), name, type, qty (m), order, contracts, colors }.
function fabricColors() {
  if (sheetCtx && sheetCtx.kind === 'mixed') return mixedFabrics(sheetCtx);
  if (sheetCtx && sheetCtx.kind !== 'shell') return sheetFabrics(sheetCtx);
  const merged = sheetCtx ? shellGroups(sheetCtx.pos) : mergedGroups();
  return fabricOrder(merged).map((d) => fabricEntry(d, merged.get(d), 'SH'));
}
// A sheet shows only the sizes it cuts: those its fabric-colors have an order for, and any a marker row has a ratio in.
function sheetSizes() {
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
    for (const [key, g] of [...fabricGroups(sheet.pos || pos, devRow(row.dev), slotOf(row), suffix).groups].sort((a, b) => a[0].localeCompare(b[0]))) {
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
function sheetMissing() {
  const main = { name: 'Main fabric', pick: shellRow, slot: 'shell' };
  const rows = !sheetCtx || sheetCtx.kind === 'shell' ? [main]
    : [...(sheetCtx.rows.some((r) => r.kind === 'shell') ? [main] : []), ...sheetCtx.rows.filter((r) => r.kind !== 'shell' && !r.fromBom)];
  return rows.flatMap((row) => {
    const colors = [...new Set(fabricGroups(sheetPos(), row.pick || devRow(row.dev), row.slot || slotOf(row)).missing.map((p) => p.color || '(no color)'))];
    return colors.length ? [`${row.name}: no BOM row gives its color for PO color ${colors.join(', ')}.`] : [];
  });
}

// ---- which sheet is being worked on ----
// null: the SHELL sheet of the whole order. A CON or INTER sheet keeps its own marker plan in sheetValues.plans.
// A SHELL sheet whose colors the user changed, or one the user added, works like them (it has its own POs, sheet.pos),
// except that its markers are shared by its fabric-colors, like the SHELL sheet. The first SHELL sheet keeps
// its plan where it always was, in sheetValues itself.
let sheetCtx = null;
function inSheet(sheet, fn) {
  const before = sheetCtx;
  sheetCtx = sheet && !(sheet.kind === 'shell' && !sheet.pos) ? sheet : null;
  try { return fn(); } finally { sheetCtx = before; }
}
// SHELL markers are shared by the sheet's fabric-colors; on a CON or INTER sheet every fabric has its own markers.
// (a contrast sheet of one fabric whose colors share markers, `share`, works like SHELL)
const sharedMarkers = () => !sheetCtx || sheetCtx.kind === 'shell' || Boolean(sheetCtx.share);
const plan = () => {
  if (!sheetCtx || sheetCtx.id === 'shell') return sheetValues;
  if (!sheetValues.plans) sheetValues.plans = {};
  if (!sheetValues.plans[sheetCtx.id]) sheetValues.plans[sheetCtx.id] = {};
  return sheetValues.plans[sheetCtx.id];
};
const sheetPos = () => (sheetCtx && sheetCtx.pos) || pos;

// The style, as the pattern details give it (BULK STY), or else the model of the POs.
function styleNo() {
  for (const t of pats) {
    const i = t.headers.findIndex((h) => /bulk/i.test(h));
    const found = i < 0 ? '' : fabricRows(t).map((row) => String(row[i] ?? '').trim()).find(Boolean);
    if (found) return found;
  }
  return values('model').join('+');
}

// A name for each marker that has sizes or plies, made from the pattern details (the team has no format of its own):
// style - fabric article - fabric - color - M number. SHELL markers have no color, as the shell colors share them.
// Returns { row id: name }. See knowledge/marker-making-process.md.
function markerNames(fcs) {
  const v = (r, c) => Number(plan()[`mk|${r}|${c}`]) || 0;
  const sizes = sheetSizes();
  const clean = (s) => String(s ?? '').replace(/[^\w+]/g, '').toUpperCase();
  const style = clean(styleNo());
  const shell = [...new Set(fabricKinds().shell.map((f) => f.dev).filter(Boolean))].join('+');
  // A SHELL sheet the user added has its own name, so that two sheets do not give the same marker names.
  const shellName = sheetCtx && sheetCtx.kind === 'shell' && sheetCtx.id !== 'shell' ? clean(sheetCtx.name) : 'SHELL';
  const count: Record<string, number> = {}, names: Record<string, string> = {};
  for (const r of markerLayout().rows) {
    const plied = fcs.filter((fc) => v(r, `pl:${fc.d}`) > 0);
    if (!plied.length && !sizes.some((s) => v(r, `s${s}`))) continue;
    const fc: any = plied[0] || (fcs.length === 1 ? fcs[0] : null);
    if (!sharedMarkers() && !fc) continue;   // which fabric it is for is not known yet
    const own: any = sheetCtx?.share ? fcs[0] : null;   // a sheet of one contrast fabric: named by the fabric, no color
    const parts = own ? [style, own.dev, `${own.type === 'COD' ? 'COR' : own.type}${clean(own.pat)}`]
      : sharedMarkers() || fc.type === 'SH' ? [style, shell, shellName]
      : [style, fc.dev, `${fc.type === 'COD' ? 'COR' : fc.type}${clean(fc.pat)}`, clean(fc.d.split('_')[1])];
    const start = parts.filter(Boolean).join('-');
    count[start] = (count[start] || 0) + 1;
    names[r] = `${start}-M${String(count[start]).padStart(2, '0')}`;
  }
  return names;
}

// The calculations of the SHELL-INT sheet. For each marker row:
// Marker and layer lengths are plain numbers as typed, with no unit (the user's rule).
//   LAYER LENGTH = MARKER LENGTH + 1 (unless typed)                PCS = sum of the size ratios
//   CUT QTY = PCS x TOTL PLIS   MAKER FABRIC = TOTL PLIS x MARKER LENGTH / 100
//   USED FABRIC = TOTL PLIS x LAYER LENGTH / 100 (as in the SHELL sheet)
// Totals row: sum of CUT QTY, MAKER FABRIC and USED FABRIC per fabric-color.
// Balance rows: order quantity per size minus (TOTL PLIS x ratio) of all marker rows.
// Shell fabrics: maker and used fabric totals, and both divided by the cut quantity.
const LAYER_EXTRA = 1;   // layer length = marker length + 1, in the same unit as typed
function markerCalc() {
  const sizes = sheetSizes();
  const fcs = fabricColors();
  const v = (r, c) => plan()[`mk|${r}|${c}`] || '';
  const n = (x) => { const f = parseFloat(String(x).replace(',', '.')); return Number.isFinite(f) ? f : 0; };
  const fmt = (x, dp = 2) => String(Math.round(x * 10 ** dp) / 10 ** dp);
  const out = {};
  const tot = {}, planned = {};
  for (const fc of fcs) { tot[fc.d] = { cq: 0, mf: 0, uf: 0 }; planned[fc.d] = {}; }
  const tooLong = [];
  const names = markerNames(fcs);
  for (const [r, name] of Object.entries(names)) out[`mk|${r}|name`] = name;   // shown until a name is typed
  for (const r of markerLayout().rows) {
    const len = n(v(r, 'length'));
    const layer = v(r, 'layer') !== '' ? n(v(r, 'layer')) : (v(r, 'length') !== '' ? len + LAYER_EXTRA : 0);
    if (v(r, 'length') !== '') out[`mk|${r}|layer`] = fmt(len + LAYER_EXTRA, 3);
    const pcs = sizes.reduce((a, s) => a + n(v(r, `s${s}`)), 0);
    const used = pcs || fcs.some((fc) => v(r, `pl:${fc.d}`) !== '');
    if (pcs) out[`mk|${r}|pcs`] = fmt(pcs);
    const check = tableCheck(pcs, fcs.filter((fc) => v(r, `pl:${fc.d}`) !== ''), fcs);
    if (check && !check.ok) {
      const at = markerLayout().rows.indexOf(r) + 1;
      out[`lim|${r}`] = `${fmt(pcs)} pcs × ${check.qty} m = ${fmt(check.length)} m, longer than the ${check.table} m table`;
      const named = v(r, 'name') || names[r];
      tooLong.push(`row ${at}${named ? ` (${named})` : ''}: ${fmt(pcs)} × ${check.qty} m = ${fmt(check.length)} m, table ${check.table} m`);
    }
    for (const fc of fcs) {
      const plies = n(v(r, `pl:${fc.d}`));
      const cq = pcs * plies, mf = plies * len / 100, uf = plies * layer / 100;
      tot[fc.d].cq += cq; tot[fc.d].mf += mf; tot[fc.d].uf += uf;
      for (const s of sizes) planned[fc.d][s] = (planned[fc.d][s] || 0) + plies * n(v(r, `s${s}`));
      if (used) Object.assign(out, { [`mk|${r}|cq:${fc.d}`]: fmt(cq), [`mk|${r}|mf:${fc.d}`]: fmt(mf), [`mk|${r}|uf:${fc.d}`]: fmt(uf) });
    }
  }
  // A separator where the next color's markers start, only when every marker is for one fabric-color:
  // a marker shared by two colors belongs to neither group.
  const colorsOf = new Map<any, any>(markerLayout().rows.map((r) => [r, fcs.filter((fc) => n(v(r, `pl:${fc.d}`)) > 0).map((fc) => fc.d)]));
  if ([...colorsOf.values()].every((c) => c.length < 2)) {
    const hidden = new Set(markerLayout().hideRows);
    let last = '';
    for (const [r, [color]] of colorsOf) {
      if (!color || hidden.has(String(r))) continue;
      if (last && color !== last) out[`sep|${r}`] = '1';
      last = color;
    }
  }
  for (const fc of fcs) {
    const t = tot[fc.d];
    Object.assign(out, { [`mk|tot|cq:${fc.d}`]: fmt(t.cq), [`mk|tot|mf:${fc.d}`]: fmt(t.mf), [`mk|tot|uf:${fc.d}`]: fmt(t.uf) });
    let left = 0;
    for (const s of sizes) {
      const b = (Number(fc.order[s]) || 0) - (planned[fc.d][s] || 0);
      left += b; out[`mk|bal:${fc.d}|s${s}`] = fmt(b);
    }
    out[`mk|bal:${fc.d}|pcs`] = fmt(left);
    Object.assign(out, { [`sh|mf:${fc.d}`]: fmt(t.mf), [`sh|uf:${fc.d}`]: fmt(t.uf),
      [`sh|mpc:${fc.d}`]: t.cq ? (t.mf / t.cq).toFixed(2) : '', [`sh|upc:${fc.d}`]: t.cq ? (t.uf / t.cq).toFixed(2) : '' });
  }
  // The line above the marker plan: the most PCS a marker can have, or which rows are too long.
  const typedAll = fcs.every((fc) => tableLen(fc.d)), withQty = fcs.filter((fc) => fc.qty > 0);
  const mostPcs = (fc) => Math.floor((tableLen(fc.d) + 1e-9) / fc.qty);
  if (tooLong.length) out['mk|limits'] = `⚠ Too long for the table (PCS × Qty must not be more than the table length): ${tooLong.join(' · ')}`;
  else if (!typedAll) out['mk|limits'] = 'Type the table length of each fabric in the table above, to check the markers and use Auto plan.';
  else if (!withQty.length) out['mk|limits'] = 'No Qty in the BOM, so the table length cannot be checked.';
  else if (!sharedMarkers()) out['mk|limits'] = `✓ Most PCS per marker: ${withQty.map((fc) => `${fc.name} ${mostPcs(fc)} (table ${tableLen(fc.d)} m)`).join(' · ')}`;
  else out['mk|limits'] = `✓ At most ${Math.min(...withQty.map(mostPcs))} PCS per marker`;
  return out;
}

// Whether any marker row has a typed ratio or plies (the auto plan would replace them).
window.planHasValues = () => markerLayout().rows.some((r) => Object.keys(plan())
  .some((k) => k.startsWith(`mk|${r}|`) && (/\|s\d+$/.test(k) || /\|pl:/.test(k))));

// Manual: empties the ratios and TOTL PLIS of every marker row, so the marker maker types the plan by hand.
// Names, lengths, colors and the rows themselves stay. Returns how many values were cleared.
// The way the plan is made: 'auto' (Auto plan) or 'manual' (typed by hand, the default).
window.planMode = () => (plan().mkmode === 'auto' ? 'auto' : 'manual');

// Whether the marker plan holds anything at all: typed values, fill colors, or rows and columns changed.
window.planHasAnything = () => Boolean(plan().mklayout) || Object.keys(plan()).some((k) => /^(clr\|)?mk\|/.test(k));
window.planShared = () => sharedMarkers() || (sheetCtx.kind === 'mixed' && sheetCtx.rows.some((r) => r.kind === 'shell'));

// Switching between Auto plan and Manual starts the marker plan again from nothing: every typed value
// (names, widths, lengths, ratios, TOTL PLIS…), every fill color, and the added, deleted or hidden rows and columns.
function resetPlan() {
  for (const k of Object.keys(plan())) if (/^(clr\|)?mk\|/.test(k)) delete plan()[k];
  delete plan().mklayout;
}
window.switchToManual = () => {
  resetPlan();
  plan().mkmode = 'manual';
  saveState();
};

// The ways Auto plan can work (see marker_planner.py). 'compare' is the default. 'marker' is switched off for now:
// it is not offered in the dialog, and a sheet that used it before starts on 'compare'.
const PLAN_METHODS = { order: 'your colour order', compare: 'all colour orders compared', marker: 'colour chosen at each marker' };
window.planMethod = () => (plan().mkmethod === 'order' ? 'order' : 'compare');

// Creates the marker plan automatically (marker_planner.py on the server): the fewest markers that cut
// every size of every fabric-color to exactly 0, with PCS x Qty within the table length.
// Replaces the ratios and plies of the marker rows; names, lengths and colors are kept. Returns a message.
window.autoPlan = async (reset = false, method = planMethod()) => {
  const sheet = sheetCtx;   // kept: after waiting for the server, the same sheet is filled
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
    if (!qty) return { msg: sheetCtx?.share ? 'The BOM row of this fabric has no Qty, so the most PCS per marker is not known.' : 'The BOM shell row has no Qty, so the most PCS per marker is not known.' };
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

// Lays out the markers the server found, as the steps a marker maker would take.
function fillPlan(reply, { reset, method, sizes, fcs, maxPcs }) {
  if (reset) resetPlan();   // coming from Manual: start the marker plan again from nothing
  const l = markerLayout();
  for (const k of Object.keys(plan())) {
    const m = k.match(/^mk\|(\d+)\|(s\d+|pl:.+)$/);
    if (m) delete plan()[k];
  }
  while (l.rows.length < reply.markers.length) l.rows.push(l.next++);
  // The cutting department wants most of the pieces first (knowledge/marker-plan.md): the biggest cut quantity on top.
  // Shell markers are ordered together; every other fabric keeps its own together, as one fabric is cut at a time.
  const group = (mk) => (sharedMarkers() || fcs[mk.focus].type === 'SH' ? -1 : mk.focus);
  const sum = (list) => list.reduce((a, b) => a + b, 0);
  reply.markers.sort((a, b) => group(a) - group(b) || sum(b.ratio) * sum(b.plies) - sum(a.ratio) * sum(a.plies));
  // The values are not written here: the sheet tab fills them in one marker at a time, so the user sees it.
  // The order a marker maker works in: the TOTL PLIS of the fabric-color in focus first, then the ratio
  // breakdown that fits those plies, then the same marker for the other fabric-colors.
  const fill = reply.markers.map((mk, i) => {
    const r = l.rows[i], head = `Marker ${i + 1} of ${reply.markers.length}`;
    const f = mk.focus;   // the fabric-color this marker was built from
    const focus = fcs[f];
    const used = sizes.filter((s, j) => mk.ratio[j]);
    return [
      { key: `mk|${r}|pl:${focus.d}`, value: String(mk.plies[f]), note: `${head}: ${mk.plies[f]} TOTL PLIS for ${focus.name}` },
      ...used.map((s) => ({ key: `mk|${r}|s${s}`, value: String(mk.ratio[sizes.indexOf(s)]),
        note: mk.split ? `${head}: ${mk.plies[f]} plies could cut more than fits on the table, so these sizes go in this marker and the rest in another`
          : `${head}: ratio breakdown for ${mk.plies[f]} plies` })),
      ...fcs.map((fc, j) => ({ fc, j })).filter(({ j }) => j !== f && mk.plies[j] > 0)
        .map(({ fc, j }) => ({ key: `mk|${r}|pl:${fc.d}`, value: String(mk.plies[j]), note: `${head}: same marker for ${fc.name}, ${mk.plies[j]} plies` })),
    ];
  });
  plan().mklayout = JSON.stringify({ ...JSON.parse(plan().mklayout || '{}'), rows: l.rows, next: l.next });
  plan().mkmode = 'auto';   // which way the plan was made: shown on the Auto plan / Manual switch
  if (sharedMarkers() || fcs.some((fc) => fc.type === 'SH')) plan().mkmethod = method;   // chosen again next time
  saveState();
  const n = reply.markers.length;
  let msg;
  if (!reply.finished) msg = `Plan made with ${n} markers, but some pieces could not be planned: see the left-to-cut rows.`;
  else if (!sharedMarkers()) msg = `Auto plan: ${n} marker${n === 1 ? '' : 's'} (${fcs.some((fc) => fc.type === 'SH') ? 'the shell colors share markers, each other fabric has its own' : 'each fabric has its own'}), ${reply.lays} lays. Every left-to-cut value is 0.`;
  else msg = `Auto plan (${PLAN_METHODS[method]}): ${n} marker${n === 1 ? '' : 's'}, ${reply.lays} lays, at most ${maxPcs} PCS each. Every left-to-cut value is 0.`
    + (method === 'compare' && reply.orders_tried < reply.orders_total ? ` (${reply.orders_tried} of ${reply.orders_total} colour orders tried.)` : '')
    + ' The markers that cut the most pieces are at the top.'
    + (reply.searched_all ? ' No plan with fewer markers was found.' : ' Best plan found in the time limit.');
  return { msg, steps: fill };
};

// The formula of one cell, written out with its numbers, for the formula bar of a sheet tab.
// Returns { name, text, refs }: refs are the keys of the cells it is calculated from.
window.cellFormula = (key, view) => withView(view, () => cellFormulaNow(key));
function cellFormulaNow(key) {
  const sizes = sheetSizes();
  const fcs = fabricColors();
  const calc = markerCalc();
  const typed = (r, c) => plan()[`mk|${r}|${c}`] || '';
  const num = (x) => x === '' || x == null ? '0' : String(x);
  const fcName = (d) => (fcs.find((f) => f.d === d) || { name: d }).name;
  const usedRows = markerLayout().rows;
  const nameOf = (r) => typed(r, 'name') || calc[`mk|${r}|name`] || '';
  const row = (r) => `marker row ${usedRows.indexOf(Number(r)) + 1}${nameOf(r) ? ` (${nameOf(r)})` : ''}`;
  const sum = (parts) => (parts.length ? parts.join(' + ') : '0');
  const cols = { name: 'MARKER NAME', width: 'MARKER WIDTH', length: 'MARKER LENGTH', eff: 'MARKER EFF' };
  let m;

  if ((m = key.match(/^sh\|(mf|uf|mpc|upc):(\w+)$/))) {
    const [, k, d] = m, f = fcName(d);
    const name = { mf: 'Maker fabric', uf: 'Used fabric', mpc: 'Maker / pc', upc: 'Used / pc' }[k] + ` · ${f}`;
    if (k === 'mf' || k === 'uf') return { name, text: `= ${k === 'mf' ? 'MAKER' : 'USED'} FABRIC total of the marker plan = ${num(calc[key])}`, refs: [`mk|tot|${k}:${d}`] };
    const top = k === 'mpc' ? 'mf' : 'uf';
    return { name, text: `= ${top === 'mf' ? 'MAKER' : 'USED'} FABRIC total ÷ CUT QTY total = ${num(calc[`mk|tot|${top}:${d}`])} ÷ ${num(calc[`mk|tot|cq:${d}`])} = ${calc[key] || '(no cut quantity yet)'}`,
      refs: [`mk|tot|${top}:${d}`, `mk|tot|cq:${d}`] };
  }
  if ((m = key.match(/^mk\|tot\|(cq|mf|uf):(\w+)$/))) {
    const [, k, d] = m;
    const label = { cq: 'CUT QTY', mf: 'MAKER FABRIC', uf: 'USED FABRIC' }[k];
    const parts = usedRows.map((r) => calc[`mk|${r}|${k}:${d}`]).filter((v) => v && v !== '0');
    return { name: `${label} total · ${fcName(d)}`, text: `= sum of ${label} in all marker rows = ${sum(parts)} = ${num(calc[key])}`,
      refs: usedRows.map((r) => `mk|${r}|${k}:${d}`) };
  }
  if ((m = key.match(/^mk\|bal:(\w+)\|pcs$/))) {
    const d = m[1];
    const parts = sizes.map((s) => calc[`mk|bal:${d}|s${s}`]).filter((v) => v && v !== '0');
    return { name: `Left to cut, all sizes · ${fcName(d)}`, text: `= sum of the sizes left to cut = ${sum(parts)} = ${num(calc[key])}`,
      refs: sizes.map((s) => `mk|bal:${d}|s${s}`) };
  }
  if ((m = key.match(/^mk\|bal:(\w+)\|s(\w+)$/))) {
    const [, d, size] = m;
    const order = Number((fcs.find((f) => f.d === d) || { order: {} }).order[size]) || 0;
    const used = usedRows.filter((r) => typed(r, `pl:${d}`) && Number(typed(r, `s${size}`)));
    const parts = used.map((r) => `${typed(r, `pl:${d}`)}×${typed(r, `s${size}`)}`);
    return { name: `Left to cut, size ${sizeName(size)} · ${fcName(d)}`,
      text: `= order quantity − (TOTL PLIS × ratio of size ${sizeName(size)}, every marker row) = ${order} − (${sum(parts)}) = ${num(calc[key])}`,
      refs: used.flatMap((r) => [`mk|${r}|pl:${d}`, `mk|${r}|s${size}`]) };
  }
  if (!(m = key.match(/^mk\|(\d+)\|(.+)$/))) return null;
  const [, r, col] = m;
  const at = ` · ${row(r)}`;
  if (col === 'name') {
    if (typed(r, 'name')) return { name: `MARKER NAME${at}`, text: 'Typed name. Clear it to use the generated name again.', refs: [] };
    return { name: `MARKER NAME${at}`, text: calc[key] ? '= style - article - fabric - color - number, from the pattern details · you can change it' : 'A name appears when the marker has sizes.', refs: [] };
  }
  if (col === 'layer') {
    if (typed(r, 'layer')) return { name: `LAYER LENGTH${at}`, text: `Typed value: ${typed(r, 'layer')}. Clear it to use MARKER LENGTH + 1 again.`, refs: [] };
    return { name: `LAYER LENGTH${at}`, text: `= MARKER LENGTH + 1 = ${num(typed(r, 'length'))} + 1 = ${calc[key] || '(type the MARKER LENGTH first)'} · you can type over it`, refs: [`mk|${r}|length`] };
  }
  if (col === 'pcs') {
    const used = sizes.filter((s) => Number(typed(r, `s${s}`)));
    const check = tableCheck(Number(calc[key]) || 0, fcs.filter((fc) => typed(r, `pl:${fc.d}`) !== ''), fcs);
    const rule = !check ? '' : `  ·  Table check: ${num(calc[key])} × ${check.qty} m (Qty of ${check.fabric}) = ${Math.round(check.length * 100) / 100} m `
      + (check.ok ? `≤ ${check.table} m ✓` : `> ${check.table} m ✗ too long for the table`);
    return { name: `PCS${at}`, text: `= sum of the size ratios = ${sum(used.map((s) => `${typed(r, `s${s}`)} (${sizeName(s)})`))} = ${num(calc[key])}${rule}`,
      refs: sizes.map((s) => `mk|${r}|s${s}`) };
  }
  if ((m = col.match(/^(cq|mf|uf):(\w+)$/))) {
    const [, k, d] = m;
    const plies = num(typed(r, `pl:${d}`));
    const layer = typed(r, 'layer') || calc[`mk|${r}|layer`] || '0';
    const f = {
      cq: [`CUT QTY`, `= PCS × TOTL PLIS = ${num(calc[`mk|${r}|pcs`])} × ${plies}`, [`mk|${r}|pcs`, `mk|${r}|pl:${d}`]],
      mf: [`MAKER FABRIC`, `= TOTL PLIS × MARKER LENGTH ÷ 100 = ${plies} × ${num(typed(r, 'length'))} ÷ 100`, [`mk|${r}|pl:${d}`, `mk|${r}|length`]],
      uf: [`USED FABRIC`, `= TOTL PLIS × LAYER LENGTH ÷ 100 = ${plies} × ${layer} ÷ 100`, [`mk|${r}|pl:${d}`, `mk|${r}|layer`]],
    }[k];
    return { name: `${f[0]} · ${fcName(d)}${at}`, text: `${f[1]} = ${calc[key] || '0'}`, refs: f[2] };
  }
  const label = col.startsWith('pl:') ? `TOTL PLIS · ${fcName(col.slice(3))}` : col.startsWith('s') ? `Ratio of size ${sizeName(col.slice(1))}` : cols[col] || (markerLayout().cols.find((c) => c.id === col) || {}).title || col;
  return { name: `${label}${at}`, text: 'Typed value. Type to change it.', refs: [] };
};

const calcSpan = (key) => { const span = el('span'); span.dataset.calc = key; return span; };

// Puts the worked-out values into a page (this one, or a sheet tab). A text box with a worked-out
// value (LAYER LENGTH) shows it greyed until something is typed.
// Runs fn as if the marker rows held only these ratios and plies (an earlier step of the auto plan, shown by
// the timeline of a sheet tab). The saved values are not changed.
function withView(view, fn) {
  if (!view) return fn();
  const store = plan(), kept = {};
  for (const k of Object.keys(store)) if (/^mk\|\d+\|(s\d+|pl:.+)$/.test(k)) { kept[k] = store[k]; delete store[k]; }
  Object.assign(store, view);
  try { return fn(); } finally {
    for (const k of Object.keys(view)) delete store[k];
    Object.assign(store, kept);
  }
}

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
const TOOL_ICONS: Record<string, string> = {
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
TOOL_ICONS.hideCols = TOOL_ICONS.hideRows;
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
          : 'Switch to Auto plan: choose a method; the marker plan is reset and filled with the fewest markers', `big${mode === 'auto' ? ' on' : ''}`),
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
    el('div', { textContent: boms.length ? 'Uploaded BOMs (as read):' : 'No BOM is uploaded.' }),
    el('ul', {}, ...boms.map((b) => el('li', { textContent:
      `${b.name}: colors ${b.colors.map((c) => c.code).join(', ') || 'none'}; Dev Nos ${[...new Set(b.sections.flatMap((s) => s.rows).map(devOf))].filter(Boolean).join(', ') || 'none'}` }))))];
}

// What a sheet tab shows. Only the SHELL sheet has contents so far.
// A sheet's contents as cards: each heading starts a card with its icon. The Excel reader
// (readSheetForExcel) reads the headings and tables inside the cards.
// The reference tables of a sheet can be folded; open or closed is kept while the main page is open
// (and in this browser session). [heading test, key, summary]
const FOLDABLE: [RegExp, string, () => string][] = [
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
const sheetFolds = JSON.parse(sessionStorage.getItem('sheetFolds') || '{}');
window.setSheetFold = (key, open) => {
  if (!FOLDABLE.some(([, k]) => k === key)) return;
  sheetFolds[key] = Boolean(open);
  sessionStorage.setItem('sheetFolds', JSON.stringify(sheetFolds));
};
const BLOCK_ICONS: [RegExp, string, string][] = [[/^(shell|contrast|interlining) /i, 'layers', 'green'], [/marker plan/i, 'step4', 'blue'], [/quantit/i, 'table', 'purple'], [/merged|color/i, 'palette', 'amber']];
const sheetContents = (sheet) => inSheet(sheet, () => sheetBlocks(sheet));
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
  const ready = boms.length && fabricColors().length;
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

// ---- pattern details ------------------------------------------------------
// One row per fabric. Each row needs its own sheet, except that the interlining rows
// can be merged into one sheet if the user says so.
const PAT_PARALLEL = 8;
let patRunning = 0;
const patWaiting = [];
const INTERLINING = /\bint[a-z]*lin|\binte?r?\.?[\s-]+lin/i;   // INTERLINING, INTRLINING, INTER LINING, INTER-LINING, INT. LINING
const isInterlining = (row) => row.some((c) => INTERLINING.test(c));
// What was recognized before 2026-12-17. A row that is interlining only since then was a contrast fabric in jobs
// saved earlier, and what those jobs keep for it (manual sheets, typed fabrics) is under its contrast slot.
const INTERLINING_BEFORE = /\bint[a-z]*lin/i;
const CORDURA = /\bcor?dur?a/i;   // CORDURA, and the ways it gets misspelled: CODURA, CORDUA
// The rows that need a sheet: they have a fabric article and are not a copy of the header row.
function fabricRows(pat) {
  const col = pat.headers.findIndex((h) => /artic/i.test(h));
  const head = pat.headers.join('|').toLowerCase();
  return pat.rows.filter((row) => row.join('|').toLowerCase() !== head
    && (col >= 0 ? Boolean(String(row[col] || '').trim()) : row.some((c) => /\d/.test(c))));
}

function addPats(files) {
  for (const file of files) {
    if (!/^image\//.test(file.type)) continue;
    const job = { id: nextId++, name: file.name || 'pasted screenshot', status: 'waiting', error: '' };
    patJobs.push(job);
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
    if (!patJobs.includes(job)) return;   // the job was cleared while this was being read
    const pat = { id: job.id, name: job.name, headers: data.headers, rows: data.rows, check: data.check || '', image: URL.createObjectURL(file) };
    pats.push(pat);
    saveImage(`pat:${pat.id}`, file);
    patJobs = patJobs.filter((j) => j !== job);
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
        pats = pats.filter((t) => t !== pat);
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
function renderPats(force = false) {
  const show = isApproved();
  $('patSection').hidden = !show;
  if (!show) { patKey = 'hidden'; return; }   // never a real key ('' is "no pattern files"): the list is drawn again when it opens
  const key = String(pats.map((t) => t.id));
  if (force || key !== patKey) {
    patKey = key;
    $('patList').replaceChildren(...pats.map(patCard));
    $('patJobs').replaceChildren(...patJobs.map((job) => el('div', { className: `job ${job.status}` },
      job.status === 'reading' ? el('span', { className: 'spinner' }) : '',
      el('span', { textContent: job.status === 'failed' ? `${job.name}: ${job.error}`
        : job.status === 'reading' ? `Reading ${job.name}...` : `${job.name}: waiting` }),
      job.status === 'failed' ? el('button', { textContent: '×', title: 'Dismiss', onclick: () => { patJobs = patJobs.filter((j) => j !== job); renderPats(true); } }) : '')));
  }
  renderPatSummary();
}

// The interlining question and the sheet count. Called on every edit, so it never redraws the tables.
function renderPatSummary() {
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
  $('cordAsk').classList.toggle('needed', cordAsk && !cordMerge);
  document.querySelectorAll('input[name="cordMerge"]').forEach((r) => { r.checked = r.value === cordMerge; });
  if (cordAsk) for (const cord of ['yes', 'no']) showSheets(`cordOpt_${cord}`, buildSheets(patMerge, cord).shown);
  $('cordAskNote').textContent = cordMerge ? `Selected: ${cordMerge === 'yes' ? 'Cordura is connected with the CON sheets' : 'Cordura has its own sheet'}.` : 'Required. Choose one to see the sheet count.';

  const ready = pats.length && patAnswered();
  $('patResult').hidden = !ready;
  setTimeout(renderSteps);
  if (ready) {
    const sheets = buildSheets().shown;
    const holds = (s) => (s.kind === 'contrast' || s.kind === 'cordura'
      ? `${s.rows.map((r) => r.name).join(', ')} · ${(s.pos || pos).reduce((n, p) => n + rowTotal(p), 0).toLocaleString()} pcs`
      : s.rows.map((r) => r.name).join(', '));
    $('patResult').replaceChildren(
      el('div', { className: 'sheetbig' }, el('b', { textContent: sheets.length }), el('span', { textContent: sheets.length === 1 ? 'sheet needed' : 'sheets needed' })),
      el('ul', { className: 'sheetlist' }, ...sheets.map((s) => el('li', {},
        el('strong', { textContent: s.name }), el('span', { textContent: holds(s) })))));
  }
  renderSheetTabs(ready ? sheetList() : null);
  saveState();
}

// The fabrics of the pattern details, as printed: { dev (article number), name, code, kind: shell / contrast / lining, type }.
function patternRows() {
  return pats.flatMap((t) => {
    const art = t.headers.findIndex((h) => /artic/i.test(h));
    const isFab = (h, i) => i !== art && /^fabric$/i.test(h.trim());
    const fab = t.headers.findIndex(isFab);
    const code = t.headers.findIndex((h, i) => i > fab && isFab(h, i));
    return fabricRows(t).map((row) => {
      const cell = (i) => String(i >= 0 ? row[i] ?? '' : '').trim();
      const text = `${cell(art)} ${cell(fab)}`;
      const kind = isInterlining(row) ? 'lining' : /shell/i.test(text) ? 'shell' : CORDURA.test(text) ? 'cordura' : 'contrast';
      const dev = (cell(art).match(/\d{3,}/) || [''])[0];
      return { dev, code: cell(code), kind,
        was: kind === 'lining' && !row.some((c) => INTERLINING_BEFORE.test(c)) ? `con:${dev}` : '',
        name: [cell(art), cell(fab)].filter(Boolean).join(' ') || row.filter(Boolean).join(' '),
        type: kind === 'shell' ? 'SH' : kind === 'lining' ? 'INT' : kind === 'cordura' ? 'COD' : 'CON' };
    });
  });
}
// BOM fabrics the pattern details do not have (the BOM is right, so they must be cut): one contrast fabric per article.
// A row that only stands in for a pattern fabric for some PO color (1845 for 1800) is not one; see devRow.
function bomExtras(base) {
  const devs = new Set(base.map((f) => f.dev)), found = new Map();
  const typed = new Set(Object.values(sheetValues.fabfix || {}).map((v) => String(v).split('-')[0]));
  for (const color of colorsOfList(pos)) {
    const at = bomColumn(String(pos.find((p) => colorKey(p) === color)?.color || '').trim());
    if (!at) continue;
    const stands = new Set();
    for (const f of base) {
      if (f.kind === 'shell') continue;
      const own = devRow(f.dev)(at.rows);
      const rep = own && !usedAt(own, at.col) ? replacementRow(at.rows, at.col, own, devs) : undefined;
      if (rep) stands.add(rep);
    }
    const main = shellRow(at.rows);   // the main fabric is picked by its place (Shell 1), whatever its article says
    for (const row of at.rows) {
      const dev = devOf(row);
      if (!dev || row === main || devs.has(dev) || typed.has(dev) || found.has(dev) || stands.has(row) || !usedAt(row, at.col)
        || !/\d\s*(m|cm|mm)\b/i.test(row.qty || '') || !qtyMeters(row.qty)) continue;
      found.set(dev, { dev, code: '', kind: 'contrast', was: '', name: `${dev} (from the BOM)`, type: 'CON', fromBom: true });
    }
  }
  return [...found.values()];
}
function patternFabrics() {
  const base = patternRows();
  return [...base, ...bomExtras(base)];
}

// The pattern rows each kind of sheet holds.
// cord 'yes': Cordura is connected with the CON sheets (a column in each, as in the team's manual workbook).
// Otherwise Cordura has its own sheet. The user answers this in step 3 (2026-12-15).
function fabricKinds(cord = cordMerge) {
  const fabrics = patternFabrics();
  const first = (...kinds) => fabrics.filter((f, i) => kinds.includes(f.kind) && fabrics.findIndex((x) => kinds.includes(x.kind) && x.dev === f.dev) === i);
  return { shell: fabrics.filter((f) => f.kind === 'shell'), lining: fabrics.filter((f) => f.kind === 'lining'),
    contrast: cord === 'yes' ? first('contrast', 'cordura') : first('contrast'), cordura: cord === 'yes' ? [] : first('cordura') };
}

// The sheets the app suggests, before the user changes anything.
const codeOfFabric = (f, p) => readFabric(p.color, devRow(f.dev), slotOf(f))?.code || '';
// The same fabric-color for every PO color (1645-9900): nothing about it changes with the color.
const sameForAll = (f) => { const codes = pos.map((p) => codeOfFabric(f, p)); return Boolean(codes[0]) && codes.every((c) => c === codes[0]); };
// Exactly one contrast fabric changes color (1800 CON 2): it gets one sheet and its colors share markers. When several
// change together (1845, 1648 and 1811 follow the color), each color sheet holds all of them, as in the team's workbook.
const contrastChanges = () => colorsOfList(pos).length > 1 && fabricKinds().contrast.filter((f) => !sameForAll(f)).length === 1;
function autoSheets(mode, cord) {
  const { shell, lining, contrast, cordura } = fabricKinds(cord);
  const onCon = mode === 'con' && contrast.length > 0;   // the interlining goes on the CON sheets
  const sheets = [];
  if (shell.length) sheets.push({ id: 'shell', kind: 'shell', name: 'SHELL', merged: 0, lining: false, rows: shell });
  if (contrast.length) {
    const conRows = onCon ? [...contrast, ...lining] : contrast;
    const codeOf = codeOfFabric;
    // A fabric with the same fabric-color for every PO color gets one sheet with all of them (see knowledge/fabric-sheets.md).
    const same = sameForAll;
    const sharing = sheetValues.shared !== 'keep' && contrastChanges();   // a job saved with marker work in the old sheets keeps them
    const shared = sheetValues.shared !== 'keep' && colorsOfList(pos).length > 1 ? conRows.filter(same) : [];
    const varying = conRows.filter((f) => !shared.includes(f));
    const splitting = shared.length > 0 && varying.some((f) => contrast.includes(f));
    const used = {};
    // keyed: the fabrics whose colors tell which POs share a sheet; held: the fabrics the sheet has; tag: told apart in the name.
    const addSheets = (keyed, held, list, tag) => {
      const byColor = new Map();
      for (const p of list) {
        const codes = keyed.map((f) => codeOf(f, p));
        const key = codes.join('/');
        // The sheet is named by the color most of its fabrics have, so changing one fabric does not rename it.
        const series = codes.filter(Boolean).map((c) => c.slice(0, 2));
        const times = (s) => series.filter((x) => x === s).length;
        const main = series.reduce((best, s) => (times(s) > times(best) ? s : best), series[0] || '');
        if (!byColor.has(key)) byColor.set(key, { main, list: [] });
        byColor.get(key).list.push(p);
      }
      for (const { main, list: own } of [...byColor.values()].sort((a, b) => a.main.localeCompare(b.main))) {
        const label = `${main ? `${main}00` : 'NO COLOR'}${tag}`;
        used[label] = (used[label] || 0) + 1;
        const name = `CON-${label}${used[label] > 1 ? ` (${used[label]})` : ''}`;
        sheets.push({ id: `con_${label}_${used[label]}`.replace(/\W/g, ''), kind: 'contrast', name, merged: 0, lining: false, rows: held, pos: own });
      }
    };
    const tagOf = (rows) => ` (${[...new Set(rows.map((f) => f.dev))].join(' + ')})`;
    if (sharing) {
      // A fabric that changes color: one sheet, all PO colors, its fabric-colors share markers (like SHELL).
      // The others: one sheet, all PO colors, each fabric with its own markers.
      const own = contrast.filter((f) => !same(f)), rest = conRows.filter((f) => !own.includes(f));
      if (rest.length) addSheets(rest.filter((f) => contrast.includes(f)), rest, pos, rest.some((f) => contrast.includes(f)) ? tagOf(rest) : ' (interlining)');
      for (const f of own) sheets.push({ id: `con_share_${f.dev}`.replace(/\W/g, ''), kind: 'contrast', name: `CON-${f.dev} (all colors)`, merged: 0, lining: false,
        rows: [f], pos: [...pos], share: true });
    } else if (!splitting) addSheets(contrast, conRows, pos, '');
    else {
      addSheets(shared, shared, pos, tagOf(shared));
      addSheets(varying.filter((f) => contrast.includes(f)), varying, pos, tagOf(varying));
    }
  }
  // One CORDURA sheet for the order, with a column for every Cordura fabric-color; each has its own markers.
  if (cordura.length) sheets.push({ id: 'cordura', kind: 'cordura', name: 'CORDURA', merged: 0, lining: false, rows: cordura });
  if (onCon) return sheets;
  if (lining.length > 1 && mode !== 'yes') {
    lining.forEach((f, i) => sheets.push({ id: `inter_${i + 1}`, kind: 'inter', name: `INTER ${f.code || i + 1}`, merged: 0, lining: true, rows: [f] }));
  } else if (lining.length) {
    sheets.push({ id: 'inter', kind: 'inter', name: 'INTER', merged: lining.length > 1 ? lining.length : 0, lining: true, rows: lining });
  }
  return sheets;
}

// The sheets of the order (see knowledge/fabric-sheets.md): one SHELL sheet; one CON sheet per contrast color,
// holding every contrast fabric and Cordura; one INTER sheet (or one per interlining row when kept separate).
// The user can change the PO colors of a sheet (sheetValues.sheetedit: sheet id -> colors) and add sheets
// (sheetValues.newsheets). A sheet left with no color is not in the list; it is in `hidden`, to bring back.
// mode: the interlining answer ('yes' merges them); by default the answer given.
const interliningQuestion = () => pats.some((t) => fabricRows(t).filter(isInterlining).length > 1);
const conForLining = () => { const k = fabricKinds(); return k.lining.length > 0 && k.contrast.length > 0; };
const interliningAsked = () => interliningQuestion() || conForLining();
// The answer that counts now ('' when one is required and not given).
const liningAnswer = () => {
  const given = patMerge === 'con' && !conForLining() ? '' : patMerge;
  return interliningQuestion() ? given : given === 'con' ? 'con' : 'no';
};
const liningText = () => (liningAnswer() === 'con' ? 'interlining is merged with the CON sheets'
  : !interliningQuestion() ? 'interlining has its own sheet' : liningAnswer() === 'yes' ? 'interlining rows merged into one sheet' : 'interlining kept as separate sheets');
// The Cordura question only matters when there are CON sheets for it to be connected with.
const cordQuestion = () => { const k = fabricKinds('no'); return k.cordura.length > 0 && k.contrast.length > 0; };
// Both questions answered (the ones that are asked).
const patAnswered = () => Boolean(liningAnswer()) && (!cordQuestion() || Boolean(cordMerge));
const colorKey = (p) => String(p.color || '').trim();
const colorsOfList = (list) => [...new Set(list.map(colorKey))].sort();
function buildSheets(mode = patMerge, cord = cordMerge) {
  const edits = sheetValues.sheetedit || {};
  const shown = [], hidden = [];
  for (const s of autoSheets(mode, cord)) {
    s.autoColors = colorsOfList(s.pos || pos);   // what the app suggests, to go back to
    if (Array.isArray(edits[s.id])) {
      const own = new Set(edits[s.id]);
      s.pos = pos.filter((p) => own.has(colorKey(p)));
      s.edited = true;
      if (!s.pos.length) { hidden.push(s); continue; }
    }
    shown.push(s);
  }
  const kinds = fabricKinds(cord);
  for (const n of Array.isArray(sheetValues.newsheets) ? sheetValues.newsheets : []) {
    const onCon = mode === 'con' && kinds.contrast.length > 0;
    const rows = n.kind === 'shell' ? kinds.shell : n.kind === 'contrast' ? [...kinds.contrast, ...(onCon ? kinds.lining : [])] : n.kind === 'cordura' ? kinds.cordura : onCon ? [] : kinds.lining;
    const own = new Set(n.colors);
    const list = pos.filter((p) => own.has(colorKey(p)));
    if (!rows.length || !list.length) continue;
    const sheet = { id: n.id, kind: n.kind, name: n.name, merged: n.kind === 'inter' && rows.length > 1 ? rows.length : 0, lining: n.kind === 'inter',
      rows, pos: list, added: true, autoColors: [] };
    let at = shown.length;   // next to the sheets of its kind
    shown.forEach((s, i) => { if (s.kind === n.kind) at = i + 1; });
    shown.splice(at, 0, sheet);
  }
  return { shown, hidden };
}
// Manual: the team makes the sheets themselves (sheetValues.mansheets), with any fabrics together.
const manualMode = () => sheetValues.sheetmode === 'manual';
const sheetList = (mode = patMerge, cord = cordMerge) => (manualMode() ? manualSheets() : buildSheets(mode, cord).shown);
// The fabrics a manual sheet can hold: one entry per fabric of the pattern details.
function manualFabrics() {
  const k = fabricKinds('no'), out = new Map();
  for (const row of [...k.shell, ...k.contrast, ...k.cordura, ...k.lining]) {
    const slot = slotOf(row);
    if (!out.has(slot)) out.set(slot, { slot, row, label: row.kind === 'lining' && row.code ? `${row.name} · ${row.code}` : row.name });
    else if (row.kind === 'shell' && !out.get(slot).label.includes(row.name)) out.get(slot).label += `, ${row.name}`;
  }
  return [...out.values()];
}
function manualSheets() {
  const fabrics = manualFabrics();
  return (Array.isArray(sheetValues.mansheets) ? sheetValues.mansheets : []).map((m) => {
    const rows = fabrics.filter((f) => (m.slots || []).includes(f.slot) || (f.row.was && (m.slots || []).includes(f.row.was))).map((f) => f.row);
    const own = new Set(m.colors || []);
    const kinds = [...new Set(rows.map((r) => (r.kind === 'lining' ? 'inter' : r.kind)))];
    const kind = kinds.length === 1 ? kinds[0] : 'mixed';
    return { id: m.id, kind, name: m.name, merged: 0, lining: kind === 'inter', rows,
      pos: pos.filter((p) => own.has(colorKey(p))), added: true, manual: true, autoColors: [] };
  }).filter((s) => s.rows.length && s.pos.length);
}

// The fabrics a sheet holds: a PO color must be in one sheet of each of them, no more, no less.
const slotsOf = (sheet) => (sheet.kind === 'shell' ? ['shell'] : sheet.rows.map(slotOf));
const shareSlot = (a, b) => slotsOf(a).some((x) => slotsOf(b).includes(x));
const sheetColors = (sheet) => colorsOfList(sheet.pos || pos);
const colorLabel = (c) => c || '(no color)';
const pcsOfColors = (colors, list = pos) => list.filter((p) => colors.includes(colorKey(p))).reduce((n, p) => n + rowTotal(p), 0);

// Fabrics that are in a sheet but have no code, neither from the BOM nor typed: they would be left out of the plan.
function uncoded(list) {
  const found = new Map();   // slot -> the fabric and its PO colors without a code
  for (const sheet of list) {
    for (const col of sheetCols(sheet)) {
      for (const color of sheetColors(sheet)) {
        const own = (sheet.pos || pos).find((p) => colorKey(p) === color);
        const raw = String(own?.color || '').trim();
        if (readFabric(raw, col.pick, col.slot) || col.bom) continue;
        if (!found.has(col.slot)) found.set(col.slot, { label: col.label, unread: new Set(), noBom: new Set() });
        found.get(col.slot)[bomColumn(raw) ? 'unread' : 'noBom'].add(color);
      }
    }
  }
  const where = (set) => `PO color ${[...set].map(colorLabel).join(', ')}, ${pcsOfColors([...set]).toLocaleString()} pcs`;
  // text: the plain sentence (Finish job, the dashboard); the rest is for the card on the screen (issueItem).
  const colorsOf = (set) => `${[...set].map(colorLabel).join(', ')} (${pcsOfColors([...set]).toLocaleString()} pcs)`;
  return [...found.values()].flatMap(({ label, unread, noBom }) => [
    ...(unread.size ? [{ text: `${label} is not found in the BOM (${where(unread)}), so it would not be in the marker plan. Check the number, or type the code in its box on step 4.`,
      head: `${label} is not found in the BOM`, why: 'The pattern details use this fabric, but the BOM has no fabric with that number for these PO colors. It would be left out of the marker plan.',
      facts: [['Fabric', label], ['PO colors', colorsOf(unread)]], todo: 'Check the fabric number in the pattern details (step 3), or type the code in its box on step 4.', go: 4 }] : []),
    ...(noBom.size ? [{ text: `${label}: no uploaded BOM has this color (${where(noBom)}), so it would not be in the marker plan. Upload that BOM, or type the code in its box on step 4.`,
      head: `${label}: no BOM for these PO colors`, why: 'None of the uploaded BOMs has these PO colors, so this fabric would be left out of the marker plan.',
      facts: [['Fabric', label], ['PO colors', colorsOf(noBom)]], todo: 'Upload the BOM that has these colors (step 2), or type the code in its box on step 4.', go: 2 }] : []),
  ].map((line) => ({ ...line, fabric: true })));
}
// Fabrics the BOM has for a PO color that no row of the pattern details leads to: a row was misread or is missing.
// Counted per article: 1514 with two colors in the BOM and one in the sheets has one left over. A color the user
// typed over is still one for one.
function unusedBom(list) {
  const found = new Map();   // fabric-color -> what the BOM says about it, and the PO colors
  const fabrics = manualFabrics();
  for (const color of colorsOfList(pos)) {
    const raw = String(pos.find((p) => colorKey(p) === color)?.color || '').trim();
    const at = bomColumn(raw);
    if (!at) continue;
    const used = new Map();   // article -> its colors that are accounted for
    const note = (read) => { if (read) used.set(read.dev, (used.get(read.dev) || new Set()).add(read.code)); };
    for (const sheet of list) if (sheetColors(sheet).includes(color)) for (const col of sheetCols(sheet)) note(readFabric(raw, col.pick, col.slot));
    for (const f of fabrics) note(readFabric(raw, f.slot === 'shell' ? shellRow : devRow(f.row.dev), f.slot));
    const inBom = new Map();   // article -> color -> its first row
    for (const row of at.rows) {
      const dev = devOf(row), code = digitsOf(row.cells[at.col]?.code);
      if (!dev || !code || !/\d\s*(m|cm|mm)\b/i.test(row.qty || '') || !qtyMeters(row.qty)) continue;
      if (!inBom.has(dev)) inBom.set(dev, new Map());
      if (!inBom.get(dev).has(code)) inBom.get(dev).set(code, row);
    }
    for (const [dev, codes] of inBom) {
      const have = used.get(dev) || new Set();
      if (have.size >= codes.size) continue;
      for (const [code, row] of codes) {
        if (have.has(code)) continue;
        const key = `${dev}-${code}`;
        if (!found.has(key)) found.set(key, { about: [...String(row.placement || '').split('\n').map((s) => s.trim()).filter(Boolean), String(row.qty).trim()].join(', '),
          used: String(row.placement || '').split(/[\n,]/).map((s) => s.trim()).filter(Boolean), qty: String(row.qty).trim(), colors: new Set() });
        found.get(key).colors.add(color);
      }
    }
  }
  return [...found].map(([key, { about, used, qty, colors }]) => ({ fabric: true,
    text: `${key} (${about}) is in your BOM but not in any sheet (PO color ${[...colors].map(colorLabel).join(', ')}), so it would not be cut. Check the pattern details in step 3 for a wrong or missing row.`,
    head: `${key} is in the BOM but in no sheet`,
    why: 'No row of the pattern details leads to this fabric, so it would not be cut. A row may be read wrongly or be missing.',
    facts: [['Fabric', key], ...(used.length ? [['Used for', used.slice(0, 4).join(', ') + (used.length > 4 ? ` and ${used.length - 4} more` : '')]] : []),
      ...(qty ? [['BOM quantity', qty]] : []), ['PO colors', [...colors].map(colorLabel).join(', ')]],
    todo: 'Check the pattern details in step 3 for a wrong or missing row.', go: 3 }));
}
const issuesTitle = (issues) => (issues.every((line) => line.fabric) ? 'Check the fabrics of the sheets' : issues.some((line) => line.fabric) ? 'Check the sheets' : 'Check the colors of the sheets');

// The safety check: for every fabric, every PO color is in exactly one sheet, and every fabric in a sheet has a code.
// Returns the lines to show.
function coverage(list = sheetList()) {
  const kinds = fabricKinds();
  const groups = [];
  if (manualMode()) groups.push(...manualFabrics().map(({ label, slot }) => ({ label, slot })));
  else {
    if (kinds.shell.length) groups.push({ label: 'Shell', slot: 'shell' });
    for (const f of kinds.contrast) groups.push({ label: kinds.contrast.length > 1 ? `Contrast ${f.dev}` : 'Contrast', slot: slotOf(f) });
    if (kinds.cordura.length) groups.push({ label: 'Cordura', slot: slotOf(kinds.cordura[0]) });
    if (kinds.lining.length > 1 && patMerge !== 'yes') kinds.lining.forEach((f) => groups.push({ label: `Interlining ${f.code || f.dev}`, slot: slotOf(f) }));
    else if (kinds.lining.length) groups.push({ label: 'Interlining', slot: slotOf(kinds.lining[0]) });
  }
  const lines = [];
  const all = colorsOfList(pos);
  for (const { label, slot } of groups) {
    const holders = list.filter((s) => slotsOf(s).includes(slot));
    const missing = [], twice = [];
    for (const c of all) {
      const inside = holders.filter((s) => sheetColors(s).includes(c));
      if (!inside.length) missing.push(c);
      else if (inside.length > 1) twice.push({ c, names: inside.map((s) => s.name) });
    }
    if (missing.length) lines.push({ text: `${label}: PO color ${missing.map(colorLabel).join(', ')} (${pcsOfColors(missing).toLocaleString()} pcs) ${missing.length === 1 ? 'is' : 'are'} in no sheet, so ${missing.length === 1 ? 'it' : 'they'} would not be cut.`,
      head: `${label}: ${missing.length === 1 ? 'a PO color is' : 'PO colors are'} in no sheet`, why: `${missing.length === 1 ? 'It' : 'They'} would not be cut at all.`,
      facts: [['Fabric', label], ['PO colors', `${missing.map(colorLabel).join(', ')} (${pcsOfColors(missing).toLocaleString()} pcs)`]],
      todo: holders.length ? 'Add it to a sheet with the button, or on step 4.' : 'Make a sheet for it on step 4.', go: 4, colors: missing, sheets: holders });
    for (const { c, names } of twice) lines.push({ text: `${label}: PO color ${colorLabel(c)} is in ${names.length} sheets (${names.join(', ')}), so it would be cut ${names.length} times.`,
      head: `${label}: PO color ${colorLabel(c)} is in ${names.length} sheets`, why: `It would be cut ${names.length} times.`,
      facts: [['Fabric', label], ['PO color', `${colorLabel(c)} (${pcsOfColors([c]).toLocaleString()} pcs)`], ['In sheets', names.join(', ')]],
      todo: 'Take it out of all but one sheet on step 4.', go: 4, colors: [c] });
  }
  return [...lines, ...uncoded(list), ...unusedBom(list)];
}

// Only the sheet names are shown here; clicking one opens that sheet in a pop-up window.
// The cutting table length (in meters) is typed for each fabric of a sheet (see knowledge/marker-making-process.md).
// A job saved when there was one length for the whole job shows that one until a fabric gets its own.
const tableText = (d) => String(plan()[`tl|${d}`] ?? sheetValues.tablelen ?? '');
const tableLen = (d) => {
  const n = Number(tableText(d).replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : 0;
};
// The length last typed for each fabric-color is remembered on the server, and filled in on the next sheet that has
// that fabric-color (shown in green, to be checked). The job keeps its own copy, so a later change leaves it alone.
let knownLengths: Record<string, number> = {};
const loadLengths = () => fetch('/api/table-lengths').then((r) => (r.ok ? r.json() : null))
  .then((reply) => { if (reply) knownLengths = reply.lengths; }).catch(() => {});
loadLengths();
loadChecks();
const lengthName = (fc) => fc.name.split(' · ')[0];
function fillKnownLengths() {
  let filled = false;
  for (const fc of fabricColors()) {
    const known = knownLengths[lengthName(fc)];
    if (!known || sheetValues.tablelen || plan()[`tl|${fc.d}`] !== undefined) continue;
    Object.assign(plan(), { [`tl|${fc.d}`]: String(known), [`tla|${fc.d}`]: '1' });
    filled = true;
  }
  if (filled) queueMicrotask(saveState);
}
// Saved shortly after the typing stops, so that "1" on the way to "12" is not what is remembered.
const lengthTimers = new Map<string, number>();
function rememberLength(d) {
  const fc = fabricColors().find((f) => f.d === d), length = tableLen(d);
  if (!fc || !length || /\?/.test(lengthName(fc))) return;
  const fabric = lengthName(fc);
  clearTimeout(lengthTimers.get(fabric));
  lengthTimers.set(fabric, window.setTimeout(() => {
    knownLengths[fabric] = length;
    fetch('/api/table-lengths', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fabric, length }) }).catch(() => {});
  }, 1500));
}
// The table lengths of a sheet in words, for its Excel file: "8 m", or one per fabric when they differ.
const sheetTables = (sheet) => inSheet(sheet, () => {
  const fcs = fabricColors(), typed = fcs.filter((fc) => tableLen(fc.d));
  if (!typed.length) return '';
  const lengths = [...new Set(typed.map((fc) => tableLen(fc.d)))];
  return lengths.length === 1 && typed.length === fcs.length ? `${lengths[0]} m` : typed.map((fc) => `${fc.name} ${tableLen(fc.d)} m`).join(', ');
});

// The marker rows of the current sheet that have sizes or plies.
const markersMade = () => markerLayout().rows.filter((r) => Object.keys(plan())
  .some((k) => k.startsWith(`mk|${r}|`) && (/\|s\d+$/.test(k) || /\|pl:/.test(k)))).length;

function renderSheetTabs(sheets) {
  const manual = manualMode();
  $('patTabs').hidden = !sheets || (!sheets.length && !manual && !buildSheets().hidden.length);
  if ($('patTabs').hidden) return;
  if (!manual) manForm = null;
  else if (!sheets.length && !manForm) manForm = freshManForm();
  const blocks = sheets.map((s, i) => {
    const [tone, kind] = sheetTone(s);
    const card = el('button', { className: `stab sheetcard ${tone}${sheetIsDone(s) ? ' done' : ''}`, title: `Open ${s.name} in a new tab`, onclick: () => openSheet(s) },
      el('span', { className: 'scicon', innerHTML: icon(kind === 'Interlining' ? 'layers' : 'step4') }),
      el('span', { className: 'sctext' }, el('span', { className: 'scname', textContent: s.name }),
        el('span', { className: 'scmeta', textContent: `${kind}${s.merged ? ` · ${s.merged} rows merged` : ''} · sheet ${i + 1}${s.added ? ' · added by you' : s.edited ? ' · colors changed' : ''} · ${sheetIsDone(s) ? 'done' : 'open'}` })),
      el('span', { className: 'scgo', innerHTML: icon('arrow') }));
    const [made, how] = inSheet(s, () => [markersMade(), window.planMode() === 'auto' ? 'auto plan' : 'by hand']);
    card.insertBefore(el('span', { className: `scplan${made ? ' has' : ''}`, textContent: made ? `${made} marker${made === 1 ? '' : 's'} · ${how}` : 'No plan yet' }), card.lastElementChild);
    return el('section', { className: 'sheetblock' }, card, colorLine(s), sheetFabricBoxes(s));
  });
  const hidden = manual ? [] : buildSheets().hidden;
  const issues = coverage(sheets);
  // What was answered in step 3, in one row: a chip per answer and one button to go back and change them.
  const answered = (what, answer) => el('span', { className: 'choicechip' }, el('span', { textContent: what }), el('b', { textContent: answer }));
  const chips = [
    ...(interliningAsked() && liningAnswer() ? [answered('Interlining', liningAnswer() === 'con' ? 'Merged with the CON sheets'
      : !interliningQuestion() ? 'On its own sheet' : liningAnswer() === 'yes' ? 'Merged into one sheet' : 'Separate sheets')] : []),
    ...(cordQuestion() && cordMerge ? [answered('Cordura', cordMerge === 'yes' ? 'With the CON sheets' : 'On its own sheet')] : []),
  ];
  const choice = !chips.length ? '' : el('div', { className: 'choicebar' },
    el('span', { className: 'choicehead', textContent: 'Your choices in step 3' }), ...chips,
    el('button', { type: 'button', className: 'btn small choicechange', textContent: 'Change', onclick: () => goStep(3) }));
  const formOpen = manual ? Boolean(manForm) : Boolean(newForm);
  $('patTabs').replaceChildren(
    modeSwitch(),
    manual ? '' : choice,
    el('div', { className: 'fabtop' }, el('p', { className: 'hint', textContent: 'To change a fabric, click its box, type the right code and press Enter. To change the colors of a sheet, use its Colors line.' }),
      manual && !sheets.length ? '' : el('button', { type: 'button', className: 'btn small', textContent: formOpen ? 'Cancel new sheet' : '+ New sheet', 'aria-expanded': String(formOpen),
        title: manual ? 'Make another marker sheet and choose its fabrics and colors' : 'Make another marker sheet and choose its colors',
        onclick: () => { if (manual) manForm = manForm ? null : freshManForm(); else if (newForm) newForm = null; else openNewForm(); renderSheetTabs(sheetList()); } }),
      el('button', { type: 'button', className: 'btn small cmpbtn', 'aria-pressed': String(compareOpen()), textContent: compareOpen() ? 'Hide POs and BOMs' : 'View POs and BOMs side by side',
        title: 'This page moves to the left and the PO and BOM screenshots show on the right', onclick: () => showCompare(!compareOpen()) })),
    colorMsg ? el('p', { className: 'colormsg', role: 'status', textContent: colorMsg }) : '',
    manual && !sheets.length ? '' : coverageBox(issues),
    manual ? (manForm ? manualSheetForm() : '') : newForm ? newSheetForm() : '',
    el('div', { className: 'sheetblocks', 'aria-label': 'Sheets', role: 'group' }, ...blocks),
    hidden.length ? el('div', { className: 'hiddensheets' }, el('span', { textContent: 'Taken out:' }),
      ...hidden.map((s) => el('button', { type: 'button', className: 'btn small', textContent: `Bring back ${s.name}`, title: `Put ${s.name} back with the colors the app suggested`, onclick: () => restoreSheet(s) }))) : '');
  renderSteps();
}

// ---- auto suggestion or manual sheets (step 4) ----
let manForm = null;   // the manual sheet form while it is open: { id ('' for a new sheet), name, named, slots, colors }
const KIND_TONES = { shell: ['green', 'Shell'], contrast: ['blue', 'Contrast'], cordura: ['amber', 'Cordura'], inter: ['purple', 'Interlining'], mixed: ['green', 'Mixed fabrics'] };
// The icon color and label of a sheet. A manual sheet can have any name, so it goes by its fabrics.
const sheetTone = (sheet) => (sheet.manual ? KIND_TONES[sheet.kind] : sheetKind(sheet.name));

function modeSwitch() {
  const manual = manualMode();
  const option = (on, value, title, text) => el('button', { type: 'button', className: `modecard${on ? ' on' : ''}`, 'aria-pressed': String(on),
    onclick: () => {
      if (on) return;
      if (value) sheetValues.sheetmode = value; else delete sheetValues.sheetmode;
      newForm = null; manForm = null; colorMsg = ''; addOpen.clear();
      colorsChanged();
    } },
    el('span', { className: 'modedot' }), el('span', { className: 'modetext' }, el('b', { textContent: title }), el('small', { textContent: text })));
  const n = buildSheets().shown.length, mine = manualSheets().length;
  return el('div', { className: 'modeswitch', role: 'group', 'aria-label': 'How the sheets are made' },
    option(!manual, '', 'Auto suggestion', `The app makes the sheets from the pattern and the BOM (${n} sheet${n === 1 ? '' : 's'}).`),
    option(manual, 'manual', 'Manual', `You make the sheets. Put any fabrics together, or all in one sheet${mine ? ` (${mine} made)` : ''}.`));
}

// A new form starts with everything that is not in a sheet yet. With no sheets: all fabrics, all colors.
function freshManForm() {
  const sheets = manualSheets(), all = colorsOfList(pos);
  const free = (slot, c) => !sheets.some((s) => slotsOf(s).includes(slot) && sheetColors(s).includes(c));
  const slots = manualFabrics().map((f) => f.slot).filter((slot) => all.some((c) => free(slot, c)));
  return { id: '', name: '', named: false, slots: new Set(slots), colors: new Set(all.filter((c) => slots.some((slot) => free(slot, c)))) };
}
function editManForm(sheet) {
  manForm = { id: sheet.id, name: sheet.name, named: true, slots: new Set(slotsOf(sheet)), colors: new Set(sheetColors(sheet)) };
  colorMsg = '';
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
function manualSheetForm() {
  const f = manForm;
  const fabrics = manualFabrics(), all = colorsOfList(pos);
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
      const list = Array.isArray(sheetValues.mansheets) ? sheetValues.mansheets : [];
      const entry = { id: f.id || `man_${(sheetValues.nextman = (Number(sheetValues.nextman) || 0) + 1)}`, name: clean, slots: [...f.slots], colors: [...f.colors] };
      sheetValues.mansheets = f.id ? list.map((m) => (m.id === f.id ? entry : m)) : [...list, entry];
      colorMsg = f.id ? `${clean} is saved.` : `${clean} was made. Click it below to open it.`;
      manForm = null;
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
      manualSheets().length ? el('button', { type: 'button', className: 'btn small', textContent: 'Cancel', onclick: () => { manForm = null; redraw(); } }) : '', err));
}

// ---- changing the colors of a sheet, and adding sheets (step 4) ----
// A sheet holds PO colors. The app suggests them; the user can remove a color, add one, make a new sheet or take a
// sheet out. A color moves: adding it to a sheet takes it out of the other sheet of that fabric, so it is not cut
// twice. coverage() then checks that no PO color is left out.
let addOpen = new Set();   // sheets whose "+ Add color" choices are open
let newForm = null;        // the "+ New sheet" form while it is open: { kind, name, named, colors }
let colorMsg = '';         // what the last change did

function colorLine(sheet) {
  const own = sheetColors(sheet);
  const chip = (c) => el('span', { className: 'colchip' }, el('span', { textContent: `${colorLabel(c)} · ${pcsOfColors([c], sheet.pos || pos).toLocaleString()} pcs` }),
    el('button', { type: 'button', textContent: '×', title: `Take PO color ${colorLabel(c)} out of ${sheet.name}`, 'aria-label': `Take PO color ${colorLabel(c)} out of ${sheet.name}`, onclick: () => removeColor(sheet, c) }));
  const open = addOpen.has(sheet.id);
  const peers = sheetList().filter((s) => s.id !== sheet.id && shareSlot(s, sheet));
  const choices = colorsOfList(pos).filter((c) => !own.includes(c)).map((c) => {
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
function coverageBox(issues) {
  if (!issues.length) return el('div', { className: 'covok', role: 'status', textContent: '✓ Every PO color is in exactly one sheet for each fabric.' });
  return el('div', { className: 'covwarn', role: 'alert' }, el('strong', { textContent: issuesTitle(issues) }),
    el('p', { className: 'cvsum', textContent: issuesSummary(issues) }), el('ul', { className: 'cvlist' }, ...issues.map((line) => issueItem(line, true))));
}

// One card for each thing to check: what is wrong, why it matters, the facts, and what to do (with a button to the step).
const issuesSummary = (issues) => `${issues.length === 1 ? '1 thing' : `${issues.length} things`} to check. They are warnings: you can go on, but what they name would be left out or cut twice.`;
function issueItem(line, canGo) {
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

function colorsChanged() {
  saveState();
  renderPatSummary();
  refreshOpenSheets();
}
// Keeps the colors of a sheet (an empty list takes an app sheet out, and deletes one the user added).
function storeColors(sheet, colors) {
  const keep = [...new Set(colors)];
  if (sheet.manual) {
    sheetValues.mansheets = (sheetValues.mansheets || []).filter((m) => m.id !== sheet.id || keep.length);
    const m = sheetValues.mansheets.find((x) => x.id === sheet.id);
    if (m) m.colors = keep; else if (sheetValues.plans) delete sheetValues.plans[sheet.id];
    return;
  }
  if (sheet.added) {
    sheetValues.newsheets = (sheetValues.newsheets || []).filter((n) => n.id !== sheet.id || keep.length);
    const n = sheetValues.newsheets.find((x) => x.id === sheet.id);
    if (n) n.colors = keep; else if (sheetValues.plans) delete sheetValues.plans[sheet.id];
    return;
  }
  const edits = { ...(sheetValues.sheetedit || {}) };
  const same = keep.length === sheet.autoColors.length && sheet.autoColors.every((c) => keep.includes(c));
  if (same) delete edits[sheet.id]; else edits[sheet.id] = keep;
  sheetValues.sheetedit = edits;
}
// Takes `colors` out of the other sheets of the same fabric. Returns what moved, or null when the user said no.
async function claimColors(target, colors) {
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
const movedText = (moves) => (moves.length ? `, taken out of ${moves.map((m) => m.s.name).join(', ')}` : '');

async function addColors(sheet, colors) {
  colorMsg = '';
  const moves = await claimColors(sheet, colors);
  if (!moves) return;
  const own = sheetColors(sheet);
  storeColors(sheet, [...own, ...colors]);
  colorMsg = `PO color ${colors.map(colorLabel).join(', ')} added to ${sheet.name}${movedText(moves)}.`;
  colorsChanged();
}
async function removeColor(sheet, color) {
  colorMsg = '';
  const left = sheetColors(sheet).filter((c) => c !== color);
  if (!left.length) {
    const ok = await askBox({ title: sheet.added ? 'Delete this sheet?' : 'Take this sheet out?', tone: 'amber', icon: 'trash', ok: sheet.added ? 'Delete the sheet' : 'Take it out', cancel: 'Keep it',
      text: `${colorLabel(color)} is the only color of ${sheet.name}. ${sheet.added ? 'The sheet is deleted, with its marker plan.' : 'The sheet is taken out of the list. You can bring it back.'}` });
    if (!ok) return;
  }
  storeColors(sheet, left);
  colorMsg = left.length ? `PO color ${colorLabel(color)} taken out of ${sheet.name}. Add it to another sheet, or it will not be cut.` : `${sheet.name} is ${sheet.added ? 'deleted' : 'taken out'}.`;
  colorsChanged();
}
async function removeSheet(sheet) {
  colorMsg = '';
  const ok = await askBox({ title: 'Delete this sheet?', tone: 'amber', icon: 'trash', ok: 'Delete the sheet', cancel: 'Keep it',
    text: `${sheet.name} is deleted, with its marker plan. Its PO colors will be in no sheet of this fabric until you add them to another sheet.` });
  if (!ok) return;
  storeColors(sheet, []);
  colorMsg = `${sheet.name} is deleted.`;
  colorsChanged();
}
// Back to the colors the app suggested (also brings back a sheet that was taken out).
async function restoreSheet(sheet) {
  colorMsg = '';
  const moves = await claimColors(sheet, sheet.autoColors);
  if (!moves) return;
  sheetValues.sheetedit = { ...(sheetValues.sheetedit || {}) };
  delete sheetValues.sheetedit[sheet.id];
  colorMsg = `${sheet.name} has the colors the app suggested again${movedText(moves)}.`;
  colorsChanged();
}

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
  return colorsOfList(pos).filter((c) => !list.some((s) => sheetColors(s).includes(c)));
}
function openNewForm(kind = kindsAvailable()[0]) {
  if (!kind) { colorMsg = 'There is no fabric in the pattern details to make a sheet for.'; return; }
  newForm = { kind, name: freeName(kind), named: false, colors: new Set(uncoveredColors(kind)) };
}
// The name always says its fabric (SHELL, CON, CORDURA, INTER), so the sheet gets the right icon and color.
function cleanName(kind, text) {
  let name = String(text || '').replace(/[^\w ().+-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24);
  const word = { shell: /shell/i, contrast: /con/i, cordura: CORDURA, inter: /inter/i }[kind];
  if (name && !word.test(name)) name = `${KIND_NAMES[kind][1]} ${name}`.slice(0, 24);
  return name;
}
function newSheetForm() {
  const f = newForm;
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
      const id = `new_${(sheetValues.nextnew = (Number(sheetValues.nextnew) || 0) + 1)}`;
      sheetValues.newsheets = [...(sheetValues.newsheets || []), { id, kind: f.kind, name: clean, colors: [...f.colors] }];
      const sheet = sheetList().find((s) => s.id === id);
      const moves = sheet ? await claimColors(sheet, [...f.colors]) : null;
      if (!moves) {   // the user said no, or the sheet has nothing to hold
        sheetValues.newsheets = sheetValues.newsheets.filter((n) => n.id !== id);
        if (!sheet) err.textContent = 'This sheet has no fabric to hold in the pattern details.';
        return;
      }
      colorMsg = `${clean} was made with PO color ${[...f.colors].map(colorLabel).join(', ')}${movedText(moves)}. Click it below to open it.`;
      newForm = null;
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
      ...colorsOfList(pos).map((c) => el('button', { type: 'button', className: `colpick${f.colors.has(c) ? ' on' : ''}${free.includes(c) ? ' free' : ''}`, 'aria-pressed': String(f.colors.has(c)),
        title: free.includes(c) ? `${colorLabel(c)} is in no ${KIND_NAMES[f.kind][0]} sheet yet` : `${colorLabel(c)} is now in ${owners(c).join(', ')}. It moves to the new sheet.`,
        onclick: () => { if (f.colors.has(c)) f.colors.delete(c); else f.colors.add(c); renderSheetTabs(sheetList()); } },
        el('b', { textContent: `${f.colors.has(c) ? '✓ ' : ''}${colorLabel(c)}` }), el('small', { textContent: `${pcsOfColors([c]).toLocaleString()} pcs · ${free.includes(c) ? 'in no sheet' : `in ${owners(c).join(', ')}`}` })))),
    el('div', { className: 'newrow' }, el('button', { type: 'button', className: 'btn small primary', textContent: 'Make the sheet', onclick: create }),
      el('button', { type: 'button', className: 'btn small', textContent: 'Cancel', onclick: () => { newForm = null; renderSheetTabs(sheetList()); } }), err));
}

// The fabrics of one sheet: one box per fabric-color, filled from the BOM. A wrong one is typed over.
const sheetCols = (sheet) => [...(slotsOf(sheet).includes('shell') ? [{ label: 'Main fabric', slot: 'shell', pick: shellRow, main: true }] : []),
  ...sheet.rows.filter((r) => sheet.kind !== 'shell' && r.kind !== 'shell')
    .filter((r) => !r.fromBom || (sheet.pos || pos).some((p) => readFabric(p.color, devRow(r.dev), slotOf(r))))   // from the BOM: only where it is used
    .sort((a, b) => a.dev.localeCompare(b.dev))
    .map((r) => ({ label: r.kind === 'lining' && r.code ? `${r.name} · ${r.code}` : r.name, slot: slotOf(r), pick: devRow(r.dev), main: false, bom: Boolean(r.fromBom) }))];
function sheetFabricBoxes(sheet) {
  const cols = sheetCols(sheet);
  const list = sheet.pos || pos;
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
const compareOpen = () => document.body.classList.contains('split');
function showCompare(open) {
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
// It closes when the user leaves the Create job page, or goes back to the single / multiple choice.
window.addEventListener('hashchange', () => { if (compareOpen() && !/^#\/?create$/.test(location.hash)) showCompare(false); });
window.addEventListener('jobmode', () => { if (compareOpen() && $('flow').hidden) showCompare(false); });
function drawCompare(force = false) {
  const pane = $('cmpPane');
  const list = [...pos].sort(byContract);
  const key = JSON.stringify([list.map((p) => [p.id, p.contract, p.color, p.image]), boms.map((b) => [b.id, b.name, b.image])]);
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
    panel('BOMs', boms.length, 'boms', boms.length ? boms.map((b) => shot(b, b.name, `BOM ${b.name}`)) : [el('div', { className: 'cmpnone', textContent: 'No BOM uploaded' })]));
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
  const fixes = { ...(sheetValues.fabfix || {}) };
  const old = oldSlotOf(col.slot);
  for (const color of colors) for (const slot of [col.slot, ...(old ? [old] : [])]) delete fixes[`${slot}|${digitsOf(color)}`];
  for (const color of value ? colors : []) {
    const at = bomColumn(color), read = readFabric(color, col.pick);
    // Confirming the main row where the BOM did not say which is main is kept, so the warning goes.
    const sure = !col.main || !at || Boolean(mainRow(at.rows));
    if (!sure || !read || value !== `${read.dev}-${read.code}`) fixes[`${col.slot}|${digitsOf(color)}`] = value;
  }
  sheetValues.fabfix = fixes;
  saveState();
  renderPatSummary();
  refreshOpenSheets();
}

// Sheet tabs that are open show the change; one whose sheet no longer exists is closed.
const openTabs = new Set<any>();
function refreshOpenSheets() {
  for (const tab of openTabs) {
    if (tab.closed) { openTabs.delete(tab); continue; }
    if (!tab.showSheet) continue;   // still loading: it takes the sheets as they are when it asks
    const i = sheetList().findIndex((s) => s.id === tab.sheetId);
    if (i < 0) { tab.close(); openTabs.delete(tab); } else if (tab.showSheet) tab.showSheet(i);
  }
}

// Opens the sheet in a new browser tab, full screen. The tab gets a copy of the tables as they are now
// and this page's styles; all text in it was set with textContent, so it is safe to write out.
// Runs inside the sheet tab: every typed value goes back to the main page, which saves it.
// A styled dialog in place of the browser's confirm() and alert(). Returns a Promise: true for the main
// button, false for Cancel, Escape or a click outside. With cancel: null it has one button (an alert).
// It uses only its own document, so the sheet tabs get a copy of it (see openSheet).
// o: { title, text, list: [..], listTitle, ok, cancel, tone: 'green' | 'amber' | 'danger' | 'info', icon }
// With choices: [{ value, title, text, tag }] (and value: the one chosen at first) the main button returns the
// value of the chosen one. With listFirst the list is shown above the choices.
function askBox(o) {
  const ICONS = {
    switch: '<path d="M21 12a9 9 0 0 0-15-6.7L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 15 6.7l3-2.7"/><path d="M16 16h5v5"/>',
    auto: '<path d="m3 21 9-9"/><path d="M15 4V2M15 16v-2M8 9h2M20 9h2M17.8 11.8 19 13M17.8 6.2 19 5M12.2 6.2 11 5"/>',
    trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/>',
    warn: '<path d="m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3Z"/><path d="M12 9v4M12 17h.01"/>',
    info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
  };
  return new Promise((resolve) => {
    const make = (tag: string, cls?: string, text?: any): any => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
    const before: any = document.activeElement;
    const wrap = make('div', 'askwrap');
    const box = make('div', `askbox tone-${o.tone || 'green'}`);
    box.setAttribute('role', o.cancel === null ? 'alertdialog' : 'dialog');
    box.setAttribute('aria-modal', 'true');
    const icon = make('div', 'askicon');
    icon.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[o.icon] || ICONS.info}</svg>`;
    const title = make('h3', '', o.title || '');
    title.id = 'asktitle'; box.setAttribute('aria-labelledby', 'asktitle');
    box.append(icon, title);
    if (o.text) box.append(make('p', '', o.text));
    const radios = [];
    let group = null;
    if (o.choices) {
      group = make('div', 'askchoices');
      group.setAttribute('role', 'radiogroup'); group.setAttribute('aria-labelledby', 'asktitle');
      for (const c of o.choices) {
        const label = make('label', 'askchoice');
        const radio = make('input'); radio.type = 'radio'; radio.name = 'askchoice'; radio.value = c.value;
        radio.checked = c.value === o.value;
        const words = make('span'), head = make('b', '', c.title);
        if (c.tag) head.append(make('em', '', c.tag));
        words.append(head, make('small', '', c.text));
        label.append(radio, words);
        group.append(label);
        radios.push(radio);
      }
      if (!o.listFirst) box.append(group);
    }
    if (o.list && o.list.length) {
      if (o.listTitle) box.append(make('div', 'asklisttitle', o.listTitle));
      const ul = make('ul', 'asklist');
      o.list.forEach((item) => ul.append(make('li', '', item)));
      box.append(ul);
    }
    if (group && o.listFirst) box.append(group);
    const buttons = make('div', 'askbtns');
    const ok = make('button', 'askok', o.ok || 'OK'); ok.type = 'button';
    const cancel = o.cancel === null ? null : make('button', 'askcancel', o.cancel || 'Cancel');
    if (cancel) { cancel.type = 'button'; buttons.append(cancel); }
    buttons.append(ok);
    box.append(buttons);
    wrap.append(box);
    if (o.hint) {   // a Hint button in the corner (see guide.ts)
      box.dataset.hint = o.hint;
      const help = make('button', 'hintbtn askhint');
      help.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.4 1.1 2.2h5c0-.8.4-1.6 1.1-2.2A6 6 0 0 0 12 3z"/></svg><span>Hint</span>';
      help.type = 'button';
      help.tabIndex = -1;   // Enter must keep meaning the main button
      help.onmousedown = (e) => e.preventDefault();
      help.onclick = () => document.dispatchEvent(new Event('gd-hint'));
      box.append(help);
    }
    let closed = false;
    const done = (answer) => {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', key, true);
      wrap.classList.add('closing');
      setTimeout(() => wrap.remove(), 150);
      if (before && before.focus) before.focus();
      const chosen = radios.find((r) => r.checked);
      resolve(answer && o.choices ? (chosen ? chosen.value : false) : answer);
    };
    const key = (e) => {
      e.stopPropagation();   // the table under the dialog must not react to these keys
      if (e.key === 'Escape') { e.preventDefault(); done(!cancel); }
      else if (e.key === 'Enter') { e.preventDefault(); done(document.activeElement !== cancel); }
      else if (e.key === 'Tab' && cancel) {
        e.preventDefault();
        const stops = [...radios.filter((r) => r.checked), cancel, ok];
        stops[(stops.indexOf(document.activeElement) + (e.shiftKey ? stops.length - 1 : 1)) % stops.length].focus();
      }
    };
    ok.onclick = () => done(true);
    if (cancel) cancel.onclick = () => done(false);
    wrap.addEventListener('mousedown', (e) => { if ((e.target as any) === wrap) done(!cancel); });
    document.addEventListener('keydown', key, true);
    document.body.append(wrap);
    (radios.find((r) => r.checked) || (o.safe && cancel) || ok).focus();   // on the choices, the arrow keys change the choice
  });
}
const tellBox = (title, text, tone = 'info') => askBox({ title, text, ok: 'OK', cancel: null, tone, icon: tone === 'info' ? 'info' : 'warn' });

// This is text that the sheet tab runs as it is. Nothing compiles it, so it must be plain JavaScript:
// no TypeScript (no `as any`, no type notes). One such word stops every button on the sheet tab.
const SHEET_TAB_SCRIPT = `// Download Excel (top right): this sheet, or all sheets in one file.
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
document.addEventListener('dblclick', (e) => showFormula(e.target.closest('td')));`;
// Excel-like use of the marker plan, run inside the sheet tab: move with the keys, select a block,
// clear, copy and paste many cells, fill colors, undo. Every change is saved through the main page.
function markerGrid() {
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

// The sheet tabs inside a sheet: the same buttons as on this page, with the open sheet lit.
// The numbers at the top of a sheet tab. Only what does not change while the sheet is open.
const sheetKpis = (sheet) => inSheet(sheet, () => {
  const list = sheetPos();
  const pcs = list.reduce((n, p) => n + rowTotal(p), 0);
  const [tone, kind] = sheetTone(sheet);
  let fcs = [];
  try { fcs = boms.length ? fabricColors() : []; } catch { fcs = []; }
  const sizes = inOrder([...new Set(list.flatMap((p) => Object.keys(p.sizes)))].map(Number).filter(Number.isFinite));
  const qmax = Math.max(0, ...fcs.map((fc) => fc.qty || 0));
  return el('div', { className: 'kpis sheetkpis' },
    kpi(kind === 'Interlining' ? 'layers' : 'step4', tone === 'gray' ? 'green' : tone, 'Fabric', kind, sheet.merged ? `${sheet.merged} interlining rows merged` : 'this sheet'),
    kpi('pieces', 'blue', 'Pieces to cut', pcs.toLocaleString(), `${list.length} PO${list.length === 1 ? '' : 's'}`),
    kpi('palette', 'purple', 'Fabric-colors', fcs.length || '–', fcs.map((fc) => fc.name).join(' · ').slice(0, 60)),
    kpi('sizes', 'amber', 'Sizes', sizes.length, sizes.length ? `size ${sizeName(sizes[0])} to ${sizeName(sizes[sizes.length - 1])}${qmax ? ` · Qty up to ${qmax} m` : ''}` : ''));
});
function sheetNav(sheets, current) {
  return el('div', { className: 'sheettabs sheetnav' }, el('div', { className: 'tabbar', role: 'group', 'aria-label': 'Sheets' },
    ...sheets.map((s, i) => {
      const b = el('button', { type: 'button', className: `stab ${sheetTone(s)[0]}${i === current ? ' on' : ''}${sheetIsDone(s) ? ' done' : ''}`, textContent: s.name,
        title: i === current ? `${s.name} (open now)` : `Show ${s.name}` });
      b.dataset.sheet = String(i);
      if (i === current) b.setAttribute('aria-current', 'page');
      return b;
    })));
}
const DL_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 17v3h16v-3"/></svg>';
function dlButton(which, text, title) {
  const b = el('button', { type: 'button', className: `dlbtn${which === 'all' ? ' primary' : ''}`, title, innerHTML: DL_ICON });
  b.append(el('span', { className: 'dltext', textContent: text }));
  b.dataset.dl = which;
  return b;
}

// ---- finishing: Done on each sheet, then Finish job (see knowledge/saved-jobs.md) ----
function sheetIsDone(sheet) { return Boolean(sheetValues.sheetsdone?.[sheet.id]); }
function doneButtons() {
  const make = (act, text) => {
    const b = el('button', { type: 'button', className: 'donebtn', textContent: text });
    b.dataset.done = act;
    return b;
  };
  return [make('sheet', 'Done'), make('finish', 'Finish job')];
}
function paintDone(tab, sheet) {
  const on = sheetIsDone(sheet), all = sheetList().every(sheetIsDone);
  tab.document.querySelectorAll('.donebtn').forEach((b) => {
    if (b.dataset.done === 'finish') { b.hidden = !all; return; }
    b.classList.toggle('on', on);
    b.textContent = on ? '✓ Done · Undo' : 'Done';
    b.title = on ? 'This sheet is done. Press to take that back.' : 'Press when the marker plan of this sheet is finished';
  });
  tab.document.querySelector('.donebar span').textContent = on ? 'This sheet is done.' : 'Finished the marker plan of this sheet?';
}
function markJob(done) {
  return fetch(`/api/jobs/${openJobId()}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ done }) });
}
async function finishJob(tab) {
  const saved = (await flush()) && openJobId() && (await markJob(true).then((r) => r.ok, () => false));
  if (!saved) return void tab.askBox({ title: 'The job could not be finished', text: 'It could not be saved just now. Check that the app is running and press Finish job again.', cancel: null, tone: 'amber', icon: 'warn' });
  window.startNewJob();   // the finished job leaves the page; it is in the jobs table
  detach();
  sessionStorage.removeItem('jobMode');
  history.replaceState(null, '', '#/create');
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}
// Before a job is finished: with the Excel file of all sheets, or without it. All sheets done is not all work done
// (a fabric or a PO color can be in no sheet at all), so what is wrong is listed in the same question.
let finishing = false;
// The markers of a sheet that are longer than their table, in words: the warning at Done and at Finish job.
const tooLongMarkers = (sheet) => inSheet(sheet, () => {
  const calc = markerCalc();
  return markerLayout().rows.flatMap((r, i) => (calc[`lim|${r}`] ? [`${sheet.name}, marker row ${i + 1}: ${calc[`lim|${r}`]}.`] : []));
});

async function askToFinish(tab, list) {
  const issues: any[] = [...coverage(list), ...list.flatMap(tooLongMarkers).map((text) => ({ text, long: true }))];
  const answer = await tab.askBox({
    ...(issues.length
      ? { title: issues.every((line) => line.long) ? 'A marker is longer than the table' : issues.some((line) => line.long) ? 'Check these before you finish'
          : issues.every((line) => line.fabric) ? 'Check the fabrics first' : 'Not everything is in a sheet', text: 'Fix this first, or finish the job as it is.',
        listTitle: 'Check this', list: issues.map((line) => line.text), listFirst: true, ok: 'Finish anyway', tone: 'amber', icon: 'warn',
        hint: 'Read the list first. Not yet takes you back to fix it. Finish anyway finishes the job as it is.' }
      : { title: 'All sheets are done', text: 'Finish the job? It goes to your jobs table on Create job, where Edit opens it again.', ok: 'Finish job', tone: 'green',
        hint: 'To keep the Excel file, leave Download all sheets and finish chosen, then press Finish job. Not yet takes you back.' }),
    cancel: 'Not yet', value: 'download',
    choices: [
      { value: 'download', title: 'Download all sheets and finish', text: 'One Excel file with all marker sheets, the PO, the BOM and the pattern details.' },
      { value: 'skip', title: 'Finish without downloading', text: 'You can download it later: open the job again with Edit.' }],
  });
  if (!answer || finishing) return;
  finishing = true;
  try {
    if (answer === 'download') {
      const res = await window.downloadSheets(tab, true);
      if (!res.ok) return void tab.askBox({ title: 'Download failed', text: `${res.msg} The job is not finished yet. Press Finish job to try again.`, cancel: null, tone: 'amber', icon: 'warn' });
      await new Promise((resolve) => setTimeout(resolve, 1000));   // finishing closes this tab: let the browser take the file first
    }
    await finishJob(tab);
  } finally { finishing = false; }
}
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
  const done = (sheetValues.sheetsdone ||= {});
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
  } else if (await tab.askBox({ title: `${sheet.name} is done`, text: `Next sheet: ${list[next].name}`, ok: `Open ${list[next].name}`, cancel: 'Stay here', tone: 'green',
    hint: `Press Open ${list[next].name} to work on the next sheet. Stay here keeps this sheet open.` })) {
    tab.showSheet(next);
  }
};

// ---- Excel download of the sheets ----
// What a sheet shows, read from its drawn tables: text, merged cells, fills, text colors, bold
// (see sheets_xlsx.py, which writes it). The row numbers and column letters of the marker plan are left out,
// and so is the Order column (▲ ▼) of the shell fabrics table.
function readSheetForExcel(root, title, subtitle) {
  const view = root.ownerDocument.defaultView;
  const hex = (css) => {
    const m = String(css).match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?/);
    if (!m) return '';
    const a = m[4] == null ? 1 : Number(m[4]);
    if (!a) return '';
    const mix = (x) => Math.round(Number(x) * a + 255 * (1 - a));   // a see-through color, as it looks on white
    return '#' + [m[1], m[2], m[3]].map((x) => mix(x).toString(16).padStart(2, '0')).join('');
  };
  const blocks = [];
  for (const node of root.querySelectorAll(':scope > h4.subhead, :scope > p.hint, :scope > .sblock > .sbhead > h4.subhead, :scope > .sblock > p.hint, table')) {
    if (node.matches('h4')) { blocks.push({ kind: 'heading', text: node.textContent.trim() }); continue; }
    if (node.matches('p')) { blocks.push({ kind: 'note', text: node.textContent.trim() }); continue; }
    const rows = [];
    for (const tr of node.rows) {
      if (tr.classList.contains('letters') || view.getComputedStyle(tr).display === 'none') continue;
      const row = [];
      [...tr.cells].forEach((td, i) => {
        if (td.classList.contains('rowhead') || td.classList.contains('corner')) return;
        if (node.classList.contains('shtable') && (i === 0 || td.classList.contains('tlcol'))) return;
        const input = td.querySelector('input');
        const value = input ? (input.value || (td.classList.contains('layer') || td.classList.contains('mname') ? input.placeholder : '')) : td.textContent;
        const st = view.getComputedStyle(td), ist = input && view.getComputedStyle(input);
        row.push({ v: value.trim(), cs: td.colSpan, rs: td.rowSpan,
          bg: hex(st.backgroundColor) || (ist ? hex(ist.backgroundColor) : ''), fg: hex((ist || st).color),
          b: Number(st.fontWeight) >= 600 ? 1 : 0, h: td.tagName === 'TH' ? 1 : 0,
          a: st.textAlign === 'left' ? 'l' : st.textAlign === 'right' ? 'r' : '' });
      });
      if (row.length) rows.push(row);
    }
    if (rows.length) blocks.push({ kind: 'table', rows });
  }
  return { title, subtitle, blocks };
}
// The marker plan as data, for the Excel download of a SHELL sheet: the server writes it in the layout of the
// team's manual marker sheet, with formulas (see marker_xlsx.py).
function markerData() {
  const sizes = sheetSizes();
  const fcs = fabricColors();
  const lay = markerLayout();
  const typed = (k) => plan()[k] || '';
  const names = markerNames(fcs);
  const fills = {};
  for (const [k, v] of Object.entries(plan())) {
    const m = v && k.match(/^clr\|mk\|([^|]+)\|(.+)$/);
    if (!m) continue;
    const row = /^\d+$/.test(m[1]) ? lay.rows.indexOf(Number(m[1])) : m[1];
    if (row !== -1) fills[`${row}|${m[2]}`] = v;
  }
  return {
    stno: values('model').join(' / '),
    sizes,
    fabrics: fcs.map((f) => ({ key: f.d, name: f.name, type: f.type, contracts: f.contracts.join('-'),
      order: sizes.map((s) => f.order[s] || 0) })),
    markers: lay.rows.map((r) => ({
      name: typed(`mk|${r}|name`) || names[r] || '', width: typed(`mk|${r}|width`), length: typed(`mk|${r}|length`),
      layer: typed(`mk|${r}|layer`), eff: typed(`mk|${r}|eff`),
      ratio: sizes.map((s) => typed(`mk|${r}|s${s}`)), plies: fcs.map((f) => typed(`mk|${r}|pl:${f.d}`)),
      extra: Object.fromEntries(lay.cols.map((c) => [c.id, typed(`mk|${r}|${c.id}`)])),
      hidden: lay.hideRows.includes(String(r)),
    })),
    custom: lay.cols.map((c) => ({ id: c.id, title: c.title })),
    hidden_columns: lay.hideCols,
    fills,
    sizeNames: sizes.map(sizeName),
    pos: groups()[0].rows.filter((p) => sheetPos().includes(p) && (!fcs.length || fcs.some((f) => f.contracts.includes(p.contract)))).map((p) => ({ contract: p.contract || '', color: p.color || '', qty: sizes.map((s) => p.sizes[s] || '') })),
  };
}
// The PO, BOM and pattern details as sheets for the Excel file: only the original screenshots, pasted as
// they were uploaded, one under the other (see sheets_xlsx.py).
async function pictureOf(url, caption) {
  try {
    const bytes = new Uint8Array(await (await (await fetch(url)).blob()).arrayBuffer());
    let text = '';
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return { kind: 'image', caption, data: btoa(text) };
  } catch {
    return { kind: 'note', text: 'A screenshot is no longer in this browser tab.' };
  }
}
async function inputSheets(poList = onePerPicture([...pos].sort(byContract)), bomList = boms, patList = pats) {
  const sheets = [];
  const add = async (title, items, grid = false) => {
    const blocks = [];
    for (const item of items.filter((x) => x.image)) blocks.push(await pictureOf(item.image, ''));
    // The PO screenshots go in a grid of 2 or 3 columns (the server picks by their width); the others one under the other.
    if (blocks.length) sheets.push({ title, subtitle: '', blocks: grid ? [{ kind: 'gallery', images: blocks.filter((b) => b.kind === 'image') }] : blocks });
  };
  await add('PO', poList, true);
  await add('BOM', bomList);
  await add('Pattern details', patList);
  return sheets;
}

const fileName = (x) => String(x).replace(/[\\/:*?"<>|]+/g, '-').trim().slice(0, 80) || 'sheet';
async function saveXlsx(doc, sheets, name) {
  const res = await fetch('/api/sheets-xlsx', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sheets }) });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'The server could not make the Excel file.');
  const url = URL.createObjectURL(await res.blob());
  const a = doc.createElement('a');
  a.href = url; a.download = name; doc.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

// Runs fn as if the saved job were the one on this page. fn must not wait for anything: the job of the page is
// put back as soon as it returns, and nothing is saved meanwhile.
function withJob(job, fn) {
  const kept = { pos, boms, pats, patMerge, cordMerge, sheetValues, sheetCtx, restored };
  const s = job.state, have = new Set(job.images);
  const withPictures = (list, prefix) => (list || []).map((x) => ({ ...x, image: have.has(`${prefix}-${x.id}`) ? `/api/jobs/${job.id}/images/${prefix}-${x.id}` : '' }));
  restored = false;
  try {
    pos = withPictures(s.pos, 'po');
    boms = withPictures(s.boms, 'bom');
    pats = withPictures(s.pats, 'pat');
    patMerge = ['yes', 'no', 'con'].includes(s.patMerge) ? s.patMerge : '';
    cordMerge = s.cordMerge === 'yes' || s.cordMerge === 'no' ? s.cordMerge : '';
    sheetValues = s.sheetValues && typeof s.sheetValues === 'object' ? s.sheetValues : {};
    sheetCtx = null;
    return fn();
  } finally {
    ({ pos, boms, pats, patMerge, cordMerge, sheetValues, sheetCtx, restored } = kept);
  }
}

// Download in the jobs table: all sheets of a job as one Excel file, the same file as "Download all sheets"
// inside a sheet, without opening the job.
window.downloadJob = async (id) => {
  const build = () => ({
    sheets: sheetList().map((sheet) => inSheet(sheet, () => (boms.length && fabricColors().length ? { title: sheet.name, marker: markerData() } : null))).filter(Boolean),
    pictures: [onePerPicture([...pos].sort(byContract)), boms, pats] as const,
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
        const marker = inSheet(list[i], () => (boms.length && fabricColors().length ? markerData() : null));
        if (marker) {
          sheets.push({ title: list[i].name, marker });
          continue;
        }
        box.innerHTML = sheetContents(list[i]).map((node) => node.outerHTML).join('');
        sheets.push(readSheetForExcel(box, list[i].name, sheetSub(list[i], i, list.length, true)));
      }
    } finally { box.remove(); }
    if (all) sheets.push(...await inputSheets());   // after the marker sheets
    const name = all ? 'All sheets.xlsx' : `${fileName(list[now].name)}.xlsx`;
    await saveXlsx(d, sheets, name);
    return { ok: true, msg: name };
  } catch (error) {
    return { ok: false, msg: error.message || 'The Excel file could not be made.' };
  }
};

const sheetSub = (sheet, index, count, excel = false) =>
  `Sheet ${index + 1} of ${count}${sheet.merged ? ` · ${sheet.merged} interlining rows merged` : ''}${excel && sheetTables(sheet) ? ` · Cutting table ${sheetTables(sheet)}` : ''}`;

// The main page functions a sheet tab uses, run for the sheet that tab shows.
function sheetApi(tab) {
  const api = {};
  for (const name of ['markerLayout', 'layoutText', 'changeLayout', 'moveFabric', 'setSheetValue', 'applyCalc', 'cellFormula',
    'planMode', 'planHasValues', 'planHasAnything', 'planMethod', 'planShared', 'switchToManual', 'autoPlan']) {
    api[name] = (...args) => {
      const sheet = sheetList().find((s) => s.id === tab.sheetId);   // by id: the list can change while the tab is open
      return sheet ? inSheet(sheet, () => window[name](...args)) : undefined;
    };
  }
  return api;
}

// The sheet each tab shows. Kept here, so that a reload of the tab draws the same sheet again.
const sheetOfTab = new WeakMap<any, string>();

// A new tab is a page of its own (sheet.html), which asks for its sheet once it has loaded. False: there is none.
function openSheet(sheet) {
  const tab = window.open('/sheet.html', '_blank');
  if (!tab) return tellBox('The new tab was blocked', 'The browser blocked the new tab. Allow pop-ups for this page and try again.', 'amber');
  sheetOfTab.set(tab, sheet.id);
  openTabs.add(tab);
}
window.fillSheetTab = (tab) => {
  const list = sheetList(), i = list.findIndex((s) => s.id === sheetOfTab.get(tab));
  if (i < 0) return false;
  writeSheet(tab, list[i], i, list.length);
  return true;
};

// The sheet's header scrolls away, so its Hint button floats at the bottom right.
const hintFab = () => el('button', { type: 'button', className: 'hintbtn hintfab', title: 'Show me what I can use here', innerHTML: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.4 1.1 2.2h5c0-.8.4-1.6 1.1-2.2A6 6 0 0 0 12 3z"/></svg><span>Hint</span>' });

// Writes the sheet into its tab.
function writeSheet(tab, sheet, index, count) {
  const sub = sheetSub(sheet, index, count);
  const back = el('button', { type: 'button', className: 'shback', title: 'Close this sheet and go back to the steps. Everything is already saved.', innerHTML: icon('back') });
  back.append(el('span', { textContent: 'Back' }));
  const head = el('header', {}, el('div', { className: 'bar' },
    back,
    el('span', { className: `shicon shhome ${sheetTone(sheet)[0]}`, title: 'Home: step 1, POs', role: 'link', tabIndex: 0, innerHTML: icon(sheetTone(sheet)[1] === 'Interlining' ? 'layers' : 'step4') }),
    el('div', { className: 'brand' }, el('span', { className: 'shcrumb' },
      el('a', { className: 'shhome', href: '/', title: 'Home: step 1, POs', textContent: 'Marker Making' }), el('span', { textContent: ' / Marker sheets' })), el('h1', { textContent: sheet.name }), el('small', { textContent: sub })),
    el('div', { className: 'dlbtns', role: 'group', 'aria-label': 'Download Excel' },
      dlButton('one', 'Download this sheet', 'Download this sheet as an Excel file'),
      dlButton('all', 'Download all sheets', 'Download every sheet as one Excel file, one worksheet per sheet'),
      ...doneButtons())));
  const main = el('main', { className: 'sheetpage' }, sheetNav(sheetList(), index), sheetKpis(sheet), el('section', { className: 'card' },
    el('div', { className: 'tabpanel' }, ...sheetContents(sheet))),
    el('div', { className: 'donebar' }, el('span'), ...doneButtons()));
  // The styles go in as text, from what this page has already loaded. A link to the stylesheet file would break
  // after the app is updated: the file gets a new name, and this page may still be the old one.
  const css = [...document.styleSheets].map((s) => {
    try { return [...s.cssRules].map((r) => r.cssText).join('\n'); } catch { return ''; }
  }).join('\n');
  const styles = `<style>${css.replace(/<\/style/gi, '<\\/style')}</style>`;
  const title = el('title', { textContent: `${sheet.name} - Marker Making` }).outerHTML
    + el('link', { rel: 'icon', type: 'image/png', href: document.querySelector('link[rel="icon"]').href }).outerHTML;
  tab.currentSheet = index;
  tab.sheetId = sheet.id;
  openTabs.add(tab);
  tab.sheetMain = sheetApi(tab);   // what the sheet tab calls, each time for the sheet it shows
  tab.document.open();
  tab.document.write(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">${title}${styles}</head><body class="sheetbody">${head.outerHTML}${main.outerHTML}${hintFab().outerHTML}<script>${askBox.toString()}\n${SHEET_TAB_SCRIPT}\n(${markerGrid.toString()})();<\/script></body></html>`);
  tab.document.close();
  watchGuide(tab, () => nextSheetTask(tab), () => sheetBusy(tab), () => pageHints(tab.document, 'sheet'));
  tab.document.querySelector('.hintfab').onclick = () => showHint(tab);
  paintDone(tab, sheet);
  tab.sheetMain = sheetApi(tab);
  // The sheet tab draws itself again with this (after the rows are moved).
  tab.sheetPanel = () => sheetContents(sheet).map((node) => node.outerHTML).join('');
  tab.currentSheet = index;
  // A sheet tab at the top of the tab: show that sheet here, in the same browser tab.
  tab.showSheet = (i) => {
    const list = sheetList(), next = list[i];
    if (!next) return;
    const d = tab.document;
    sheet = next;
    tab.currentSheet = i;
    tab.sheetId = next.id;
    sheetOfTab.set(tab, next.id);
    d.title = `${next.name} - Marker Making`;
    d.querySelector('header h1').textContent = next.name;
    d.querySelector('header small').textContent = sheetSub(next, i, list.length);
    d.querySelector('.sheetnav').replaceWith(d.importNode(sheetNav(list, i), true));
    d.querySelector('.sheetkpis').replaceWith(d.importNode(sheetKpis(next), true));
    const [tone, kind] = sheetTone(next);
    const tile = d.querySelector('header .shicon');
    tile.className = `shicon shhome ${tone}`;
    tile.innerHTML = icon(kind === 'Interlining' ? 'layers' : 'step4');
    d.querySelector('.tabpanel').innerHTML = tab.sheetPanel();
    paintDone(tab, next);
    if (tab.sheetChanged) tab.sheetChanged();
    tab.scrollTo(0, 0);
  };
}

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
    for (const s of changed) delete sheetValues.sheetsdone?.[s.id];
    patMerge = r.value; renderPats();
  };
});
document.querySelectorAll('input[name="cordMerge"]').forEach((r) => {
  r.onchange = async () => {
    const before = cordMerge;
    if (before && before !== r.value) {
      const now = buildSheets(patMerge, before).shown, next = buildSheets(patMerge, r.value).shown;
      const ok = await askBox({ title: r.value === 'yes' ? 'Connect Cordura with the CON sheets?' : 'Give Cordura its own sheet?',
        text: `The sheets change from ${now.length} to ${next.length}. Sheet tabs that are open show the new list when you switch sheets.`,
        listTitle: 'The sheets after the change', list: next.map((sh) => sh.name),
        ok: 'Change the sheets', cancel: 'Keep as it is', tone: 'amber', icon: 'warn' });
      if (!ok) { document.querySelectorAll('input[name="cordMerge"]').forEach((x) => { x.checked = x.value === before; }); return; }
    }
    cordMerge = r.value; renderPats();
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
  if (n > 0) workers = n;
  const chip = $('reader');
  chip.hidden = false;
  chip.className = `chip ${reader === 'openrouter' ? 'ai' : 'ocr'}`;
  chip.textContent = reader === 'openrouter' ? 'Reading with AI (OpenRouter)' : 'Reading with offline OCR';
}).catch(() => {});


// ---- dashboard pieces: line icons, KPI cards, the pieces-by-size chart ----
const ICON = {
  step1: '<path d="M14 3v4a1 1 0 0 0 1 1h4"/><path d="M17 21H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7l5 5v11a2 2 0 0 1-2 2z"/><path d="M9 13h6M9 17h4"/>',
  step2: '<path d="M9 6h11M12 12h8M15 18h5"/><path d="M5 6v.01M8 12v.01M11 18v.01"/>',
  step3: '<path d="M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"/><path d="M8.6 7.6 20 18M8.6 16.4 20 6"/>',
  step4: '<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z"/>',
  table: '<path d="M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M3 10h18M10 3v18"/>',
  pieces: '<path d="M15 4 19 6l2 5-3 1v8H6v-8l-3-1 2-5 4-2a3 3 0 0 0 6 0z"/>',
  sizes: '<path d="M19.9 15.4 15.4 19.9a2 2 0 0 1-2.8 0L4.1 11.4a2 2 0 0 1 0-2.8L8.6 4.1a2 2 0 0 1 2.8 0l8.5 8.5a2 2 0 0 1 0 2.8z"/><path d="m7.5 10.5 2 2M10.5 7.5l2 2M13.5 13.5l2 2M10.5 16.5l2 2"/>',
  check: '<path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z"/><path d="m9 12 2 2 4-4"/>',
  alert: '<path d="M12 9v4M12 16v.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>',
  palette: '<path d="M12 21a9 9 0 0 1 0-18c4.97 0 9 3.58 9 8a4 4 0 0 1-4 4h-2.5a1.5 1.5 0 0 0-1 2.6A1.4 1.4 0 0 1 12 21z"/><path d="M7.5 10.5v.01M12 7.5v.01M16.5 10.5v.01"/>',
  layers: '<path d="m12 4-8 4 8 4 8-4-8-4z"/><path d="m4 12 8 4 8-4M4 16l8 4 8-4"/>',
  ruler: '<path d="M5 4h14a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-7a1 1 0 0 0-1 1v7a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z"/><path d="M4 8h2M4 12h3M4 16h2M8 4v2M12 4v3M16 4v2"/>',
  arrow: '<path d="M5 12h14M13 18l6-6-6-6"/>',
  back: '<path d="M19 12H5M11 18l-6-6 6-6"/>',
};
const icon = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name] || ''}</svg>`;
document.querySelectorAll('[data-icon]').forEach((n) => { n.innerHTML = icon(n.dataset.icon); });
// One KPI card: a colored icon tile, the label, a big value and a short line under it.
function kpi(name, tone, label, value, sub = '') {
  return el('div', { className: `kpi ${tone}` },
    el('span', { className: 'kpiicon', innerHTML: icon(name) }),
    el('div', { className: 'kpitext' }, el('span', { className: 'kpilabel', textContent: label }),
      el('b', { className: 'kpivalue', textContent: String(value) }),
      sub ? el('span', { className: 'kpisub', textContent: sub }) : ''));
}
const CHART_TONES = ['#6366f1', '#3b82c4', '#8b5cc7', '#d98a1c', '#d4537e', '#1d9e9a', '#6b7a72', '#a3c43a', '#e0603a', '#5b5fd6', '#c9a227', '#9c4f8f'];
// Pieces by size, one stacked bar per size, one color per PO.
function renderChart() {
  const rows = [...pos].sort(byContract);
  const sizes = inOrder([...new Set(rows.flatMap((p) => Object.keys(p.sizes)))]
    .filter((sz) => rows.some((p) => Number(p.sizes[sz]) > 0)));
  $('sizeChart').hidden = !sizes.length;
  if (!sizes.length) return;
  const totals = sizes.map((sz) => rows.reduce((n, p) => n + (Number(p.sizes[sz]) || 0), 0));
  const max = Math.max(...totals), top = sizes[totals.indexOf(max)];
  const all = totals.reduce((a, b) => a + b, 0);
  $('chartSub').textContent = `${all.toLocaleString()} pieces · most in size ${sizeName(top)} (${max.toLocaleString()})`;
  $('chartLegend').replaceChildren(...rows.map((p, i) => el('span', { className: 'lg' },
    el('i', { style: `background:${CHART_TONES[i % CHART_TONES.length]}` }), el('span', { textContent: p.contract || p.name || `PO ${i + 1}` }))));
  $('chartBars').replaceChildren(...sizes.map((sz, j) => {
    const stack = el('div', { className: 'stack', style: `height:${Math.max(2, totals[j] / max * 100)}%` },
      ...rows.map((p, i) => {
        const q = Number(p.sizes[sz]) || 0;
        return q ? el('span', { style: `flex:${q};background:${CHART_TONES[i % CHART_TONES.length]}`, title: `${p.contract} · size ${sizeName(sz)}: ${q.toLocaleString()}` }) : '';
      }));
    return el('div', { className: `col${sz === top ? ' top' : ''}` },
      el('div', { className: 'track' }, el('span', { className: 'cv', textContent: totals[j].toLocaleString() }), stack), el('span', { className: 'cx', textContent: sizeName(sz) }));
  }));
}
// The KPI rows of steps 2, 3 and 4.
function renderKpis() {
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const bomRows = boms.reduce((n, b) => n + (b.sections || []).reduce((m, sct) => m + (sct.rows || []).length, 0), 0);
  const colors = new Set(boms.flatMap((b) => (b.colors || []).map((c) => c.code)));
  $('kpis2').replaceChildren(...(boms.length ? [
    kpi('step2', 'blue', 'BOMs', boms.length, boms.map((b) => b.name).join(' · ').slice(0, 60)),
    kpi('layers', 'purple', 'Fabric rows', bomRows, `from ${plural(boms.length, 'BOM')}`),
    kpi('palette', 'amber', 'Colors', colors.size, [...colors].join(' · ').slice(0, 60)),
    mergedGroups().size && !bomMissing().length ? kpi('check', 'green', 'Shell fabric-colors', mergedGroups().size, [...mergedGroups().values()].map((g) => g.name).join(' · ').slice(0, 60))
      : kpi('alert', 'warn', 'Shell fabric-colors', mergedGroups().size || '?', 'a PO color is in no BOM'),
  ] : []));
  const fab = pats.flatMap((t) => fabricRows(t));
  const lining = fab.filter(isInterlining).length;
  const ready = pats.length && patAnswered();
  $('kpis3').replaceChildren(...(pats.length ? [
    kpi('step3', 'blue', 'Pattern files', pats.length, pats.map((t) => t.name).join(' · ').slice(0, 60)),
    kpi('layers', 'purple', 'Fabric rows', fab.length - lining, 'shell, contrast and others'),
    kpi('palette', 'amber', 'Interlining rows', lining, interliningAsked() ? (liningAnswer() ? (liningAnswer() === 'con' ? 'with the CON sheets' : !interliningQuestion() ? 'own sheet' : liningAnswer() === 'yes' ? 'merged into one sheet' : 'kept separate') : 'answer the question below') : ''),
    ready ? kpi('step4', 'green', 'Sheets needed', buildSheets().shown.length, 'SHELL, contrast colors, interlining') : kpi('alert', 'warn', 'Sheets needed', '?', 'answer the questions below'),
  ] : []));
  const pcs = pos.reduce((n, p) => n + rowTotal(p), 0);
  $('kpis4').replaceChildren(...(ready ? [
    kpi('step4', 'green', 'Sheets', sheetList().length, 'click one to open it'),
    kpi('pieces', 'blue', 'Pieces to cut', pcs.toLocaleString(), `${plural(pos.length, 'PO')}`),
    kpi('palette', 'purple', 'Fabric-colors', mergedGroups().size || '–', 'shell fabric-colors'),
  ] : []));
}
// The kind of fabric a sheet is for, from its name: its icon color and label on the step 4 cards.
function sheetKind(name) {
  if (/^inter\b/i.test(name) || INTERLINING.test(name)) return ['purple', 'Interlining'];
  if (/shell/i.test(name)) return ['green', 'Shell'];
  if (CORDURA.test(name)) return ['amber', 'Cordura'];
  if (/con/i.test(name)) return ['blue', 'Contrast'];
  return ['gray', 'Fabric'];
}

// ---- steps: one step on screen at a time, in the order of the work ----
// How checking works is set on the Settings page, for everyone.
async function loadChecks() {
  try {
    const res = await fetch('/api/check-settings');
    if (!res.ok) return;
    checks = await res.json();
  } catch { return; }   // what was loaded before stays
  renderSteps();
}
window.addEventListener('checks-changed', loadChecks);

// With a step's checking off, it passes as soon as it has what it needs. Turned on again, what passed
// that way has to be approved by a person.
function passUnchecked() {
  if (!checks) return;
  const before = [bomApproval, patApproval];
  if (checks.bomCheck === 'on') { if (bomApproval?.skipped) bomApproval = null; }
  else if (!isBomApproved() && isApproved() && boms.length && !bomMissing().length) bomApproval = { at: stamp(), sig: bomSig(), skipped: true };
  if (checks.patCheck === 'on') { if (patApproval?.skipped) patApproval = null; }
  else if (!isPatApproved() && isApproved() && isBomApproved() && pats.length && patAnswered()) patApproval = { at: stamp(), sig: patSig(), skipped: true };
  if (before[0] !== bomApproval || before[1] !== patApproval) queueMicrotask(saveState);
}

// A step opens when the one before it is done: approve the POs → BOMs → pattern details
// (and the interlining answer) → table length and the sheets. Going back is always possible.
let step = Number(sessionStorage.getItem('poStep')) || 1;
function stepStates() {
  const approved = isApproved();
  // "read" = the step has what it needs; "done" = it is also approved (by a person, unless that checking is off).
  const bomRead = approved && boms.length > 0 && !bomMissing().length;
  const bomDone = bomRead && isBomApproved();
  const patRead = bomDone && pats.length > 0 && patAnswered();
  const patDone = patRead && isPatApproved();
  return { 1: { open: true, done: approved }, 2: { open: approved, done: bomDone, read: bomRead },
    3: { open: bomDone, done: patDone, read: patRead, ask: pats.length > 0 && !patAnswered() }, 4: { open: patDone, done: patDone } };
}
function renderSteps() {
  if (!restored) return;
  if (bomApproval && !isBomApproved()) { bomApproval = null; bomNote = 'Approval was withdrawn because the BOMs changed. Approve them again.'; }
  if (patApproval && !isPatApproved()) { patApproval = null; patNote = 'Approval was withdrawn because the pattern details changed. Approve them again.'; }
  passUnchecked();
  const bomOff = checks?.bomCheck === 'off', patOff = checks?.patCheck === 'off';
  const st = stepStates();
  if (!st[step] || !st[step].open) step = [4, 3, 2, 1].find((n) => st[n].open);
  if (compareOpen()) { if (step === 4) drawCompare(); else showCompare(false); }   // the split view is for the marker sheets only
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const pcs = pos.reduce((n, p) => n + rowTotal(p), 0);
  const sheets = st[3].read ? sheetList().length : 0;
  const summary = {
    1: isApproved() ? `${plural(pos.length, 'PO')} · ${pcs.toLocaleString()} pcs · checked`
      : pos.length ? `${plural(pos.length, 'PO')} · not checked yet` : 'Upload PO screenshots',
    2: !st[2].open ? 'After the PO table is checked'
      : st[2].done ? `${plural(boms.length, 'BOM')} · ${plural(mergedGroups().size, 'shell fabric-color')} · ${bomOff ? 'checking off' : 'approved'}`
      : st[2].read ? `${plural(boms.length, 'BOM')} · not approved yet`
      : boms.length ? 'A PO color is in no BOM' : 'Upload BOM screenshots',
    3: !st[3].open ? (bomOff ? 'After the BOMs are uploaded' : 'After the BOMs are approved')
      : st[3].done ? `${plural(sheets, 'sheet')} needed · ${patOff ? 'checking off' : 'approved'}` : st[3].read ? `${plural(sheets, 'sheet')} needed · not approved yet`
      : st[3].ask ? 'Answer the questions' : 'Upload pattern details',
    4: !st[4].open ? (patOff ? 'After the pattern details are uploaded' : 'After the pattern details are approved')
      : `${plural(sheets, 'sheet')} ready to open${coverage().length ? ' · check the warning' : ''}`,
  };
  const notes = {
    2: st[2].done ? (bomOff ? 'BOM checking is off. Next: the pattern details.' : 'Approved. Next: the pattern details.') : st[2].read ? (bomNote || 'Check the BOMs against the originals, then approve them to go on.') : boms.length ? 'Upload the BOM that has the missing color to go on.' : 'Upload the BOM screenshots to go on.',
    3: st[3].done ? `${patOff ? 'Checking is off' : 'Approved'}: ${plural(sheets, 'sheet')} needed. Next: the marker sheets.` : st[3].read ? (patNote || 'Check the pattern details against the originals, then approve them to go on.') : st[3].ask ? 'Answer the questions to go on.' : 'Upload the pattern details screenshots to go on.',
    4: 'Click a sheet to open it in a new tab. Type the table length of each fabric there.',
  };
  for (const n of [1, 2, 3, 4]) {
    const b = $(`stepbtn${n}`);
    b.classList.toggle('active', n === step);
    b.classList.toggle('done', st[n].done);
    b.classList.toggle('locked', !st[n].open);
    if (n === step) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
    b.setAttribute('aria-disabled', String(!st[n].open));
    b.querySelector('.sn').textContent = st[n].done ? '✓' : String(n);
    b.title = st[n].open ? summary[n] : `Locked. Opens ${summary[n].replace(/^After/, 'after')}`;
    $(`sum${n}`).textContent = summary[n];
    $(`step${n}`).classList.toggle('active', n === step);
    if (notes[n]) $(`note${n}`).textContent = notes[n];
    const next = $(`next${n}`);
    if (next) { next.disabled = !st[n].done; next.title = st[n].done ? '' : 'Finish this step first'; }
  }
  $('approveBom').hidden = st[2].done || bomOff; $('revokeBom').hidden = !st[2].done || bomOff;
  $('approveBom').disabled = !st[2].read; $('approveBom').title = st[2].read ? '' : 'Upload the BOMs that cover every PO color first';
  $('approvePat').hidden = st[3].done || patOff; $('revokePat').hidden = !st[3].done || patOff;
  $('approvePat').disabled = !st[3].read; $('approvePat').title = st[3].read ? '' : 'Upload the pattern details and answer the questions first';
  renderKpis();
  const doneCount = [1, 2, 3, 4].filter((n) => st[n].done).length;
  $('progText').textContent = `${doneCount} of 4 steps done`;
  $('progFill').style.width = `${doneCount * 25}%`;
  $('crumbStep').textContent = $(`stepbtn${step}`).querySelector('.st').textContent;
  $('crumbCount').textContent = `Step ${step} of 4`;
  sessionStorage.setItem('poStep', String(step));
}
// Approving the BOMs and the pattern details: a person checks them against the originals, like the PO table.
$('approveBom').onclick = () => { if (!stepStates()[2].read) return; bomApproval = { at: stamp(), sig: bomSig() }; bomNote = ''; renderSteps(); saveState(); };
$('revokeBom').onclick = () => { bomApproval = null; bomNote = 'Approval withdrawn.'; renderSteps(); saveState(); };
$('approvePat').onclick = () => { if (!stepStates()[3].read) return; patApproval = { at: stamp(), sig: patSig() }; patNote = ''; renderSteps(); saveState(); };
$('revokePat').onclick = () => { patApproval = null; patNote = 'Approval withdrawn.'; renderSteps(); saveState(); };

// ---- the Hint button: the next thing to do on the screen that is open (see guide.ts) ----
const showing = (node) => Boolean(node) && [node].flat().some((n) => n.getClientRects().length);
const task = (id, target, title, text) => (showing(target) ? { id, target, title, text } : null);
let sheetWaysShown = '';   // the job whose Auto suggestion / Manual switch has been pointed out
function nextTask() {
  const page = location.hash.replace(/^#\/?/, '');
  if (page === 'dashboard') {
    return task('dashboard', document.querySelector('.navlink[data-page="create"]:not([hidden])'), 'Start here', 'Open Create job to make a new marker job, or to go on with one.');
  }
  if (page !== 'create' || !restored) return null;
  if (!$('chooser').hidden) {
    return task('choose', [$('singleBtn'), $('multiBtn')], 'Start a job', 'Choose Single PO or Multiple POs. To go on with an old job, press Edit under Your jobs.');
  }
  const st = stepStates();
  if (step === 1) {
    if (!pos.length) return task('po-upload', $('drop'), 'Add your PO screenshots', 'Click here to choose them, drag them in, or press Ctrl+V to paste.');
    if (!st[1].done) return task('po-check', $('checkPos'), 'Check the table', 'Press here and compare each PO with its screenshot.');
    return task('po-next', $('next1'), 'Go to the BOM', 'The PO table is checked. Press Next step.');
  }
  if (step === 2) {
    if (!boms.length) return task('bom-upload', $('bomDrop'), 'Add the BOM screenshots', 'Click here to choose them, drag them in, or press Ctrl+V to paste.');
    const missing = [...new Set(bomMissing().map((p) => p.color || '(no color)'))];
    if (missing.length) return task('bom-missing', $('bomDrop'), 'One more BOM is needed', `No BOM shows the color ${missing.join(', ')}. Add the BOM that has it.`);
    if (!st[2].done) return task('bom-approve', $('approveBom'), 'Check the BOMs', 'Compare them with your screenshots. When they are right, press Approve BOMs.');
    return task('bom-next', $('next2'), 'Go to the pattern details', 'The BOMs are ready. Press Next step.');
  }
  if (step === 3) {
    if (!pats.length) return task('pat-upload', $('patDrop'), 'Add the pattern details', 'Click here to choose the screenshot, or drag it in.');
    if (!patAnswered()) {
      return task('pat-ask', !liningAnswer() && showing($('patAsk')) ? $('patAsk') : $('cordAsk'), 'Answer this question', 'Choose one. It decides how many sheets are made.');
    }
    if (!st[3].done) return task('pat-approve', $('approvePat'), 'Check the pattern details', 'Look at the list of sheets needed. When it is right, press Approve pattern details.');
    return task('pat-next', $('next3'), 'Go to the marker sheets', 'Press Next step.');
  }
  const tabs = $('patTabs');
  // Before any sheet is worked on: the two ways of making them.
  const job = String(openJobId() || '-');
  if (sheetWaysShown !== job && !sheetList().some((s) => sheetIsDone(s) || inSheet(s, markersMade))) {
    const ways = task('sheet-ways', tabs.querySelector('.modeswitch'), 'Choose who makes the sheets',
      'Auto suggestion: the app makes them from the pattern and the BOM. Manual: you make them yourself. Start with Auto suggestion.');
    if (ways) return { ...ways, seen: () => { sheetWaysShown = job; } };
  }
  if (!sheetList().length) {
    return task('sheet-new', tabs.querySelector('.manform') || tabs.querySelector('.fabtop .btn'), 'Make a sheet', 'Choose its fabrics and colors, then add it.');
  }
  const code = [...tabs.querySelectorAll('.fabboxes input')].find((input) => !input.value.trim());
  if (code) return task('sheet-code', code, 'Type the fabric code', 'The BOM did not give this fabric. Type its code and press Enter.');
  const cards = [...tabs.querySelectorAll('.sheetcard')];
  const open = cards.findIndex((card) => !card.classList.contains('done'));
  if (open >= 0) return task(`sheet-open-${open}`, cards[open], 'Open this sheet', 'It opens in a new tab. Make the marker plan there, then press Done.');
  return task('sheet-finish', cards[0], 'All sheets are done', 'Open any sheet and press Finish job.');
}
// Reading screenshots: nothing to do but wait.
const reading = () => [...jobs, ...bomJobs, ...patJobs].some((job) => job.status !== 'failed');
// Everything on the page that is open (the lists are in hints.ts).
function pageSpots() {
  const page = location.hash.replace(/^#\/?/, '') || 'create';
  if (page !== 'create') return pageHints(document, page);
  if (!restored) return null;
  return pageHints(document, $('chooser').hidden ? `step${step}` : 'chooser');
}
watchGuide(window, nextTask, reading, pageSpots);

// The same on a marker sheet tab.
function nextSheetTask(tab) {
  const list = sheetList(), sheet = list.find((s) => s.id === tab.sheetId);
  if (!sheet) return null;
  const d = tab.document, on = (name, target, title, text) => (target && target.getClientRects().length ? { id: `${sheet.id} ${name}`, target, title, text } : null);
  const empty = [...d.querySelectorAll('.tlin')].find((input) => !input.value.trim());
  if (empty) return on('length', empty, 'Type the table length', 'Type the table length of this fabric in metres, for example 8.');
  if (!inSheet(sheet, markersMade)) {
    const both = d.querySelector('[data-act="autoplan"]')?.parentElement;   // the Auto plan / Manual switch
    return on('plan', both, 'Make the marker plan', 'Auto plan: the app fills it in for you. Manual: you type the ratios and TOTL PLIS in the table yourself.');
  }
  const wrong = d.querySelector('table.markertable .left, table.markertable td.over');
  if (wrong) return on('left', wrong.closest('tr'), 'The plan is not complete', 'Orange is still left to cut, red is too many. Change the plan until they are all 0.');
  if (!sheetIsDone(sheet)) return on('done', d.querySelector('.donebar .donebtn[data-done="sheet"]'), 'Press Done', 'When the plan of this sheet is finished, press Done.');
  const other = d.querySelector('.sheetnav .stab:not(.done)');
  if (other) return on('other', other, 'Open the next sheet', 'This sheet is done. Press here to work on the next one.');
  return on('finish', d.querySelector('.donebar .donebtn[data-done="finish"]'), 'Finish the job', 'All sheets are done. Press Finish job.');
}
// Auto plan is running, or its timeline is being played.
const sheetBusy = (tab) => Boolean(tab.planBusy?.()) || Boolean(tab.document.querySelector('.mtimeline [data-tl="play"]')?.textContent.startsWith('⏸'));

// The logo and "Marker Making": home, the first step (the page itself, so no reload).
document.querySelectorAll('.homelink').forEach((a) => a.addEventListener('click', (e) => {
  if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;   // a new tab: let the browser open it
  e.preventDefault();
  goStep(1);
}));
window.goStep = goStep;   // Home on a sheet tab calls this
function goStep(n) {
  const st = stepStates();
  if (!st[n] || !st[n].open) return;
  if (n === 4) loadLengths();   // another user may have typed some since this page was opened
  loadChecks();                  // or an administrator changed how checking works
  step = n;
  renderSteps();
  window.scrollTo({ top: 0 });
}
document.querySelector('.steps').addEventListener('click', (e) => { const b = (e.target as any).closest('.stepbtn'); if (b) goStep(Number(b.dataset.step)); });
document.querySelectorAll('[data-go]').forEach((b) => { b.onclick = () => goStep(Number(b.dataset.go)); });

restore().then(render);


addSignOut(document.querySelector('.sidefoot'));
export {};
