// The AI spend page (administrators only): what each user's screenshot reading and chat cost. See knowledge/ai-spend.md.
const q = (sel: string): any => document.querySelector(sel);
const KINDS = [['po', 'PO'], ['bom', 'BOM'], ['pattern', 'Pattern details'], ['chat', 'Chat']] as const;
let wired = false, asked = 0;

// Reading one screenshot costs cents or less, so small amounts keep four decimals.
function usd(n: number) {
  if (!n) return '$0.00';
  if (n < 0.0001) return 'under $0.0001';
  return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: n < 1 ? 4 : 2 });
}

function el(tag: string, className = '', text = '') {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
}

async function show() {
  const mine = ++asked;
  q('#spendError').textContent = '';
  try {
    const res = await fetch(`/api/spend?period=${encodeURIComponent(q('#spendPeriod').value)}`);
    const data = await res.json().catch(() => ({}));
    if (mine !== asked) return;   // another period was chosen meanwhile
    if (!res.ok) throw new Error(data.error || `The server answered ${res.status}.`);
    const users: any[] = data.users;
    const total = users.reduce((n, u) => n + u.total, 0), shots = users.reduce((n, u) => n + u.screenshots, 0);
    q('#spendTotal').textContent = usd(total);
    q('#spendShots').textContent = shots.toLocaleString();
    q('#spendAvg').textContent = shots ? usd((total - users.reduce((n, u) => n + u.chat, 0)) / shots) : '–';   // the chat is not a screenshot
    const most = Math.max(0, ...users.map((u) => u.total));
    q('#spendBars').replaceChildren(...users.map((u) => {
      const row = el('div', 'spendrow'), track = el('div', 'track');
      for (const [key, label] of KINDS) {
        if (!u[key] || !most) continue;
        const part = el('span', 'sp-' + key);
        part.style.width = `${(u[key] / most) * 100}%`;
        part.title = `${label}: ${usd(u[key])}`;
        track.append(part);
      }
      row.append(el('span', 'who', u.name || u.username || 'Unknown user'), track, el('span', 'amount', usd(u.total)));
      return row;
    }));
    q('#spendTable tbody').replaceChildren(...users.map((u) => {
      const tr = el('tr'), who = el('td');
      who.append(el('b', '', u.name || u.username || 'Unknown user'), el('small', '', u.username));
      tr.append(who);
      for (const [key] of KINDS) {
        const td = el('td'), n = u[`${key}_n`], what = key === 'chat' ? 'question' : 'screenshot';
        td.append(el('b', '', usd(u[key])), el('small', '', `${n.toLocaleString()} ${what}${n === 1 ? '' : 's'}`));
        tr.append(td);
      }
      const td = el('td');
      td.append(el('b', '', usd(u.total)), el('small', '', `${u.screenshots.toLocaleString()} ${u.screenshots === 1 ? 'screenshot' : 'screenshots'}`));
      tr.append(td);
      return tr;
    }));
  } catch (error: any) {
    if (mine === asked) q('#spendError').textContent = `The AI spend could not be loaded. ${error.message}`;
  }
}

export function loadSpend() {
  if (!wired) {
    wired = true;
    q('#spendPeriod').addEventListener('change', show);
    q('#spendRefresh').addEventListener('click', show);
  }
  show();
}
