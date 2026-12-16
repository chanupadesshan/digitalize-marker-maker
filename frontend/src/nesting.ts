import { addSignOut } from './auth';
const $ = (id: string): any => document.getElementById(id);
const COLORS = ['#8c2f39', '#2f75b5', '#c55a11', '#7030a0', '#bf9000', '#c00000', '#00808a', '#5b5b5b', '#8a4b08', '#4472c4', '#548235', '#9e480e'];
const rows = JSON.parse(sessionStorage.getItem('poRows') || '[]');

function el(tag: string, props: Record<string, any> = {}, ...children: any[]): any {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

// ---- choosing what to nest ------------------------------------------------
function showSizes() {
  const row = rows[$('row').selectedIndex];
  const sizes = row ? Object.keys(row.sizes).map(Number).sort((a, b) => a - b) : [];
  $('sizes').replaceChildren(...sizes.map((s) =>
    el('label', { className: 'size' }, el('input', { type: 'checkbox', checked: true, value: s }), String(s))));
}

const bomReady = sessionStorage.getItem('bomReady');
if (rows.length && !bomReady) {
  $('row').replaceChildren(el('option', { textContent: 'Blocked' }));
  $('sizes').replaceChildren(el('div', { className: 'empty', innerHTML: 'Step 2 is blocked. On <a href="/">step 1</a>, upload the BOMs that have every PO color, then come back here.' }));
  $('go').disabled = true;
} else if (rows.length) {
  const approval = JSON.parse(sessionStorage.getItem('poApproval') || 'null');
  if (approval) {
    $('approvedBy').textContent = `PO table approved ${approval.at}`;
    $('approvedBy').hidden = false;
  }
  $('row').replaceChildren(...rows.map((r) => el('option', { textContent: `${r.contract || '?'}  -  color ${r.color || '?'}` })));
  $('row').onchange = showSizes;
  showSizes();
} else {
  $('row').replaceChildren(el('option', { textContent: 'No PO table yet' }));
  $('row').replaceChildren(el('option', { textContent: 'No approved PO table' }));
  $('sizes').replaceChildren(el('div', { className: 'empty', innerHTML: 'There is no approved PO table. Upload POs, check them and press <b>Approve table</b> on <a href="/">step 1</a>, then come back here.' }));
  $('go').disabled = true;
}

// ---- running and drawing --------------------------------------------------
$('go').onclick = async () => {
  const sizes = [...document.querySelectorAll('#sizes input:checked')].map((i) => Number(i.value));
  $('error').textContent = '';
  if (!sizes.length) { $('error').textContent = 'Choose at least one size.'; return; }
  $('go').disabled = true;
  $('go').textContent = 'Nesting...';
  try {
    const response = await fetch('/api/nest', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ width: Number($('width').value), spacing: Number($('spacing').value), sizes, rotate180: $('rotate').checked }) });
    const marker = await response.json();
    if (!response.ok) throw new Error(marker.error);
    draw(marker, sizes);
  } catch (error) {
    $('error').textContent = error.message;
  }
  $('go').disabled = false;
  $('go').textContent = 'Nest marker';
};

function draw(marker, sizes) {
  const color = (size) => COLORS[sizes.indexOf(size) % COLORS.length];
  const stat = (label, value) => el('div', { className: 'card stat' }, el('b', { textContent: value }), el('span', { textContent: label }));
  $('stats').replaceChildren(
    stat('Marker length', `${(marker.length / 100).toFixed(2)} m`),
    stat('Fabric width', `${marker.width} cm`),
    stat('Efficiency', `${marker.efficiency}%`),
    stat('Pieces', marker.pieces.length));

  const NS = 'http://www.w3.org/2000/svg';
  // Drawn in cm and scaled to the page width, so the whole marker is always visible.
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${marker.length + 2} ${marker.width}`);
  svg.style.width = '100%';
  svg.style.minWidth = '700px';
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `Marker ${marker.length} cm long, ${marker.efficiency}% efficiency`);
  for (const piece of marker.pieces) {
    const poly = document.createElementNS(NS, 'polygon');
    poly.setAttribute('points', piece.points.map(([x, y]) => `${x},${y}`).join(' '));
    poly.setAttribute('fill', color(piece.size));
    poly.setAttribute('fill-opacity', '.35');
    poly.setAttribute('stroke', color(piece.size));
    poly.setAttribute('stroke-width', '1.2');
    poly.setAttribute('vector-effect', 'non-scaling-stroke');
    const title = document.createElementNS(NS, 'title');
    title.textContent = piece.name;
    poly.append(title);
    svg.append(poly);
  }
  $('marker').replaceChildren(
    el('div', { className: 'legend' }, ...sizes.map((s) => el('span', {}, el('i', { style: `background:${color(s)}` }), `Size ${s}`))),
    svg);
}


addSignOut(document.querySelector('header .bar'));
export {};
