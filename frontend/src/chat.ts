// The chat window (the Ask button at the top right). The server answers: see backend/chat.py and knowledge/chatbot.md.
// The chat is kept only while the page is open, so the next person to sign in does not see it.
import { openJob, openJobId } from './jobstore';

const q = (sel: string): any => document.querySelector(sel);
type Job = { job: number; contracts: string; style: string; pieces: number; status: string; made_by: string };
type Card = { type: 'jobs'; jobs: Job[] } | { type: 'sizes'; job: number; total: number; sizes: [string, number][] };
type Message = { role: 'user' | 'assistant'; text: string; cards?: Card[] };
let talk: Message[] = [];
let waiting = false;
const CARRY = 'chatCarry';   // the chat, kept over the page reload when a job is opened from a card

// Everything is put in as text: nothing from the AI or from a PO is run as HTML.
function el(tag: string, className = '', text = '') {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
}

function toEnd() { q('#chatLog').scrollTop = q('#chatLog').scrollHeight; }

function bubble(kind: string, text: string) {
  const row = el('div', `chatrow ${kind}`), message = el('div', `chatmsg ${kind}`, text);
  if (kind.startsWith('assistant')) row.append(el('span', 'chatbot', '✂️'));
  row.append(message);
  q('#chatLog').append(row);
  toEnd();
  return row;
}

async function open(job: Job) {
  const sure = await window.askBox({ title: `Open job ${job.job}?`, icon: 'info', tone: 'amber', ok: 'Open job',
    text: `${job.made_by ? `Made by ${job.made_by}. ` : ''}The job on screen is saved first.` });
  if (!sure) return;
  try {
    if (String(job.job) !== openJobId()) sessionStorage.setItem(CARRY, JSON.stringify(talk.slice(-10)));
    await openJob(job.job);
  } catch (error: any) {
    sessionStorage.removeItem(CARRY);
    bubble('error', error.message);
  }
}

function jobsCard(jobs: Job[]) {
  const card = el('div', 'chatcard jobs');
  for (const job of jobs) {
    const row = el('button', `chatjob ${job.status === 'Done' ? 'done' : ''}`) as HTMLButtonElement;
    row.type = 'button';
    row.title = 'Open this job';
    const head = el('span', 'chatjobhead');
    head.append(el('b', '', `Job ${job.job}`), el('span', 'chatpill', job.status === 'Done' ? '✅ Done' : `⏳ ${job.status}`));
    row.append(head, el('span', 'chatjobpo', job.contracts || 'No contract number yet'),
      el('span', 'chatjobfoot', `📦 ${job.pieces.toLocaleString()} pieces${job.style ? ` · style ${job.style}` : ''}`));
    // a Dashboard viewer has no Create job page, so nothing to open
    if (q('.navlink[data-page="create"]')?.hidden) row.disabled = true;
    else row.addEventListener('click', () => open(job));
    card.append(row);
  }
  return card;
}

// One bar per size, in the order of the PO table. The biggest is marked.
function sizesCard(data: { job: number; total: number; sizes: [string, number][] }) {
  const card = el('div', 'chatcard sizes'), most = Math.max(1, ...data.sizes.map(([, n]) => n));
  const head = el('div', 'chatsizehead');
  head.append(el('b', '', `📏 Job ${data.job} by size`), el('span', '', `${data.total.toLocaleString()} pieces`));
  card.append(head);
  for (const [name, n] of data.sizes) {
    const row = el('div', `chatsize ${n === most ? 'top' : ''}`), track = el('span', 'chattrack'), bar = el('span', 'chatbar');
    bar.style.width = `${(n / most) * 100}%`;
    track.append(bar);
    row.append(el('span', 'chatsizename', name), track, el('span', 'chatsizeqty', n.toLocaleString()));
    card.append(row);
  }
  return card;
}

function answer(message: Message) {
  const row = bubble('assistant', message.text);
  for (const card of message.cards || []) {
    q('#chatLog').append(card.type === 'jobs' ? jobsCard(card.jobs) : sizesCard(card));
  }
  return row;
}

