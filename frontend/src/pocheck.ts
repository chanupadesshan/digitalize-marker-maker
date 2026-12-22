// The Check PO screen: one PO at a time, its screenshot beside its numbers, listed top to bottom as the PO prints
// them, so that the eye does not have to jump across a wide table. A second model (Gemini) reads each screenshot again
// without being told what the first one read, and the two are compared line by line. See knowledge/workflow.md.

export interface SecondRead { contract: string; color: string; statedTotal: number | null; sizes: Record<string, number>; inPicture: number; boxes?: Record<string, number[]>; /* left, top, width, height in percent of the picture */ }
export interface CheckPo {
  sizeNames?: Record<string, string>;   // the full printed name of a size: C48, XL
  id: number; contract: string; color: string; statedTotal: number | null; sizes: Record<string, number>;
  image: string; picture?: string; name: string; checked?: string; second?: SecondRead; auto?: boolean;   // auto: ticked without a person pressing Enter
}
interface Host {
  list: () => CheckPo[];                       // the POs in the table
  problems: (po: CheckPo) => string[];
  changed: () => void;                         // something was typed or marked: the page updates and saves
  closed: () => void;
  approve: () => void;                         // every PO is checked: the table counts as approved
  approved: () => boolean;
  next: () => void;                            // on to the next step of the job
  about: () => string;                         // the job's tech pack, model and quality
  auto: () => boolean;                         // PO check is set to Auto
}

// What was looked at. A PO changed afterwards (here or in the table) no longer counts as checked.
const signature = (po: CheckPo) => JSON.stringify([po.contract, po.color, Object.entries(po.sizes).sort((a, b) => Number(a[0]) - Number(b[0]))]);
export const isChecked = (po: CheckPo) => po.checked === signature(po);

const total = (po: CheckPo) => Object.values(po.sizes).reduce((sum, q) => sum + (Number(q) || 0), 0);

// The POs read from one picture are read again together.
const source = (po: CheckPo) => po.picture || `po${po.id}`;
// Where a size stands among the others, by its printed name: C46, C48, 48L, C50, ... then 32/34 by 32, then XS, S, M, XL.
export function sizeRank(code: string | number, name: string) {
  const number = Number(code);
  if (number >= 900000) return number;   // a letter size: numbered in wearing order, after every numbered size
  const m = name.match(/(\d+)(?:\D*?(\d+)|([A-Z]+))?$/);
  if (!m) return number;
  return Number(m[1]) + (m[2] ? Number(m[2]) / 1000 : m[3] ? (m[3].charCodeAt(0) - 64) / 100 : 0);
}

// Columns go in the order the POs print them: the letter in front, in the alphabet, then the number; only the C sizes
// from 100 up (C146, C152) come after the D sizes: C48 ... C58, D92 ... D108, C152. A size with no letter in front (48L,
// an empty standard column) takes the letter of the size nearest to it. Letter sizes (S, M, XL) come after them all, in
// wearing order.
export function sortSizes<T extends string | number>(sizes: T[], name: (size: T) => string): T[] {
  const letter = (size: T) => name(size).match(/^[A-Z]*/)![0];
  const rank = (size: T) => sizeRank(size, name(size));
  const group = (front: string, at: number) => (front === 'C' && at >= 100 ? 'D~' : front);   // 'D~': just after D
  const lettered = sizes.filter((size) => Number(size) < 900000 && letter(size));
  const key = (size: T): [string, number] => {
    const at = rank(size);
    if (Number(size) >= 900000) return ['~', at];
    if (letter(size) || !lettered.length) return [group(letter(size), at), at];
    return [group(letter(lettered.reduce((a, b) => (Math.abs(rank(b) - at) < Math.abs(rank(a) - at) ? b : a))), at), at];
  };
  return [...sizes].sort((a, b) => {
    const [x, i] = key(a), [y, j] = key(b);
    return x < y ? -1 : x > y ? 1 : i - j;
  });
}

// Where the second reading is not what the table has: one entry per line, by its row ('contract', 'color', a size),
// and 'total' or 'count', which have no row. Empty: they agree, or there is no second reading yet.
export function differences(po: CheckPo, list: CheckPo[]) {
  const s = po.second, out: { key: string; text: string }[] = [];
  if (!s) return out;
  const inTable = list.filter((q) => source(q) === source(po)).length;
  if (s.inPicture !== inTable) out.push({ key: 'count', text: `${s.inPicture} POs in this picture (the table has ${inTable})` });
  if (s.contract !== po.contract) out.push({ key: 'contract', text: `contract ${s.contract || 'not found'}` });
  if (s.color !== po.color) out.push({ key: 'color', text: `color ${s.color || 'not found'}` });
  for (const size of inOrder(po, [...new Set([...Object.keys(po.sizes), ...Object.keys(s.sizes)])])) {
    if ((Number(po.sizes[size]) || 0) !== (Number(s.sizes[size]) || 0)) out.push({ key: size, text: `size ${sizeName(po, size)}: ${s.sizes[size] ?? 'none'}` });
  }
  if (s.statedTotal !== po.statedTotal) out.push({ key: 'total', text: `PO total ${s.statedTotal ?? 'not found'}` });
  return out;
}

