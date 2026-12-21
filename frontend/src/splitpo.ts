// A picture with several POs or BOMs in it (copied together from Excel) is cut into one picture for each. POs are
// text on white paper, so they are cut at the white space between them. BOMs are bordered tables, so each table is
// one part. Sizes are measured in text heights, so it works at any zoom. When in doubt the picture is left whole.

type Box = { x0: number; y0: number; x1: number; y1: number };   // x1, y1: one past the last pixel

const DARK = 170;   // text and lines are darker than this; Excel's gridlines and the white paper are not

// The usual height of a letter: the middle height of the separate dark shapes that look like letters.
function letterHeight(ink: Uint8Array, w: number, h: number) {
  const seen = new Uint8Array(ink.length), heights: number[] = [], stack: number[] = [];
  for (let start = 0; start < ink.length; start++) {
    if (!ink[start] || seen[start]) continue;
    let left = w, right = 0, top = h, bottom = 0;
    seen[start] = 1; stack.push(start);
    while (stack.length) {
      const at = stack.pop()!, x = at % w, y = (at - x) / w;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
      for (let ny = Math.max(0, y - 1); ny <= Math.min(h - 1, y + 1); ny++) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(w - 1, x + 1); nx++) {
          const next = ny * w + nx;
          if (ink[next] && !seen[next]) { seen[next] = 1; stack.push(next); }
        }
      }
    }
    const tall = bottom - top + 1;
    if (tall >= 6 && tall <= 80 && right - left + 1 <= tall * 3) heights.push(tall);
  }
  heights.sort((a, b) => a - b);
  return heights.length < 40 ? 0 : heights[heights.length >> 1];   // too little text: not a picture of POs
}

// The parts of a box along one direction that are separated by at least `gap` empty lines, and the box's dark pixels.
function parts(ink: Uint8Array, w: number, box: Box, down: boolean, gap: number): Box[] {
  const from = down ? box.y0 : box.x0, to = down ? box.y1 : box.x1;
  const found: [number, number][] = [];
  for (let i = from; i < to; i++) {
    let used = false;
    for (let j = down ? box.x0 : box.y0; j < (down ? box.x1 : box.y1) && !used; j++) used = ink[down ? i * w + j : j * w + i] === 1;
    if (!used) continue;
    const last = found[found.length - 1];
    if (last && i - last[1] < gap) last[1] = i + 1;
    else found.push([i, i + 1]);
  }
  return found.map(([a, b]) => (down ? { ...box, y0: a, y1: b } : { ...box, x0: a, x1: b }));
}

// Cuts between rows, then between columns, until no wide empty band is left.
function blocks(ink: Uint8Array, w: number, box: Box, letter: number): Box[] {
  const rows = parts(ink, w, box, true, letter * 3);
  if (rows.length > 1) return rows.flatMap((r) => blocks(ink, w, r, letter));
  if (!rows.length) return [];
  const cols = parts(ink, w, rows[0], false, Math.round(letter * 1.6));
  if (cols.length > 1) return cols.flatMap((c) => blocks(ink, w, c, letter));
  return cols;
}

function inkIn(ink: Uint8Array, w: number, b: Box) {
  let n = 0;
  for (let y = b.y0; y < b.y1; y++) for (let x = b.x0; x < b.x1; x++) n += ink[y * w + x];
  return n;
}

// The picture on a canvas, its dark pixels and the height of its letters; null when it cannot be cut.
async function look(file: File) {
  const bitmap = await createImageBitmap(file);
  const w = bitmap.width, h = bitmap.height;
  if (w * h > 24_000_000) return null;
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(bitmap, 0, 0);
  const { data } = g.getImageData(0, 0, w, h);
  const ink = new Uint8Array(w * h);
  for (let i = 0; i < ink.length; i++) ink[i] = data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114 < DARK ? 1 : 0;
  const letter = letterHeight(ink, w, h);
  return letter ? { canvas, w, h, ink, letter } : null;
}

// Each box as a picture of its own, with a white edge around it.
function cutOut(canvas: HTMLCanvasElement, boxes: Box[], around: number, edge: number, name: string): Promise<File[]> {
  return Promise.all(boxes.map((b, i) => new Promise<File>((resolve, reject) => {
    const x = Math.max(0, b.x0 - around), y = Math.max(0, b.y0 - around);
    const width = Math.min(canvas.width, b.x1 + around) - x, height = Math.min(canvas.height, b.y1 + around) - y;
    const part = document.createElement('canvas');
    part.width = width + edge * 2; part.height = height + edge * 2;
    const g = part.getContext('2d')!;
    g.fillStyle = '#fff'; g.fillRect(0, 0, part.width, part.height);
    g.drawImage(canvas, x, y, width, height, edge, edge, width, height);
    part.toBlob((blob) => (blob ? resolve(new File([blob], `${name} ${i + 1}.png`, { type: 'image/png' })) : reject(new Error('could not cut'))), 'image/png');
  })));
}

