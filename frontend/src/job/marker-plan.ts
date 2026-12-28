// The sheet being worked on and the figures of its marker plan.
import { el, sizeName } from './basics';
import { saveState } from './saved';
import { values } from './po-table';
import { fabricColors, markerLayout, sheetSizes, tableCheck } from './fabrics';
import { fabricRows } from './patterns';
import { fabricKinds } from './sheet-list';
import { tableLen } from './sheet-tabs';
import { S } from './state';

export function inSheet(sheet, fn) {
  const before = S.sheetCtx;
  S.sheetCtx = sheet && !(sheet.kind === 'shell' && !sheet.pos) ? sheet : null;
  try { return fn(); } finally { S.sheetCtx = before; }
}
// SHELL markers are shared by the sheet's fabric-colors; on a CON or INTER sheet every fabric has its own markers.
// (a contrast sheet of one fabric whose colors share markers, `share`, works like SHELL)
export const sharedMarkers = () => !S.sheetCtx || S.sheetCtx.kind === 'shell' || Boolean(S.sheetCtx.share);
export const plan = () => {
  if (!S.sheetCtx || S.sheetCtx.id === 'shell') return S.sheetValues;
  if (!S.sheetValues.plans) S.sheetValues.plans = {};
  if (!S.sheetValues.plans[S.sheetCtx.id]) S.sheetValues.plans[S.sheetCtx.id] = {};
  return S.sheetValues.plans[S.sheetCtx.id];
};
export const sheetPos = () => (S.sheetCtx && S.sheetCtx.pos) || S.pos;

// The style, as the pattern details give it (BULK STY), or else the model of the POs.
function styleNo() {
  for (const t of S.pats) {
    const i = t.headers.findIndex((h) => /bulk/i.test(h));
    const found = i < 0 ? '' : fabricRows(t).map((row) => String(row[i] ?? '').trim()).find(Boolean);
    if (found) return found;
  }
  return values('model').join('+');
}

// A name for each marker that has sizes or plies, made from the pattern details (the team has no format of its own):
// style - fabric article - fabric - color - M number. SHELL markers have no color, as the shell colors share them.
// Returns { row id: name }. See knowledge/marker-making-process.md.
export function markerNames(fcs) {
  const v = (r, c) => Number(plan()[`mk|${r}|${c}`]) || 0;
  const sizes = sheetSizes();
  const clean = (s) => String(s ?? '').replace(/[^\w+]/g, '').toUpperCase();
  const style = clean(styleNo());
  const shell = [...new Set(fabricKinds().shell.map((f) => f.dev).filter(Boolean))].join('+');
  // A SHELL sheet the user added has its own name, so that two sheets do not give the same marker names.
  const shellName = S.sheetCtx && S.sheetCtx.kind === 'shell' && S.sheetCtx.id !== 'shell' ? clean(S.sheetCtx.name) : 'SHELL';
  const count: Record<string, number> = {}, names: Record<string, string> = {};
  for (const r of markerLayout().rows) {
    const plied = fcs.filter((fc) => v(r, `pl:${fc.d}`) > 0);
    if (!plied.length && !sizes.some((s) => v(r, `s${s}`))) continue;
    const fc: any = plied[0] || (fcs.length === 1 ? fcs[0] : null);
    if (!sharedMarkers() && !fc) continue;   // which fabric it is for is not known yet
    const own: any = S.sheetCtx?.share ? fcs[0] : null;   // a sheet of one contrast fabric: named by the fabric, no color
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
export function markerCalc() {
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

// Switching between Auto plan and Manual starts the marker plan again from nothing: every typed value
// (names, widths, lengths, ratios, TOTL PLIS…), every fill color, and the added, deleted or hidden rows and columns.
export function resetPlan() {
  for (const k of Object.keys(plan())) if (/^(clr\|)?mk\|/.test(k)) delete plan()[k];
  delete plan().mklayout;
}

// The ways Auto plan can work (see marker_planner.py). 'compare' is the default. 'marker' is switched off for now:
// it is not offered in the dialog, and a sheet that used it before starts on 'compare'.
const PLAN_METHODS = { order: 'your colour order', compare: 'all colour orders compared', marker: 'colour chosen at each marker' };

// Lays out the markers the server found, as the steps a marker maker would take.
export function fillPlan(reply, { reset, method, sizes, fcs, maxPcs }) {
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
}
export function cellFormulaNow(key) {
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
}

export const calcSpan = (key) => { const span = el('span'); span.dataset.calc = key; return span; };