function el(tag: string, props: Record<string, any> = {}, ...children: any[]): any {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

let host: Host;
let order: CheckPo[] = [];      // fixed while the screen is open, so that the POs do not move about
let at = 0;
let zoom = 100;
const seen = new Set<string>();                  // the lines that had the cursor since this PO was drawn
let current = 'contract';                        // the line that had it last
const queue: CheckPo[][] = [];                   // pictures waiting for the second reading
const busy = new Set<string>();                  // pictures queued or being read
const failed = new Map<string, string>();        // why a picture could not be read
let active = 0;
let editable = false;                            // the boxes are locked until Edit is pressed
let drawn: CheckPo | null = null;                // the PO drawn last
const replayed = new Set<CheckPo>();             // POs whose comparison has been played since the screen was opened
let replay = 0;                                  // the timer while a comparison is being played line by line
let auto = false;                                // PO check set to Auto on the Settings page
let autoTimer = 0;                               // the short look before Auto ticks the PO shown
const opened = new Set<CheckPo>();               // Edit was pressed on these: the person confirms them

const dialog = () => document.getElementById('checkDlg') as HTMLDialogElement;
const part = (name: string): any => dialog().querySelector(`.${name}`);

export function openPoCheck(to: Host) {
  host = to;
  auto = host.auto();
  const flagged = (po: CheckPo) => (needsLook(po) ? 1 : 0);
  // The ones with a warning first, then by contract number.
  order = [...host.list()].sort((a, b) => flagged(b) - flagged(a) || (a.contract || '￿').localeCompare(b.contract || '￿'));
  if (!order.length) return;
  if (!dialog().open) dialog().showModal();
  failed.clear();   // tried again each time the screen is opened
  replayed.clear();
  opened.clear();
  drawn = null;
  // Read before there were boxes on the picture: read once more.
  for (const po of order) if (po.second && !po.second.boxes && po.image) delete po.second;
  readSecond();
  at = -1;
  const first = following();
  at = first ?? -1;
  if (at < 0) {
    if (!host.approved()) return finished();   // warnings still to accept, or something missing: the summary
    at = 0;                                    // a checked table is looked at again, PO by PO
  }
  draw();
}

// ---- Manual or Auto -----------------------------------------------------
// What Auto may tick: Gemini agrees on every line, the sizes add up to the printed total, and nothing is warned about.
const bothAgree = (po: CheckPo) => Boolean(po.image && po.second && po.contract && po.color) && po.statedTotal === total(po)
  && !differences(po, host.list()).length && !host.problems(po).length && !opened.has(po);

// The next PO to show: the next one not checked yet, in order.
function following() {
  return order.map((_, i) => (at + 1 + i) % order.length).find((i) => !isChecked(order[i]));
}

function tick(po: CheckPo) {
  po.checked = signature(po);
  host.changed();
  const next = following();
  if (next === undefined) return finished();
  at = next;
  draw();
}

// In Auto the PO shown is ticked after a short look, when it may be; otherwise it waits for the person.
function autoStep() {
  clearTimeout(autoTimer);
  autoTimer = 0;
  const po = order[at];
  if (!auto || !po || replay || editable || !dialog().open || isChecked(po) || (!po.second && busy.has(source(po)))) return;
  if (!bothAgree(po)) {
    // Auto stops at the first PO with an issue, and goes on from here when the person has dealt with it.
    const lines = differences(po, host.list()).filter((d) => d.key !== 'total' && d.key !== 'count').length;
    const why = host.problems(po)[0]?.replace(/\.$/, '') || (!po.image ? 'there is no screenshot to compare' : !po.second ? 'Gemini could not check it'
      : lines ? `Gemini reads ${lines === 1 ? 'a line' : `${lines} lines`} differently` : opened.has(po) ? 'you changed it' : 'check it');
    part('pckeys').textContent = `Auto stopped: ${why}. Deal with it and press Enter: Auto then goes on.`;
    return;
  }
  part('pcnext').textContent = 'Auto: ticking…';
  autoTimer = window.setTimeout(() => {
    autoTimer = 0;
    if (order[at] !== po || !bothAgree(po)) return;
    po.auto = true;
    tick(po);
  }, 800);
}

const needsLook = (po: CheckPo) => host.problems(po).length > 0 || (!isChecked(po) && differences(po, host.list()).length > 0);

// ---- the second reading -------------------------------------------------
// Every PO on the screen that has a screenshot and no second reading yet, a few pictures at a time.
function readSecond() {
  for (const po of order) {
    const key = source(po);
    if (po.second || !po.image || busy.has(key)) continue;
    busy.add(key);
    queue.push(host.list().filter((q) => source(q) === key).sort((a, b) => a.id - b.id));
  }
  pump();
}

function pump() {
  while (active < 4 && queue.length) {
    const group = queue.shift()!, key = source(group[0]);
    active++;
    askSecond(group).catch((error) => { failed.set(key, error.message); })
      .finally(() => { active--; busy.delete(key); arrived(group); pump(); });
  }
}

async function askSecond(group: CheckPo[]) {
  const picture = await (await fetch(group[0].image)).blob();
  const response = await fetch('/api/check-po', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: picture });
  const reply = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(reply.error || `The server answered ${response.status}.`);
  const found = reply.orders;
  group.forEach((po, i) => {
    // By contract number; if that is what was read differently, by the place in the picture.
    const match = group.length === 1 && found.length === 1 ? found[0]
      : found.find((f: any) => f.contract === po.contract) || (found.length === group.length ? found[i] : null);
    if (!match) throw new Error(`Gemini did not find contract ${po.contract} in this picture.`);
    po.second = { contract: match.contract, color: match.color, statedTotal: match.statedTotal, sizes: match.sizes, inPicture: found.length, boxes: match.boxes || {} };
  });
}

