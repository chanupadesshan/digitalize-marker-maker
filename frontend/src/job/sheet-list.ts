// Which sheets a job needs, and what they still miss.
import { rowTotal } from './basics';
import { bomColumn, devOf, devRow, digitsOf, qtyMeters, readFabric, replacementRow, shellRow, slotOf, usedAt } from './fabrics';
import { CORDURA, INTERLINING_BEFORE, fabricRows, isInterlining } from './patterns';
import { sheetCols } from './new-sheet';
import { S } from './state';

// The fabrics of the pattern details, as printed: { dev (article number), name, code, kind: shell / contrast / lining, type }.
export function patternRows() {
  return S.pats.flatMap((t) => {
    const art = t.headers.findIndex((h) => /artic/i.test(h));
    const isFab = (h, i) => i !== art && /^fabric$/i.test(h.trim());
    const fab = t.headers.findIndex(isFab);
    const code = t.headers.findIndex((h, i) => i > fab && isFab(h, i));
    return fabricRows(t).map((row) => {
      const cell = (i) => String(i >= 0 ? row[i] ?? '' : '').trim();
      const text = `${cell(art)} ${cell(fab)}`;
      const kind = isInterlining(row) ? 'lining' : /shell/i.test(text) ? 'shell' : CORDURA.test(text) ? 'cordura' : 'contrast';
      const dev = (cell(art).match(/\d{3,}/) || [''])[0];
      return { dev, code: cell(code), kind,
        was: kind === 'lining' && !row.some((c) => INTERLINING_BEFORE.test(c)) ? `con:${dev}` : '',
        name: [cell(art), cell(fab)].filter(Boolean).join(' ') || row.filter(Boolean).join(' '),
        type: kind === 'shell' ? 'SH' : kind === 'lining' ? 'INT' : kind === 'cordura' ? 'COD' : 'CON' };
    });
  });
}
// BOM fabrics the pattern details do not have (the BOM is right, so they must be cut): one contrast fabric per article.
// A row that only stands in for a pattern fabric for some PO color (1845 for 1800) is not one; see devRow.
function bomExtras(base) {
  const devs = new Set(base.map((f) => f.dev)), found = new Map();
  const typed = new Set(Object.values(S.sheetValues.fabfix || {}).map((v) => String(v).split('-')[0]));
  for (const color of colorsOfList(S.pos)) {
    const at = bomColumn(String(S.pos.find((p) => colorKey(p) === color)?.color || '').trim());
    if (!at) continue;
    const stands = new Set();
    for (const f of base) {
      if (f.kind === 'shell') continue;
      const own = devRow(f.dev)(at.rows);
      const rep = own && !usedAt(own, at.col) ? replacementRow(at.rows, at.col, own, devs) : undefined;
      if (rep) stands.add(rep);
    }
    const main = shellRow(at.rows);   // the main fabric is picked by its place (Shell 1), whatever its article says
    for (const row of at.rows) {
      const dev = devOf(row);
      if (!dev || row === main || devs.has(dev) || typed.has(dev) || found.has(dev) || stands.has(row) || !usedAt(row, at.col)
        || !/\d\s*(m|cm|mm)\b/i.test(row.qty || '') || !qtyMeters(row.qty)) continue;
      found.set(dev, { dev, code: '', kind: 'contrast', was: '', name: `${dev} (from the BOM)`, type: 'CON', fromBom: true });
    }
  }
  return [...found.values()];
}
function patternFabrics() {
  const base = patternRows();
  return [...base, ...bomExtras(base)];
}

// The pattern rows each kind of sheet holds.
// cord 'yes': Cordura is connected with the CON sheets (a column in each, as in the team's manual workbook).
// Otherwise Cordura has its own sheet. The user answers this in step 3 (2026-12-15).
export function fabricKinds(cord = S.cordMerge) {
  const fabrics = patternFabrics();
  const first = (...kinds) => fabrics.filter((f, i) => kinds.includes(f.kind) && fabrics.findIndex((x) => kinds.includes(x.kind) && x.dev === f.dev) === i);
  return { shell: fabrics.filter((f) => f.kind === 'shell'), lining: fabrics.filter((f) => f.kind === 'lining'),
    contrast: cord === 'yes' ? first('contrast', 'cordura') : first('contrast'), cordura: cord === 'yes' ? [] : first('cordura') };
}

