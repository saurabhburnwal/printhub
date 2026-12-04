const PIN_KEY = 'printhub-pin';
const PRINTER_KEY = 'printhub-printer';
let pin = sessionStorage.getItem(PIN_KEY);
let printer = Number(localStorage.getItem(PRINTER_KEY)) || 1;
let timer = null;

function showConsole(printers) {
  document.getElementById('login-card').hidden = true;
  document.getElementById('console').hidden = false;
  if (printer > printers) printer = 1;
  const pick = document.getElementById('printer-pick');
  pick.replaceChildren(...Array.from({ length: printers }, (_, i) => {
    const btn = document.createElement('button');
    btn.textContent = `Printer ${i + 1}`;
    btn.className = i + 1 === printer ? 'on' : '';
    btn.addEventListener('click', () => {
      printer = i + 1;
      localStorage.setItem(PRINTER_KEY, String(printer));
      pick.querySelectorAll('button').forEach((b, j) => { b.className = j + 1 === printer ? 'on' : ''; });
    });
    return btn;
  }));
  refreshQueue();
  clearInterval(timer);
  timer = setInterval(refreshQueue, 4000);
}

function showLogin(message) {
  sessionStorage.removeItem(PIN_KEY);
  pin = null;
  clearInterval(timer);
  document.getElementById('console').hidden = true;
  document.getElementById('login-card').hidden = false;
  const err = document.getElementById('login-error');
  err.textContent = message || '';
  err.hidden = !message;
}

async function signIn(candidate) {
  const res = await api('api/operator/login', { method: 'POST', pin: candidate });
  if (!res.ok) {
    showLogin(res.status === 401 ? 'That PIN is not correct.' : (res.data?.error || 'Could not sign in.'));
    return;
  }
  pin = candidate;
  sessionStorage.setItem(PIN_KEY, pin);
  showConsole(res.data.printers);
}

function jobItem(j) {
  const li = document.createElement('li');
  const info = document.createElement('div');
  info.append(j.title);
  if (j.color) {
    const tag = document.createElement('em');
    tag.className = 'tag color';
    tag.textContent = 'Colour';
    info.append(tag);
  }
  if (j.duplex) {
    const tag = document.createElement('em');
    tag.className = 'tag duplex';
    tag.textContent = 'Double-sided';
    info.append(tag);
  }
  const who = document.createElement('small');
  who.textContent = ` ${j.name || 'Walk-in'} · ${j.pages} p × ${j.copies}`;
  info.append(document.createElement('br'), who);
  const pages = document.createElement('small');
  pages.textContent = `${j.printPages} pages · ${j.sheets} sheets · ${rupees(j.cost)}`;
  li.append(bold(j.job), info, pages);
  return li;
}

async function refreshQueue() {
  const res = await api('api/operator/queue', { pin });
  if (res.status === 401) { showLogin('Please sign in again.'); return; }
  const list = document.getElementById('jobs');
  if (!res.ok) {
    list.replaceChildren(emptyItem(res.data?.error || 'Queue not available.'));
    return;
  }
  const { jobs } = res.data;
  document.getElementById('queue-count').textContent = `${jobs.length} jobs`;
  if (jobs.length === 0) list.replaceChildren(emptyItem('No jobs waiting.'));
  else list.replaceChildren(...jobs.map(jobItem));
}

document.getElementById('login-form').addEventListener('submit', (event) => {
  event.preventDefault();
  signIn(document.getElementById('pin').value.trim());
  document.getElementById('pin').value = '';
});

document.getElementById('next-btn').addEventListener('click', async () => {
  const btn = document.getElementById('next-btn');
  const err = document.getElementById('next-error');
  btn.disabled = true;
  err.hidden = true;
  const res = await api('api/operator/next', { method: 'POST', pin, body: { printer } });
  btn.disabled = false;
  if (res.status === 401) { showLogin('Please sign in again.'); return; }
  if (!res.ok) {
    err.textContent = res.data?.error || 'Could not start the next job.';
    err.hidden = false;
    return;
  }
  const box = document.getElementById('last');
  box.hidden = false;
  const done = res.data.finished ? `${res.data.finished} is ready for collection. ` : '';
  if (!res.data.job) {
    document.getElementById('last-label').textContent = `Printer ${printer} is idle`;
    document.getElementById('last-job').textContent = '—';
    document.getElementById('last-meta').textContent = `${done}No jobs are waiting.`;
  } else {
    document.getElementById('last-label').textContent = `Started on printer ${res.data.printer}`;
    document.getElementById('last-job').textContent = res.data.job;
    const mins = Math.round(res.data.waitedSeconds / 60);
    document.getElementById('last-meta').textContent =
      `${done}${res.data.title} · ${res.data.printPages} pages · waited ${mins < 1 ? 'under a minute' : `${mins} min`}`;
  }
  refreshQueue();
});

document.getElementById('sign-out').addEventListener('click', () => showLogin());

(async () => {
  await loadShop();
  if (pin) signIn(pin);
})();
