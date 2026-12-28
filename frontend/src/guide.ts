// The Hint button: the rest of the page is blurred and the thing to look at is lit up. On a page it is a short tour:
// the first part that can be used lights up with a note, Next moves the light to the second, and so on (the lists are in
// hints.ts). In a question (askBox) it lights up one note. It shows only when asked for. See knowledge/workflow.md.
// What the next thing is, is decided by the page (job/next-task.ts); this file only shows it.

export interface Task {
  id: string;                      // the hint closes by itself when another task becomes the next one
  target: Element | Element[];
  title: string;
  text: string;
  seen?: () => void;               // called when the person closes it: for a note that only introduces something
}
// One part of a page, for the list of everything on it.
export interface Spot { target: Element | Element[]; title: string; text: string }
// key: which page (or step) the list is for; the hint closes by itself when it changes.
export interface Overview { key: string; spots: Spot[] }

const CURSOR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3l14 8.2-6.2 1.5-3.3 5.6z"/></svg>';
// The tour: the steps, the one that is lit now, and the parts of the card that change from step to step.
interface Tour { steps: (Task & { first: boolean })[]; at: number; key: string; label: HTMLElement; title: HTMLElement; text: HTMLElement; dots: HTMLElement[]; bar?: HTMLElement; back: HTMLElement; next: HTMLButtonElement }
const watching = new WeakMap<Window, { stop: () => void; hint: () => void }>();
// Called by a Hint button: show the page's hint on that window.
export const showHint = (win: Window) => watching.get(win)?.hint();