// The sheets the app suggests, before the user changes anything.
const codeOfFabric = (f, p) => readFabric(p.color, devRow(f.dev), slotOf(f))?.code || '';
// The same fabric-color for every PO color (1645-9900): nothing about it changes with the color.
const sameForAll = (f) => { const codes = S.pos.map((p) => codeOfFabric(f, p)); return Boolean(codes[0]) && codes.every((c) => c === codes[0]); };
// Exactly one contrast fabric changes color (1800 CON 2): it gets one sheet and its colors share markers. When several
// change together (1845, 1648 and 1811 follow the color), each color sheet holds all of them, as in the team's workbook.
const contrastChanges = () => colorsOfList(S.pos).length > 1 && fabricKinds().contrast.filter((f) => !sameForAll(f)).length === 1;
function autoSheets(mode, cord) {
  const { shell, lining, contrast, cordura } = fabricKinds(cord);
  const onCon = mode === 'con' && contrast.length > 0;   // the interlining goes on the CON sheets
  const sheets = [];
  if (shell.length) sheets.push({ id: 'shell', kind: 'shell', name: 'SHELL', merged: 0, lining: false, rows: shell });
  if (contrast.length) {
    const conRows = onCon ? [...contrast, ...lining] : contrast;
    const codeOf = codeOfFabric;
    // A fabric with the same fabric-color for every PO color gets one sheet with all of them (see knowledge/fabric-sheets.md).
    const same = sameForAll;
    const sharing = S.sheetValues.shared !== 'keep' && contrastChanges();   // a job saved with marker work in the old sheets keeps them
    const shared = S.sheetValues.shared !== 'keep' && colorsOfList(S.pos).length > 1 ? conRows.filter(same) : [];
    const varying = conRows.filter((f) => !shared.includes(f));
    const splitting = shared.length > 0 && varying.some((f) => contrast.includes(f));
    const used = {};
    // keyed: the fabrics whose colors tell which POs share a sheet; held: the fabrics the sheet has; tag: told apart in the name.
    const addSheets = (keyed, held, list, tag) => {
      const byColor = new Map();
      for (const p of list) {
        const codes = keyed.map((f) => codeOf(f, p));
        const key = codes.join('/');
        // The sheet is named by the color most of its fabrics have, so changing one fabric does not rename it.
        const series = codes.filter(Boolean).map((c) => c.slice(0, 2));
        const times = (s) => series.filter((x) => x === s).length;
        const main = series.reduce((best, s) => (times(s) > times(best) ? s : best), series[0] || '');
        if (!byColor.has(key)) byColor.set(key, { main, list: [] });
        byColor.get(key).list.push(p);
      }
      for (const { main, list: own } of [...byColor.values()].sort((a, b) => a.main.localeCompare(b.main))) {
        const label = `${main ? `${main}00` : 'NO COLOR'}${tag}`;
        used[label] = (used[label] || 0) + 1;
        // A sheet with no contrast fabric to take a color from (interlining of one color for every PO, on its own) is
        // named by the color of what it holds. The id stays as it was, so a saved job keeps its marker plan.
        const own2 = main || !own.length ? '' : (held.map((f) => codeOf(f, own[0])).find(Boolean) || '').slice(0, 2);
        const shown = own2 ? `${own2}00${tag}` : label;
        const name = `CON-${shown}${used[label] > 1 ? ` (${used[label]})` : ''}`;
        sheets.push({ id: `con_${label}_${used[label]}`.replace(/\W/g, ''), kind: 'contrast', name, merged: 0, lining: false, rows: held, pos: own });
      }
    };
    const tagOf = (rows) => ` (${[...new Set(rows.map((f) => f.dev))].join(' + ')})`;
    if (sharing) {
      // A fabric that changes color: one sheet, all PO colors, its fabric-colors share markers (like SHELL).
      // The others: one sheet, all PO colors, each fabric with its own markers.
      const own = contrast.filter((f) => !same(f)), rest = conRows.filter((f) => !own.includes(f));
      if (rest.length) addSheets(rest.filter((f) => contrast.includes(f)), rest, S.pos, rest.some((f) => contrast.includes(f)) ? tagOf(rest) : ' (interlining)');
      for (const f of own) sheets.push({ id: `con_share_${f.dev}`.replace(/\W/g, ''), kind: 'contrast', name: `CON-${f.dev} (all colors)`, merged: 0, lining: false,
        rows: [f], pos: [...S.pos], share: true });
    } else if (!splitting) addSheets(contrast, conRows, S.pos, '');
    else {
      addSheets(shared, shared, S.pos, tagOf(shared));
      addSheets(varying.filter((f) => contrast.includes(f)), varying, S.pos, tagOf(varying));
    }
  }
  // One CORDURA sheet for the order, with a column for every Cordura fabric-color; each has its own markers.
  if (cordura.length) sheets.push({ id: 'cordura', kind: 'cordura', name: 'CORDURA', merged: 0, lining: false, rows: cordura });
  if (onCon) return sheets;
  if (lining.length > 1 && mode !== 'yes') {
    lining.forEach((f, i) => sheets.push({ id: `inter_${i + 1}`, kind: 'inter', name: `INTER ${f.code || i + 1}`, merged: 0, lining: true, rows: [f] }));
  } else if (lining.length) {
    sheets.push({ id: 'inter', kind: 'inter', name: 'INTER', merged: lining.length > 1 ? lining.length : 0, lining: true, rows: lining });
  }
  return sheets;
}

