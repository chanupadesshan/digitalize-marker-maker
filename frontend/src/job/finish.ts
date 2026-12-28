// Finishing: Done on each sheet, then Finish job (see knowledge/saved-jobs.md).
import { detach, flush, openJobId } from '../jobstore';
import { el } from './basics';
import { markerLayout } from './fabrics';
import { inSheet, markerCalc } from './marker-plan';
import { coverage, sheetList } from './sheet-list';
import { S } from './state';

// ---- finishing: Done on each sheet, then Finish job (see knowledge/saved-jobs.md) ----
export function sheetIsDone(sheet) { return Boolean(S.sheetValues.sheetsdone?.[sheet.id]); }
export function doneButtons() {
  const make = (act, text) => {
    const b = el('button', { type: 'button', className: 'donebtn', textContent: text });
    b.dataset.done = act;
    return b;
  };
  return [make('sheet', 'Done'), make('finish', 'Finish job')];
}
export function paintDone(tab, sheet) {
  const on = sheetIsDone(sheet), all = sheetList().every(sheetIsDone);
  tab.document.querySelectorAll('.donebtn').forEach((b) => {
    if (b.dataset.done === 'finish') { b.hidden = !all; return; }
    b.classList.toggle('on', on);
    b.textContent = on ? '✓ Done · Undo' : 'Done';
    b.title = on ? 'This sheet is done. Press to take that back.' : 'Press when the marker plan of this sheet is finished';
  });
  tab.document.querySelector('.donebar span').textContent = on ? 'This sheet is done.' : 'Finished the marker plan of this sheet?';
}
export function markJob(done) {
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
export let finishing = false;
// The markers of a sheet that are longer than their table, in words: the warning at Done and at Finish job.
export const tooLongMarkers = (sheet) => inSheet(sheet, () => {
  const calc = markerCalc();
  return markerLayout().rows.flatMap((r, i) => (calc[`lim|${r}`] ? [`${sheet.name}, marker row ${i + 1}: ${calc[`lim|${r}`]}.`] : []));
});

export async function askToFinish(tab, list) {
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
