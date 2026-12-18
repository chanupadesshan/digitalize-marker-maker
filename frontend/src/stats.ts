// The Dashboard: numbers and charts over the saved jobs, with one row of filters that applies to all of them.
// The server sends one small row per job this user may count (/api/jobs/stats); the adding up is done here.
import { flush } from './jobstore';

// One fabric-color of one marker sheet (see markerSummary in main.ts).
interface Fabric {
  sheet: string; fabric: string; bom: number; order: number; left: number; over: number;
  markers: number; plies: number; cut: number; used: number; usedCut: number; eff: number; effCut: number;
}
interface Row {
  pieces: number; pos: number; done: boolean; stage: string; mode: string; model: string; contracts: string;
  metrics: { fabrics?: Fabric[]; issues?: string[] } | null;
  created_at: string; made_by: string; factory: string; country: string;
}
const $ = (id: string): any => document.getElementById(id);
let rows: Row[] = [];
let role = '';

// Colors that stay apart from each other, also for color-blind readers, in this order.
const COLORS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
const GRAY = '#8b92a8';
const STAGES: [string, string][] = [['Checking POs', '#6a4ce2'], ['BOM', '#f2a600'], ['Pattern details', '#257de0'], ['Marker sheets', '#f47230'], ['Done', '#00b894']];
const DONE = '#00b894', OPEN = '#f47230';
// A factory, country or person keeps its color whatever the filters leave in: colors go by the full list.
function colorBy(key: (r: Row) => string) {
  const names = [...new Set(rows.map(key))].sort((a, b) => a.localeCompare(b));
  return (name: string) => COLORS[names.indexOf(name)] || GRAY;
}
const factoryOf = (r: Row) => r.factory || 'No factory set';
const countryOf = (r: Row) => r.country || 'No country set';
const personOf = (r: Row) => r.made_by || 'Deleted user';

const num = (n: number) => n.toLocaleString();
const many = (n: number, one: string, more = `${one}s`) => `${num(n)} ${n === 1 ? one : more}`;
const percent = (part: number, all: number) => (all ? Math.round((part / all) * 100) : 0);
const sum = (list: Row[], key: 'pieces' | 'pos') => list.reduce((n, r) => n + r[key], 0);
function el(tag: string, cls = '', text = ''): any {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
}
function svg(tag: string, attrs: Record<string, any>): any {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}
const empty = () => el('p', 'dx-empty', 'No jobs match these filters.');
function groups(list: Row[], key: (r: Row) => string) {
  const out = new Map<string, Row[]>();
  for (const r of list) { if (!out.has(key(r))) out.set(key(r), []); out.get(key(r)).push(r); }
  return [...out];
}

// ---- the tooltip, shared by every mark ----
let tip: HTMLElement;
function hover(node: Element, value: string, label: string) {
  node.setAttribute('tabindex', '0');
  node.setAttribute('role', 'img');
  node.setAttribute('aria-label', `${label}: ${value}`);
  const show = () => {
    tip.replaceChildren(el('b', '', value), el('span', '', label));
    tip.hidden = false;
    const at = node.getBoundingClientRect();
    tip.style.left = `${Math.max(8, Math.min(at.left + at.width / 2 - tip.offsetWidth / 2, innerWidth - tip.offsetWidth - 8))}px`;
    tip.style.top = `${Math.max(8, at.top - tip.offsetHeight - 6)}px`;
  };
  const hide = () => { tip.hidden = true; };
  node.addEventListener('pointerenter', show);
  node.addEventListener('focus', show);
  node.addEventListener('pointerleave', hide);
  node.addEventListener('blur', hide);
}

function table(head: string[], body: (string | number)[][]) {
  const t = el('table', 'dtable');
  const h = t.createTHead().insertRow();
  head.forEach((x) => h.append(el('th', '', x)));
  const b = t.createTBody();
  for (const cells of body) {
    const tr = b.insertRow();
    for (const c of cells) tr.insertCell().textContent = typeof c === 'number' ? num(c) : c;
  }
  const d = el('details', 'dx-astable');
  d.append(el('summary', '', 'Show as table'), t);
  return d;
}