// The sheets of the order (see knowledge/fabric-sheets.md): one SHELL sheet; one CON sheet per contrast color,
// holding every contrast fabric and Cordura; one INTER sheet (or one per interlining row when kept separate).
// The user can change the PO colors of a sheet (sheetValues.sheetedit: sheet id -> colors) and add sheets
// (sheetValues.newsheets). A sheet left with no color is not in the list; it is in `hidden`, to bring back.
// mode: the interlining answer ('yes' merges them); by default the answer given.
export const interliningQuestion = () => S.pats.some((t) => fabricRows(t).filter(isInterlining).length > 1);
export const conForLining = () => { const k = fabricKinds(); return k.lining.length > 0 && k.contrast.length > 0; };
export const interliningAsked = () => interliningQuestion() || conForLining();
// The answer that counts now ('' when one is required and not given).
export const liningAnswer = () => {
  const given = S.patMerge === 'con' && !conForLining() ? '' : S.patMerge;
  return interliningQuestion() ? given : given === 'con' ? 'con' : 'no';
};
export const liningText = () => (liningAnswer() === 'con' ? 'interlining is merged with the CON sheets'
  : !interliningQuestion() ? 'interlining has its own sheet' : liningAnswer() === 'yes' ? 'interlining rows merged into one sheet' : 'interlining kept as separate sheets');