function arrived(group: CheckPo[]) {
  const here = group.filter((po) => host.list().includes(po));
  if (!here.length) return;   // the job was left in the meantime
  // One marked as checked before the second reading came, which now differs, is to be looked at again.
  for (const po of here) if (differences(po, host.list()).length) delete po.checked;
  host.changed();
  if (!dialog().open) return;
  if (at < 0) {
    const back = order.findIndex((po) => !isChecked(po));
    if (back >= 0) { at = back; draw(); } else finished();
  } else if (here.includes(order[at])) draw();
  else update();
}

// At the top: how many are checked.
function counted(done: number) {
  const bar = el('i');
  bar.style.width = `${(done / order.length) * 100}%`;
  part('pccount').replaceChildren(`${done} of ${order.length} checked`, el('span', { className: 'pcbar checked' }, bar));
}

// The count and the PO buttons at the top, and the status and total of the PO shown. Typing updates only these.
function update() {
  const done = order.filter(isChecked).length;
  counted(done);
  progress();
  part('pcchips').replaceChildren(...order.map((po, i) => el('button', {
    type: 'button', className: `pcchip ${needsLook(po) ? 'bad' : 'ok'}${isChecked(po) ? ' done' : ''}${i === at ? ' on' : ''}${!po.second && busy.has(source(po)) ? ' reading' : ''}`,
    title: isChecked(po) ? 'Checked' : host.problems(po).join('\n') || 'Not checked yet',
    onclick: () => { at = i; draw(); },
  }, `${isChecked(po) ? '✓ ' : ''}${po.contract || po.name}`)));
  part('pcchips').querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const po = order[at], status = part('pcstatus');
  if (!status) return;
  const list = host.problems(po);
  status.className = 'pcstatus bad';
  status.hidden = !list.length;
  status.replaceChildren(...list.map((text) => el('div', { textContent: text })));
  compare(po);
  const sum = total(po), match = po.statedTotal === sum;
  part('pctotal').className = `pctotal ${po.statedTotal === null ? '' : match ? 'ok' : 'bad'}`;
  part('pctotal').replaceChildren(el('span', { textContent: 'Total' }), el('b', { textContent: String(sum) }),
    el('small', { textContent: po.statedTotal === null ? 'the PO total was not read' : match ? '✓ same as the PO' : `✗ the PO says ${po.statedTotal}` }));
}

// At the top: how far Gemini has got with the screenshots.
function progress() {
  const readable = order.filter((po) => po.image), read = readable.filter((po) => po.second).length;
  const bar = el('i');
  bar.style.width = `${readable.length ? (read / readable.length) * 100 : 0}%`;
  part('pcgem').replaceChildren(...(readable.length ? [`Gemini read ${read} of ${readable.length}`, el('span', { className: 'pcbar' }, bar)] : []));
}

// The card above the numbers: how the second check stands. An icon, two short lines and, at times, one button.
function card(kind: 'wait' | 'ok' | 'bad' | 'warn', icon: string, title: string, texts: string[], button?: HTMLElement) {
  const line = part('pcsecond');
  line.className = `pcsecond ${kind}`;
  const badge = el('span', { className: 'pcico' }, el('b', { textContent: icon }));
  badge.setAttribute('aria-hidden', 'true');
  line.replaceChildren(badge, el('div', { className: 'pctext' }, el('strong', { textContent: title }), ...texts.map((text) => el('span', { textContent: text }))), ...(button ? [button] : []));
  return badge;
}

