import { loadUsers } from './users';
// The workspace around the PO workflow: the sidebar pages and the "single or multiple POs" choice.
// The workflow itself is in main.ts; it lives inside the Create job page once a job type is chosen.
const q = (sel: string): any => document.querySelector(sel);
const PAGES = ['dashboard', 'create', 'users', 'settings'] as const;
const TITLES: Record<string, string> = { dashboard: 'Dashboard', create: 'Create job', users: 'User management', settings: 'Settings' };
let myId = 0, myRole = '';
// What each role may open. Administrator: everything; Marker creator: Dashboard and Create job; Dashboard viewer: Dashboard.
const ALLOWED: Record<string, string[]> = {
  Administrator: ['dashboard', 'create', 'users', 'settings'],
  'Marker creator': ['dashboard', 'create'],
  'Dashboard viewer': ['dashboard'],
};
const allowed = (page: string) => !myRole || (ALLOWED[myRole] || []).includes(page);
const MODE_KEY = 'jobMode';   // 'single' or 'multiple' once chosen; kept for this browser tab like the rest of the job

function showCreate() {
  const chosen = ['single', 'multiple'].includes(sessionStorage.getItem(MODE_KEY) || '');
  q('#chooser').hidden = chosen;
  q('#flow').hidden = !chosen;
  q('#singleNote').textContent = '';
  window.dispatchEvent(new Event('jobmode'));   // main.ts changes its wording and its one-PO limit
}

function route() {
  const name = location.hash.replace(/^#\/?/, '');
  let page = (PAGES as readonly string[]).includes(name) ? name : 'create';   // no page in the address (just signed in): Create job
  if (!allowed(page)) page = (ALLOWED[myRole] || ['dashboard'])[0];   // a page the role may not open goes to its first allowed page
  if (location.hash !== `#/${page}`) history.replaceState(null, '', `#/${page}`);
  for (const p of PAGES) q(`#page-${p}`).hidden = p !== page;
  document.querySelectorAll('.navlink').forEach((a: any) => {
    const on = a.dataset.page === page;
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  q('#crumbPage').textContent = TITLES[page];
  document.title = `${TITLES[page]} - MarkerPlan`;
  if (page === 'create') showCreate();
  if (page === 'users' && myRole) loadUsers(myId);
  window.scrollTo({ top: 0 });
}
window.addEventListener('hashchange', route);

// Single PO and Multiple POs always start a new, empty job (main.ts removes the one that was open).
function startJob(mode: 'single' | 'multiple') {
  if (!window.startNewJob?.()) return;   // the saved job is still loading
  sessionStorage.setItem(MODE_KEY, mode); showCreate(); window.scrollTo({ top: 0 });
}
q('#multiBtn').addEventListener('click', () => startJob('multiple'));
q('#changeType').addEventListener('click', () => { sessionStorage.removeItem(MODE_KEY); showCreate(); window.scrollTo({ top: 0 }); });
q('#singleBtn').addEventListener('click', () => startJob('single'));

fetch('/api/me').then((r) => r.json()).then(({ user, name, role, id }) => {
  if (!user) return;
  myId = id; myRole = role;
  document.body.classList.add('rolesready');
  q('#whoami').textContent = name || user;
  q('#avatar').textContent = (name || user).slice(0, 2).toUpperCase();
  document.querySelectorAll('.navlink').forEach((a: any) => { a.hidden = !allowed(a.dataset.page); });
  document.querySelectorAll('.mainnav').forEach((nav: any) => { const label = nav.previousElementSibling; if (label) label.hidden = ![...nav.children].some((x: any) => !x.hidden); });
  document.querySelectorAll('[data-needs]').forEach((a: any) => { a.hidden = !allowed(a.dataset.needs); });
  route();
}).catch(() => {});

route();
export {};
