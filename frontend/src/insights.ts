// The Insights tab of the Dashboard: three questions, each answered in one sentence and then drawn the way the trade
// would draw it: jobs with a problem as hang tags, fabric on a measuring tape, the work as a sewing line.
// It gets the same filtered jobs as the charts (stats.ts). The looks are in insights.css.
import { STAGES, el, fabricsOf, jobName, linesOf, many, meters, num, percent, perPiece, personOf, statusOf, type Fabric, type Line, type Row } from './dash-data';

type Tone = 'red' | 'amber' | 'green' | 'gray' | 'brand';
const SHOWN = 8;     // hang tags
const TAPES = 4;     // fabrics on a tape
const RANK = { red: 0, amber: 1, gray: 2 };
const note = (text: string) => el('p', 'ins-note', text);
// A number the stylesheet draws with: how far a tape, a ring or a bar is filled.
function draws(node: any, name: string, value: string | number) { node.style.setProperty(name, String(value)); return node; }
function box(tag: string, cls: string, ...inside: (Node | string)[]) {
  const node = el(tag, cls);
  node.append(...inside);
  return node;
}

function panel(question: string, tone: Tone, badge: HTMLElement, answer: string, ...more: HTMLElement[]) {
  badge.setAttribute('aria-hidden', 'true');   // it only repeats the sentence beside it
  return box('section', `dcard dx-card ins tone-${tone}`, box('div', 'ins-head', badge, box('div', '', el('h3', 'ins-q', question), el('p', 'dx-answer', answer))), ...more);
}

const madeBy = (r: Row) => [r.model && `Style ${r.model}`, personOf(r)].filter(Boolean).join(' · ');

// All the reasons of one job, in a window of their own, grouped so that the kind is not repeated on every line.
function openReasons(host: HTMLElement, r: Row, verdict: { tone: string; text: string }, lines: Line[]) {
  const close = el('button', 'ins-close', '×');
  close.type = 'button';
  close.setAttribute('aria-label', 'Close');
  const kinds = new Map<string, Line[]>();
  for (const line of lines) kinds.set(line[1], [...(kinds.get(line[1]) || []), line]);
  const groups = [...kinds].map(([name, same]) => box('section', '',
    box('h4', '', el('i', same[0][0], name), el('span', '', num(same.length))),
    box('ul', '', ...same.map(([, , text]) => el('li', '', text)))));
  const dialog = box('dialog', 'ins-why',
    box('div', 'ins-whyhead', box('div', '', el('h3', '', jobName(r)), el('small', '', madeBy(r))), el('em', `dx-chiptext ${verdict.tone}`, verdict.text), close),
    box('div', 'dx-why ins-groups', ...groups)) as HTMLDialogElement;
  const shut = () => dialog.close();
  close.onclick = shut;
  dialog.addEventListener('click', (e) => { if (e.target === dialog) shut(); });   // a click beside the window
  dialog.addEventListener('close', () => { window.removeEventListener('hashchange', shut); dialog.remove(); });
  window.addEventListener('hashchange', shut);   // left open on a page that is put away, it would block the whole app
  host.append(dialog);
  dialog.showModal();
}

// Jobs somebody has to look at: those with a problem first, then the biggest.
function attention(host: HTMLElement, list: Row[]) {
  const judged = list.filter((r) => fabricsOf(r).length || r.metrics?.issues?.length).map((r) => {
    const lines = linesOf(r);
    return { r, lines, ...statusOf(lines) };
  });
  const jobs = judged.filter((j) => j.tone !== 'green').sort((a, b) => a.rank - b.rank || b.r.pieces - a.r.pieces);
  const red = jobs.filter((j) => j.tone === 'red').length, amber = jobs.length - red;
  const answer = !judged.length ? 'No marker sheets yet, so there is nothing to check.'
    : !jobs.length ? 'Nothing. Every job with marker sheets is ready to cut.'
      : `${[red && `${many(red, 'job has', 'jobs have')} a problem`, amber && `${many(amber, 'job needs', 'jobs need')} a check`].filter(Boolean).join(', ')}.`;
  const tags = el('div', 'ins-tags');
  for (const [at, job] of jobs.entries()) {
    const lines = [...job.lines].sort((a, b) => RANK[a[0]] - RANK[b[0]]);   // the worst reason shows on the tag
    const tag = box('button', `ins-tag tone-${job.tone}`,
      el('b', '', jobName(job.r)),
      el('small', '', madeBy(job.r)),
      el('em', `dx-chiptext ${job.tone}`, job.text),
      el('span', 'ins-first', lines[0]?.[2] || ''),
      el('span', 'ins-open', 'All reasons'));
    tag.type = 'button';
    tag.hidden = at >= SHOWN;
    tag.onclick = () => openReasons(host, job.r, job, lines);
    tags.append(tag);
  }
  const more = jobs.length ? [tags] : [];
  if (jobs.length > SHOWN) {
    const rest = el('button', 'ins-showall', `Show ${num(jobs.length - SHOWN)} more`);
    rest.type = 'button';
    rest.onclick = () => { for (const tag of tags.children) (tag as HTMLElement).hidden = false; rest.remove(); };
    more.push(rest);
  }
  const tone: Tone = red ? 'red' : amber ? 'amber' : judged.length ? 'green' : 'gray';
  const badge = el('i', 'ins-badge', jobs.length ? num(jobs.length) : judged.length ? '✓' : '–');
  return { waiting: jobs.length, box: panel('What needs attention?', tone, badge, answer, ...more) };
}