// next: the thing to do now, or null. busy: something is running by itself, so nobody is waiting for a person.
// all: everything on the page that is open (with next, it marks which one to start with).
export function watchGuide(win: Window & typeof globalThis, next: () => Task | null, busy: () => boolean, all?: () => Overview | null) {
  watching.get(win)?.stop();   // a sheet tab that was written again
  const doc = win.document;
  let shown: { task: Task; nodes: HTMLElement[]; frame: number; drawn: string; since: number; tour?: Tour } | null = null;
  let toast: HTMLElement | null = null;

  const make = (tag: string, name: string, text = '') => {
    const node = doc.createElement(tag);
    node.className = name;
    node.textContent = text;
    return node;
  };

  // A short line when there is nothing to light up.
  function say(text: string) {
    toast?.remove();
    const line = make('div', 'gd-toast', text);
    line.setAttribute('role', 'status');
    doc.body.append(line);
    toast = line;
    win.setTimeout(() => line.remove(), 3000);
  }

  const targets = (task: { target: Element | Element[] }) => [task.target].flat() as HTMLElement[];
  const around = (task: { target: Element | Element[] }) => {
    const boxes = targets(task).map((t) => t.getBoundingClientRect()).filter((r) => r.width && r.height);
    if (!boxes.length) return null;
    return { left: Math.min(...boxes.map((r) => r.left)), top: Math.min(...boxes.map((r) => r.top)),
      right: Math.max(...boxes.map((r) => r.right)), bottom: Math.max(...boxes.map((r) => r.bottom)) };
  };
  // A popup is open: it has the person's attention, and it says itself what to do.
  const popup = () => [...doc.querySelectorAll('dialog[open], .askwrap, .gmenu')].some((e) => e.getClientRects().length);
  // Except a question (askBox) that carries a hint: then the next thing to do is in it.
  const asking = () => doc.querySelector<HTMLElement>('.askwrap:not(.closing) .askbox[data-hint]');
  function now(): Task | null {
    const box = asking();
    if (!box) return popup() || busy() ? null : next();
    return { id: `popup ${box.querySelector('h3')?.textContent}`, title: 'What to do here', text: box.dataset.hint || '',
      target: [...box.querySelectorAll('.askchoices, .askbtns')] };
  }

  function hide(seen: boolean) {
    if (!shown) return;
    if (seen) shown.task.seen?.();
    win.cancelAnimationFrame(shown.frame);
    for (const node of shown.nodes) node.remove();
    shown = null;
  }

  // A hole in the shade, with rounded corners.
  const hole = (left: number, top: number, right: number, bottom: number) => {
    const r = 12;
    return ` M${left + r} ${top}H${right - r}A${r} ${r} 0 0 1 ${right} ${top + r}V${bottom - r}A${r} ${r} 0 0 1 ${right - r} ${bottom}`
      + `H${left + r}A${r} ${r} 0 0 1 ${left} ${bottom - r}V${top + r}A${r} ${r} 0 0 1 ${left + r} ${top}Z`;
  };

  // Put the hole, the ring, the pointer and the note where the thing is now.
  function place() {
    if (!shown) return;
    const box = around(shown.task);
    if (!box || targets(shown.task).some((t) => !t.isConnected)) return hide(false);
    const [shade, ring, hand, card] = shown.nodes;
    const W = doc.documentElement.clientWidth, H = win.innerHeight;
    // Scrolled off the screen (or up behind the top bar): close it, without counting it as seen.
    if (box.bottom < 60 || box.top > H - 12) return hide(false);
    const left = Math.max(4, box.left - 8), top = Math.max(4, box.top - 8);
    const right = Math.min(W - 4, box.right + 8), bottom = Math.min(H - 4, box.bottom + 8);
    const key = [left, top, right, bottom, W, H, card.offsetHeight].map(Math.round).join(' ');
    if (key !== shown.drawn) {
      shown.drawn = key;
      shade.style.clipPath = `path(evenodd, "M0 0H${W}V${H}H0Z${hole(left, top, right, bottom)}")`;
      Object.assign(ring.style, { left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px` });
      Object.assign(hand.style, { left: `${right - Math.min(46, (right - left) / 3)}px`, top: `${bottom - Math.min(22, (bottom - top) / 3)}px` });
      // The note goes under the thing, over it, beside it, or (when it fills the page) on its upper part.
      const w = card.offsetWidth, h = card.offsetHeight, within = (v: number, max: number) => Math.max(12, Math.min(v, max - 12));
      let x = within((left + right) / 2 - w / 2, W - w), y = bottom + 20, side = 'under';
      if (y + h > H - 12) { y = top - h - 20; side = 'over'; }
      if (y < 12) {
        side = 'beside';
        y = within(top, H - h);
        if (right + 20 + w < W) x = right + 20;
        else if (left - 20 - w > 0) x = left - 20 - w;
        else { side = 'on'; y = 68; }
      }
      card.dataset.side = side;
      card.style.left = `${x}px`;
      card.style.top = `${y}px`;
      card.style.setProperty('--point', `${within((left + right) / 2 - x, w)}px`);
    }
    if (Date.now() - shown.since > 700) {   // later moves (scrolling) are not eased
      shade.classList.remove('opening');
      for (const node of [ring, hand, card]) node.classList.remove('gd-glide');
    }
    shown.frame = win.requestAnimationFrame(place);
  }

  function show(task: Task) {
    let box = around(task);
    if (!box) return;
    // Partly off the screen, or behind the bar at the bottom: bring it to the middle first.
    const first = targets(task)[0], at = first.getBoundingClientRect();
    const over = doc.elementFromPoint(at.left + at.width / 2, at.bottom - 4);
    if (box.top < 60 || box.bottom > win.innerHeight - 8 || (over && !first.contains(over))) {
      targets(task)[0].scrollIntoView({ block: 'center' });
      box = around(task);
    }
    const shade = make('div', 'gd-shade opening'), ring = make('div', 'gd-ring'), hand = make('div', 'gd-hand'), card = make('div', 'gd-card');
    hand.innerHTML = CURSOR;
    card.setAttribute('role', 'status');
    const ok = make('button', 'gd-ok', 'Got it') as HTMLButtonElement;
    ok.type = 'button';
    ok.onclick = () => hide(true);
    const buttons = make('div', 'gd-buttons');
    buttons.append(ok);
    card.append(make('p', 'gd-step', 'Your next step'), make('h4', 'gd-title', task.title), make('p', 'gd-text', task.text), buttons);
    shade.onclick = () => hide(true);
    // It starts with the whole page clear and closes in on the thing.
    const W = doc.documentElement.clientWidth, H = win.innerHeight;
    shade.style.clipPath = `path(evenodd, "M0 0H${W}V${H}H0Z${hole(0, 0, W, H)}")`;
    if (targets(task)[0].closest('.askwrap')) for (const node of [shade, ring, hand, card]) node.classList.add('gd-top');
    doc.body.append(shade, ring, hand, card);
    void shade.offsetWidth;
    shown = { task, nodes: [shade, ring, hand, card], frame: 0, drawn: '', since: Date.now() };
    place();
  }

  // A tour of the page: one part lit at a time. Next moves the light (and the note) to the next part.
  function showTour(list: Overview) {
    const start = next();
    const first = (spot: Spot) => Boolean(start) && targets(spot).some((t) => targets(start!).some((n) => t === n || t.contains(n) || n.contains(t)));
    // Parts that are empty right now (a list with nothing in it yet) are left out.
    const steps = list.spots.filter((s) => { const b = around(s); return b && b.right - b.left >= 24 && b.bottom - b.top >= 24; })
      .map((s, i) => ({ id: `tour ${i}`, target: s.target, title: s.title, text: s.text, first: first(s) }));
    if (!steps.length) return false;
    const shade = make('div', 'gd-shade opening'), ring = make('div', 'gd-ring'), hand = make('div', 'gd-hand'), card = make('div', 'gd-card');
    hand.innerHTML = CURSOR;
    card.setAttribute('role', 'status');
    const label = make('p', 'gd-step'), title = make('h4', 'gd-title'), text = make('p', 'gd-text');
    const long = steps.length > 12;   // a long tour shows a bar instead of a dot for each step
    const dots = long ? [] : steps.map(() => make('i', 'gd-dot'));
    const bar = long ? make('i', 'gd-fill') : undefined;
    const skip = make('button', 'gd-skip', 'Skip') as HTMLButtonElement, back = make('button', 'gd-back', 'Back') as HTMLButtonElement;
    const forward = make('button', 'gd-ok') as HTMLButtonElement;
    for (const b of [skip, back, forward]) b.type = 'button';
    const buttons = make('div', 'gd-buttons'), group = make('span', 'gd-pair');
    group.append(back, forward);
    buttons.append(skip, group);
    card.append(label, title, text, make('div', 'gd-dots'), buttons);
    const track = card.querySelector('.gd-dots')!;
    track.append(...dots);
    if (bar) { track.classList.add('long'); track.append(bar); }
    const tour: Tour = { steps, at: 0, key: list.key, label, title, text, dots, bar, back, next: forward };
    skip.onclick = () => hide(true);
    back.onclick = () => go(tour.at - 1);
    forward.onclick = () => (tour.at === steps.length - 1 ? hide(true) : go(tour.at + 1));
    shade.onclick = () => hide(true);
    const W = doc.documentElement.clientWidth, H = win.innerHeight;
    shade.style.clipPath = `path(evenodd, "M0 0H${W}V${H}H0Z${hole(0, 0, W, H)}")`;
    doc.body.append(shade, ring, hand, card);
    void shade.offsetWidth;
    shown = { task: steps[0], nodes: [shade, ring, hand, card], frame: 0, drawn: '', since: Date.now(), tour };
    go(0);
    forward.focus({ preventScroll: true });
    return true;
  }

  // Light the part with this number. The ring, the hole in the blur and the note glide over from the last one.
  function go(i: number) {
    const t = shown?.tour;
    if (!shown || !t || i < 0 || i >= t.steps.length) return;
    const step = t.steps[i], [shade, ring, hand, card] = shown.nodes;
    t.at = i;
    // Partly off the screen, or behind the bar at the bottom: bring it to the middle first.
    const first = targets(step)[0], at = first.getBoundingClientRect(), box = around(step)!;
    const over = doc.elementFromPoint(at.left + at.width / 2, Math.min(at.bottom - 4, win.innerHeight - 2));
    if (box.top < 60 || box.bottom > win.innerHeight - 8 || (over && !first.contains(over))) first.scrollIntoView({ block: 'center' });
    t.label.textContent = `Step ${i + 1} of ${t.steps.length}`;
    if (step.first) t.label.append(make('em', 'gd-first', 'Start here'));
    t.title.textContent = step.title;
    t.text.textContent = step.text;
    t.dots.forEach((d, n) => d.classList.toggle('on', n === i));
    if (t.bar) t.bar.style.width = `${((i + 1) / t.steps.length) * 100}%`;
    t.back.hidden = i === 0;
    t.next.textContent = i === t.steps.length - 1 ? 'Done' : 'Next →';
    shade.classList.add('opening');
    for (const node of [ring, hand, card]) node.classList.add('gd-glide');
    cancelAnimationFrame(shown.frame);
    shown.task = step;
    shown.drawn = '';
    shown.since = Date.now();
    place();
  }

  // The hint goes when what it points at is no longer the next thing (done meanwhile, or a popup opened).
  function tick() {
    if (!shown) return;
    if (shown.tour) { if (popup() || all?.()?.key !== shown.tour.key) hide(false); return; }
    if (now()?.id !== shown.task.id) hide(false);
  }

  function hint() {
    hide(false);
    if (!asking()) {
      if (popup()) return;
      if (busy()) return say('The app is still working. Wait for it to finish.');
      const list = all?.();
      if (list && showTour(list)) return;
    }
    const task = now();
    if (!task) return say('There is nothing to point out on this page.');
    show(task);
  }

  const inCard = (e: Event) => Boolean((e.target as HTMLElement | null)?.closest?.('.gd-card'));
  function act(e: Event) {
    if (!shown) return;
    const tour = shown.tour, name = (e as KeyboardEvent).key;
    if (tour && e.type === 'keydown' && name !== 'Escape') {   // in a tour only Escape closes; the arrows move
      if (name === 'ArrowRight' || name === 'ArrowDown') go(Math.min(tour.at + 1, tour.steps.length - 1));
      if (name === 'ArrowLeft' || name === 'ArrowUp') go(tour.at - 1);
      return;
    }
    if (inCard(e) && name !== 'Escape') return;   // Escape closes it even with a button of the card selected
    if (e.type === 'pointerdown' && (e.target as HTMLElement).classList?.contains('gd-shade')) return;   // its click closes it
    // Escape closes only the hint, not the question under it.
    if ((e as KeyboardEvent).key === 'Escape' && asking()) e.stopImmediatePropagation();
    hide(true);   // they are doing something: get out of the way
  }
  const EVENTS = ['pointerdown', 'keydown', 'input', 'change', 'paste', 'drop', 'dragenter'];
  for (const name of EVENTS) doc.addEventListener(name, act, { capture: true, passive: true });
  doc.addEventListener('gd-hint', hint);   // the Hint button inside a question
  const timer = win.setInterval(tick, 400);
  watching.set(win, {
    hint,
    stop: () => {
      hide(false);
      toast?.remove();
      win.clearInterval(timer);
      for (const name of EVENTS) doc.removeEventListener(name, act, { capture: true });
      doc.removeEventListener('gd-hint', hint);
    },
  });
}
