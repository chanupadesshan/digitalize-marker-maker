// Human approval of the PO, BOM and pattern tables.
import { rowTotal, signature } from './basics';
import { refresh } from './po-table';
import { S } from './state';

// ---- human approval -----------------------------------------------------
export const stamp = () => {
  const d = new Date(), p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

// The table is approved by going through every PO on the Check screen (pocheck.ts); there is no button for it.
export function approveTable() {
  if (!S.pos.length || S.pos.some((p) => !p.contract || !p.color || rowTotal(p) === 0)) return;
  S.approval = { name: '', at: stamp(), sig: signature() };
  S.approvalNote = '';
  refresh();
}

// Shows the spreadsheet exactly as the server would write it, so nothing needs to be downloaded to check it.
export const columnName = (i) => { let n = ''; for (i++; i > 0; i = Math.floor((i - 1) / 26)) n = String.fromCharCode(65 + ((i - 1) % 26)) + n; return n; };

// A reply that is not JSON usually means the server is an older version without this feature.
export async function readReply(response) {
  try {
    return await response.json();
  } catch {
    throw new Error(response.status === 404
      ? 'The server does not know this feature yet. Restart it (Ctrl+C, then run app.py again) and try again.'
      : `The server sent an unexpected reply (${response.status}).`);
  }
}