// The Cordura question only matters when there are CON sheets for it to be connected with.
export const cordQuestion = () => { const k = fabricKinds('no'); return k.cordura.length > 0 && k.contrast.length > 0; };
// Both questions answered (the ones that are asked).
export const patAnswered = () => Boolean(liningAnswer()) && (!cordQuestion() || Boolean(S.cordMerge));
const colorKey = (p) => String(p.color || '').trim();
export const colorsOfList = (list) => [...new Set(list.map(colorKey))].sort();
export function buildSheets(mode = S.patMerge, cord = S.cordMerge) {
  const edits = S.sheetValues.sheetedit || {};
  const shown = [], hidden = [];
  for (const s of autoSheets(mode, cord)) {
    s.autoColors = colorsOfList(s.pos || S.pos);   // what the app suggests, to go back to
    if (Array.isArray(edits[s.id])) {
      const own = new Set(edits[s.id]);
      s.pos = S.pos.filter((p) => own.has(colorKey(p)));
      s.edited = true;
      if (!s.pos.length) { hidden.push(s); continue; }
    }
    shown.push(s);
  }
  const kinds = fabricKinds(cord);
  for (const n of Array.isArray(S.sheetValues.newsheets) ? S.sheetValues.newsheets : []) {
    const onCon = mode === 'con' && kinds.contrast.length > 0;
    const rows = n.kind === 'shell' ? kinds.shell : n.kind === 'contrast' ? [...kinds.contrast, ...(onCon ? kinds.lining : [])] : n.kind === 'cordura' ? kinds.cordura : onCon ? [] : kinds.lining;
    const own = new Set(n.colors);
    const list = S.pos.filter((p) => own.has(colorKey(p)));
    if (!rows.length || !list.length) continue;
    const sheet = { id: n.id, kind: n.kind, name: n.name, merged: n.kind === 'inter' && rows.length > 1 ? rows.length : 0, lining: n.kind === 'inter',
      rows, pos: list, added: true, autoColors: [] };
    let at = shown.length;   // next to the sheets of its kind
    shown.forEach((s, i) => { if (s.kind === n.kind) at = i + 1; });
    shown.splice(at, 0, sheet);
  }
  return { shown, hidden };
}
// A job worked on before a fabric with one color got a sheet of its own keeps its old sheets ('keep'), so that the work in
// them stays on screen; every other job has the new ones ('split'). Which it is shows from where the work is: the sheets
// that have a marker plan, are marked done or had their colors changed. Decided again each time a job is opened.
export function sheetSetting() {
  const v = S.sheetValues;
  const worked = new Set([...Object.keys(v.plans || {}).filter((id) => Object.keys(v.plans[id] || {}).some((k) => !/^tla?\|/.test(k))),
    ...Object.keys(v.sheetsdone || {}), ...Object.keys(v.sheetedit || {})]);
  const workShown = (shared) => {
    S.sheetValues = { ...v, shared };
    const { shown, hidden } = buildSheets();
    return [...shown, ...hidden].filter((s) => worked.has(s.id)).length;
  };
  try {
    return workShown('keep') > workShown('split') ? 'keep' : 'split';
  } catch {
    return v.shared || 'split';   // a job whose tables cannot be read into sheets: leave it as it was
  } finally { S.sheetValues = v; }
}
// Manual: the team makes the sheets themselves (sheetValues.mansheets), with any fabrics together.
export const manualMode = () => S.sheetValues.sheetmode === 'manual';
export const sheetList = (mode = S.patMerge, cord = S.cordMerge) => (manualMode() ? manualSheets() : buildSheets(mode, cord).shown);
// The fabrics a manual sheet can hold: one entry per fabric of the pattern details.
export function manualFabrics() {
  const k = fabricKinds('no'), out = new Map();
  for (const row of [...k.shell, ...k.contrast, ...k.cordura, ...k.lining]) {
    const slot = slotOf(row);
    if (!out.has(slot)) out.set(slot, { slot, row, label: row.kind === 'lining' && row.code ? `${row.name} · ${row.code}` : row.name });
    else if (row.kind === 'shell' && !out.get(slot).label.includes(row.name)) out.get(slot).label += `, ${row.name}`;
  }
  return [...out.values()];
}
export function manualSheets() {
  const fabrics = manualFabrics();
  return (Array.isArray(S.sheetValues.mansheets) ? S.sheetValues.mansheets : []).map((m) => {
    const rows = fabrics.filter((f) => (m.slots || []).includes(f.slot) || (f.row.was && (m.slots || []).includes(f.row.was))).map((f) => f.row);
    const own = new Set(m.colors || []);
    const kinds = [...new Set(rows.map((r) => (r.kind === 'lining' ? 'inter' : r.kind)))];
    const kind = kinds.length === 1 ? kinds[0] : 'mixed';
    return { id: m.id, kind, name: m.name, merged: 0, lining: kind === 'inter', rows,
      pos: S.pos.filter((p) => own.has(colorKey(p))), added: true, manual: true, autoColors: [] };
  }).filter((s) => s.rows.length && s.pos.length);
}

// The fabrics a sheet holds: a PO color must be in one sheet of each of them, no more, no less.
export const slotsOf = (sheet) => (sheet.kind === 'shell' ? ['shell'] : sheet.rows.map(slotOf));
export const shareSlot = (a, b) => slotsOf(a).some((x) => slotsOf(b).includes(x));
export const sheetColors = (sheet) => colorsOfList(sheet.pos || S.pos);
export const colorLabel = (c) => c || '(no color)';
export const pcsOfColors = (colors, list = S.pos) => list.filter((p) => colors.includes(colorKey(p))).reduce((n, p) => n + rowTotal(p), 0);

