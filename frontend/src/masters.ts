// The Settings page: the countries and their factories (master tables), which an administrator adds, renames and deletes,
// and the table length remembered for each fabric-color, which an administrator corrects or deletes.
interface Factory { id: number; name: string; users: number; }
interface Country { id: number; name: string; users: number; factories: Factory[]; }
const $ = (id: string): any => document.getElementById(id);
let countries: Country[] = [];
let save: ((name: string) => Promise<void>) | null = null;   // what Save in the name dialog does

async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(`/api/masters${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  countries = data.countries;
  draw();
}

function el(tag: string, cls: string, text = ''): any {
  const node = document.createElement(tag);
  node.className = cls;
  if (text) node.textContent = text;
  return node;
}
function button(cls: string, text: string, act: string, id: number) {
  const b = el('button', `btn small ${cls}`, text);
  b.type = 'button';
  b.dataset.act = act;
  b.dataset.id = String(id);
  return b;
}
const people = (n: number) => (n ? `${n} user${n === 1 ? '' : 's'}` : 'No users');

function draw() {
  const count = countries.reduce((n, c) => n + c.factories.length, 0);
  $('masterCount').textContent = `${countries.length} countr${countries.length === 1 ? 'y' : 'ies'} · ${count} factor${count === 1 ? 'y' : 'ies'}`;
  $('masterList').replaceChildren(...(countries.length ? countries.map((c) => {
    const block = el('div', 'mcountry');
    const head = el('div', 'mhead');
    head.append(el('h4', '', c.name), button('primary', '+ Add factory', 'add-factory', c.id),
      button('ghost', 'Edit', 'edit-country', c.id), button('ghost', 'Delete', 'del-country', c.id));
    block.append(head, ...(c.factories.length ? c.factories.map((f) => {
      const row = el('div', 'mrow');
      row.append(el('span', 'mname', f.name), el('span', 'musers', people(f.users)),
        button('ghost', 'Edit', 'edit-factory', f.id), button('ghost', 'Delete', 'del-factory', f.id));
      return row;
    }) : [el('div', 'mrow mempty', 'No factories yet.')]));
    return block;
  }) : [el('p', 'mempty', 'No countries yet. Add the first one.')]));
}

function ask(title: string, label: string, value: string, work: (name: string) => Promise<void>) {
  save = work;
  $('masterTitle').textContent = title;
  $('masterLabel').textContent = label;
  $('masterName').value = value;
  $('masterDlgError').textContent = '';
  $('masterDlg').showModal();
  $('masterName').focus();
  $('masterName').select();
}

// ---- the remembered table lengths ----
interface Length { fabric: string; length: number; changed_by: string; updated_at: string; }
let saved: Length[] = [];

async function callLengths(method: string, body?: unknown) {
  const res = await fetch('/api/masters/table-lengths', { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  saved = data.rows;
  drawLengths();
}

function drawLengths() {
  const wanted = $('lengthSearch').value.trim().toLowerCase();
  const rows = saved.filter((r) => r.fabric.toLowerCase().includes(wanted));
  $('lengthCount').textContent = `${saved.length} fabric-color${saved.length === 1 ? '' : 's'} remembered${wanted ? ` · ${rows.length} shown` : ''}`;
  const line = (cls: string, ...cells: any[]) => { const row = el('div', `lrow ${cls}`.trim()); row.append(...cells); return row; };
  const act = (cls: string, text: string, what: string, fabric: string) => {
    const b = el('button', `btn small ${cls}`, text);
    b.type = 'button';
    b.dataset.act = what;
    b.dataset.fabric = fabric;
    return b;
  };
  if (!rows.length) {
    return $('lengthList').replaceChildren(el('p', 'mempty', saved.length ? 'No fabric matches the search.'
      : 'Nothing saved yet. A length is remembered when a marker maker types it in a sheet.'));
  }
  const box = el('div', 'mcountry');
  box.append(line('lhead', el('span', '', 'Fabric - color'), el('span', '', 'Table length'), el('span', '', 'Changed by'), el('span', '', 'Date'), el('span', '')),
    ...rows.map((r) => {
      const buttons = el('span', 'lbtns');
      buttons.append(act('ghost', 'Edit', 'edit', r.fabric), act('ghost', 'Delete', 'delete', r.fabric));
      return line('', el('span', 'mname', r.fabric), el('span', '', `${r.length} m`), el('span', 'musers', r.changed_by),
        el('span', 'musers', new Date(r.updated_at).toLocaleDateString('en-CA')), buttons);
    }));
  $('lengthList').replaceChildren(box);
}

async function loadLengthList() {
  $('lengthError').textContent = '';
  try { await callLengths('GET'); } catch (e: any) {
    $('lengthError').textContent = e.message;
    $('lengthCount').textContent = '';
  }
}

$('lengthSearch').addEventListener('input', drawLengths);
$('lengthList').addEventListener('click', async (e: Event) => {
  const b = (e.target as HTMLElement).closest('button[data-act]') as HTMLElement | null;
  const row = b && saved.find((r) => r.fabric === b.dataset.fabric);
  if (!row) return;
  $('lengthError').textContent = '';
  if (b.dataset.act === 'edit') {
    return ask(`Table length of ${row.fabric}`, 'Table length in meters', String(row.length),
      (text) => callLengths('PATCH', { fabric: row.fabric, length: text.trim().replace(',', '.') }));
  }
  if (!(await window.askBox({ title: `Delete the saved length of ${row.fabric}?`, text: 'Sheets will no longer fill it in. Jobs that already have it keep it.', icon: 'trash', tone: 'danger', ok: 'Delete' }))) return;
  try { await callLengths('DELETE', { fabric: row.fabric }); } catch (err: any) { $('lengthError').textContent = err.message; }
});

// ---- how checking works (the Checking tab) ------------------------------
function drawChecks(values: Record<string, string>) {
  for (const row of $('checkSettings').querySelectorAll('.chkrow')) {
    for (const b of row.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.value === values[row.dataset.name]));
  }
}

async function callChecks(url: string, init?: RequestInit) {
  $('checkSetError').textContent = '';
  try {
    const res = await fetch(url, init);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    drawChecks(data);
    window.dispatchEvent(new Event('checks-changed'));   // the job page follows
  } catch (e: any) { $('checkSetError').textContent = e.message; }
}

$('checkSettings').addEventListener('click', (e: Event) => {
  const b = (e.target as HTMLElement).closest('button[data-value]') as HTMLElement | null;
  if (!b || b.getAttribute('aria-pressed') === 'true') return;
  const name = (b.closest('.chkrow') as HTMLElement).dataset.name;
  callChecks('/api/masters/check-settings', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, value: b.dataset.value }) });
});

export async function loadMasters() {
  loadLengthList();
  callChecks('/api/check-settings');
  $('masterError').textContent = '';
  try { await call('GET', ''); } catch (e: any) {
    $('masterError').textContent = e.message;
    $('masterCount').textContent = '';
  }
}

async function remove(path: string, what: string) {
  if (!(await window.askBox({ title: `Delete ${what}?`, text: 'It will no longer be offered when you add a user.', icon: 'trash', tone: 'danger', ok: 'Delete' }))) return;
  try { await call('DELETE', path); } catch (e: any) { $('masterError').textContent = e.message; }
}

// The tabs of the page. "Add country" belongs to the first one.
$('settingsTabs').addEventListener('click', (e: Event) => {
  const picked = (e.target as HTMLElement).closest('button[data-tab]') as HTMLElement | null;
  if (!picked) return;
  const tab = picked.dataset.tab;
  for (const b of $('settingsTabs').children) {
    b.classList.toggle('on', b === picked);
    b.setAttribute('aria-pressed', String(b === picked));
  }
  for (const panel of $('page-settings').querySelectorAll('[data-panel]')) panel.hidden = panel.dataset.panel !== tab;
  $('addCountry').hidden = tab !== 'masters';
});
$('addCountry').addEventListener('click', () => ask('Add country', 'Country name', '', (name) => call('POST', '/countries', { name })));
$('masterList').addEventListener('click', (e: Event) => {
  const b = (e.target as HTMLElement).closest('button[data-act]') as HTMLElement | null;
  if (!b) return;
  $('masterError').textContent = '';
  const id = Number(b.dataset.id);
  const country = countries.find((c) => c.id === id);
  const factory = countries.flatMap((c) => c.factories).find((f) => f.id === id);
  switch (b.dataset.act) {
    case 'add-factory': return ask(`Add a factory in ${country.name}`, 'Factory name', '', (name) => call('POST', '/factories', { country_id: id, name }));
    case 'edit-country': return ask('Edit country', 'Country name', country.name, (name) => call('PATCH', `/countries/${id}`, { name }));
    case 'edit-factory': return ask('Edit factory', 'Factory name', factory.name, (name) => call('PATCH', `/factories/${id}`, { name }));
    case 'del-country': return void remove(`/countries/${id}`, country.name);
    case 'del-factory': return void remove(`/factories/${id}`, factory.name);
  }
});
$('masterCancel').addEventListener('click', () => $('masterDlg').close());
$('masterForm').addEventListener('submit', async (e: Event) => {
  e.preventDefault();
  $('masterSave').disabled = true;
  $('masterDlgError').textContent = '';
  try {
    await save($('masterName').value);
    $('masterDlg').close();
  } catch (err: any) {
    $('masterDlgError').textContent = err.message;
  }
  $('masterSave').disabled = false;
});