// The second reading beside each line, and what it says about the PO as a whole.
function compare(po: CheckPo) {
  const diffs = differences(po, host.list()), waiting = !po.second && busy.has(source(po));
  const rowKeys = new Set(diffs.map((d) => d.key));
  dialog().querySelector('.pcframe')?.classList.toggle('scanning', waiting);
  for (const row of dialog().querySelectorAll<HTMLElement>('.pcrow')) {
    const key = row.dataset.key!, cell = row.querySelector('.pcmark') as HTMLElement, input = row.querySelector('input')!;
    const differs = rowKeys.has(key);
    row.classList.toggle('differs', differs);
    if (!po.second) { cell.replaceChildren(waiting ? '…' : ''); continue; }
    if (!differs) { cell.replaceChildren('✓'); continue; }
    const theirs = key === 'contract' ? po.second.contract : key === 'color' ? po.second.color : String(po.second.sizes[key] ?? '');
    // The red number is Gemini's: a click puts it in the line, also while the boxes are locked (the click is the choice).
    cell.replaceChildren(el('button', { type: 'button', className: 'pcuse', tabIndex: -1, title: `Gemini reads ${theirs || 'nothing here'}. Click to use it.`,
      onclick: () => {
        opened.add(po);   // a person changed it, so Auto does not tick it
        input.value = theirs;
        input.dispatchEvent(new Event('input'));
        if (editable) input.focus();
      } }, theirs || 'none'));
  }
  for (const mark of boxes()) mark.classList.toggle('bad', diffs.some((d) => d.key === mark.dataset.key));
  const line = part('pcsecond'), lines = diffs.filter((d) => d.key !== 'total' && d.key !== 'count').length;
  line.hidden = !po.image;
  const rows = dialog().querySelectorAll('.pcrow').length;
  if (po.second) {
    const again = el('button', { type: 'button', className: 'pcagain', textContent: '↻ Replay', title: 'Show the check again', onclick: () => { replayed.delete(po); draw(); } });
    const whole = diffs.filter((d) => d.key === 'total' || d.key === 'count').map((d) => `Gemini reads ${d.text}.`);
    if (!diffs.length) card('ok', '✓', 'Gemini agrees', [`All ${rows} lines are the same.`], again);
    else card('bad', '!', lines ? `${lines} line${lines === 1 ? ' is' : 's are'} different` : 'Gemini does not agree',
      [...(lines ? [`Check the red one${lines === 1 ? '' : 's'}. Click ${lines === 1 ? 'it' : 'one'} to use Gemini's number${editable ? '' : ', or press Edit to type your own'}.`] : []), ...whole], again);
  } else if (waiting) {
    card('wait', '', 'Gemini is reading this PO', ['Then both readings are compared.']).classList.add('spin');
  } else {
    card('warn', '!', 'Gemini could not check this PO', failed.get(source(po)) ? [failed.get(source(po))!] : [],
      el('button', { type: 'button', className: 'btn small', textContent: 'Try again', onclick: () => { failed.delete(source(po)); readSecond(); update(); } }));
  }
  const next = part('pcnext');
  next.disabled = waiting;
  next.textContent = waiting ? 'Waiting for Gemini…' : reviewing() ? (at < order.length - 1 ? 'Next PO (Enter)' : 'Close (Enter)') : diffs.length ? 'I checked, next (Enter)' : po.image && !po.second ? 'Correct without Gemini (Enter)' : 'Correct, next (Enter)';
  if (replay) comparing();
}

// ---- playing the comparison ----------------------------------------------
// The two are compared in no time; showing it line by line, top to bottom, lets the person follow what was checked.
function comparing() {
  const rows = [...dialog().querySelectorAll<HTMLElement>('.pcrow')];
  const reached = rows.filter((row) => !row.classList.contains('unchecked')).length;
  const row = rows[Math.max(1, reached) - 1], key = row.dataset.key!;
  const name = key === 'contract' ? 'Contract' : key === 'color' ? 'Color' : `Size ${drawn ? sizeName(drawn, key) : key}`;
  const badge = card('wait', `${Math.round((reached / rows.length) * 100)}%`, `Comparing ${Math.max(1, reached)} of ${rows.length}`, [`${name}: ${row.querySelector('input')!.value || 'none'}`]);
  badge.style.setProperty('--done', `${(reached / rows.length) * 100}%`);
  part('pcnext').textContent = 'Comparing… (Enter to skip)';
}

function play() {
  const rows = [...dialog().querySelectorAll<HTMLElement>('.pcrow')];
  for (const row of [...rows, ...boxes()]) row.classList.add('unchecked');
  let i = 0;
  replay = window.setInterval(() => {
    rows[i - 1]?.classList.remove('checking');
    boxOf(rows[i - 1]?.dataset.key)?.classList.remove('checking');
    if (i >= rows.length) return stopPlay();
    rows[i].classList.remove('unchecked');
    rows[i].classList.add('checking', 'pop');
    rows[i].scrollIntoView({ block: 'nearest' });
    const mark = boxOf(rows[i].dataset.key);
    mark?.classList.remove('unchecked');
    mark?.classList.add('checking');
    mark?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    i++;
    comparing();
  }, Math.min(auto ? 70 : 130, (auto ? 900 : 1700) / rows.length));
  comparing();
}