// Fabrics that are in a sheet but have no code, neither from the BOM nor typed: they would be left out of the plan.
function uncoded(list) {
  const found = new Map();   // slot -> the fabric and its PO colors without a code
  for (const sheet of list) {
    for (const col of sheetCols(sheet)) {
      for (const color of sheetColors(sheet)) {
        const own = (sheet.pos || S.pos).find((p) => colorKey(p) === color);
        const raw = String(own?.color || '').trim();
        if (readFabric(raw, col.pick, col.slot) || col.bom) continue;
        if (!found.has(col.slot)) found.set(col.slot, { label: col.label, unread: new Set(), noBom: new Set() });
        found.get(col.slot)[bomColumn(raw) ? 'unread' : 'noBom'].add(color);
      }
    }
  }
  const where = (set) => `PO color ${[...set].map(colorLabel).join(', ')}, ${pcsOfColors([...set]).toLocaleString()} pcs`;
  // text: the plain sentence (Finish job, the dashboard); the rest is for the card on the screen (issueItem).
  const colorsOf = (set) => `${[...set].map(colorLabel).join(', ')} (${pcsOfColors([...set]).toLocaleString()} pcs)`;
  return [...found.values()].flatMap(({ label, unread, noBom }) => [
    ...(unread.size ? [{ text: `${label} is not found in the BOM (${where(unread)}), so it would not be in the marker plan. Check the number, or type the code in its box on step 4.`,
      head: `${label} is not found in the BOM`, why: 'The pattern details use this fabric, but the BOM has no fabric with that number for these PO colors. It would be left out of the marker plan.',
      facts: [['Fabric', label], ['PO colors', colorsOf(unread)]], todo: 'Check the fabric number in the pattern details (step 3), or type the code in its box on step 4.', go: 4 }] : []),
    ...(noBom.size ? [{ text: `${label}: no uploaded BOM has this color (${where(noBom)}), so it would not be in the marker plan. Upload that BOM, or type the code in its box on step 4.`,
      head: `${label}: no BOM for these PO colors`, why: 'None of the uploaded BOMs has these PO colors, so this fabric would be left out of the marker plan.',
      facts: [['Fabric', label], ['PO colors', colorsOf(noBom)]], todo: 'Upload the BOM that has these colors (step 2), or type the code in its box on step 4.', go: 2 }] : []),
  ].map((line) => ({ ...line, fabric: true })));
}
// Fabrics the BOM has for a PO color that no row of the pattern details leads to: a row was misread or is missing.
// Counted per article: 1514 with two colors in the BOM and one in the sheets has one left over. A color the user
// typed over is still one for one.
function unusedBom(list) {
  const found = new Map();   // fabric-color -> what the BOM says about it, and the PO colors
  const fabrics = manualFabrics();
  for (const color of colorsOfList(S.pos)) {
    const raw = String(S.pos.find((p) => colorKey(p) === color)?.color || '').trim();
    const at = bomColumn(raw);
    if (!at) continue;
    const used = new Map();   // article -> its colors that are accounted for
    const note = (read) => { if (read) used.set(read.dev, (used.get(read.dev) || new Set()).add(read.code)); };
    for (const sheet of list) if (sheetColors(sheet).includes(color)) for (const col of sheetCols(sheet)) note(readFabric(raw, col.pick, col.slot));
    for (const f of fabrics) note(readFabric(raw, f.slot === 'shell' ? shellRow : devRow(f.row.dev), f.slot));
    const inBom = new Map();   // article -> color -> its first row
    for (const row of at.rows) {
      const dev = devOf(row), code = digitsOf(row.cells[at.col]?.code);
      if (!dev || !code || !/\d\s*(m|cm|mm)\b/i.test(row.qty || '') || !qtyMeters(row.qty)) continue;
      if (!inBom.has(dev)) inBom.set(dev, new Map());
      if (!inBom.get(dev).has(code)) inBom.get(dev).set(code, row);
    }
    for (const [dev, codes] of inBom) {
      const have = used.get(dev) || new Set();
      if (have.size >= codes.size) continue;
      for (const [code, row] of codes) {
        if (have.has(code)) continue;
        const key = `${dev}-${code}`;
        if (!found.has(key)) found.set(key, { about: [...String(row.placement || '').split('\n').map((s) => s.trim()).filter(Boolean), String(row.qty).trim()].join(', '),
          used: String(row.placement || '').split(/[\n,]/).map((s) => s.trim()).filter(Boolean), qty: String(row.qty).trim(), colors: new Set() });
        found.get(key).colors.add(color);
      }
    }
  }
  return [...found].map(([key, { about, used, qty, colors }]) => ({ fabric: true,
    text: `${key} (${about}) is in your BOM but not in any sheet (PO color ${[...colors].map(colorLabel).join(', ')}), so it would not be cut. Check the pattern details in step 3 for a wrong or missing row.`,
    head: `${key} is in the BOM but in no sheet`,
    why: 'No row of the pattern details leads to this fabric, so it would not be cut. A row may be read wrongly or be missing.',
    facts: [['Fabric', key], ...(used.length ? [['Used for', used.slice(0, 4).join(', ') + (used.length > 4 ? ` and ${used.length - 4} more` : '')]] : []),
      ...(qty ? [['BOM quantity', qty]] : []), ['PO colors', [...colors].map(colorLabel).join(', ')]],
    todo: 'Check the pattern details in step 3 for a wrong or missing row.', go: 3 }));
}
export const issuesTitle = (issues) => (issues.every((line) => line.fabric) ? 'Check the fabrics of the sheets' : issues.some((line) => line.fabric) ? 'Check the sheets' : 'Check the colors of the sheets');