// One fabric on a measuring tape: the yellow strip is filled as far as the markers use, the dark pin is the BOM.
type Measured = { name: string; f: Fabric; each: number };
function tape({ name, f, each }: Measured, scale: number) {
  const over = each > f.bom + 0.005, tone = over ? 'red' : 'green';
  const verdict = over ? `${(((each - f.bom) / f.bom) * 100).toFixed(1)}% over · ${meters((each - f.bom) * f.order)} m extra` : 'within the BOM';
  const strip = draws(draws(box('div', 'ins-tape', el('i', 'ins-used'), el('i', 'ins-pin')), '--used', `${(each / scale) * 100}%`), '--bom', `${(f.bom / scale) * 100}%`);
  strip.setAttribute('role', 'img');
  strip.setAttribute('aria-label', `${name}: ${each.toFixed(2)} m per piece, the BOM allows ${f.bom} m`);
  return box('div', `ins-measure tone-${tone}`,
    box('div', 'ins-mhead', el('b', '', name), el('em', `dx-chiptext ${tone}`, verdict)),
    strip,
    el('small', '', `Markers use ${each.toFixed(2)} m a piece · BOM allows ${f.bom} m`));
}

// Fabric used against the BOM, and the weakest marker. Only what has been typed in the sheets can be judged.
function fabric(list: Row[]) {
  const all = list.flatMap((r) => fabricsOf(r).filter((f) => f.markers).map((f) => ({ name: `${f.fabric} · ${jobName(r)}`, f, each: perPiece(f) })));
  const measured = all.filter((x) => x.each && x.f.bom > 0).sort((a, b) => b.each / b.f.bom - a.each / a.f.bom);
  const over = measured.filter((x) => x.each > x.f.bom + 0.005);
  const weakest = all.filter((x) => x.f.effCut > 0).sort((a, b) => a.f.eff - b.f.eff)[0];
  let tone: Tone = 'gray', answer = 'No marker plans yet.';
  const more: HTMLElement[] = [];
  if (all.length && !measured.length) {
    answer = 'Cannot tell yet: MARKER LENGTH is not typed.';
    more.push(el('div', 'ins-tape empty', '?'), note('Type MARKER LENGTH for every marker in the sheets, and this tape fills in.'));
  } else if (measured.length) {
    tone = over.length ? 'red' : 'green';
    answer = over.length
      ? `${many(over.length, 'fabric uses', 'fabrics use')} more than the BOM allows: about ${meters(over.reduce((n, x) => n + (x.each - x.f.bom) * x.f.order, 0))} m more fabric is needed.`
      : `${many(measured.length, 'measured fabric is', 'measured fabrics are')} within the BOM.`;
    const shown = measured.slice(0, TAPES), scale = Math.max(...shown.map((x) => Math.max(x.each, x.f.bom))) * 1.12;
    more.push(box('div', 'ins-tapes', ...shown.map((x) => tape(x, scale))));
  }
  if (measured.length && measured.length < all.length) more.push(note(`${num(all.length - measured.length)} of ${num(all.length)} fabrics are not counted: their MARKER LENGTH is not complete, or they have no BOM quantity.`));
  if (all.length) {
    const eff = weakest?.f.eff || 0;
    const ring = draws(box('div', 'ins-ring', el('b', '', weakest ? `${eff.toFixed(1)}%` : '?')), '--p', eff);
    const words = weakest ? [el('b', '', 'Weakest marker: remake this one first'), el('small', '', weakest.name)]
      : [el('b', '', 'Weakest marker: not known'), el('small', '', 'MARKER EFF is not typed yet.')];
    more.push(box('div', 'ins-weak', ring, box('div', '', ...words)));
  }
  const badge = el('i', 'ins-badge');
  badge.innerHTML = '<svg viewBox="0 0 24 24"><rect x="2" y="7" width="20" height="10" rx="2"/><path d="M6 7v4M10 7v6M14 7v4M18 7v6"/></svg>';
  return panel('Are we using fabric well?', tone, badge, answer, ...more);
}

// How much is finished, and at which step the rest is waiting.
function work(list: Row[]) {
  const done = list.filter((r) => r.done), open = list.filter((r) => !r.done);
  const share = percent(done.length, list.length);
  const answer = !list.length ? 'No jobs match these filters.'
    : `${num(done.length)} of ${many(list.length, 'job is', 'jobs are')} done (${share}%).`;
  const steps = STAGES.map(([label, color]) => ({ label, color, n: label === 'Done' ? done.length : open.filter((r) => r.stage === label).length }));
  const most = Math.max(0, ...steps.filter((s) => s.label !== 'Done').map((s) => s.n));
  const busy = most ? steps.find((s) => s.label !== 'Done' && s.n === most) : null;
  const line = el('ol', 'ins-line');
  for (const step of steps) {
    const station = draws(box('li', `ins-station${step === busy ? ' busy' : ''}${step.n ? '' : ' idle'}`, el('i', 'ins-dot', num(step.n)), el('span', '', step.label)), '--step', step.color);
    if (step === busy) station.append(el('em', 'ins-flag', 'Most are waiting here'));
    line.append(station);
  }
  const pieces = (jobs: Row[]) => jobs.reduce((n, r) => n + r.pieces, 0);
  const more: HTMLElement[] = list.length ? [line,
    draws(box('div', 'ins-progress', el('i')), '--p', `${percent(pieces(done), pieces(list))}%`),
    note(`${num(pieces(done))} of ${many(pieces(list), 'piece')} are in finished jobs.`)] : [];
  const badge = draws(box('div', 'ins-ring small', el('b', '', `${share}%`)), '--p', share);
  return panel('How much work is done?', list.length && !open.length ? 'green' : 'brand', badge, answer, ...more);
}

// Fills the tab and says how many jobs need attention, for the number on the tab.
export function drawInsights(host: HTMLElement, list: Row[]) {
  const { waiting, box: first } = attention(host, list);
  host.replaceChildren(first, fabric(list), work(list));
  return waiting;
}