// ---- the number cards ----
const ICONS: Record<string, string> = {
  jobs: '<path d="M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/><rect x="2" y="6" width="20" height="14" rx="2"/>',
  pos: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
  pieces: '<path d="M20.4 6.5 16 3a4 4 0 0 1-8 0L3.600 6.5 5.5 11 7 10v11h10V10l1.5 1z"/>',
  done: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  open: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  factory: '<path d="M3 21V9l6 4V9l6 4V4h6v17z"/><path d="M8 17h.01M13 17h.01M17 17h.01"/>',
  eff: '<path d="m19 5-14 14"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>',
  fabric: '<rect x="2" y="7" width="20" height="10" rx="2"/><path d="M6 7v4M10 7v6M14 7v4M18 7v6"/>',
  left: '<path d="m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3Z"/><path d="M12 9v4M12 17h.01"/>',
  markers: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M10 9v6"/>',
};
function tiles(list: Row[]) {
  const done = list.filter((r) => r.done).length, pieces = sum(list, 'pieces'), pos = sum(list, 'pos');
  const single = list.filter((r) => r.mode === 'single').length;
  const open = list.filter((r) => !r.done);
  const busiest = groups(open, (r) => r.stage).sort((a, b) => b[1].length - a[1].length)[0];
  const factories = new Set(list.map((r) => r.factory).filter(Boolean)).size;
  const countries = new Set(list.map((r) => r.country).filter(Boolean)).size;
  const people = new Set(list.map(personOf)).size;
  const cards: [string, string, string, string, string][] = [
    ['jobs', COLORS[0], 'Jobs', num(list.length), list.length ? `${num(single)} single PO · ${num(list.length - single)} multiple POs` : ' '],
    ['pos', COLORS[6], 'Purchase orders', num(pos), list.length ? `about ${num(Math.round(pos / list.length))} per job` : ' '],
    ['pieces', COLORS[4], 'Pieces planned', num(pieces), list.length ? `about ${num(Math.round(pieces / list.length))} per job` : ' '],
    ['done', DONE, 'Done', num(done), list.length ? `${percent(done, list.length)}% of the jobs` : ' '],
    ['open', OPEN, 'In progress', num(open.length), busiest ? `most are at: ${busiest[0]}` : ' '],
    role === 'Marker creator'
      ? ['factory', COLORS[3], 'Finished pieces', num(sum(list.filter((r) => r.done), 'pieces')), list.length ? `${percent(sum(list.filter((r) => r.done), 'pieces'), pieces)}% of your pieces` : ' ']
      : ['factory', COLORS[3], 'Active factories', num(factories), list.length ? `${many(countries, 'country', 'countries')} · ${many(people, 'person', 'people')}` : ' '],
  ];
  $('dxTiles').replaceChildren(...cards.map(tile));
}
function tile([icon, color, label, value, sub]: [string, string, string, string, string]) {
  const card = el('div', 'dcard dx-tile');
  card.style.setProperty('--c', color);
  const chip = el('i', 'dx-chip');
  chip.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[icon]}</svg>`;
  card.append(chip, el('span', 'dx-label', label), el('b', '', value), el('small', '', sub));
  return card;
}

// ---- donut: parts of one whole, with a legend that carries the numbers ----
function donut(host: HTMLElement, parts: { label: string; value: number; color: string }[], unit: string) {
  const all = parts.reduce((n, p) => n + p.value, 0);
  if (!all) return host.replaceChildren(empty());
  const R = 70, C = 2 * Math.PI * R;
  const chart = svg('svg', { viewBox: '0 0 180 180', class: 'dx-donut' });
  const shown = parts.filter((p) => p.value);
  const gap = shown.length > 1 ? 2.5 : 0;
  let at = 0;
  for (const p of shown) {
    const len = (p.value / all) * C;
    const seg = svg('circle', { cx: 90, cy: 90, r: R, fill: 'none', stroke: p.color, 'stroke-width': 26, class: 'dx-seg',
      'stroke-dasharray': `${Math.max(1, len - gap)} ${C}`, 'stroke-dashoffset': -at, transform: 'rotate(-90 90 90)' });
    hover(seg, `${many(p.value, unit)} · ${percent(p.value, all)}%`, p.label);
    chart.append(seg);
    at += len;
  }
  const big = svg('text', { x: 90, y: 92, class: 'dx-donutnum' }); big.textContent = num(all);
  const small = svg('text', { x: 90, y: 114, class: 'dx-donutunit' }); small.textContent = all === 1 ? unit : `${unit}s`;
  chart.append(big, small);
  const legend = el('ul', 'dx-legend');
  for (const p of parts) {
    const li = el('li');
    const dot = el('i'); dot.style.background = p.color;
    li.append(dot, el('span', '', p.label), el('b', '', num(p.value)), el('small', '', `${percent(p.value, all)}%`));
    legend.append(li);
  }
  const wrap = el('div', 'dx-donutwrap');
  wrap.append(chart, legend);
  host.replaceChildren(wrap);
}

// ---- horizontal bars, one color per name ----
function bars(host: HTMLElement, items: { label: string; value: number; color: string; tip: string }[], head: [string, string], show: (n: number) => string = num, full = 0) {
  if (!items.length) return host.replaceChildren(empty());
  const max = full || Math.max(1, ...items.map((b) => b.value));
  const list = el('div', 'dx-bars');
  for (const b of items) {
    const row = el('div', 'dx-bar');
    const top = el('div', 'dx-barhead');
    top.append(el('span', '', b.label), el('b', '', show(b.value)));
    const track = el('div', 'dx-track');
    const bar = el('i');
    bar.style.width = `${(b.value / max) * 100}%`;
    bar.style.background = b.color;
    track.append(bar);
    row.append(top, track);
    hover(row, b.tip, b.label);
    list.append(row);
  }
  host.replaceChildren(list, table(head, items.map((b) => [b.label, show(b.value)])));
}

// ---- stacked columns over time: done and in progress ----
function startOf(period: string): Date | null {
  const now = new Date();
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (period === 'year') return new Date(now.getFullYear(), 0, 1);
  const days = Number(period);
  if (!days) return null;
  day.setDate(day.getDate() - days + 1);
  return day;
}
function buckets(list: Row[]) {
  if (!list.length) return [];
  const now = new Date();
  const first = new Date(Math.min(...list.map((r) => new Date(r.created_at).getTime())));
  const from = startOf($('dfPeriod').value) || first;
  const span = (now.getTime() - from.getTime()) / 86400000;
  const size = span <= 31 ? 'day' : span <= 120 ? 'week' : 'month';
  const at = new Date(from.getFullYear(), from.getMonth(), size === 'month' ? 1 : from.getDate());
  if (size === 'week') at.setDate(at.getDate() - ((at.getDay() + 6) % 7));   // back to Monday
  const out = [];
  while (at <= now) {
    const next = new Date(at);
    if (size === 'month') next.setMonth(next.getMonth() + 1); else next.setDate(next.getDate() + (size === 'week' ? 7 : 1));
    const inside = list.filter((r) => { const d = new Date(r.created_at); return d >= at && d < next; });
    const short = at.toLocaleDateString([], size === 'month' ? { month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short' });
    const label = size === 'month' ? at.toLocaleDateString([], { month: 'long', year: 'numeric' }) : size === 'week' ? `Week of ${short}` : short;
    const done = inside.filter((r) => r.done).length;
    out.push({ label, short, done, open: inside.length - done });
    at.setTime(next.getTime());
  }
  return out;
}
function columns(host: HTMLElement, list: Row[]) {
  const data = buckets(list);
  if (!data.length) return host.replaceChildren(empty());
  const top = Math.max(...data.map((b) => b.done + b.open), 1);
  const rough = top / 4, unit = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(1, [1, 2, 5, 10].map((m) => m * unit).find((s) => s >= rough));
  const max = Math.ceil(top / step) * step;
  const legend = el('div', 'dx-key');
  for (const [name, color] of [['Done', DONE], ['In progress', OPEN]]) {
    const item = el('span', '', name);
    const dot = el('i'); dot.style.background = color;
    item.prepend(dot);
    legend.append(item);
  }
  const chart = el('div', 'dx-cols');
  const plot = el('div', 'dx-plot');
  for (let v = 0; v <= max; v += step) {
    const line = el('div', `dx-grid${v ? '' : ' base'}`);
    line.style.bottom = `${(v / max) * 100}%`;
    line.append(el('span', '', num(v)));
    plot.append(line);
  }
  const set = el('div', 'dx-set');
  const every = Math.ceil(data.length / 8);
  data.forEach((b, i) => {
    const slot = el('div', 'dx-slot');
    const stack = el('span', 'dx-stack');
    stack.style.height = `${((b.done + b.open) / max) * 100}%`;
    for (const [value, color] of [[b.open, OPEN], [b.done, DONE]] as [number, string][]) {
      if (!value) continue;
      const part = el('i');
      part.style.flexGrow = String(value);
      part.style.background = color;
      stack.append(part);
    }
    slot.append(stack);
    if (i % every === 0) slot.append(el('span', 'dx-when', b.short));
    hover(slot, `${many(b.done + b.open, 'job')} (${num(b.done)} done, ${num(b.open)} in progress)`, b.label);
    set.append(slot);
  });
  plot.append(set);
  chart.append(plot);
  host.replaceChildren(legend, chart, table(['Date', 'Done', 'In progress'], data.map((b) => [b.label, b.done, b.open])));
}

// ---- marker creators, best first ----
function ranking(host: HTMLElement, list: Row[]) {
  if (!list.length) return host.replaceChildren(empty());
  const color = colorBy(personOf);
  const people = groups(list, personOf).sort((a, b) => sum(b[1], 'pieces') - sum(a[1], 'pieces'));
  const out = el('ol', 'dx-rank');
  people.forEach(([name, jobs], i) => {
    const done = jobs.filter((r) => r.done).length;
    const li = el('li');
    const face = el('i', 'dx-face', name.slice(0, 2).toUpperCase());
    face.style.setProperty('--c', color(name));
    const who = el('div', 'dx-who');
    who.append(el('b', '', name), el('small', '', jobs[0].factory || 'No factory set'));
    const got = el('div', 'dx-got');
    got.append(el('b', '', many(jobs.reduce((n, r) => n + r.pieces, 0), 'piece')), el('small', '', `${many(jobs.length, 'job')} · ${percent(done, jobs.length)}% done`));
    li.append(el('span', 'dx-place', String(i + 1)), face, who, got);
    out.append(li);
  });
  host.replaceChildren(out);
}

function factoryTable(host: HTMLElement, list: Row[]) {
  if (!list.length) return host.replaceChildren(empty());
  const color = colorBy(factoryOf);
  const t = el('table', 'dtable dx-factories');
  const h = t.createTHead().insertRow();
  ['Factory', 'Country', 'Jobs', 'POs', 'Pieces', 'Done', 'In progress', 'Finished'].forEach((x) => h.append(el('th', '', x)));
  const body = t.createTBody();
  for (const [name, jobs] of groups(list, factoryOf).sort((a, b) => sum(b[1], 'pieces') - sum(a[1], 'pieces'))) {
    const tr = body.insertRow();
    const first = tr.insertCell();
    const dot = el('i', 'dx-dot'); dot.style.background = color(name);
    first.append(dot, document.createTextNode(name));
    const done = jobs.filter((r) => r.done).length;
    for (const v of [countryOf(jobs[0]), num(jobs.length), num(sum(jobs, 'pos')), num(sum(jobs, 'pieces')), num(done), num(jobs.length - done)]) tr.insertCell().textContent = v;
    const cell = tr.insertCell();
    const meter = el('span', 'dx-meter');
    const fillBar = el('i'); fillBar.style.width = `${percent(done, jobs.length)}%`;
    meter.append(fillBar);
    cell.append(meter, el('b', '', `${percent(done, jobs.length)}%`));
  }
  host.replaceChildren(t);
}

// ---- markers and fabric: the columns of the marker sheets, added up ----
const fabricsOf = (r: Row) => (Array.isArray(r.metrics?.fabrics) ? r.metrics.fabrics : []);
const jobName = (r: Row) => {
  const list = (r.contracts || '').split(', ').filter(Boolean);
  if (!list.length) return 'Job with no PO number';
  return list.length > 2 ? `PO ${list[0]} and ${list.length - 1} more` : `PO ${list.join(', ')}`;
};
const meters = (x: number) => x.toLocaleString(undefined, { maximumFractionDigits: x < 100 ? 1 : 0 });
// Used fabric per piece, only when every marker of the fabric has its length: otherwise it would be too low.
const perPiece = (f: Fabric) => (f.cut > 0 && f.usedCut === f.cut ? f.used / f.cut : 0);

function markerTiles(list: Row[]) {
  const all = list.flatMap(fabricsOf);
  const total = (key: keyof Fabric) => all.reduce((n, f) => n + (Number(f[key]) || 0), 0);
  const effCut = total('effCut'), cut = total('cut');
  const eff = effCut ? all.reduce((n, f) => n + f.eff * f.effCut, 0) / effCut : 0;
  const known = all.filter((f) => perPiece(f) && f.bom > 0);
  const used = known.reduce((n, f) => n + f.used, 0), allowed = known.reduce((n, f) => n + f.bom * f.cut, 0);
  const diff = allowed ? ((used - allowed) / allowed) * 100 : 0;
  const left = total('left');
  const short = all.filter((f) => f.left > 0).length;
  const cards: [string, string, string, string, string][] = [
    ['eff', COLORS[2], 'Marker efficiency', effCut ? `${eff.toFixed(1)}%` : '–',
      effCut ? `typed for ${percent(effCut, cut)}% of the planned pieces` : 'Type MARKER EFF in the sheets to see it'],
    ['fabric', COLORS[0], 'Fabric against the BOM', allowed ? `${Math.abs(diff).toFixed(1)}% ${diff > 0 ? 'more' : 'less'}` : '–',
      allowed ? `${meters(used)} m used · BOM allows ${meters(allowed)} m` : 'Type MARKER LENGTH in the sheets to see it'],
    ['left', short ? COLORS[7] : DONE, 'Not planned yet', num(left),
      !all.length ? 'No marker sheets yet' : short ? `pieces without a marker, in ${many(short, 'fabric')}` : 'every piece has a marker'],
    ['markers', COLORS[6], 'Markers made', num(total('markers')), all.length ? `${many(total('plies'), 'ply', 'plies')} to lay` : 'No marker sheets yet'],
  ];
  $('dxMarkTiles').replaceChildren(...cards.map(tile));
}

// What somebody has to look at in one job.
const TONES = { red: '#d64545', amber: '#f2a600', gray: GRAY, green: DONE };
type Line = ['red' | 'amber' | 'gray', string, string];
function linesOf(r: Row): Line[] {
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
function statusOf(lines: Line[]) {
  const red = lines.filter((l) => l[0] === 'red').length, amber = lines.filter((l) => l[0] === 'amber').length;
  if (red) return { tone: 'red' as const, rank: 0, text: many(red + amber, 'problem') };
  if (amber) return { tone: 'amber' as const, rank: 1, text: `${num(amber)} to check` };
  return { tone: 'green' as const, rank: 2, text: 'Ready to cut' };
}

// One bar per job: how much of it has a marker. A click on the bar shows what is wrong.
function readiness(host: HTMLElement, list: Row[]) {
  const jobs = list.filter((r) => fabricsOf(r).length || r.metrics?.issues?.length).map((r) => {
    const lines = linesOf(r), fabrics = fabricsOf(r);
    const order = fabrics.reduce((n, f) => n + f.order, 0), left = fabrics.reduce((n, f) => n + f.left, 0);
    return { r, lines, order, left, ...statusOf(lines) };
  }).sort((a, b) => a.rank - b.rank || b.r.pieces - a.r.pieces);
  if (!jobs.length) return host.replaceChildren(el('p', 'dx-empty', 'No marker sheets yet.'));
  const key = el('div', 'dx-key');
  for (const [name, color] of [['Has a marker', TONES.green], ['No marker yet', TONES.red]]) {
    const item = el('span', '', name);
    const dot = el('i'); dot.style.background = color;
    item.prepend(dot);
    key.append(item);
  }
  const out = el('div', 'dx-ready');
  for (const job of jobs) {
    const done = job.order ? Math.floor(((job.order - job.left) / job.order) * 100) : 0;
    const box = el('details', `dx-job ${job.tone}`);
    const top = el('summary');
    const who = el('span', 'dx-jobname');
    who.append(el('b', '', jobName(job.r)), el('small', '', [job.r.model && `Style ${job.r.model}`, personOf(job.r)].filter(Boolean).join(' · ')));
    const track = el('span', 'dx-jobtrack');
    for (const [share, color] of [[done, TONES.green], [100 - done, TONES.red]] as [number, string][]) {
      if (!share) continue;
      const part = el('i');
      part.style.flexGrow = String(share);
      part.style.background = color;
      track.append(part);
    }
    hover(track, `${done}% has a marker`, jobName(job.r));
    top.append(who, track, el('b', 'dx-jobpct', `${done}%`), el('em', `dx-chiptext ${job.tone}`, job.text));
    box.append(top);
    const why = el('div', 'dx-why');
    for (const [tone, tag, text] of job.lines) {
      const p = el('p');
      p.append(el('i', tone, tag), el('span', '', text));
      why.append(p);
    }
    if (!job.lines.length) why.append(el('p', '', 'Every fabric has its markers.'));
    box.append(why);
    out.append(box);
  }
  host.replaceChildren(key, out, el('p', 'dx-hint', 'Click a job to see why.'));
}
function readyDonut(host: HTMLElement, list: Row[]) {
  const ranks = list.filter((r) => fabricsOf(r).length || r.metrics?.issues?.length).map((r) => statusOf(linesOf(r)).rank);
  if (!ranks.length) return host.replaceChildren(el('p', 'dx-empty', 'No marker sheets yet.'));
  donut(host, ([['Ready to cut', TONES.green, 2], ['Check first', TONES.amber, 1], ['Has a problem', TONES.red, 0]] as [string, string, number][])
    .map(([label, color, rank]) => ({ label, color, value: ranks.filter((x) => x === rank).length })), 'job');
}

function waitingFor(host: HTMLElement, column: string, what: string) {
  const box = el('div', 'dx-wait');
  box.append(el('b', '', `No ${column} typed yet`), el('span', '', `Type ${column} in a marker sheet and ${what} appears here.`));
  host.replaceChildren(box);
}
function efficiencyChart(host: HTMLElement, list: Row[]) {
  const items = list.flatMap((r) => fabricsOf(r).filter((f) => f.effCut > 0).map((f) => ({
    label: `${f.fabric} · ${jobName(r)}`, value: f.eff, color: COLORS[2], tip: `${f.eff.toFixed(1)}% over ${many(f.effCut, 'piece')}` })))
    .sort((a, b) => a.value - b.value).slice(0, 10);
  if (!items.length) return waitingFor(host, 'MARKER EFF', 'the efficiency of each fabric');
  bars(host, items, ['Fabric', 'Marker efficiency'], (n) => `${n.toFixed(1)}%`, 100);
  host.prepend(el('p', 'dx-hint top', 'Lowest first: these are the markers worth remaking.'));
}
function bomChart(host: HTMLElement, list: Row[]) {
  const items = list.flatMap((r) => fabricsOf(r).filter((f) => perPiece(f) && f.bom > 0).map((f) => ({ r, f, each: perPiece(f) })))
    .sort((a, b) => b.each / b.f.bom - a.each / a.f.bom).slice(0, 8);
  if (!items.length) return waitingFor(host, 'MARKER LENGTH', 'the fabric used against the BOM');
  const max = Math.max(...items.map((x) => Math.max(x.each, x.f.bom)));
  const key = el('div', 'dx-key');
  for (const [name, color] of [['BOM allows', GRAY], ['Markers use, within the BOM', TONES.green], ['Markers use, over the BOM', TONES.red]]) {
    const item = el('span', '', name);
    const dot = el('i'); dot.style.background = color;
    item.prepend(dot);
    key.append(item);
  }
  const out = el('div', 'dx-bars');
  for (const { r, f, each } of items) {
    const row = el('div', 'dx-bar');
    const diff = ((each - f.bom) / f.bom) * 100;
    const head = el('div', 'dx-barhead');
    head.append(el('span', '', `${f.fabric} · ${jobName(r)}`), el('b', '', `${diff > 0 ? '+' : ''}${diff.toFixed(1)}%`));
    row.append(head);
    for (const [value, color] of [[f.bom, GRAY], [each, each > f.bom + 0.005 ? TONES.red : TONES.green]] as [number, string][]) {
      const line = el('div', 'dx-pair');
      const track = el('div', 'dx-track');
      const bar = el('i');
      bar.style.width = `${(value / max) * 100}%`;
      bar.style.background = color;
      track.append(bar);
      line.append(track, el('small', '', `${value.toFixed(2)} m`));
      row.append(line);
    }
    hover(row, `BOM ${f.bom} m · markers ${each.toFixed(2)} m per piece`, f.fabric);
    out.append(row);
  }
  host.replaceChildren(key, out);
}
function byStyle(host: HTMLElement, list: Row[], key: 'plies' | 'markers', one: string, more: string, color: string) {
  const items = groups(list.filter((r) => fabricsOf(r).length), (r) => (r.model ? `Style ${r.model}` : 'No style'))
    .map(([label, jobs]) => {
      const value = jobs.flatMap(fabricsOf).reduce((n, f) => n + f[key], 0);
      return { label, value, color, tip: `${many(value, one, more)} · ${many(jobs.length, 'job')}` };
    }).filter((x) => x.value).sort((a, b) => b.value - a.value).slice(0, 8);
  if (!items.length) return host.replaceChildren(el('p', 'dx-empty', 'No marker sheets yet.'));
  bars(host, items, ['Style', more[0].toUpperCase() + more.slice(1)]);
}

// ---- the filters ----
function fillSelect(select: HTMLSelectElement, all: string, values: string[]) {
  const chosen = select.value;
  const list = [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b));
  select.replaceChildren(new Option(all, ''), ...list.map((v) => new Option(v, v, false, v === chosen)));
}
function fillFilters() {
  fillSelect($('dfCountry'), 'All countries', rows.map((r) => r.country));
  const country = $('dfCountry').value;
  const inCountry = rows.filter((r) => !country || r.country === country);
  fillSelect($('dfFactory'), 'All factories', inCountry.map((r) => r.factory));
  const factory = $('dfFactory').value;
  fillSelect($('dfUser'), 'Everyone', inCountry.filter((r) => !factory || r.factory === factory).map((r) => r.made_by));
}

function draw() {
  const from = startOf($('dfPeriod').value);
  const country = $('dfCountry').value, factory = $('dfFactory').value, user = $('dfUser').value;
  const list = rows.filter((r) => (!from || new Date(r.created_at) >= from)
    && (!country || r.country === country) && (!factory || r.factory === factory) && (!user || r.made_by === user));
  tiles(list);
  markerTiles(list);
  readiness($('dxReady'), list);
  readyDonut($('dxReadyAll'), list);
  efficiencyChart($('dxEff'), list);
  bomChart($('dxBom'), list);
  byStyle($('dxPlies'), list, 'plies', 'ply', 'plies', COLORS[1]);
  byStyle($('dxMarkers'), list, 'markers', 'marker', 'markers', COLORS[6]);
  columns($('dxTime'), list);
  const stages = list.map((r) => (r.done ? 'Done' : r.stage));
  donut($('dxStage'), STAGES.map(([label, color]) => ({ label, color, value: stages.filter((s) => s === label).length })), 'job');
  const factoryColor = colorBy(factoryOf), countryColor = colorBy(countryOf);
  bars($('dxFactory'), groups(list, factoryOf).map(([label, jobs]) => ({ label, value: sum(jobs, 'pieces'), color: factoryColor(label), tip: `${many(sum(jobs, 'pieces'), 'piece')} · ${many(jobs.length, 'job')}` }))
    .sort((a, b) => b.value - a.value), ['Factory', 'Pieces']);
  donut($('dxCountry'), groups(list, countryOf).map(([label, jobs]) => ({ label, value: jobs.length, color: countryColor(label) })).sort((a, b) => b.value - a.value), 'job');
  donut($('dxMode'), [['Multiple POs', COLORS[0], 'multiple'], ['Single PO', COLORS[1], 'single']].map(([label, color, mode]) => ({ label, color, value: list.filter((r) => r.mode === mode).length })), 'job');
  ranking($('dxPeople'), list);
  const styles = groups(list.filter((r) => r.model), (r) => r.model).map(([label, jobs]) => ({ label: `Style ${label}`, value: sum(jobs, 'pieces'), color: COLORS[6], tip: `${many(sum(jobs, 'pieces'), 'piece')} · ${many(jobs.length, 'job')}` }))
    .sort((a, b) => b.value - a.value).slice(0, 8);
  bars($('dxStyles'), styles, ['Style', 'Pieces']);
  factoryTable($('dxTable'), list);
}

// ---- full screen: the Dashboard alone, over the whole screen ----
// It fills the window by itself (dx-max) and also asks the browser for real full screen, so it still works
// where the browser does not allow that.
const page = () => $('page-dashboard');
let real = false;   // the browser is in full screen because of this button
function paintFull() {
  const on = page().classList.contains('dx-max');
  const path = on ? 'M9 3v6H3M15 3v6h6M9 21v-6H3M15 21v-6h6' : 'M3 9V3h6M21 9V3h-6M3 15v6h6M21 15v6h-6';
  $('dashFull').innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg><span>${on ? 'Exit full screen' : 'Full screen'}</span>`;
  if (tip) tip.hidden = true;
}
function leaveFull() {
  page().classList.remove('dx-max');
  if (real && document.fullscreenElement) document.exitFullscreen().catch(() => {});
  real = false;
  paintFull();
}
paintFull();
$('dashFull').addEventListener('click', () => {
  if (page().classList.contains('dx-max')) return leaveFull();
  page().classList.add('dx-max');
  paintFull();
  if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().then(() => { real = true; }, () => {});
});
document.addEventListener('fullscreenchange', () => { if (real && !document.fullscreenElement) leaveFull(); });   // Esc
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && page().classList.contains('dx-max')) leaveFull(); });
window.addEventListener('hashchange', () => { if (page().classList.contains('dx-max')) leaveFull(); });

