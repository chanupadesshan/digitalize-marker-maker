// Small helpers the other parts share: making elements, size names, approvals, PO order.
import { sortSizes } from '../pocheck';
import { S } from './state';

export const STANDARD_SIZES = [44, 46, 48, 50, 52, 54, 56, 58, 60, 62, 64];
// What the approver saw; if it changes, the approval no longer applies.
export const bomSig = () => JSON.stringify(S.boms.map((b) => [b.id, b.colors, b.sections]));
export const patSig = () => JSON.stringify([S.pats.map((t) => [t.id, t.headers, t.rows]), S.patMerge, S.cordMerge]);
export const isBomApproved = () => Boolean(S.bomApproval) && S.bomApproval.sig === bomSig();
export const isPatApproved = () => Boolean(S.patApproval) && S.patApproval.sig === patSig();
// What the approver saw. If this changes, the approval no longer applies.
export const signature = () => JSON.stringify([...S.pos].sort((a, b) => (a.contract || '').localeCompare(b.contract || '')).map(
  ({ contract, color, sizes }) => [contract, color, Object.entries(sizes).sort((a, b) => Number(a[0]) - Number(b[0]))]));
export const isApproved = () => Boolean(S.approval) && S.approval.sig === signature();
// Rows with no contract number yet (just added) go last.
export const byContract = (a, b) => (a.contract || '￿').localeCompare(b.contract || '￿');
// POs read from one picture share it: it is shown once, named by all their contracts.
export const onePerPicture = (list) => list.filter((p, i) => !p.picture || list.findIndex((q) => q.picture === p.picture) === i);
export const contractsOn = (po, list) => (po.picture ? list.filter((q) => q.picture === po.picture).map((q) => q.contract || '?').join(', ') : po.contract);
export const $ = (id: string): any => document.getElementById(id);

export function el(tag: string, props: Record<string, any> = {}, ...children: any[]): any {
  // aria-* and role must be set as attributes; everything else is a property.
  const attrs = Object.entries(props).filter(([k]) => k.startsWith('aria-') || k === 'role');
  const node = Object.assign(document.createElement(tag), Object.fromEntries(Object.entries(props).filter(([k]) => !k.startsWith('aria-') && k !== 'role')));
  for (const [k, v] of attrs) node.setAttribute(k, v);
  node.append(...children);
  return node;
}

// A size by its full name as the POs print it (C48, D88, XL); the bare number when no PO has it.
export const sizeName = (s) => S.pos.find((p) => p.sizeNames?.[s])?.sizeNames[s] || String(s);
export const inOrder = (sizes) => sortSizes(sizes, sizeName);
export const rowTotal = (po) => (Object.values(po.sizes) as any[]).reduce((sum, q) => sum + (Number(q) || 0), 0);
