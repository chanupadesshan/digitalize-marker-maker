// Step 1: the PO checks and the table.
import { differences, isChecked } from '../pocheck';
import { askBox } from '../askbox';
import { $, STANDARD_SIZES, byContract, contractsOn, el, inOrder, isApproved, onePerPicture, rowTotal, signature, sizeName } from './basics';
import { dropImages, saveState } from './saved';
import { renderBom } from './bom';
import { renderPats } from './patterns';
import { issueItem } from './sheet-colors';
import { tellBox } from './sheet-page';
import { kpi, renderChart } from './overview';
import { renderSteps } from './steps';
import { S } from './state';

// ---- checks -------------------------------------------------------------
export function problems(po) {
  // "Tech pack not found" is not a problem: it is not needed, and jobs read before this was decided still carry it.
  // Also the "not found" ones that were typed in since (or taken from the second reading), which would otherwise stay.
  const filled: Record<string, unknown> = { 'Contract number not found.': po.contract, 'Color ID not found.': po.color, 'Model ID not found.': po.model,
    'Quality ID not found.': po.quality, 'Total quantity not found, so sizes could not be checked.': po.statedTotal };
  const list = po.warnings.filter((w) => w !== 'Tech pack not found.' && !filled[w]);
  if (po.statedTotal !== null && rowTotal(po) !== po.statedTotal) {
    list.push(`Sizes add up to ${rowTotal(po)} but the PO says ${po.statedTotal}.`);
  }
  if (po.contract && S.pos.filter((p) => p.contract === po.contract).length > 1) list.push('This contract number was uploaded more than once.');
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
  const found = isChecked(po) ? [] : differences(po, S.pos);
  return found.length ? [`The second reading (Gemini) differs: ${found.map((d) => d.text).join(', ')}.`] : [];
}
const allProblems = (po) => [...problems(po), ...secondNote(po)];

export const DETAILS = { techpack: ['Tech pack', 'tech pack'], model: ['Model', 'model'], quality: ['Quality', 'quality'] };
export const values = (key) => [...new Set(S.pos.map((p) => p[key]).filter(Boolean))];

// All uploaded POs go into one table.
export function groups() {
  if (!S.pos.length) return [];
  const rows = [...S.pos].sort(byContract);
  const used = rows.flatMap((p) => Object.keys(p.sizes).map(Number));
  const sizes = inOrder([...new Set(used.length ? used : STANDARD_SIZES)]);   // no column for a size no PO has
  const caption = Object.keys(DETAILS).map((k) => `${DETAILS[k][0]} ${values(k).join(' / ') || '?'}`).join('  |  ');
  return [{ caption, sizes, rows }];
}

