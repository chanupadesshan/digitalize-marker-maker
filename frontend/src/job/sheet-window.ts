// Opening a sheet in its own browser tab.
import { showHint, watchGuide } from '../guide';
import { pageHints } from '../hints';
import { askBox } from '../askbox';
import { markerGrid } from '../sheet-grid';
import SHEET_TAB_SCRIPT from '../sheet-tab.js?raw';
import { el } from './basics';
import { inSheet } from './marker-plan';
import { sheetContents } from './marker-table';
import { sheetList } from './sheet-list';
import { sheetTables } from './sheet-tabs';
import { sheetTone } from './manual-sheets';
import { dlButton, openTabs, sheetKpis, sheetNav, tellBox } from './sheet-page';
import { doneButtons, paintDone } from './finish';
import { icon } from './overview';
import { nextSheetTask, sheetBusy } from './next-task';

export const sheetSub = (sheet, index, count, excel = false) =>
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
export const sheetOfTab = new WeakMap<any, string>();

// A new tab is a page of its own (sheet.html), which asks for its sheet once it has loaded. False: there is none.
export function openSheet(sheet) {
  const tab = window.open('/sheet.html', '_blank');
  if (!tab) return tellBox('The new tab was blocked', 'The browser blocked the new tab. Allow pop-ups for this page and try again.', 'amber');
  sheetOfTab.set(tab, sheet.id);
  openTabs.add(tab);
}

// The sheet's header scrolls away, so its Hint button floats at the bottom right.
const hintFab = () => el('button', { type: 'button', className: 'hintbtn hintfab', title: 'Show me what I can use here', innerHTML: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.4 1.1 2.2h5c0-.8.4-1.6 1.1-2.2A6 6 0 0 0 12 3z"/></svg><span>Hint</span>' });

// Writes the sheet into its tab.
export function writeSheet(tab, sheet, index, count) {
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
  tab.document.write(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">${title}${styles}</head><body class="sheetbody">${head.outerHTML}${main.outerHTML}${hintFab().outerHTML}<script>const askBox = ${askBox.toString()};\nwindow.askBox = askBox;\n${SHEET_TAB_SCRIPT}\n(${markerGrid.toString()})();<\/script></body></html>`);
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