// The end of it, also when it is skipped: everything shown, and the cursor on the first line that differs.
function stopPlay() {
  clearInterval(replay);
  replay = 0;
  for (const row of dialog().querySelectorAll('.pcrow, .pcbox')) row.classList.remove('unchecked', 'checking');
  update();
  for (const list of dialog().querySelectorAll('.pcrows, .pcimg')) list.scrollTop = 0;   // back to the top of the PO
  focusLine();
  autoStep();
}

// ---- the boxes on the picture --------------------------------------------
const boxes = () => [...dialog().querySelectorAll<HTMLElement>('.pcbox')];
const boxOf = (key?: string) => boxes().find((mark) => mark.dataset.key === key);

function marks(po: CheckPo) {
  return Object.entries(po.second?.boxes || {}).map(([key, [left, top, width, height]]) => {
    const mark = el('div', { className: 'pcbox' });
    mark.dataset.key = key;
    // A little wider than what was given, so that the number is not under the edge.
    Object.assign(mark.style, { left: `calc(${left}% - 4px)`, top: `calc(${top}% - 2px)`, width: `calc(${width}% + 8px)`, height: `calc(${height}% + 4px)` });
    return mark;
  });
}

// The box of one line, made to stand out. False when that line has no box.
function pick(key: string) {
  for (const mark of boxes()) mark.classList.remove('pcpick');
  const mark = boxOf(key);
  if (!mark) return false;
  void mark.offsetWidth;   // so that it pops again when the same line is pressed twice
  mark.classList.add('pcpick');
  mark.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  return true;
}

// Only while editing is a box selected with the cursor in it. Locked, the keys go to the screen itself.
function focusLine() {
  if (!editable) {
    dialog().querySelector('.pcrow.differs')?.scrollIntoView({ block: 'nearest' });
    return dialog().focus();
  }
  const input = (dialog().querySelector('.pcrow.differs input') || dialog().querySelector('.pcrow input')) as HTMLInputElement | null;
  input?.focus();
  input?.select();
}

// Edit: the boxes and Gemini's numbers can be changed. Otherwise they are only for reading.
function lock() {
  for (const input of dialog().querySelectorAll<HTMLInputElement>('.pcrow input')) {
    input.readOnly = !editable;
    input.tabIndex = editable ? 0 : -1;
  }
  part('pckeys').textContent = editable ? '↑ ↓ move between the numbers' : 'Enter: next PO · F2: edit';
  part('pcside').classList.toggle('editing', editable);
  part('pcedit').replaceChildren(el('span', { textContent: editable ? 'Editing: type the right number.' : 'Locked, so nothing changes by mistake.' }),
    el('button', { type: 'button', className: `btn small ${editable ? 'primary' : ''}`, textContent: editable ? '✓ Done editing' : '✎ Edit', onclick: toggleEdit }));
}

function toggleEdit() {
  const key = current;
  editable = !editable;
  if (editable && at >= 0) opened.add(order[at]);
  lock();
  update();
  focusLine();
  const input = editable ? dialog().querySelector<HTMLInputElement>(`.pcrow[data-key="${key}"] input`) : null;
  input?.focus();
  input?.select();
  autoStep();
}

// Typing or clicking on a locked line points at the Edit button.
function nudge() {
  const button = part('pcedit').querySelector('button');
  button.classList.remove('nudge');
  void button.offsetWidth;
  button.classList.add('nudge');
}

function top() {
  return [
    el('div', { className: 'pctop' }, el('strong', { textContent: 'Check the POs' }), el('span', { className: 'pcabout', textContent: host.about() }), el('span', { className: 'pccount' }), el('span', { className: 'pcgem' }),
      ...(auto ? [el('span', { className: 'pcmode', textContent: 'Auto check', title: 'An administrator set this in Settings' })] : []),
      el('button', { type: 'button', className: 'btn small', textContent: 'Close', onclick: () => dialog().close() })),
    el('div', { className: 'pcchips' }),
  ];
}

