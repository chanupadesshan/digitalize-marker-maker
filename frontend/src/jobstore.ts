// Saves the open job on the server (PostgreSQL, and a folder for its screenshots) and opens a saved job again.
// The job itself is in main.ts, which gives its current state with connectJobs(). See knowledge/saved-jobs.md.
type Snapshot = {
  state: any;
  summary: Record<string, unknown>;
  empty: boolean;
  images: [string, string][];   // [name of the screenshot on the server, its URL in this page]
} | null;

const ID = 'jobId', REV = 'jobRev', SENT = 'jobImages', MODE = 'jobSavedMode';
let source: (() => Snapshot) | null = null;
let timer = 0;
let chain: Promise<void> = Promise.resolve();
let blocked = false;     // saving has stopped for this job: it was deleted, or changed somewhere else
let switching = false;   // another job is being put in place; nothing of the old one may be written any more
let lastBody = '';

export function connectJobs(snapshot: () => Snapshot) { source = snapshot; }
export const isSwitching = () => switching;
export const openJobId = () => sessionStorage.getItem(ID);

function show(text: string, tone = '') {
  const note = document.getElementById('jobSave');
  if (!note) return;
  note.hidden = !text;
  note.textContent = text;
  note.dataset.tone = tone;
}

function later(ms: number) {
  clearTimeout(timer);
  timer = window.setTimeout(() => { run().catch(() => {}); }, ms);
}
// Called after every change to the job. Saving waits until the typing pauses.
export function jobChanged() {
  if (source && !switching && !blocked) later(800);
}

// One save at a time, in the order they were asked for.
function run(): Promise<void> {
  const next = chain.then(saveOnce);
  chain = next.catch(() => {});
  return next;
}

async function saveOnce() {
  if (!source || blocked || switching) return;
  const snap = source();
  if (!snap) return;
  let id = sessionStorage.getItem(ID);
  if (!id && snap.empty) return;
  const chosen = sessionStorage.getItem('jobMode') || sessionStorage.getItem(MODE);
  const body = { mode: chosen === 'single' ? 'single' : 'multiple', state: snap.state, summary: snap.summary };
  const text = JSON.stringify(body);
  try {
    if (!id || text !== lastBody) {
      show('Saving…');
      const res = await fetch(id ? `/api/jobs/${id}` : '/api/jobs', {
        method: id ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(id ? { ...body, rev: Number(sessionStorage.getItem(REV)) } : body),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409 || res.status === 404) {
        blocked = true;
        show(`Not saved: ${data.error}`, 'bad');
        return;
      }
      if (!res.ok) throw new Error(data.error || `the server answered ${res.status}`);
      if (!id) {
        id = String(data.id);
        sessionStorage.setItem(ID, id);
        sessionStorage.setItem(SENT, '[]');
      }
      sessionStorage.setItem(REV, String(data.rev));
      sessionStorage.setItem(MODE, body.mode);
      lastBody = text;
    }
    const sent = new Set<string>(JSON.parse(sessionStorage.getItem(SENT) || '[]'));
    for (const [key, url] of snap.images) {
      if (sent.has(key)) continue;
      show('Saving screenshots…');
      const blob = await (await fetch(url)).blob();
      const res = await fetch(`/api/jobs/${id}/images/${key}`, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: blob });
      if (!res.ok && res.status !== 400) throw new Error(`a screenshot could not be saved (${res.status})`);   // 400: not a picture, trying again cannot help
      sent.add(key);
      sessionStorage.setItem(SENT, JSON.stringify([...sent]));
    }
    show('✓ Saved', 'ok');
  } catch (error: any) {
    show(`Not saved yet: ${error.message}. Trying again…`, 'bad');
    later(5000);
    throw error;
  }
}

// Saves what is waiting, now. False: it could not be saved.
export async function flush(): Promise<boolean> {
  clearTimeout(timer);
  try { await run(); return !blocked; } catch { return false; }
}

// Before the open job leaves the screen. False: it could not be saved and the person wants to stay.
export async function leaveJob(): Promise<boolean> {
  if (await flush()) return true;
  return confirm('The open job could not be saved. If you go on, its last changes are lost.\n\nGo on anyway?');
}

// The job on screen is no longer a saved one: the next PO starts a new job.
export function detach() {
  clearTimeout(timer);
  [ID, REV, SENT, MODE].forEach((key) => sessionStorage.removeItem(key));
  blocked = false;
  lastBody = '';
  show('');
}

function putScreens(items: [IDBValidKey, Blob][]): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('markerMaking', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('screens');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const tx = request.result.transaction('screens', 'readwrite');
      const store = tx.objectStore('screens');
      store.clear();
      for (const [key, blob] of items) store.put(blob, key);
      tx.oncomplete = () => { request.result.close(); resolve(); };
      tx.onerror = () => { request.result.close(); reject(tx.error); };
    };
  });
}

// Opens a saved job on the Create job page, where it was left.
export async function openJob(id: number) {
  if (String(id) === openJobId() && !blocked) {   // it is already on the Create job page
    sessionStorage.setItem('jobMode', sessionStorage.getItem(MODE) || 'multiple');
    history.replaceState(null, '', '#/create');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    return;
  }
  if (!(await leaveJob())) return;
  const res = await fetch(`/api/jobs/${id}`);
  const job = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(job.error || `The job could not be opened (${res.status}).`);
  const have = new Set<string>(job.images);
  const screens: [IDBValidKey, Blob][] = [];
  const kinds: [string, string, (id: number) => IDBValidKey][] = [
    ['pos', 'po', (n) => n], ['boms', 'bom', (n) => `bom:${n}`], ['pats', 'pat', (n) => `pat:${n}`]];
  for (const [list, prefix, localKey] of kinds) {
    for (const item of job.state[list]) {
      const key = `${prefix}-${item.id}`;
      item.hasImage = have.has(key);
      if (!item.hasImage) continue;
      const picture = await fetch(`/api/jobs/${id}/images/${key}`);
      if (!picture.ok) throw new Error('A screenshot of this job could not be loaded. Try again.');
      screens.push([localKey(item.id), await picture.blob()]);
    }
  }
  clearTimeout(timer);
  switching = true;
  try {
    window.closeSheetTabs?.();   // open sheet tabs belong to the job that is leaving
    await putScreens(screens);
  } catch (error) {
    switching = false;
    throw error;
  }
  ['sheetFolds', 'poRows', 'poApproval', 'bomReady'].forEach((key) => sessionStorage.removeItem(key));
  sessionStorage.setItem('poState', JSON.stringify(job.state));
  sessionStorage.setItem('poStep', '4');   // goes back by itself to the last step that is open
  sessionStorage.setItem('jobMode', job.mode);
  sessionStorage.setItem(ID, String(job.id));
  sessionStorage.setItem(REV, String(job.rev));
  sessionStorage.setItem(SENT, JSON.stringify([...have]));
  sessionStorage.setItem(MODE, job.mode);
  history.replaceState(null, '', '#/create');
  location.reload();
}
