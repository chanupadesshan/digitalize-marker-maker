// Pieces of a sheet page: its figures, menu, download buttons, and the open sheet tabs.
import { askBox } from '../askbox';
import { el, inOrder, rowTotal, sizeName } from './basics';
import { fabricColors } from './fabrics';
import { inSheet, sheetPos } from './marker-plan';
import { sheetList } from './sheet-list';
import { sheetTone } from './manual-sheets';
import { sheetIsDone } from './finish';
import { kpi } from './overview';
import { S } from './state';

// Sheet tabs that are open show the change; one whose sheet no longer exists is closed.
export const openTabs = new Set<any>();
export function refreshOpenSheets() {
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
export const tellBox = (title, text, tone = 'info') => askBox({ title, text, ok: 'OK', cancel: null, tone, icon: tone === 'info' ? 'info' : 'warn' });

// The sheet tabs inside a sheet: the same buttons as on this page, with the open sheet lit.
// The numbers at the top of a sheet tab. Only what does not change while the sheet is open.
export const sheetKpis = (sheet) => inSheet(sheet, () => {
  const list = sheetPos();
  const pcs = list.reduce((n, p) => n + rowTotal(p), 0);
  const [tone, kind] = sheetTone(sheet);
  let fcs = [];
  try { fcs = S.boms.length ? fabricColors() : []; } catch { fcs = []; }
  const sizes = inOrder([...new Set(list.flatMap((p) => Object.keys(p.sizes)))].map(Number).filter(Number.isFinite));
  const qmax = Math.max(0, ...fcs.map((fc) => fc.qty || 0));
  return el('div', { className: 'kpis sheetkpis' },
    kpi(kind === 'Interlining' ? 'layers' : 'step4', tone === 'gray' ? 'green' : tone, 'Fabric', kind, sheet.merged ? `${sheet.merged} interlining rows merged` : 'this sheet'),
    kpi('pieces', 'blue', 'Pieces to cut', pcs.toLocaleString(), `${list.length} PO${list.length === 1 ? '' : 's'}`),
    kpi('palette', 'purple', 'Fabric-colors', fcs.length || '–', fcs.map((fc) => fc.name).join(' · ').slice(0, 60)),
    kpi('sizes', 'amber', 'Sizes', sizes.length, sizes.length ? `size ${sizeName(sizes[0])} to ${sizeName(sizes[sizes.length - 1])}${qmax ? ` · Qty up to ${qmax} m` : ''}` : ''));
});
export function sheetNav(sheets, current) {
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
export function dlButton(which, text, title) {
  const b = el('button', { type: 'button', className: `dlbtn${which === 'all' ? ' primary' : ''}`, title, innerHTML: DL_ICON });
  b.append(el('span', { className: 'dltext', textContent: text }));
  b.dataset.dl = which;
  return b;
}
