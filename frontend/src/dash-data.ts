// What the Dashboard knows about one job, and how a job is judged. Used by the charts (stats.ts) and by the
// Insights tab (insights.ts).

// One fabric-color of one marker sheet (see markerSummary in job/saved.ts).
export interface Fabric {
  sheet: string; fabric: string; bom: number; order: number; left: number; over: number;
  markers: number; plies: number; cut: number; used: number; usedCut: number; eff: number; effCut: number;
}
export interface Row {
  pieces: number; pos: number; done: boolean; stage: string; mode: string; model: string; contracts: string;
  metrics: { fabrics?: Fabric[]; issues?: string[] } | null;
  created_at: string; made_by: string; factory: string; country: string;
}

// The steps of a job, in order, each with its color.
export const STAGES: [string, string][] = [['Checking POs', '#6a4ce2'], ['BOM', '#f2a600'], ['Pattern details', '#257de0'], ['Marker sheets', '#f47230'], ['Done', '#00b894']];
export const personOf = (r: Row) => r.made_by || 'Deleted user';
export const num = (n: number) => n.toLocaleString();
export const many = (n: number, one: string, more = `${one}s`) => `${num(n)} ${n === 1 ? one : more}`;
export const percent = (part: number, all: number) => (all ? Math.round((part / all) * 100) : 0);
export function el(tag: string, cls = '', text = ''): any {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
}

export const fabricsOf = (r: Row) => (Array.isArray(r.metrics?.fabrics) ? r.metrics.fabrics : []);
export const jobName = (r: Row) => {
  const list = (r.contracts || '').split(', ').filter(Boolean);
  if (!list.length) return 'Job with no PO number';
  return list.length > 2 ? `PO ${list[0]} and ${list.length - 1} more` : `PO ${list.join(', ')}`;
};
export const meters = (x: number) => x.toLocaleString(undefined, { maximumFractionDigits: x < 100 ? 1 : 0 });
// Used fabric per piece, only when every marker of the fabric has its length: otherwise it would be too low.
export const perPiece = (f: Fabric) => (f.cut > 0 && f.usedCut === f.cut ? f.used / f.cut : 0);

export type Line = ['red' | 'amber' | 'gray', string, string];
export function linesOf(r: Row): Line[] {
  const lines: Line[] = [];
  for (const text of r.metrics?.issues || []) lines.push(['red', 'Not cut', text]);
  const noLength: string[] = [], noEff: string[] = [];
  for (const f of fabricsOf(r)) {
    if (!f.markers) { if (f.order) lines.push(['red', 'No marker', `${f.fabric} (${f.sheet}) has no marker plan yet: ${many(f.order, 'piece')}.`]); continue; }
    if (f.left > 0) lines.push(['red', 'Short', `${f.fabric} (${f.sheet}): ${many(f.left, 'piece')} of ${num(f.order)} have no marker yet.`]);
    if (f.over > 0) lines.push(['amber', 'Over cut', `${f.fabric} (${f.sheet}): the markers cut ${many(f.over, 'piece')} more than the order.`]);
    const each = perPiece(f);
    if (each && f.bom > 0 && each > f.bom + 0.005) lines.push(['amber', 'Over BOM', `${f.fabric} (${f.sheet}) uses ${each.toFixed(2)} m per piece and the BOM allows ${f.bom} m. About ${meters((each - f.bom) * f.order)} m more fabric is needed.`]);
    if (f.usedCut < f.cut) noLength.push(f.fabric);
    if (f.effCut < f.cut) noEff.push(f.fabric);
  }
  const names = (x: string[]) => [...new Set(x)].slice(0, 4).join(', ') + (new Set(x).size > 4 ? '…' : '');
  if (noLength.length) lines.push(['gray', 'To type', `MARKER LENGTH is missing for ${names(noLength)}.`]);
  if (noEff.length) lines.push(['gray', 'To type', `MARKER EFF is missing for ${names(noEff)}.`]);
  return lines;
}
export function statusOf(lines: Line[]) {
  const red = lines.filter((l) => l[0] === 'red').length, amber = lines.filter((l) => l[0] === 'amber').length;
  if (red) return { tone: 'red' as const, rank: 0, text: many(red + amber, 'problem') };
  if (amber) return { tone: 'amber' as const, rank: 1, text: `${num(amber)} to check` };
  return { tone: 'green' as const, rank: 2, text: 'Ready to cut' };
}