// The safety check: for every fabric, every PO color is in exactly one sheet, and every fabric in a sheet has a code.
// Returns the lines to show.
export function coverage(list = sheetList()) {
  const kinds = fabricKinds();
  const groups = [];
  if (manualMode()) groups.push(...manualFabrics().map(({ label, slot }) => ({ label, slot })));
  else {
    if (kinds.shell.length) groups.push({ label: 'Shell', slot: 'shell' });
    for (const f of kinds.contrast) groups.push({ label: kinds.contrast.length > 1 ? `Contrast ${f.dev}` : 'Contrast', slot: slotOf(f) });
    if (kinds.cordura.length) groups.push({ label: 'Cordura', slot: slotOf(kinds.cordura[0]) });
    if (kinds.lining.length > 1 && S.patMerge !== 'yes') kinds.lining.forEach((f) => groups.push({ label: `Interlining ${f.code || f.dev}`, slot: slotOf(f) }));
    else if (kinds.lining.length) groups.push({ label: 'Interlining', slot: slotOf(kinds.lining[0]) });
  }
  const lines = [];
  const all = colorsOfList(S.pos);
  for (const { label, slot } of groups) {
    const holders = list.filter((s) => slotsOf(s).includes(slot));
    const missing = [], twice = [];
    for (const c of all) {
      const inside = holders.filter((s) => sheetColors(s).includes(c));
      if (!inside.length) missing.push(c);
      else if (inside.length > 1) twice.push({ c, names: inside.map((s) => s.name) });
    }
    if (missing.length) lines.push({ text: `${label}: PO color ${missing.map(colorLabel).join(', ')} (${pcsOfColors(missing).toLocaleString()} pcs) ${missing.length === 1 ? 'is' : 'are'} in no sheet, so ${missing.length === 1 ? 'it' : 'they'} would not be cut.`,
      head: `${label}: ${missing.length === 1 ? 'a PO color is' : 'PO colors are'} in no sheet`, why: `${missing.length === 1 ? 'It' : 'They'} would not be cut at all.`,
      facts: [['Fabric', label], ['PO colors', `${missing.map(colorLabel).join(', ')} (${pcsOfColors(missing).toLocaleString()} pcs)`]],
      todo: holders.length ? 'Add it to a sheet with the button, or on step 4.' : 'Make a sheet for it on step 4.', go: 4, colors: missing, sheets: holders });
    for (const { c, names } of twice) lines.push({ text: `${label}: PO color ${colorLabel(c)} is in ${names.length} sheets (${names.join(', ')}), so it would be cut ${names.length} times.`,
      head: `${label}: PO color ${colorLabel(c)} is in ${names.length} sheets`, why: `It would be cut ${names.length} times.`,
      facts: [['Fabric', label], ['PO color', `${colorLabel(c)} (${pcsOfColors([c]).toLocaleString()} pcs)`], ['In sheets', names.join(', ')]],
      todo: 'Take it out of all but one sheet on step 4.', go: 4, colors: [c] });
  }
  return [...lines, ...uncoded(list), ...unusedBom(list)];
}