const field = (label: string, key: string, name: string, value: string | number, save: (v: string) => void) => {
  const box = el('input', { value: String(value), inputMode: 'numeric', autocomplete: 'off', oninput: () => { save(box.value.trim()); host.changed(); update(); } });
  box.setAttribute('aria-label', name);
  const row = el('label', { className: 'pcrow' }, el('span', { textContent: label }), box, el('span', { className: 'pcmark' }));
  row.dataset.key = key;
  return row;
};
const sizeName = (po: CheckPo, size: string) => po.sizeNames?.[size] || (po.second as any)?.sizeNames?.[size] || size;
const inOrder = (po: CheckPo, sizes: string[]) => sortSizes(sizes, (size) => sizeName(po, size));
// The number a typed size name is counted under: the same rules as size_of in parse_po.py.
const WORD_SIZES = ['ONE SIZE', 'ONESIZE', 'XXXS', 'XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '2XL', 'XXXL', '3XL', '4XL', '5XL', '6XL', '7XL', '8XL'];
function sizeOf(text: string): [string, string] | null {
  const name = text.trim().replace(/^[\s\-–—_~.*]+|[\s.]+$/g, '').toUpperCase();
  const word = WORD_SIZES.indexOf(name), short = name.replace(/ /g, '');
  if (word >= 0) return [String(900000 + word), name];
  let m = name.match(/^[A-Z]{0,4}\s?(\d{1,4})$/);
  if (m) return [String(Number(m[1])), short];
  m = name.match(/^[A-Z]{0,4}\s?(\d{1,3})\s?([A-Z])[A-Z]{0,2}$/);
  if (m) return [String(Number(m[1]) * 100 + m[2].charCodeAt(0) - 64), short];
  m = name.match(/^[A-Z]?\s?(\d{1,3})\s?[/X-]\s?[A-Z]?\s?(\d{1,3})$/);
  if (m) return [String(Number(m[1]) * 1000 + Number(m[2])), short];
  return null;
}
const sizeField = (po: CheckPo, size: string) => field(sizeName(po, size), size, `Quantity of size ${sizeName(po, size)}`, po.sizes[size] ?? '', (v) => {
  if (v === '') delete po.sizes[size];
  else po.sizes[size] = Number(v.replace(/\D/g, '')) || 0;
});

function picture(po: CheckPo) {
  if (!po.image) return el('div', { className: 'pcpic' }, el('div', { className: 'pcnone', textContent: 'No screenshot (added by hand).' }));
  const img = el('img', { src: po.image, alt: `Screenshot of PO ${po.contract}` });
  // Zoom: − and + beside the size now; pressing the number goes back to the whole picture.
  const zoomer = (text: string, name: string, to: () => number) => {
    const button = el('button', { type: 'button', textContent: text, title: name, onclick: () => size(Math.min(300, Math.max(50, to()))) });
    button.setAttribute('aria-label', name);
    button.onmousedown = (e: MouseEvent) => e.preventDefault();   // the keys stay where they were: Enter still goes on
    return button;
  };
  const smaller = zoomer('−', 'Make the picture smaller', () => zoom - 25);
  const label = zoomer('', 'Show the whole picture', () => 100);
  const bigger = zoomer('+', 'Make the picture bigger', () => zoom + 25);
  label.className = 'pczlabel';
  // 100% shows the whole PO, but never smaller than 80% of the screenshot's own size (a long one scrolls then).
  const size = (v: number) => {
    zoom = v;
    label.textContent = `${v}%`;
    smaller.disabled = v <= 50;
    bigger.disabled = v >= 300;
    const room = img.closest('.pcimg') as HTMLElement | null;
    if (!room || !img.naturalWidth) return;
    const fit = Math.min((room.clientWidth - 28) / img.naturalWidth, Math.max(0.8, (room.offsetHeight - 22) / img.naturalHeight));
    img.style.width = `${Math.round(img.naturalWidth * fit * v / 100)}px`;
  };
  img.onload = () => size(zoom);
  size(zoom);
  const shared = po.picture ? host.list().filter((q) => q.picture === po.picture).length : 0;
  return el('div', { className: 'pcpic' },
    el('div', { className: 'pczoom' }, ...(shared > 1 ? [el('span', { className: 'pcshared', textContent: `This picture has ${shared} POs: find contract ${po.contract || '?'}.` })] : []),
      el('span', { className: 'pcsize' }, smaller, label, bigger)),
    el('div', { className: 'pcimg' }, el('div', { className: 'pcframe' }, img, ...marks(po))));
}

function draw() {
  const po = order[at];
  clearInterval(replay);
  replay = 0;
  clearTimeout(autoTimer);
  // A PO with nothing in it yet (added by hand) is open for typing from the start.
  if (po !== drawn) editable = !po.contract || !Object.keys(po.sizes).length;
  // Gemini's answer can arrive while a number is being typed: the cursor stays where it is then.
  const typing = po === drawn && editable ? current : null;
  if (po !== drawn) current = '';
  drawn = po;
  // With the sizes only the second reading has, so that a size the first one missed gets its line.
  const sizes = inOrder(po, [...new Set([...Object.keys(po.sizes), ...Object.keys(po.second?.sizes || {})])]);
  seen.clear();
  const rows = el('div', { className: 'pcrows' },
    field('Contract', 'contract', 'Contract number', po.contract, (v) => { po.contract = v; }),
    field('Color', 'color', 'Color ID', po.color, (v) => { po.color = v; }),
    el('div', { className: 'pchead' }, el('span', { textContent: 'Size' }), el('span', { textContent: 'Quantity' }), el('span', { textContent: po.image ? 'Gemini' : '' })),
    ...sizes.map((size) => sizeField(po, size)));
  const newSize = el('input', { placeholder: 'Size', autocomplete: 'off' });
  newSize.setAttribute('aria-label', 'Size that is missing');
  const add = () => {
    const typed = sizeOf(newSize.value);
    if (!typed) return newSize.focus();
    // A bare number that the PO already prints with a letter (48 for C48) means that size.
    const [size, full] = typed;
    if (!po.sizeNames?.[size]) (po.sizeNames ||= {})[size] = full;
    let row = [...rows.querySelectorAll('.pcrow')].find((r: any) => r.dataset.key === size) as any;
    if (!row) {
      row = sizeField(po, size);
      // In its place among the others, which go from small to large.
      const shown = [...rows.querySelectorAll('.pchead ~ .pcrow')].filter((r: any) => /^\d+$/.test(r.dataset.key)) as any[];
    const all = inOrder(po, [...shown.map((r) => r.dataset.key as string), size]);
    const after = shown.find((r) => r.dataset.key === all[all.indexOf(size) + 1]);
      rows.insertBefore(row, after || null);
    }
    newSize.value = '';
    row.querySelector('input').focus();
  };
  newSize.onkeydown = (e: KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); add(); } };
  const go = (step: number) => { at = (at + step + order.length) % order.length; draw(); };
  dialog().replaceChildren(...top(),
    el('div', { className: 'pcbody' }, picture(po),
      el('div', { className: 'pcside' }, el('div', { className: 'pcsecond' }), el('div', { className: 'pcstatus' }), el('div', { className: 'pcedit' }), rows,
        el('div', { className: 'pcadd' }, el('span', { textContent: 'A size is missing?' }), newSize,
          el('button', { type: 'button', className: 'btn small', textContent: 'Add', onclick: add })),
        el('div', { className: 'pctotal' }))),
    el('div', { className: 'pcfoot' },
      el('button', { type: 'button', className: 'btn', textContent: '← Previous', disabled: order.length < 2, onclick: () => go(-1) }),
      el('button', { type: 'button', className: 'btn', textContent: 'Skip →', disabled: order.length < 2, onclick: () => go(1) }),
      el('span', { className: 'hint pckeys' }),
      el('button', { type: 'button', className: 'btn primary pcnext', onclick: correct })));
  lock();
  update();
  focusLine();
  const kept = typing && (rows.querySelector(`.pcrow[data-key="${typing}"] input`) as HTMLInputElement | null);
  if (kept) {
    kept.focus();
    kept.setSelectionRange(kept.value.length, kept.value.length);
  } else if (po.second && !replayed.has(po)) {
    replayed.add(po);
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      play();
    }
  }
  autoStep();
}

