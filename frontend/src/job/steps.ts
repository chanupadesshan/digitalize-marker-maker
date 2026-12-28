// The steps: one on screen at a time, in the order of the work.
import { $, bomSig, isApproved, isBomApproved, isPatApproved, patSig, rowTotal } from './basics';
import { saveState } from './saved';
import { stamp } from './approval';
import { bomMissing, mergedGroups } from './fabrics';
import { coverage, patAnswered, sheetList } from './sheet-list';
import { compareOpen, drawCompare, showCompare } from './new-sheet';
import { renderKpis } from './overview';
import { S } from './state';

// ---- steps: one step on screen at a time, in the order of the work ----
// How checking works is set on the Settings page, for everyone.
export async function loadChecks() {
  try {
    const res = await fetch('/api/check-settings');
    if (!res.ok) return;
    S.checks = await res.json();
  } catch { return; }   // what was loaded before stays
  renderSteps();
}

// With a step's checking off, it passes as soon as it has what it needs. Turned on again, what passed
// that way has to be approved by a person.
function passUnchecked() {
  if (!S.checks) return;
  const before = [S.bomApproval, S.patApproval];
  if (S.checks.bomCheck === 'on') { if (S.bomApproval?.skipped) S.bomApproval = null; }
  else if (!isBomApproved() && isApproved() && S.boms.length && !bomMissing().length) S.bomApproval = { at: stamp(), sig: bomSig(), skipped: true };
  if (S.checks.patCheck === 'on') { if (S.patApproval?.skipped) S.patApproval = null; }
  else if (!isPatApproved() && isApproved() && isBomApproved() && S.pats.length && patAnswered()) S.patApproval = { at: stamp(), sig: patSig(), skipped: true };
  if (before[0] !== S.bomApproval || before[1] !== S.patApproval) queueMicrotask(saveState);
}
export function stepStates() {
  const approved = isApproved();
  // "read" = the step has what it needs; "done" = it is also approved (by a person, unless that checking is off).
  const bomRead = approved && S.boms.length > 0 && !bomMissing().length;
  const bomDone = bomRead && isBomApproved();
  const patRead = bomDone && S.pats.length > 0 && patAnswered();
  const patDone = patRead && isPatApproved();
  return { 1: { open: true, done: approved }, 2: { open: approved, done: bomDone, read: bomRead },
    3: { open: bomDone, done: patDone, read: patRead, ask: S.pats.length > 0 && !patAnswered() }, 4: { open: patDone, done: patDone } };
}
export function renderSteps() {
  if (!S.restored) return;
  if (S.bomApproval && !isBomApproved()) { S.bomApproval = null; S.bomNote = 'Approval was withdrawn because the BOMs changed. Approve them again.'; }
  if (S.patApproval && !isPatApproved()) { S.patApproval = null; S.patNote = 'Approval was withdrawn because the pattern details changed. Approve them again.'; }
  passUnchecked();
  const bomOff = S.checks?.bomCheck === 'off', patOff = S.checks?.patCheck === 'off';
  const st = stepStates();
  if (!st[S.step] || !st[S.step].open) S.step = [4, 3, 2, 1].find((n) => st[n].open);
  if (compareOpen()) { if (S.step === 4) drawCompare(); else showCompare(false); }   // the split view is for the marker sheets only
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const pcs = S.pos.reduce((n, p) => n + rowTotal(p), 0);
  const sheets = st[3].read ? sheetList().length : 0;
  const summary = {
    1: isApproved() ? `${plural(S.pos.length, 'PO')} · ${pcs.toLocaleString()} pcs · checked`
      : S.pos.length ? `${plural(S.pos.length, 'PO')} · not checked yet` : 'Upload PO screenshots',
    2: !st[2].open ? 'After the PO table is checked'
      : st[2].done ? `${plural(S.boms.length, 'BOM')} · ${plural(mergedGroups().size, 'shell fabric-color')} · ${bomOff ? 'checking off' : 'approved'}`
      : st[2].read ? `${plural(S.boms.length, 'BOM')} · not approved yet`
      : S.boms.length ? 'A PO color is in no BOM' : 'Upload BOM screenshots',
    3: !st[3].open ? (bomOff ? 'After the BOMs are uploaded' : 'After the BOMs are approved')
      : st[3].done ? `${plural(sheets, 'sheet')} needed · ${patOff ? 'checking off' : 'approved'}` : st[3].read ? `${plural(sheets, 'sheet')} needed · not approved yet`
      : st[3].ask ? 'Answer the questions' : 'Upload pattern details',
    4: !st[4].open ? (patOff ? 'After the pattern details are uploaded' : 'After the pattern details are approved')
      : `${plural(sheets, 'sheet')} ready to open${coverage().length ? ' · check the warning' : ''}`,
  };
  const notes = {
    2: st[2].done ? (bomOff ? 'BOM checking is off. Next: the pattern details.' : 'Approved. Next: the pattern details.') : st[2].read ? (S.bomNote || 'Check the BOMs against the originals, then approve them to go on.') : S.boms.length ? 'Upload the BOM that has the missing color to go on.' : 'Upload the BOM screenshots to go on.',
    3: st[3].done ? `${patOff ? 'Checking is off' : 'Approved'}: ${plural(sheets, 'sheet')} needed. Next: the marker sheets.` : st[3].read ? (S.patNote || 'Check the pattern details against the originals, then approve them to go on.') : st[3].ask ? 'Answer the questions to go on.' : 'Upload the pattern details screenshots to go on.',
    4: 'Click a sheet to open it in a new tab. Type the table length of each fabric there.',
  };
  for (const n of [1, 2, 3, 4]) {
    const b = $(`stepbtn${n}`);
    b.classList.toggle('active', n === S.step);
    b.classList.toggle('done', st[n].done);
    b.classList.toggle('locked', !st[n].open);
    if (n === S.step) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
    b.setAttribute('aria-disabled', String(!st[n].open));
    b.querySelector('.sn').textContent = st[n].done ? '✓' : String(n);
    b.title = st[n].open ? summary[n] : `Locked. Opens ${summary[n].replace(/^After/, 'after')}`;
    $(`sum${n}`).textContent = summary[n];
    $(`step${n}`).classList.toggle('active', n === S.step);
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
  $('crumbStep').textContent = $(`stepbtn${S.step}`).querySelector('.st').textContent;
  $('crumbCount').textContent = `Step ${S.step} of 4`;
  sessionStorage.setItem('poStep', String(S.step));
}
