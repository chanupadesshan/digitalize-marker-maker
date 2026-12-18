// The Logs page (administrators only): who did what and when. See knowledge/activity-log.md.
const q = (sel: string): any => document.querySelector(sel);
const TONES: Record<string, string> = { 'Sign in': 'gray', Jobs: 'indigo', Uploads: 'blue', Approvals: 'green', Downloads: 'violet', Users: 'amber', Settings: 'pink' };
let page = 1, wired = false, asked = 0, timer = 0;

function cell(text: string, sub = '') {
  const td = document.createElement('td'), main = document.createElement('b');
  main.textContent = text;
  td.append(main);
  if (sub) { const small = document.createElement('small'); small.textContent = sub; td.append(small); }
  return td;
}

function fill(select: HTMLSelectElement, options: [string, string][]) {
  const chosen = select.value;
  select.replaceChildren(select.options[0], ...options.map(([value, text]) => new Option(text, value)));
  select.value = chosen;
  if (select.selectedIndex < 0) select.selectedIndex = 0;
}

async function show() {
  const mine = ++asked;
  const params = new URLSearchParams({ page: String(page), user: q('#logUser').value, kind: q('#logKind').value, days: q('#logDays').value, q: q('#logSearch').value });
  q('#logError').textContent = '';
  try {
    const res = await fetch(`/api/logs?${params}`);
    const data = await res.json().catch(() => ({}));
    if (mine !== asked) return;   // a newer filter was chosen meanwhile
    if (!res.ok) throw new Error(data.error || `The server answered ${res.status}.`);
    fill(q('#logUser'), data.people.map((p: any) => [p.username, p.name ? `${p.name} (${p.username})` : p.username]));
    fill(q('#logKind'), data.kinds.map((k: string) => [k, k]));
    const rows = data.rows.map((r: any) => {
      const tr = document.createElement('tr'), when = new Date(r.created_at);
      const kind = document.createElement('td'), tag = document.createElement('span');
      tag.className = `logtag ${TONES[r.kind] || 'gray'}`; tag.textContent = r.kind; kind.append(tag);
      const what = document.createElement('td'); what.textContent = r.action;
      const job = document.createElement('td'); job.textContent = r.job || '—'; job.className = 'logjob';
      tr.append(cell(when.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }), when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })),
        cell(r.name || r.username, r.name ? r.username : ''), kind, what, job);
      return tr;
    });
    if (!rows.length) {
      const tr = document.createElement('tr'), td = document.createElement('td');
      td.colSpan = 5; td.className = 'logempty'; td.textContent = 'No activity to show.';
      tr.append(td); rows.push(tr);
    }
    q('#logTable tbody').replaceChildren(...rows);
    const pages = Math.max(1, Math.ceil(data.total / data.size));
    if (page > pages) { page = pages; return void show(); }
    q('#logCount').textContent = `${data.total.toLocaleString()} ${data.total === 1 ? 'activity' : 'activities'}`;
    q('#logPage').textContent = `Page ${page} of ${pages}`;
    q('#logPrev').disabled = page <= 1;
    q('#logNext').disabled = page >= pages;
  } catch (error: any) {
    if (mine === asked) q('#logError').textContent = `The log could not be loaded. ${error.message}`;
  }
}

export function loadLogs() {
  if (!wired) {
    wired = true;
    for (const id of ['#logUser', '#logKind', '#logDays']) q(id).addEventListener('change', () => { page = 1; show(); });
    q('#logSearch').addEventListener('input', () => { clearTimeout(timer); timer = window.setTimeout(() => { page = 1; show(); }, 300); });
    q('#logRefresh').addEventListener('click', () => show());
    q('#logPrev').addEventListener('click', () => { page--; show(); });
    q('#logNext').addEventListener('click', () => { page++; show(); });
  }
  show();
}