// The whole table was checked and nothing changed since: it is only being looked at.
const reviewing = () => host.approved() && order.every(isChecked);

// This PO is correct: on to the next one not checked yet.
function correct() {
  const po = order[at];
  if (!po.second && busy.has(source(po))) return;   // not before the second reading is in
  if (replay) return stopPlay();                    // the first Enter only skips to the result
  if (reviewing()) {   // checked before and unchanged: only on to the next one
    if (at >= order.length - 1) return dialog().close();
    at++;
    return draw();
  }
  // Enter goes through the lines the two readings differ on before it confirms.
  const unseen = [...box.querySelectorAll<HTMLElement>('.pcrow.differs')].find((row) => !seen.has(row.dataset.key!));
  if (unseen) {
    current = unseen.dataset.key!;
    if (editable) { const input = unseen.querySelector('input')!; input.focus(); input.select(); return; }
    seen.add(current);   // pointed at, without putting the cursor in it
    unseen.classList.add('look');
    pick(current);
    unseen.scrollIntoView({ block: 'nearest' });
    return;
  }
  delete po.auto;
  tick(po);
}

function finished() {
  at = -1;
  clearInterval(replay);
  replay = 0;
  clearTimeout(autoTimer);
  const list = host.list(), here = order.filter((po) => list.includes(po));
  const blocking = here.filter((po) => !po.contract || !po.color || !total(po));
  const warned = here.filter((po) => host.problems(po).length);
  // When Auto ticked any of them, a person confirms the table once.
  const byAuto = here.filter((po) => po.auto).length;
  if (!blocking.length && !warned.length && !byAuto && !host.approved()) host.approve();
  const done = host.approved(), confirm = !done && !blocking.length && !warned.length;
  const open = (po: CheckPo) => { at = order.indexOf(po); draw(); };
  const gemini = (po: CheckPo) => !po.image ? 'no screenshot' : !po.second ? (busy.has(source(po)) ? 'reading…' : 'not read')
    : differences(po, list).length ? 'differed, you confirmed' : po.auto ? '✓ same (auto)' : '✓ same';
  const cell = (text: string | number, className = '') => el('td', { className, textContent: String(text) });
  const rows = here.map((po) => el('tr', { className: host.problems(po).length ? 'warned' : '', title: 'Open this PO', onclick: () => open(po) },
    cell(po.contract || po.name), cell(po.color), cell(total(po), 'num'), cell(gemini(po)), cell(host.problems(po).join(' ') || '✓ checked')));
  const close = el('button', { type: 'button', className: 'btn', textContent: 'Close', onclick: () => dialog().close() });
  const action = done
    ? el('button', { type: 'button', className: 'btn primary', textContent: 'Next step: BOM →', onclick: () => { dialog().close(); host.next(); } })
    : blocking.length ? null
    : el('button', { type: 'button', className: 'btn primary', textContent: confirm ? 'Confirm table' : 'Accept warnings and finish', onclick: () => { host.approve(); finished(); } });
  dialog().replaceChildren(...top(),
    el('div', { className: 'pcdone' },
      el('div', { className: `pctick ${done || confirm ? '' : 'warn'}`, textContent: done || confirm ? '✓' : '!' }),
      el('h3', { textContent: done ? (here.length === 1 ? 'The PO is checked' : `All ${here.length} POs are checked`) : blocking.length ? 'Something is missing' : confirm ? 'Ready to confirm' : 'Checked, with warnings' }),
      el('p', { textContent: done ? 'The table is checked, and step 2 (BOM) is open.'
        : blocking.length ? `${blocking.length} PO(s) have no contract number, no color or no quantities. Click the row, press Edit and fill it in.`
        : confirm ? `${byAuto} of ${here.length} ${byAuto === 1 ? 'was' : 'were'} ticked automatically. Look at the list, then confirm the table.`
        : 'Read the warnings below. Accept them only if the numbers are right.' }),
      el('div', { className: 'pcsum' }, el('table', {},
        el('thead', {}, el('tr', {}, ...['Contract', 'Color', 'Pieces', 'Gemini', 'Result'].map((text) => el('th', { textContent: text, className: text === 'Pieces' ? 'num' : '' })))),
        el('tbody', {}, ...rows),
        el('tfoot', {}, el('tr', {}, el('td', { colSpan: 2, textContent: 'Total' }), cell(here.reduce((sum, po) => sum + total(po), 0), 'num'), el('td', { colSpan: 2 }))))),
      el('div', { className: 'pcactions' }, close, ...(action ? [action] : []))));
  // The buttons at the top open a PO again.
  counted(here.filter(isChecked).length);
  progress();
  part('pcchips').replaceChildren(...order.map((po) => el('button', { type: 'button', className: `pcchip ${needsLook(po) ? 'bad' : 'ok'}${isChecked(po) ? ' done' : ''}`, onclick: () => open(po) }, `${isChecked(po) ? '✓ ' : ''}${po.contract || po.name}`)));
  close.focus();   // not the next step, so that one Enter too many does not leave the page
}

