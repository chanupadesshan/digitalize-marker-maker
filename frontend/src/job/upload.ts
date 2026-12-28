// Uploading and reading the PO screenshots.
import { splitPicture } from '../splitpo';
import { $ } from './basics';
import { saveImage } from './saved';
import { render } from './po-table';
import { tellBox } from './sheet-page';
import { S } from './state';

let running = 0;
export const waiting = [];

// A Single PO job is the same four steps, with one PO.
export const singleJob = () => sessionStorage.getItem('jobMode') === 'single';
export const tellOnePo = () => tellBox('This is a Single PO job', 'It takes one PO. To use another PO, remove this one first. For several POs together, press Change PO type and choose Multiple POs.', 'amber');
export function applyJobMode() {
  const one = singleJob();
  $('jobTitle').textContent = one ? 'Single PO job' : 'Multiple POs job';
  $('step1Sub').textContent = one ? 'Upload the PO screenshot, then press Check table and compare it with the screenshot.'
    : 'Upload one screenshot per PO, then press Check table and go through every PO against its screenshot.';
  $('dropTitle').textContent = one ? 'Drop the PO screenshot here' : 'Drop PO screenshots here';
  $('dropSub').textContent = `or click to choose, or paste with Ctrl+V · ${one ? 'one PO' : 'one or several POs in a picture'} · PNG or JPG`;
  $('file').multiple = !one;
}

export function addFiles(files) {
  if (singleJob()) {
    const images = files.filter((f) => /^image\//.test(f.type));
    if (images.length && images.length + S.pos.length + S.jobs.filter((j) => j.status !== 'failed').length > 1) return void tellOnePo();
  }
  for (const file of files) {
    if (!/^image\//.test(file.type)) continue;
    const job = { id: S.nextId++, name: file.name || 'pasted screenshot', status: 'waiting', error: '' };
    S.jobs.push(job);
    if (singleJob()) waiting.push({ file, job });
    else queueCut(file, job);
  }
  pump();
  render();
}

// A picture that holds several POs is cut first, so that each PO gets its own screenshot and is read on its own.
async function queueCut(file, job) {
  const parts = await splitPicture(file);
  if (!S.jobs.includes(job)) return;   // the job was cleared in the meantime
  if (parts.length < 2) waiting.push({ file, job });
  else {
    S.jobs = S.jobs.filter((j) => j !== job);
    for (const part of parts) {
      const own = { id: S.nextId++, name: part.name, status: 'waiting', error: '' };
      S.jobs.push(own);
      waiting.push({ file: part, job: own });
    }
    tellBox(`${parts.length} POs found in your picture`, 'Each one gets its own screenshot and row. Check that none is missing.', 'info');
  }
  pump();
  render();
}

function pump() {
  while (running < S.workers && waiting.length) {
    const { file, job } = waiting.shift();
    running++;
    job.status = 'reading';
    readFile(file, job).finally(() => { running--; pump(); });
  }
}

async function readFile(file, job) {
  try {
    const response = await fetch('/api/read', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
    const reply = await response.json();
    if (!response.ok) throw new Error(reply.error);
    if (!S.jobs.includes(job)) return;   // the job was cleared while this was being read
    // One picture can hold several POs (copied together from Excel): each becomes its own row.
    const found = reply.orders || [reply];
    const many = found.length > 1;
    if (many && singleJob()) throw new Error(`This picture has ${found.length} POs. A Single PO job takes one: choose Multiple POs.`);
    const picture = many ? `pic${S.nextId++}` : undefined;
    found.forEach((po, i) => {
      Object.assign(po, { id: S.nextId++, image: URL.createObjectURL(file), name: many ? `${job.name} · PO ${i + 1}` : job.name, picture });
      S.pos.push(po);
      saveImage(po.id, file);
    });
    S.jobs = S.jobs.filter((j) => j !== job);
    if (many) tellBox(`${found.length} POs read from one picture`,
      `Check that none is missing: ${found.map((po) => po.contract || '?').join(', ')}. Then check the numbers against the picture.`, 'info');
  } catch (error) {
    job.status = 'failed';
    job.error = error.message;
  }
  render();
}
