// Copied into the sheet tabs with toString() (see openSheet in job/sheet-window.ts): it must not use anything outside itself.
// A styled dialog in place of the browser's confirm() and alert(). Returns a Promise: true for the main
// button, false for Cancel, Escape or a click outside. With cancel: null it has one button (an alert).
// It uses only its own document, so the sheet tabs get a copy of it (see openSheet).
// o: { title, text, list: [..], listTitle, ok, cancel, tone: 'green' | 'amber' | 'danger' | 'info', icon }
// With choices: [{ value, title, text, tag }] (and value: the one chosen at first) the main button returns the
// value of the chosen one. With listFirst the list is shown above the choices.
export function askBox(o) {
  const ICONS = {
    switch: '<path d="M21 12a9 9 0 0 0-15-6.7L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 15 6.7l3-2.7"/><path d="M16 16h5v5"/>',
    auto: '<path d="m3 21 9-9"/><path d="M15 4V2M15 16v-2M8 9h2M20 9h2M17.8 11.8 19 13M17.8 6.2 19 5M12.2 6.2 11 5"/>',
    trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/>',
    warn: '<path d="m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3Z"/><path d="M12 9v4M12 17h.01"/>',
    info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
  };
  return new Promise((resolve) => {
    const make = (tag: string, cls?: string, text?: any): any => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
    const before: any = document.activeElement;
    const wrap = make('div', 'askwrap');
    const box = make('div', `askbox tone-${o.tone || 'green'}`);
    box.setAttribute('role', o.cancel === null ? 'alertdialog' : 'dialog');
    box.setAttribute('aria-modal', 'true');
    const icon = make('div', 'askicon');
    icon.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[o.icon] || ICONS.info}</svg>`;
    const title = make('h3', '', o.title || '');
    title.id = 'asktitle'; box.setAttribute('aria-labelledby', 'asktitle');
    box.append(icon, title);
    if (o.text) box.append(make('p', '', o.text));
    const radios = [];
    let group = null;
    if (o.choices) {
      group = make('div', 'askchoices');
      group.setAttribute('role', 'radiogroup'); group.setAttribute('aria-labelledby', 'asktitle');
      for (const c of o.choices) {
        const label = make('label', 'askchoice');
        const radio = make('input'); radio.type = 'radio'; radio.name = 'askchoice'; radio.value = c.value;
        radio.checked = c.value === o.value;
        const words = make('span'), head = make('b', '', c.title);
        if (c.tag) head.append(make('em', '', c.tag));
        words.append(head, make('small', '', c.text));
        label.append(radio, words);
        group.append(label);
        radios.push(radio);
      }
      if (!o.listFirst) box.append(group);
    }
    if (o.list && o.list.length) {
      if (o.listTitle) box.append(make('div', 'asklisttitle', o.listTitle));
      const ul = make('ul', 'asklist');
      o.list.forEach((item) => ul.append(make('li', '', item)));
      box.append(ul);
    }
    if (group && o.listFirst) box.append(group);
    const buttons = make('div', 'askbtns');
    const ok = make('button', 'askok', o.ok || 'OK'); ok.type = 'button';
    const cancel = o.cancel === null ? null : make('button', 'askcancel', o.cancel || 'Cancel');
    if (cancel) { cancel.type = 'button'; buttons.append(cancel); }
    buttons.append(ok);
    box.append(buttons);
    wrap.append(box);
    if (o.hint) {   // a Hint button in the corner (see guide.ts)
      box.dataset.hint = o.hint;
      const help = make('button', 'hintbtn askhint');
      help.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.4 1.1 2.2h5c0-.8.4-1.6 1.1-2.2A6 6 0 0 0 12 3z"/></svg><span>Hint</span>';
      help.type = 'button';
      help.tabIndex = -1;   // Enter must keep meaning the main button
      help.onmousedown = (e) => e.preventDefault();
      help.onclick = () => document.dispatchEvent(new Event('gd-hint'));
      box.append(help);
    }
    let closed = false;
    const done = (answer) => {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', key, true);
      wrap.classList.add('closing');
      setTimeout(() => wrap.remove(), 150);
      if (before && before.focus) before.focus();
      const chosen = radios.find((r) => r.checked);
      resolve(answer && o.choices ? (chosen ? chosen.value : false) : answer);
    };
    const key = (e) => {
      e.stopPropagation();   // the table under the dialog must not react to these keys
      if (e.key === 'Escape') { e.preventDefault(); done(!cancel); }
      else if (e.key === 'Enter') { e.preventDefault(); done(document.activeElement !== cancel); }
      else if (e.key === 'Tab' && cancel) {
        e.preventDefault();
        const stops = [...radios.filter((r) => r.checked), cancel, ok];
        stops[(stops.indexOf(document.activeElement) + (e.shiftKey ? stops.length - 1 : 1)) % stops.length].focus();
      }
    };
    ok.onclick = () => done(true);
    if (cancel) cancel.onclick = () => done(false);
    wrap.addEventListener('mousedown', (e) => { if ((e.target as any) === wrap) done(!cancel); });
    document.addEventListener('keydown', key, true);
    document.body.append(wrap);
    (radios.find((r) => r.checked) || (o.safe && cancel) || ok).focus();   // on the choices, the arrow keys change the choice
  });
}