// ---- drawing ------------------------------------------------------------
// Updates numbers and warnings in place, so typing in a cell keeps its focus.
export function refresh() {
  // Any change to the table withdraws the approval, so only what a person has seen is ever approved.
  if (S.approval && S.approval.sig !== signature()) {
    S.approval = null;
    S.approvalNote = 'The table changed, so check it again.';
  }
  const approved = isApproved();
  const busy = S.jobs.some((j) => j.status !== 'failed');
  $('approvalChip').replaceChildren(...(S.pos.length ? [el('span', {
    className: `badge ${approved ? 'ok' : 'pending'}`,
    textContent: approved ? `Checked ${S.approval.at}` : 'Not checked yet',
  })] : []));
  const looked = S.pos.filter(isChecked).length;
  $('checkPos').textContent = approved ? '✓ Checked · view' : `Check table${looked ? ` (${looked}/${S.pos.length})` : ''}`;
  $('checkPos').classList.toggle('primary', !approved);
  $('checkPos').disabled = busy || !S.pos.length;
  $('checkPos').title = S.pos.length ? '' : 'Upload and read a PO screenshot first';
  $('export').disabled = busy || !approved;
  $('export').title = approved ? '' : 'Check the table first';
  $('export').classList.toggle('primary', approved);
  $('footnote').textContent = approved
    ? 'Checked. Download the Excel file if you need it, then go on to step 2 (BOM). Any change means checking again.'
    : S.approvalNote || 'Press Check table and go through every PO against its screenshot. Next step and Download unlock when the table is checked.';
  // The approved table is kept for other pages.
  if (approved) {
    sessionStorage.setItem('poRows', JSON.stringify(S.pos.map(({ contract, color, sizes }) => ({ contract, color, sizes }))));
    sessionStorage.setItem('poApproval', JSON.stringify({ name: S.approval.name, at: S.approval.at }));
  } else {
    sessionStorage.removeItem('poRows');
    sessionStorage.removeItem('poApproval');
  }
  saveState();
  renderBom();
  renderPats();
  const issues = [];
  let flagged = 0;
  for (const po of S.pos) {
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
  if (S.grandCell) {
    for (const [s, cellEl] of Object.entries(S.footCells) as [string, any][]) {
      const sum = S.pos.reduce((n, p) => n + (Number(p.sizes[s]) || 0), 0);
      cellEl.textContent = sum || '';
    }
    S.grandCell.textContent = S.pos.reduce((n, p) => n + rowTotal(p), 0);
  }
  for (const key of Object.keys(DETAILS)) {
    if (values(key).length > 1) issues.push(poIssue(null, `The uploaded POs have different ${DETAILS[key][1]} numbers. Check that they belong in one table.`));
  }
  $('overall').replaceChildren(...(S.pos.length ? [flagged
    ? el('span', { className: 'badge check', textContent: `${flagged} to check` })
    : el('span', { className: 'badge ok', textContent: 'All OK' })] : []));
  $('issues').replaceChildren(...(issues.length
    ? [el('div', { className: 'covwarn' }, el('strong', { textContent: 'Needs your attention' }),
        el('p', { className: 'cvsum', textContent: `${issues.length === 1 ? '1 thing' : `${issues.length} things`} to check. Compare ${issues.length === 1 ? 'it' : 'them'} with the screenshot.` }),
        el('ul', { className: 'cvlist' }, ...issues.map((line) => issueItem(line, true))))]
    : []));

  const sizesUsed = new Set(S.pos.flatMap((p) => Object.keys(p.sizes)));
  const sizeNums = inOrder([...sizesUsed].map(Number).filter(Number.isFinite));
  const piecesAll = S.pos.reduce((s, p) => s + rowTotal(p), 0);
  $('stats').replaceChildren(...(S.pos.length ? [
    kpi('step1', 'blue', 'POs', S.pos.length, [...S.pos].sort(byContract).map((p) => p.contract).filter(Boolean).join(' · ').slice(0, 60)),
    kpi('pieces', 'green', 'Total pieces', piecesAll.toLocaleString(), `about ${Math.round(piecesAll / S.pos.length).toLocaleString()} per PO`),
    kpi('sizes', 'purple', 'Sizes used', sizesUsed.size, sizeNums.length ? `size ${sizeName(sizeNums[0])} to ${sizeName(sizeNums[sizeNums.length - 1])}` : ''),
    flagged ? kpi('alert', 'warn', 'Need checking', flagged, 'compare with the screenshots') : kpi('check', 'green', 'Checks', 'All passed', 'totals and sizes match'),
  ] : []));
  if (typeof renderChart === 'function') renderChart();
  renderSteps();
}

function input(value, label, onInput, className?) {
  const box = el('input', { value, inputMode: 'numeric', className, readOnly: !S.editing });
  box.setAttribute('aria-label', label);
  box.addEventListener('input', () => { onInput(box.value.trim()); refresh(); });
  return box;
}

export function render() {
  // The PO screenshots as a strip of small pictures; click one to see it large.
  const shots = S.pos.filter((p) => p.image).sort(byContract);
  $('thumbs').replaceChildren(...onePerPicture(shots).map((po) => el('button', { type: 'button', className: 'thumb', title: `PO ${contractsOn(po, shots) || po.name}: click to enlarge`,
    onclick: () => { $('viewerBody').replaceChildren(el('img', { src: po.image, className: 'big', alt: `PO ${po.contract}` })); $('viewer').showModal(); } },
  el('img', { src: po.image, alt: '' }), el('span', { textContent: po.picture ? `${shots.filter((q) => q.picture === po.picture).length} POs` : po.contract || po.name }))));
  $('drop').classList.toggle('compact', S.pos.length > 0);
  $('jobs').replaceChildren(...S.jobs.map((job) => el('div', { className: `job ${job.status}` },
    job.status === 'reading' ? el('span', { className: 'spinner' }) : '',
    el('span', { textContent: job.status === 'failed' ? `${job.name}: ${job.error}`
      : job.status === 'reading' ? `Reading ${job.name}...` : `${job.name}: waiting` }),
    job.status === 'failed' ? el('button', { textContent: '×', title: 'Dismiss', onclick: () => { S.jobs = S.jobs.filter((j) => j !== job); render(); } }) : '')));

  const [group] = groups();
  $('results').hidden = !group;
  $('preview').disabled = S.jobs.some((j) => j.status !== 'failed');
  if (!group) return refresh();

  $('tags').replaceChildren(...Object.keys(DETAILS).map((k) =>
    el('span', { className: 'tag' }, `${DETAILS[k][0]} `, el('b', { textContent: values(k).join(' / ') || '?' }))));

  // While the table is edited, the standard sizes are there too, to type a missing one into.
  const sizes = S.editing ? inOrder([...new Set([...STANDARD_SIZES, ...group.sizes])]) : group.sizes;
  const head = el('tr', {}, el('th', { textContent: 'Contract' }), el('th', { textContent: 'Color' }),
    ...sizes.map((s) => el('th', { textContent: sizeName(s) })),
    el('th', { className: 'total', textContent: 'Total' }), ...(S.editing ? [el('th', { className: 'drop' })] : []));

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
      ...(S.editing ? [el('td', { className: 'drop' }, el('button', {
        className: 'rowx', textContent: '×', title: `Remove ${po.contract || 'this row'}`,
        onclick: async () => {
          if (!(await askBox({ title: `Remove ${po.contract ? 'PO ' + po.contract : 'this row'}?`, text: 'It is taken out of the PO table.', icon: 'trash', tone: 'danger', ok: 'Remove' }))) return;
          S.pos = S.pos.filter((p) => p !== po);
          if (po.image && po.image.startsWith('blob:')) URL.revokeObjectURL(po.image);
          dropImages([po.id]);
          render();
        } }))] : []));
    return po.tr;
  });
  $('table').className = S.editing ? 'editing' : '';
  $('editbar').classList.toggle('on', S.editing);
  $('edit').textContent = S.editing ? 'Done editing' : 'Edit table';
  $('edit').classList.toggle('active', S.editing);
  // Last row: pieces per size and the grand total. refresh() keeps these numbers current.
  S.footCells = {};
  S.grandCell = el('td', { className: 'total' });
  const foot = el('tr', {}, el('td', { colSpan: 2, textContent: 'Total' }),
    ...sizes.map((s) => (S.footCells[s] = el('td'))), S.grandCell, ...(S.editing ? [el('td', { className: 'drop' })] : []));
  $('table').replaceChildren(el('thead', {}, head), el('tbody', {}, ...body), el('tfoot', {}, foot));
  refresh();
}

// ---- actions ------------------------------------------------------------
const sheetData = () => JSON.stringify({
  approval: isApproved() ? { name: S.approval.name, at: S.approval.at } : null,
  groups: groups().map((g) => ({
    caption: g.caption, sizes: g.sizes,
    rows: g.rows.map(({ contract, color, sizes }) => ({ contract, color, sizes })),
  })),
});
export const post = (url) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: sheetData() });

export async function downloadExcel() {
  if (!isApproved()) return tellBox('Check the table first', 'Press Check table and go through the POs, then export.', 'amber');
  const response = await post('/api/export');
  if (!response.ok) return tellBox('Export failed', 'The Excel file could not be made. Try again.', 'amber');
  const link = el('a', { href: URL.createObjectURL(await response.blob()), download: 'po-summary.xlsx' });
  link.click();
  URL.revokeObjectURL(link.href);
}
