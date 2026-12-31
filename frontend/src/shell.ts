import { loadUsers } from './users';
import { loadMasters } from './masters';
import { loadStats } from './stats';
import { loadLogs } from './logs';
import { loadSpend } from './spend';
import { loadMyJobs } from './dashboard';
import { detach, leaveJob } from './jobstore';
import { showHint } from './guide';
import './chat';
// The workspace around the PO workflow: the sidebar pages and the "single or multiple POs" choice.
// The workflow itself is in main.ts and job/; it lives inside the Create job page once a job type is chosen.
const q = (sel: string): any => document.querySelector(sel);
const PAGES = ['dashboard', 'create', 'users', 'spend', 'logs', 'guide', 'settings'] as const;
const TITLES: Record<string, string> = { dashboard: 'Dashboard', create: 'Create job', users: 'User management', spend: 'AI spend', logs: 'Logs', guide: 'User guide', settings: 'Settings' };
let myId = 0, myRole = '';
// What each role may open. Administrator: everything; Marker creator: Dashboard and Create job; Dashboard viewer: Dashboard.
const ALLOWED: Record<string, string[]> = {
  Administrator: ['dashboard', 'create', 'users', 'spend', 'logs', 'guide', 'settings'],
  'Marker creator': ['dashboard', 'create', 'guide'],
  'Dashboard viewer': ['dashboard', 'guide'],
};
const allowed = (page: string) => !myRole || (ALLOWED[myRole] || []).includes(page);
const MODE_KEY = 'jobMode';   // 'single' or 'multiple' once chosen; kept for this browser tab like the rest of the job

function showCreate() {
  const chosen = ['single', 'multiple'].includes(sessionStorage.getItem(MODE_KEY) || '');
  q('#chooser').hidden = chosen;
  q('#flow').hidden = !chosen;
  q('#singleNote').textContent = '';
  if (!chosen && myRole && allowed('create') && !q('#page-create').hidden) loadMyJobs(myRole);
  window.dispatchEvent(new Event('jobmode'));   // the job page changes its wording and its one-PO limit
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
  q('#hintBtn').hidden = page === 'guide';   // the guide is the help itself
  document.title = `${TITLES[page]} - MarkerPlan`;
  if (page === 'create') showCreate();
  if (page === 'users' && myRole) loadUsers(myId);
  if (page === 'dashboard' && myRole) loadStats(myRole);
  if (page === 'spend' && myRole === 'Administrator') loadSpend();
  if (page === 'logs' && myRole === 'Administrator') loadLogs();
  if (page === 'settings' && myRole === 'Administrator') loadMasters();
  window.scrollTo({ top: 0 });
}
window.addEventListener('hashchange', route);

// On phones and tablets the menu is closed until its button is pressed (responsive.css).
function showMenu(open: boolean) {
  q('.side').classList.toggle('open', open);
  q('#menuBtn').setAttribute('aria-expanded', String(open));
}
q('#menuBtn').addEventListener('click', () => showMenu(!q('.side').classList.contains('open')));
q('.side').addEventListener('click', (e) => { if ((e.target as Element).closest('a, .signout')) showMenu(false); });

// Single PO and Multiple POs always start a new, empty job. The one that was open is saved first.
let starting = false;
async function startJob(mode: 'single' | 'multiple') {
  if (starting) return;
  starting = true;
  try {
    if (!(await leaveJob())) return;
    if (!window.startNewJob?.()) return;   // the page is still loading
    detach();
    sessionStorage.setItem(MODE_KEY, mode); showCreate(); window.scrollTo({ top: 0 });
  } finally { starting = false; }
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
  q('#chatBtn').hidden = role !== 'Administrator';   // the chat answers about users and costs too
  document.querySelectorAll('.navlink').forEach((a: any) => { a.hidden = !allowed(a.dataset.page); });
  document.querySelectorAll('.mainnav').forEach((nav: any) => { const label = nav.previousElementSibling; if (label?.classList.contains('sidelabel')) label.hidden = ![...nav.children].some((x: any) => !x.hidden); });
  document.querySelectorAll('[data-needs]').forEach((a: any) => { a.hidden = !allowed(a.dataset.needs); });
  route();
}).catch(() => {});

// User guide: the contents list scrolls to a section (a link would change the page in the address), and a screenshot opens bigger.
document.querySelectorAll('[data-guide]').forEach((b: any) => b.addEventListener('click', () => q(`#guide-${b.dataset.guide}`).scrollIntoView({ behavior: 'smooth' })));
document.querySelectorAll('.gshot button').forEach((b: any) => b.addEventListener('click', () => {
  const img = b.querySelector('img'), big = q('#guideZoom img');
  big.src = img.src; big.alt = img.alt; q('#guideZoom').showModal();
}));
q('#guideZoom').addEventListener('click', (e: any) => { if (e.target.tagName !== 'DIALOG') q('#guideZoom').close(); });

q('#hintBtn').addEventListener('click', () => showHint(window));   // see guide.ts

route();
export {};