function followUps(questions: string[]) {
  if (!questions.length) return;
  const box = el('div', 'chatnext');
  for (const text of questions) {
    const b = el('button', '', text) as HTMLButtonElement;
    b.type = 'button';
    b.addEventListener('click', () => ask(text));
    box.append(b);
  }
  q('#chatLog').append(box);
}

// The daily limit: the server counts and refuses; this only shows what is left.
let left = 1;
async function quota() {
  try {
    const res = await fetch('/api/chat');
    if (!res.ok) return;
    const data = await res.json();
    left = data.left;
    q('#chatLeft').textContent = left ? `${left} of ${data.limit} questions left today` : 'No questions left today. Come back tomorrow.';
    q('#chatLeft').classList.toggle('none', !left);
    q('#chatText').disabled = !left;
    q('#chatSend').disabled = waiting || !left;
  } catch { /* the number is only shown; asking still works */ }
}

async function ask(question: string) {
  const text = question.trim();
  if (!text || waiting) return;
  waiting = true;
  q('#chatSend').disabled = true;
  q('#chatEmpty').hidden = true;
  q('#chatText').value = '';
  document.querySelectorAll('.chatnext').forEach((e) => e.remove());
  const mine = talk;   // "New chat" makes another list: a late answer is then thrown away
  mine.push({ role: 'user', text });
  const asked = bubble('user', text), wait = bubble('assistant wait', '');
  wait.querySelector('.chatmsg').append(el('i'), el('i'), el('i'));
  wait.setAttribute('aria-label', 'Looking');
  try {
    const res = await fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: mine.slice(-10).map(({ role, text }) => ({ role, text })), job: openJobId() }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.answer) throw new Error(data.error || `The server answered ${res.status}.`);
    if (mine !== talk) return;
    const reply: Message = { role: 'assistant', text: String(data.answer).replace(/\*\*/g, ''), cards: data.cards };
    mine.push(reply);
    wait.remove();
    answer(reply);
    followUps(data.next || []);
    q('#chatLog').scrollTop = Math.max(0, asked.offsetTop - 12);   // a long answer is read from its start
  } catch (error: any) {
    if (mine !== talk) return;
    mine.pop();   // the question was not answered, so it is not sent again with the next one
    wait.remove();
    bubble('error', error.message);
    if (!q('#chatText').value) q('#chatText').value = text;
  } finally {
    if (mine === talk) { waiting = false; q('#chatSend').disabled = false; }
    quota();
  }
}

function show(open: boolean) {
  q('#chatPane').hidden = !open;
  q('#chatBtn').setAttribute('aria-expanded', String(open));
  if (open) { q('#chatText').focus(); quota(); }
}

q('#chatBtn').addEventListener('click', () => show(q('#chatPane').hidden));
q('#chatClose').addEventListener('click', () => show(false));
q('#chatPane').addEventListener('keydown', (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); show(false); } });
q('#chatNew').addEventListener('click', () => {
  talk = []; waiting = false;
  q('#chatSend').disabled = !left;
  q('#chatLog').replaceChildren(q('#chatEmpty'));
  q('#chatEmpty').hidden = false;
  q('#chatText').focus();
});
q('#chatForm').addEventListener('submit', (e: Event) => { e.preventDefault(); ask(q('#chatText').value); });
q('#chatText').addEventListener('keydown', (e: KeyboardEvent) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(q('#chatText').value); }
});
document.querySelectorAll('#chatEmpty button').forEach((b: any) => b.addEventListener('click', () => ask(b.dataset.ask)));

// A job was opened from a card and the page reloaded: put the chat back, once.
const carried = sessionStorage.getItem(CARRY);
sessionStorage.removeItem(CARRY);
if (carried) {
  talk = JSON.parse(carried);
  q('#chatEmpty').hidden = true;
  for (const message of talk) message.role === 'user' ? bubble('user', message.text) : answer(message);
  show(true);
  toEnd();
}