// The boxes of the large connected drawings: a table's borders join into one.
function frames(ink: Uint8Array, w: number, h: number, letter: number): Box[] {
  const seen = new Uint8Array(ink.length), found: Box[] = [], stack: number[] = [];
  for (let start = 0; start < ink.length; start++) {
    if (!ink[start] || seen[start]) continue;
    const box = { x0: w, y0: h, x1: 0, y1: 0 };
    seen[start] = 1; stack.push(start);
    while (stack.length) {
      const at = stack.pop()!, x = at % w, y = (at - x) / w;
      if (x < box.x0) box.x0 = x;
      if (x >= box.x1) box.x1 = x + 1;
      if (y < box.y0) box.y0 = y;
      if (y >= box.y1) box.y1 = y + 1;
      for (let ny = Math.max(0, y - 1); ny <= Math.min(h - 1, y + 1); ny++) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(w - 1, x + 1); nx++) {
          const next = ny * w + nx;
          if (ink[next] && !seen[next]) { seen[next] = 1; stack.push(next); }
        }
      }
    }
    if (box.x1 - box.x0 >= letter * 20 && box.y1 - box.y0 >= letter * 1.5) found.push(box);   // even a single row
  }
  // Boxes that overlap belong to one table. So do the pieces of one BOM: a section title ("Wovens", "Knits") stands in
  // a gap of the borders, so two pieces with the same sides and text between them are one table. Between two BOMs
  // there is only white.
  const oneTable = (a: Box, b: Box) => {
    if (a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1) return true;
    const [top, low] = a.y0 <= b.y0 ? [a, b] : [b, a];
    return Math.abs(a.x0 - b.x0) <= letter * 2 && Math.abs(a.x1 - b.x1) <= letter * 2 && low.y0 - top.y1 <= letter * 4
      && inkIn(ink, w, { x0: top.x0, y0: top.y1, x1: top.x1, y1: low.y0 }) > letter;
  };
  for (let i = 0; i < found.length; i++) {
    for (let j = i + 1; j < found.length; j++) {
      const a = found[i], b = found[j];
      if (oneTable(a, b)) {
        found[i] = { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
        found.splice(j, 1);
        j = i;   // the grown box is compared with all the others again
      }
    }
  }
  return found.filter((b) => b.y1 - b.y0 >= letter * 5);
}

export async function splitTables(file: File): Promise<File[]> {
  try {
    const seen = await look(file);
    if (!seen) return [file];
    const { canvas, w, h, ink, letter } = seen;
    const found = frames(ink, w, h, letter);
    if (found.length < 2) return [file];
    // Everything written must be inside a table: a title or a part without borders would be lost by cutting.
    let all = 0, inside = 0;
    for (let i = 0; i < ink.length; i++) all += ink[i];
    for (const b of found) inside += inkIn(ink, w, b);
    if (inside < all * 0.95) return [file];
    // Reading order: top to bottom, and left to right for tables that start at about the same height.
    found.sort((a, b) => (Math.abs(a.y0 - b.y0) > letter * 3 ? a.y0 - b.y0 : a.x0 - b.x0));
    return await cutOut(canvas, found, 0, letter, 'BOM picture');
  } catch {
    return [file];
  }
}

export async function splitPicture(file: File): Promise<File[]> {
  try {
    const seen = await look(file);
    if (!seen) return [file];
    const { canvas, w, h, ink, letter } = seen;

    const all = blocks(ink, w, { x0: 0, y0: 0, x1: w, y1: h }, letter).map((box) => ({ box, ink: inkIn(ink, w, box) }));
    const usual = all.map((b) => b.ink).sort((a, b) => a - b)[all.length >> 1] || 0;
    const found = all.filter((b) => b.ink > usual * 0.1).map((b) => b.box);   // specks and stray marks are left out
    // Every part must look like a whole PO, and they must be about as wide as each other.
    const widths = found.map((b) => b.x1 - b.x0);
    if (found.length < 2 || found.some((b) => b.x1 - b.x0 < letter * 8 || b.y1 - b.y0 < letter * 10)
      || Math.max(...widths) > Math.min(...widths) * 1.8) return [file];

    return await cutOut(canvas, found, letter, 0, 'PO picture');
  } catch {
    return [file];
  }
}
