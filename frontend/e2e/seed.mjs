// The test job: one PO, its BOM and pattern details, as the screenshot reader would give them. Made up.
// Saved through the app's own address, as the signed-in page does it.
export const seedJob = (page) => page.eval(async () => {
  const send = async (method, url, body, type = 'application/json') => {
    const res = await fetch(url, { method, headers: { 'Content-Type': type }, body: type === 'application/json' ? JSON.stringify(body) : body });
    if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${await res.text()}`);
    return res.json().catch(() => ({}));
  };
  for (const name of ['bomCheck', 'patCheck']) await send('PATCH', '/api/masters/check-settings', { name, value: 'off' });
  const po = { id: 1, contract: '355800', color: '8699', model: '1541', techpack: '', quality: '', statedTotal: null,
    sizes: { 48: 30, 50: 60, 52: 30 }, warnings: [], name: 'test PO', hasImage: true };
  const bom = { id: 2, name: 'test BOM', hasImage: true, colors: [{ code: '8699', name: 'Black' }], sections: [{ name: 'Wovens', rows: [
    { devNo: 'R1811', description: 'test fabric', composition: '', placement: 'Shell 1 Main fabric', qty: '0.55 m', cells: [{ code: '9900', name: 'Black' }] }] }] };
  const pat = { id: 3, name: 'test pattern', hasImage: true, headers: ['BULK STY', 'MDL NUMBER', 'VARIANT', 'FABRIC ARTICAL', 'FABRIC', 'FABRIC'],
    rows: [['1541', '1541-1811-FIFO-PRD-SL', '1541-PR', '1811(SHELL)', 'SHELL', '1'], ['', '', '', '1999', 'INTRLINING', 'F']] };
  const job = await send('POST', '/api/jobs', { mode: 'single', state: { nextId: 10, pos: [po], boms: [bom], pats: [pat], patMerge: '', cordMerge: '', sheetValues: {} },
    summary: { contracts: '355800', colors: '8699', model: '1541', pieces: 120, stage: 'Checking POs' } });
  for (const [key, shade] of [['po-1', 200], ['bom-2', 150], ['pat-3', 100]]) {
    const c = document.createElement('canvas'); c.width = 600; c.height = 200;
    const g = c.getContext('2d'); g.fillStyle = `rgb(${shade},${shade},255)`; g.fillRect(0, 0, 600, 200);
    await send('PUT', `/api/jobs/${job.id}/images/${key}`, await new Promise((resolve) => c.toBlob(resolve)), 'application/octet-stream');
  }
  return job.id;
});
