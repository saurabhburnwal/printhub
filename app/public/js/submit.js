const form = document.getElementById('job-form');
const jobCard = document.getElementById('job-card');
const slip = document.getElementById('slip');
const formError = document.getElementById('form-error');
const SAVED = 'printhub-job';

function readForm() {
  return {
    title: document.getElementById('title').value,
    name: document.getElementById('name').value,
    pages: Number(document.getElementById('pages').value),
    copies: Number(document.getElementById('copies').value),
    color: form.querySelector('input[name=mode]:checked').value === 'color',
    duplex: document.getElementById('duplex').checked,
  };
}

function updateQuote() {
  if (!shop) return;
  const job = readForm();
  const sides = (job.pages || 0) * (job.copies || 0);
  const rate = job.color ? shop.prices.color : shop.prices.bw;
  const sheets = job.duplex ? Math.ceil((job.pages || 0) / 2) * (job.copies || 0) : sides;
  document.getElementById('quote').replaceChildren(
    'Estimated cost: ', bold(rupees(sides * rate)), ` (${sides} printed pages × ${rupees(rate)}) · `,
    bold(`${sheets} sheet${sheets === 1 ? '' : 's'}`), job.duplex ? ' of paper, double-sided' : ' of paper',
  );
}

function showSlip(id, title) {
  jobCard.hidden = true;
  slip.hidden = false;
  document.getElementById('slip-number').textContent = id;
  if (title !== undefined) document.getElementById('slip-title').textContent = title;
}

function renderStatus(data) {
  const status = document.getElementById('slip-status');
  slip.classList.remove('printing', 'ready');
  document.getElementById('slip-cost').textContent = rupees(data.cost);
  if (data.status === 'printing' || data.status === 'ready') {
    slip.classList.add(data.status);
    status.textContent = data.status === 'printing'
      ? `Printing now on Printer ${data.printer}`
      : `Ready - collect it at Printer ${data.printer}`;
    document.getElementById('slip-ahead').textContent = '0';
    document.getElementById('slip-pages').textContent = '0';
    document.getElementById('slip-wait').textContent = data.status === 'ready' ? 'Done' : 'Now';
    return;
  }
  status.textContent = data.ahead === 0 ? 'You are next in the queue' : 'Waiting in the queue';
  document.getElementById('slip-ahead').textContent = String(data.ahead);
  document.getElementById('slip-pages').textContent = String(data.pagesAhead);
  document.getElementById('slip-wait').textContent = waitText(data.estimatedWaitMinutes);
}

async function refreshSlip() {
  const id = localStorage.getItem(SAVED);
  if (!id) return;
  const res = await api(`api/jobs/${encodeURIComponent(id)}`);
  if (res.status === 404) { resetSlip(); return; }
  if (res.ok) renderStatus(res.data);
}

function resetSlip() {
  localStorage.removeItem(SAVED);
  slip.hidden = true;
  jobCard.hidden = false;
}

form.addEventListener('input', updateQuote);
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = document.getElementById('send-btn');
  button.disabled = true;
  formError.hidden = true;
  const job = readForm();
  const res = await api('api/jobs', { method: 'POST', body: job });
  button.disabled = false;
  if (!res.ok) {
    formError.textContent = res.data?.error || 'Could not send the job. Please try again.';
    formError.hidden = false;
    return;
  }
  localStorage.setItem(SAVED, res.data.job);
  form.reset();
  updateQuote();
  showSlip(res.data.job, `${job.title.trim()} · ${job.pages} page(s) × ${job.copies}${job.color ? ' · colour' : ''}${job.duplex ? ' · double-sided' : ''}`);
  document.getElementById('slip-sheets').textContent = String(res.data.sheets);
  renderStatus({ status: 'queued', ...res.data });
  refreshPrinters();
});

document.getElementById('new-job').addEventListener('click', resetSlip);

async function refreshPrinters() {
  const res = await api('api/board');
  const notice = document.getElementById('board-error');
  if (!res.ok) {
    notice.textContent = res.data?.error || 'The print queue is not available right now.';
    notice.hidden = false;
    return;
  }
  notice.hidden = true;
  document.getElementById('printers').replaceChildren(...res.data.printers.map((p) => {
    const li = document.createElement('li');
    if (p.job) li.className = 'busy';
    const label = document.createElement('span');
    label.textContent = `Printer ${p.printer}`;
    const right = p.job ? bold(p.job) : document.createElement('small');
    if (!p.job) right.textContent = 'idle';
    li.append(label, right);
    return li;
  }));
  document.getElementById('s-waiting').textContent = res.data.waitingJobs;
  document.getElementById('s-pages').textContent = res.data.waitingPages;
  document.getElementById('s-printed').textContent = res.data.printedJobs;
}

(async () => {
  await loadShop();
  if (shop) {
    document.getElementById('prices').textContent =
      `Rates: ${rupees(shop.prices.bw)} per black & white page, ${rupees(shop.prices.color)} per colour page.`;
  }
  updateQuote();
  const saved = localStorage.getItem(SAVED);
  if (saved) { showSlip(saved); refreshSlip(); }
  refreshPrinters();
  setInterval(() => { refreshPrinters(); refreshSlip(); }, 4000);
})();
