// Keeping the job between pages and refreshes.
import { isSwitching, jobChanged } from '../jobstore';
import { openDb } from '../common';
import { fabricColors, markerLayout, sheetSizes } from './fabrics';
import { inSheet, markerCalc, plan } from './marker-plan';
import { coverage, sheetList, sheetSetting } from './sheet-list';
import { S } from './state';

// ---- keeping the table between pages and refreshes ------------------------
// The open job's table and approvals live in this browser tab (sessionStorage); its screenshots, which are too big
// for that, live in IndexedDB. Every change is also saved on the server (jobstore.ts), so the job is in the table on Create job.
export const STATE_KEY = 'poState';

async function idb(mode: IDBTransactionMode, work: (store: IDBObjectStore) => any): Promise<any> {
  const db: any = await openDb();
  return new Promise<any>((resolve, reject) => {
    const tx = db.transaction('screens', mode);
    const request = work(tx.objectStore('screens'));
    tx.oncomplete = () => { db.close(); resolve(request && request.result); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}
export const saveImage = (id, blob) => idb('readwrite', (s) => s.put(blob, id)).catch(() => {});
export const dropImages = (ids) => idb('readwrite', (s) => { ids.forEach((id) => s.delete(id)); }).catch(() => {});

export function saveState() {
  if (!S.restored || isSwitching()) return;
  sessionStorage.setItem(STATE_KEY, JSON.stringify({
    nextId: S.nextId, approval: S.approval, bomApproval: S.bomApproval, patApproval: S.patApproval, patMerge: S.patMerge, cordMerge: S.cordMerge, sheetValues: S.sheetValues,
    pats: S.pats.map(({ id, name, headers, rows, check, image }) => ({ id, name, headers, rows, check, hasImage: Boolean(image) })),
    boms: S.boms.map(({ id, name, colors, sections, image }) => ({ id, name, colors, sections, hasImage: Boolean(image) })),
    pos: S.pos.map(({ id, contract, color, techpack, model, quality, statedTotal, sizes, sizeNames, warnings, name, image, picture, checked, second, auto }) =>
      ({ id, contract, color, techpack, model, quality, statedTotal, sizes, sizeNames, warnings, name, picture, checked, second, auto, hasImage: Boolean(image) })),
  }));
  jobChanged();
}

// What the Dashboard shows about the marker sheets: one entry per fabric-color of each sheet, worked out with the
// same calculations as the sheets (see knowledge/saved-jobs.md). null until the sheets exist, or if it fails: a
// number for the Dashboard must never stop a job from being saved.
export function markerSummary() {
  try {
    const n = (x) => { const f = parseFloat(String(x ?? '').replace(',', '.')); return Number.isFinite(f) ? f : 0; };
    const r2 = (x) => Math.round(x * 100) / 100;
    const list = sheetList();
    const fabrics = [];
    for (const sheet of list) inSheet(sheet, () => {
      const calc = markerCalc(), sizes = sheetSizes(), rows = markerLayout().rows;
      const typed = (r, c) => plan()[`mk|${r}|${c}`] || '';
      for (const fc of fabricColors()) {
        const f = { sheet: String(sheet.name), fabric: String(fc.name), bom: fc.qty || 0, order: 0, left: 0, over: 0,
          markers: 0, plies: 0, cut: 0, used: 0, usedCut: 0, eff: 0, effCut: 0 };
        for (const r of rows) {
          const plies = n(typed(r, `pl:${fc.d}`)), cut = plies * n(calc[`mk|${r}|pcs`]);
          if (!cut) continue;
          f.markers++; f.plies += plies; f.cut += cut;
          if (n(typed(r, 'length')) > 0) { f.used += n(calc[`mk|${r}|uf:${fc.d}`]); f.usedCut += cut; }
          const eff = n(typed(r, 'eff'));
          if (eff > 0 && eff <= 100) { f.eff += eff * cut; f.effCut += cut; }
        }
        for (const s of sizes) {
          const left = n(calc[`mk|bal:${fc.d}|s${s}`]);
          f.order += Number(fc.order[s]) || 0;
          if (left > 0) f.left += left; else f.over -= left;
        }
        f.used = r2(f.used); f.eff = f.effCut ? r2(f.eff / f.effCut) : 0;
        fabrics.push(f);
      }
    });
    return { fabrics, issues: coverage(list).map((line) => line.text.slice(0, 400)).slice(0, 20) };
  } catch { return null; }
}

export async function restore() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STATE_KEY) || 'null');
    if (saved) {
      S.nextId = saved.nextId || S.nextId;
      S.approval = saved.approval || null;
      S.bomApproval = saved.bomApproval || null;
      S.patApproval = saved.patApproval || null;
      S.pos = await Promise.all(saved.pos.map(async (p) => {
        let image = '';
        if (p.hasImage) {
          try {
            const blob = await idb('readonly', (s) => s.get(p.id));
            if (blob) image = URL.createObjectURL(blob);
          } catch { /* the screenshot is gone; the numbers are still there */ }
        }
        return { ...p, image };
      }));
    }
    if (saved && Array.isArray(saved.boms)) {
      S.boms = await Promise.all(saved.boms.map(async (b) => {
        let image = '';
        try {
          const blob = b.hasImage && await idb('readonly', (s) => s.get(`bom:${b.id}`));
          if (blob) image = URL.createObjectURL(blob);
        } catch { /* the original is gone; the extracted table is still there */ }
        return { ...b, image };
      }));
    }
    if (saved && Array.isArray(saved.pats)) {
      S.patMerge = ['yes', 'no', 'con'].includes(saved.patMerge) ? saved.patMerge : '';
      S.cordMerge = saved.cordMerge === 'yes' || saved.cordMerge === 'no' ? saved.cordMerge : '';
      S.sheetValues = saved.sheetValues && typeof saved.sheetValues === 'object' ? saved.sheetValues : {};
      S.pats = await Promise.all(saved.pats.map(async (t) => {
        let image = '';
        try {
          const blob = t.hasImage && await idb('readonly', (s) => s.get(`pat:${t.id}`));
          if (blob) image = URL.createObjectURL(blob);
        } catch { /* the original is gone; the extracted table is still there */ }
        return { ...t, image };
      }));
      S.sheetValues.shared = sheetSetting();   // needs the POs, BOMs and pattern details above
    }
    const keep = new Set([...S.pos.map((p) => p.id), ...S.boms.map((b) => `bom:${b.id}`), ...S.pats.map((t) => `pat:${t.id}`)]);
    const stale = (await idb('readonly', (s) => s.getAllKeys())).filter((key) => !keep.has(key));
    if (stale.length) await dropImages(stale);
  } catch { /* nothing usable was saved: start with an empty table */ }
  S.restored = true;
}
