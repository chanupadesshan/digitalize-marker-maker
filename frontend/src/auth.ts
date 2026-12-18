// Pages other than the sign-in page: go back to it when the session has ended, and offer Sign out.
import { leaveJob } from './jobstore';
const realFetch = window.fetch.bind(window);
window.fetch = async (...args: Parameters<typeof fetch>) => {
  const res = await realFetch(...args);
  if (res.status === 401) location.replace('/login');
  return res;
};

export function addSignOut(host: Element | null) {
  if (!host) return;
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'signout';
  b.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg> Sign out';
  b.addEventListener('click', async () => {
    if (!(await leaveJob())) return;   // the open job is saved first
    await realFetch('/api/logout', { method: 'POST' });
    sessionStorage.clear();   // the next person to sign in here does not get this job
    location.replace('/login');
  });
  host.append(b);
}
