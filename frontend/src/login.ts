const $ = (id: string): any => document.getElementById(id);

$('toggle').addEventListener('click', () => {
  const show = $('password').type === 'password';
  $('password').type = show ? 'text' : 'password';
  $('toggle').setAttribute('aria-pressed', String(show));
  $('toggle').setAttribute('aria-label', show ? 'Hide password' : 'Show password');
});

$('form').addEventListener('submit', async (e: Event) => {
  e.preventDefault();
  $('err').textContent = '';
  if (!$('username').value.trim() || !$('password').value) { $('err').textContent = 'Enter your username and password.'; return; }
  $('go').disabled = true;
  try {
    const res = await fetch('/api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: $('username').value.trim(), password: $('password').value, remember: $('remember').checked }),
    });
    if (res.ok) { location.replace('/'); return; }
    $('err').textContent = (await res.json().catch(() => ({}))).error || 'Could not sign in.';
  } catch {
    $('err').textContent = 'Could not reach the server.';
  }
  $('go').disabled = false;
});

export {};
