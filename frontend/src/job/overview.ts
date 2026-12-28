// Dashboard pieces: line icons, KPI cards, the pieces-by-size chart.
import { $, byContract, el, inOrder, rowTotal, sizeName } from './basics';
import { bomMissing, mergedGroups } from './fabrics';
import { CORDURA, INTERLINING, fabricRows, isInterlining } from './patterns';
import { buildSheets, interliningAsked, interliningQuestion, liningAnswer, patAnswered, sheetList } from './sheet-list';
import { S } from './state';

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
export const icon = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name] || ''}</svg>`;
// One KPI card: a colored icon tile, the label, a big value and a short line under it.
export function kpi(name, tone, label, value, sub = '') {
  return el('div', { className: `kpi ${tone}` },
    el('span', { className: 'kpiicon', innerHTML: icon(name) }),
    el('div', { className: 'kpitext' }, el('span', { className: 'kpilabel', textContent: label }),
      el('b', { className: 'kpivalue', textContent: String(value) }),
      sub ? el('span', { className: 'kpisub', textContent: sub }) : ''));
}
const CHART_TONES = ['#6366f1', '#3b82c4', '#8b5cc7', '#d98a1c', '#d4537e', '#1d9e9a', '#6b7a72', '#a3c43a', '#e0603a', '#5b5fd6', '#c9a227', '#9c4f8f'];
// Pieces by size, one stacked bar per size, one color per PO.
export function renderChart() {
  const rows = [...S.pos].sort(byContract);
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
export function renderKpis() {
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const bomRows = S.boms.reduce((n, b) => n + (b.sections || []).reduce((m, sct) => m + (sct.rows || []).length, 0), 0);
  const colors = new Set(S.boms.flatMap((b) => (b.colors || []).map((c) => c.code)));
  $('kpis2').replaceChildren(...(S.boms.length ? [
    kpi('step2', 'blue', 'BOMs', S.boms.length, S.boms.map((b) => b.name).join(' · ').slice(0, 60)),
    kpi('layers', 'purple', 'Fabric rows', bomRows, `from ${plural(S.boms.length, 'BOM')}`),
    kpi('palette', 'amber', 'Colors', colors.size, [...colors].join(' · ').slice(0, 60)),
    mergedGroups().size && !bomMissing().length ? kpi('check', 'green', 'Shell fabric-colors', mergedGroups().size, [...mergedGroups().values()].map((g) => g.name).join(' · ').slice(0, 60))
      : kpi('alert', 'warn', 'Shell fabric-colors', mergedGroups().size || '?', 'a PO color is in no BOM'),
  ] : []));
  const fab = S.pats.flatMap((t) => fabricRows(t));
  const lining = fab.filter(isInterlining).length;
  const ready = S.pats.length && patAnswered();
  $('kpis3').replaceChildren(...(S.pats.length ? [
    kpi('step3', 'blue', 'Pattern files', S.pats.length, S.pats.map((t) => t.name).join(' · ').slice(0, 60)),
    kpi('layers', 'purple', 'Fabric rows', fab.length - lining, 'shell, contrast and others'),
    kpi('palette', 'amber', 'Interlining rows', lining, interliningAsked() ? (liningAnswer() ? (liningAnswer() === 'con' ? 'with the CON sheets' : !interliningQuestion() ? 'own sheet' : liningAnswer() === 'yes' ? 'merged into one sheet' : 'kept separate') : 'answer the question below') : ''),
    ready ? kpi('step4', 'green', 'Sheets needed', buildSheets().shown.length, 'SHELL, contrast colors, interlining') : kpi('alert', 'warn', 'Sheets needed', '?', 'answer the questions below'),
  ] : []));
  const pcs = S.pos.reduce((n, p) => n + rowTotal(p), 0);
  $('kpis4').replaceChildren(...(ready ? [
    kpi('step4', 'green', 'Sheets', sheetList().length, 'click one to open it'),
    kpi('pieces', 'blue', 'Pieces to cut', pcs.toLocaleString(), `${plural(S.pos.length, 'PO')}`),
    kpi('palette', 'purple', 'Fabric-colors', mergedGroups().size || '–', 'shell fabric-colors'),
  ] : []));
}
// The kind of fabric a sheet is for, from its name: its icon color and label on the step 4 cards.
export function sheetKind(name) {
  if (/^inter\b/i.test(name) || INTERLINING.test(name)) return ['purple', 'Interlining'];
  if (/shell/i.test(name)) return ['green', 'Shell'];
  if (CORDURA.test(name)) return ['amber', 'Cordura'];
  if (/con/i.test(name)) return ['blue', 'Contrast'];
  return ['gray', 'Fabric'];
}
