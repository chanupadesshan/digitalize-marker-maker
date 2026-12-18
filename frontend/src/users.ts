// User management: the list and the add / edit dialog, talking to /api/users (PostgreSQL behind it).
interface User { id: number; username: string; name: string; email: string; factory: string; country: string; role: string; active: boolean; last_login: string | null; }
const $ = (id: string): any => document.getElementById(id);
let users: User[] = [];
let roles: string[] = [];
let factories: Record<string, string[]> = {};   // country -> its factories, from the server
let me = 0;
let editing: User | null = null;

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'Never');

async function call(method: string, url: string, body?: unknown) {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function draw() {
  const term = $('userSearch').value.trim().toLowerCase();
  const shown = users.filter((u) => !term || `${u.name} ${u.username} ${u.email} ${u.factory} ${u.country}`.toLowerCase().includes(term));
  $('userCount').textContent = `${users.length} user account${users.length === 1 ? '' : 's'} · ${users.filter((u) => u.active).length} active`;
  $('usersTable').querySelector('tbody').innerHTML = shown.map((u) => `<tr>
    <td><b>${esc(u.name)}</b><small>${esc(u.username)}${u.email ? ' · ' + esc(u.email) : ''}</small></td>
    <td>${esc(u.factory || '–')}</td>
    <td>${esc(u.country || '–')}</td>
    <td>${esc(u.role)}</td>
    <td><span class="dtag ${u.active ? 'green' : ''}">${u.active ? 'Active' : 'Inactive'}</span></td>
    <td>${when(u.last_login)}</td>
    <td class="uact"><button class="btn ghost small" data-edit="${u.id}">Edit</button>${u.id === me ? '' : ` <button class="btn ghost small" data-del="${u.id}">Delete</button>`}</td></tr>`).join('')
    || '<tr><td colspan="7">No users match.</td></tr>';
}

export async function loadUsers(myId: number) {
  me = myId;
  $('userError').textContent = '';
  try {
    const data = await call('GET', '/api/users');
    users = data.users; roles = data.roles; factories = data.factories;
    draw();
  } catch (e: any) { $('userError').textContent = e.message; }
}

function fill(select: HTMLSelectElement, first: string, values: string[], chosen: string) {
  select.replaceChildren(new Option(first, ''), ...values.map((v) => new Option(v, v, false, v === chosen)));
}
// The factories offered are the ones in the chosen country.
function fillFactories(chosen: string) {
  const list = factories[$('uCountry').value] || [];
  fill($('uFactory'), list.length ? 'Choose a factory' : 'Choose the country first', list, chosen);
  $('uFactory').disabled = !list.length;
}
$('uCountry').addEventListener('change', () => {
  const list = factories[$('uCountry').value] || [];
  fillFactories(list.length === 1 ? list[0] : '');
});

function openDialog(user: User | null) {
  editing = user;
  $('userDlgTitle').textContent = user ? 'Edit user' : 'Add user';
  $('uName').value = user?.name ?? '';
  $('uUsername').value = user?.username ?? '';
  $('uEmail').value = user?.email ?? '';
  fill($('uCountry'), 'Choose a country', Object.keys(factories), user?.country ?? '');
  fillFactories(user?.factory ?? '');
  $('uRole').innerHTML = roles.map((r) => `<option${user?.role === r ? ' selected' : ''}>${r}</option>`).join('');
  $('uPassword').value = '';
  $('uPassLabel').firstChild.textContent = user ? 'New password (leave empty to keep)' : 'Password';
  $('uActive').checked = user ? user.active : true;
  $('uActive').disabled = user?.id === me;   // you cannot deactivate yourself
  $('uError').textContent = '';
  $('userDlg').showModal();
  $('uName').focus();
}

$('addUser').addEventListener('click', () => openDialog(null));
$('uCancel').addEventListener('click', () => $('userDlg').close());
$('userSearch').addEventListener('input', draw);
$('usersTable').addEventListener('click', async (e: Event) => {
  const t = e.target as HTMLElement;
  const edit = t.closest('[data-edit]') as HTMLElement | null, del = t.closest('[data-del]') as HTMLElement | null;
  if (edit) openDialog(users.find((u) => u.id === Number(edit.dataset.edit)) || null);
  if (del) {
    const u = users.find((x) => x.id === Number(del.dataset.del));
    if (!u || !confirm(`Delete ${u.name} (${u.username})? This cannot be undone.`)) return;
    try { await call('DELETE', `/api/users/${u.id}`); users = users.filter((x) => x.id !== u.id); draw(); }
    catch (err: any) { $('userError').textContent = err.message; }
  }
});
$('userForm').addEventListener('submit', async (e: Event) => {
  e.preventDefault();
  const body: Record<string, unknown> = { name: $('uName').value, username: $('uUsername').value, email: $('uEmail').value, factory: $('uFactory').value, country: $('uCountry').value, role: $('uRole').value, active: $('uActive').checked };
  if ($('uPassword').value || !editing) body.password = $('uPassword').value;
  $('uSave').disabled = true; $('uError').textContent = '';
  try {
    const { user } = editing ? await call('PATCH', `/api/users/${editing.id}`, body) : await call('POST', '/api/users', body);
    users = editing ? users.map((u) => (u.id === user.id ? user : u)) : [...users, user];
    users.sort((a, b) => a.username.toLowerCase().localeCompare(b.username.toLowerCase()));
    draw(); $('userDlg').close();
  } catch (err: any) { $('uError').textContent = err.message; }
  $('uSave').disabled = false;
});