const box = dialog();
box.tabIndex = -1;
box.addEventListener('keydown', (e) => {
  const input = e.target as HTMLInputElement;
  // From a box while editing, from the screen itself while locked. Buttons keep their own Enter.
  if (at < 0 || (input !== (box as HTMLElement) && !input.matches('.pcrow input'))) return;
  if (e.key === 'F2') {
    e.preventDefault();
    toggleEdit();
  } else if (!editable && /^\d$|^Backspace$|^Delete$/.test(e.key)) {
    nudge();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    if (!e.repeat) correct();   // a key held down must not run through the POs
  } else if (editable && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
    e.preventDefault();
    const boxes = [...box.querySelectorAll<HTMLInputElement>('.pcrow input')];
    const next = boxes[boxes.indexOf(input) + (e.key === 'ArrowUp' ? -1 : 1)];
    if (next) { next.focus(); next.select(); }
  }
});
box.addEventListener('click', (e) => {
  const target = e.target as HTMLElement, row = target.closest<HTMLElement>('.pcrow');
  if (editable || !row || target.closest('button')) return;
  e.preventDefault();   // a click on a locked line does not put the cursor in its box
  if (!pick(row.dataset.key!)) nudge();   // it shows the line on the picture; with no box there, it points at Edit
});
box.addEventListener('focusin', (e) => {
  const row = (e.target as HTMLElement).closest<HTMLElement>('.pcrow');
  if (row) { current = row.dataset.key!; if (!replay) { seen.add(current); pick(current); } }
});
box.addEventListener('close', () => { clearTimeout(autoTimer); clearInterval(replay); replay = 0; box.replaceChildren(); host.closed(); });
window.addEventListener('hashchange', () => { if (box.open) box.close(); });
