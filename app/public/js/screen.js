const shown = {};

function tick() {
  document.getElementById('clock').textContent = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
}

async function refresh() {
  const res = await api('api/board');
  const notice = document.getElementById('board-error');
  if (!res.ok) {
    notice.textContent = res.data?.error || 'The print queue is not available right now.';
    notice.hidden = false;
    return;
  }
  notice.hidden = true;

  document.getElementById('tiles').replaceChildren(...res.data.printers.map((p) => {
    const tile = document.createElement('article');
    tile.className = 'tile';
    const label = document.createElement('p');
    label.textContent = `Printer ${p.printer}`;
    const job = bold(p.job || 'idle');
    if (!p.job) { job.className = 'idle'; tile.classList.add('off'); }
    // flash a tile when its printer starts a new job
    if (p.job && shown[p.printer] && shown[p.printer] !== p.job) tile.classList.add('flash');
    shown[p.printer] = p.job;
    tile.append(label, job);
    return tile;
  }));

  const next = document.getElementById('next-list');
  if (res.data.next.length === 0) next.replaceChildren(emptyItem('Queue is empty'));
  else {
    next.replaceChildren(...res.data.next.map((id, i) => {
      const li = document.createElement('li');
      const pos = document.createElement('span');
      pos.textContent = i === 0 ? 'next' : `#${i + 1}`;
      li.append(id, pos);
      return li;
    }));
  }

  const ready = document.getElementById('ready-list');
  if (res.data.ready.length === 0) ready.replaceChildren(emptyItem('Nothing to collect yet'));
  else {
    ready.replaceChildren(...res.data.ready.map((id) => {
      const li = document.createElement('li');
      const hint = document.createElement('span');
      hint.textContent = 'collect';
      li.append(id, hint);
      return li;
    }));
  }

  document.getElementById('b-waiting').textContent = res.data.waitingJobs;
  document.getElementById('b-pages').textContent = res.data.waitingPages;
  document.getElementById('b-printed').textContent = res.data.printedJobs;
  document.getElementById('b-avg').textContent = `${res.data.avgWaitMinutes} min`;
}

(async () => {
  tick();
  setInterval(tick, 10000);
  await loadShop();
  refresh();
  setInterval(refresh, 3000);
})();
