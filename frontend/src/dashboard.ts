// The table of saved jobs, with search, on the Create job page under the two job types.
import { detach, flush, openJob, openJobId } from './jobstore';

interface Job {
  id: number; mine: boolean; contracts: string; colors: string; model: string; pieces: number; stage: string; done: boolean;
  updated_at: string; made_by: string; factory: string; country: string;
}

const esc = (v: string) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const when = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

function jobsCard(root: HTMLElement, openLabel: string) {
  const $ = (sel: string): any => root.querySelector(sel);
  let jobs: Job[] = [];
  let show = 'all';
  let role = '';
  let scope = 'mine';   // an administrator can switch to everyone's jobs; other roles are only sent their own

  function draw() {
    const term = $('input[type="search"]').value.trim().toLowerCase();
    const admin = role === 'Administrator';
    const inScope = admin && scope === 'mine' ? jobs.filter((j) => j.mine) : jobs;
    $('.jobtabs').hidden = !admin;
    $('[data-scope="mine"] span').textContent = `(${jobs.filter((j) => j.mine).length})`;
    $('[data-scope="all"] span').textContent = `(${jobs.length})`;
    $('h3').hidden = admin;   // the tabs are the heading
    const shown = inScope.filter((j) => (show === 'all' || j.done === (show === 'done'))
      && (!term || `${j.contracts} ${j.colors} ${j.model} ${j.stage} ${j.made_by} ${j.factory} ${j.country}`.toLowerCase().includes(term)));
    const done = inScope.filter((j) => j.done).length;
    $('.jobcount').textContent = `${inScope.length} job${inScope.length === 1 ? '' : 's'} · ${inScope.length - done} in progress · ${done} done`;
    const canOpen = role !== 'Dashboard viewer';
    $('tbody').innerHTML = shown.map((j) => {
      const about = [j.model && `Style ${j.model}`, j.colors && `Color ${j.colors}`].filter(Boolean).join(' · ');
      const place = [j.factory, j.country].filter(Boolean).join(' · ');
      const sheets = j.stage === 'Marker sheets';
      const file = sheets ? 'title="Download all sheets of this job as one Excel file"' : 'disabled title="This job has no marker sheets yet"';
      return `<tr>
      <td><b>${j.contracts ? `PO ${esc(j.contracts)}` : `Job ${j.id}`}</b>${about ? `<small>${esc(about)}</small>` : ''}</td>
      <td>${j.pieces.toLocaleString()}</td>
      <td><span class="dtag ${j.done ? 'green' : 'amber'}">${j.done ? 'Done' : esc(j.stage)}</span></td>
      <td>${esc(j.made_by || '–')}${place ? `<span class="jobplace">${esc(place)}</span>` : ''}</td>
      <td>${when(j.updated_at)}</td>
      <td class="uact">${canOpen ? `<button class="btn primary small" data-open="${j.id}">${openLabel}</button>
        <button class="btn ghost small" data-xlsx="${j.id}" ${file}>Download</button>
        <button class="btn ghost small" data-done="${j.id}">${j.done ? 'Not done' : 'Mark done'}</button>
        <button class="btn ghost small" data-del="${j.id}">Delete</button>` : ''}</td></tr>`;
    }).join('') || `<tr><td colspan="6">${inScope.length ? 'No jobs match.' : 'No jobs yet. A job shows here as soon as its first PO is uploaded.'}</td></tr>`;
  }

  async function change(method: string, id: number, body?: unknown) {
    const res = await fetch(`/api/jobs/${id}`, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Request failed (${res.status})`);
  }

  // Before anything is done to a job of another person. Delete always asks.
  function sure(job: Job, what: 'edit' | 'status' | 'delete') {
    const name = job.contracts ? `PO ${job.contracts}` : `job ${job.id}`;
    const whose = job.made_by ? `This is ${job.made_by}'s job` : "This is someone else's job";
    if (what === 'delete') return window.askBox({ title: job.mine ? 'Delete this job?' : `${whose}. Delete it?`,
      text: `${name} is deleted with its screenshots and marker plans. This cannot be undone.`, icon: 'trash', tone: 'danger', ok: 'Delete' });
    if (job.mine) return Promise.resolve(true);
    return window.askBox(what === 'edit'
      ? { title: `${whose}. Are you sure?`, text: `${name}. Anything you change is saved in their job.`, icon: 'warn', tone: 'amber', ok: 'Edit their job' }
      : { title: `${whose}. Are you sure?`, text: `${name} will be marked ${job.done ? 'not done' : 'done'}.`, icon: 'warn', tone: 'amber', ok: job.done ? 'Mark not done' : 'Mark done' });
  }

  $('.jobtabs').addEventListener('click', (e: Event) => {
    const b = (e.target as HTMLElement).closest('[data-scope]') as HTMLElement | null;
    if (!b) return;
    scope = b.dataset.scope;
    root.querySelectorAll('[data-scope]').forEach((x) => {
      x.classList.toggle('on', x === b);
      x.setAttribute('aria-pressed', String(x === b));
    });
    draw();
  });
  $('input[type="search"]').addEventListener('input', draw);
  $('.jobfilters').addEventListener('click', (e: Event) => {
    const b = (e.target as HTMLElement).closest('[data-filter]') as HTMLElement | null;
    if (!b) return;
    show = b.dataset.filter;
    root.querySelectorAll('[data-filter]').forEach((x) => {
      x.classList.toggle('on', x === b);
      x.setAttribute('aria-pressed', String(x === b));
    });
    draw();
  });
  $('table').addEventListener('click', async (e: Event) => {
    const b = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
    if (!b || b.disabled) return;
    const id = Number(b.dataset.open || b.dataset.xlsx || b.dataset.done || b.dataset.del);
    const job = jobs.find((j) => j.id === id);
    if (!job) return;
    b.disabled = true;
    $('.usererr').textContent = '';
    try {
      if (b.dataset.xlsx) {   // only reads the job, so there is nothing to ask
        b.textContent = 'Making…';
        try { await window.downloadJob(id); } finally { b.textContent = 'Download'; }
        b.disabled = false;
        return;
      }
      if (!(await sure(job, b.dataset.open ? 'edit' : b.dataset.done ? 'status' : 'delete'))) { b.disabled = false; return; }
      if (b.dataset.open) await openJob(id);
      else if (b.dataset.done) {
        await change('PATCH', id, { done: !job.done });
        job.done = !job.done;
        draw();
      } else {
        await change('DELETE', id);
        if (String(id) === openJobId()) {   // it was the job on the Create job page
          window.closeSheetTabs?.();
          detach();
          window.startNewJob?.();
          detach();
          sessionStorage.removeItem('jobMode');
        }
        jobs = jobs.filter((j) => j.id !== id);
        draw();
      }
    } catch (err: any) {
      $('.usererr').textContent = err.message;
    }
    b.disabled = false;
  });

  return async (myRole: string) => {
    role = myRole;
    $('.usererr').textContent = '';
    try {
      if (role !== 'Dashboard viewer') await flush();   // the open job first, so the list is up to date
      const res = await fetch('/api/jobs');
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `The jobs could not be loaded (${res.status}).`);
      jobs = data.jobs;
      draw();
    } catch (e: any) {
      $('.usererr').textContent = e.message;
      $('.jobcount').textContent = '';
    }
  };
}

export const loadMyJobs = jobsCard(document.getElementById('createJobs'), 'Edit');
