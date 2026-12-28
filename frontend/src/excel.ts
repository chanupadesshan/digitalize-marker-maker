// The parts of the Excel download that need nothing from the page's own data: reading a sheet's drawn tables,
// pasting the screenshots and saving the file. What goes into each file is chosen in job/excel-data.ts and main.ts.
// What a sheet shows, read from its drawn tables: text, merged cells, fills, text colors, bold
// (see sheets_xlsx.py, which writes it). The row numbers and column letters of the marker plan are left out,
// and so is the Order column (▲ ▼) of the shell fabrics table.
export function readSheetForExcel(root, title, subtitle) {
  const view = root.ownerDocument.defaultView;
  const hex = (css) => {
    const m = String(css).match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?/);
    if (!m) return '';
    const a = m[4] == null ? 1 : Number(m[4]);
    if (!a) return '';
    const mix = (x) => Math.round(Number(x) * a + 255 * (1 - a));   // a see-through color, as it looks on white
    return '#' + [m[1], m[2], m[3]].map((x) => mix(x).toString(16).padStart(2, '0')).join('');
  };
  const blocks = [];
  for (const node of root.querySelectorAll(':scope > h4.subhead, :scope > p.hint, :scope > .sblock > .sbhead > h4.subhead, :scope > .sblock > p.hint, table')) {
    if (node.matches('h4')) { blocks.push({ kind: 'heading', text: node.textContent.trim() }); continue; }
    if (node.matches('p')) { blocks.push({ kind: 'note', text: node.textContent.trim() }); continue; }
    const rows = [];
    for (const tr of node.rows) {
      if (tr.classList.contains('letters') || view.getComputedStyle(tr).display === 'none') continue;
      const row = [];
      [...tr.cells].forEach((td, i) => {
        if (td.classList.contains('rowhead') || td.classList.contains('corner')) return;
        if (node.classList.contains('shtable') && (i === 0 || td.classList.contains('tlcol'))) return;
        const input = td.querySelector('input');
        const value = input ? (input.value || (td.classList.contains('layer') || td.classList.contains('mname') ? input.placeholder : '')) : td.textContent;
        const st = view.getComputedStyle(td), ist = input && view.getComputedStyle(input);
        row.push({ v: value.trim(), cs: td.colSpan, rs: td.rowSpan,
          bg: hex(st.backgroundColor) || (ist ? hex(ist.backgroundColor) : ''), fg: hex((ist || st).color),
          b: Number(st.fontWeight) >= 600 ? 1 : 0, h: td.tagName === 'TH' ? 1 : 0,
          a: st.textAlign === 'left' ? 'l' : st.textAlign === 'right' ? 'r' : '' });
      });
      if (row.length) rows.push(row);
    }
    if (rows.length) blocks.push({ kind: 'table', rows });
  }
  return { title, subtitle, blocks };
}
// The PO, BOM and pattern details as sheets for the Excel file: only the original screenshots, pasted as
// they were uploaded, one under the other (see sheets_xlsx.py).
async function pictureOf(url, caption) {
  try {
    const bytes = new Uint8Array(await (await (await fetch(url)).blob()).arrayBuffer());
    let text = '';
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return { kind: 'image', caption, data: btoa(text) };
  } catch {
    return { kind: 'note', text: 'A screenshot is no longer in this browser tab.' };
  }
}
export async function inputSheets(poList = [], bomList = [], patList = []) {
  const sheets = [];
  const add = async (title, items, grid = false) => {
    const blocks = [];
    for (const item of items.filter((x) => x.image)) blocks.push(await pictureOf(item.image, ''));
    // The PO screenshots go in a grid of 2 or 3 columns (the server picks by their width); the others one under the other.
    if (blocks.length) sheets.push({ title, subtitle: '', blocks: grid ? [{ kind: 'gallery', images: blocks.filter((b) => b.kind === 'image') }] : blocks });
  };
  await add('PO', poList, true);
  await add('BOM', bomList);
  await add('Pattern details', patList);
  return sheets;
}

export const fileName = (x) => String(x).replace(/[\\/:*?"<>|]+/g, '-').trim().slice(0, 80) || 'sheet';
export async function saveXlsx(doc, sheets, name) {
  const res = await fetch('/api/sheets-xlsx', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sheets }) });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'The server could not make the Excel file.');
  const url = URL.createObjectURL(await res.blob());
  const a = doc.createElement('a');
  a.href = url; a.download = name; doc.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
