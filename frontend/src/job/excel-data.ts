// What goes into the Excel file, taken from the job.
import { byContract, onePerPicture, sizeName } from './basics';
import { groups, values } from './po-table';
import { fabricColors, markerLayout, sheetSizes } from './fabrics';
import { markerNames, plan, sheetPos } from './marker-plan';
import { sheetSetting } from './sheet-list';
import { S } from './state';

// ---- Excel download of the sheets ----
// The marker plan as data, for the Excel download of a SHELL sheet: the server writes it in the layout of the
// team's manual marker sheet, with formulas (see marker_xlsx.py).
export function markerData() {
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
// The screenshots that go into an Excel file, as inputSheets takes them: POs, BOMs, pattern details.
export const excelPictures = () => [onePerPicture([...S.pos].sort(byContract)), S.boms, S.pats] as const;

// Runs fn as if the saved job were the one on this page. fn must not wait for anything: the job of the page is
// put back as soon as it returns, and nothing is saved meanwhile.
export function withJob(job, fn) {
  const kept = { pos: S.pos, boms: S.boms, pats: S.pats, patMerge: S.patMerge, cordMerge: S.cordMerge, sheetValues: S.sheetValues, sheetCtx: S.sheetCtx, restored: S.restored };
  const s = job.state, have = new Set(job.images);
  const withPictures = (list, prefix) => (list || []).map((x) => ({ ...x, image: have.has(`${prefix}-${x.id}`) ? `/api/jobs/${job.id}/images/${prefix}-${x.id}` : '' }));
  S.restored = false;
  try {
    S.pos = withPictures(s.pos, 'po');
    S.boms = withPictures(s.boms, 'bom');
    S.pats = withPictures(s.pats, 'pat');
    S.patMerge = ['yes', 'no', 'con'].includes(s.patMerge) ? s.patMerge : '';
    S.cordMerge = s.cordMerge === 'yes' || s.cordMerge === 'no' ? s.cordMerge : '';
    S.sheetValues = s.sheetValues && typeof s.sheetValues === 'object' ? s.sheetValues : {};
    S.sheetCtx = null;
    S.sheetValues = { ...S.sheetValues, shared: sheetSetting() };   // as opening the job would
    return fn();
  } finally {
    ({ pos: S.pos, boms: S.boms, pats: S.pats, patMerge: S.patMerge, cordMerge: S.cordMerge, sheetValues: S.sheetValues, sheetCtx: S.sheetCtx, restored: S.restored } = kept);
  }
}