export async function loadStats(myRole: string) {
  role = myRole;
  if (!tip) {
    tip = el('div', 'dx-tip');
    tip.hidden = true;
    page().append(tip);
    window.addEventListener('scroll', () => { tip.hidden = true; }, true);
    window.addEventListener('hashchange', () => { tip.hidden = true; });
  }
  const own = role === 'Marker creator';   // is only sent their own jobs, so there is nobody to compare
  ['dfCountry', 'dfFactory', 'dfUser'].forEach((id) => { $(id).hidden = own; });
  document.querySelectorAll('#dashBody [data-all]').forEach((n: any) => { n.hidden = own; });
  $('dashSub').textContent = own ? 'How your marker making is going.' : 'How marker making is going, in every factory.';
  $('dashError').textContent = '';
  $('dashBody').classList.add('loading');
  try {
    if (role !== 'Dashboard viewer') await flush();   // the open job first, so the numbers include it
    const res = await fetch('/api/jobs/stats');
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `The dashboard could not be loaded (${res.status}).`);
    rows = data.jobs;
    fillFilters();
    draw();
  } catch (e: any) {
    $('dashError').textContent = e.message;
  }
  $('dashBody').classList.remove('loading');
}

$('dashFilters').addEventListener('change', () => { fillFilters(); draw(); });
