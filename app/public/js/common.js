// Helpers shared by all PrintHub pages. URLs are relative so the pages also
// work behind kubectl port-forward.

async function api(path, { method = 'GET', body, pin } = {}) {
  const headers = { Accept: 'application/json' };
  if (body) headers['Content-Type'] = 'application/json';
  if (pin) headers['X-Operator-Pin'] = pin;
  try {
    const res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
    let data = null;
    try { data = await res.json(); } catch { /* empty body */ }
    const [version, sha] = (res.headers.get('X-App-Version') || '').split('+');
    showServedBy(res.headers.get('X-Served-By'), res.headers.get('X-Served-Node'), version, sha);
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: { error: 'Cannot reach the print shop server.' } };
  }
}

let shop = null;

async function loadShop() {
  const res = await api('api/info');
  if (!res.ok) return null;
  shop = res.data;
  document.querySelectorAll('[data-shop-name]').forEach((el) => { el.textContent = shop.shopName; });
  document.querySelectorAll('[data-shop-tagline]').forEach((el) => { el.textContent = shop.shopTagline; });
  document.title = `${document.title.split(' · ')[0]} · ${shop.shopName}`;
  return shop;
}

// Footer: the pod, node and version that answered the latest request.
function showServedBy(pod, node, version, sha) {
  const footer = document.getElementById('served-by');
  if (!footer || !pod) return;
  if (version) footer.dataset.version = version;
  if (sha) footer.dataset.sha = sha;
  footer.replaceChildren();
  const left = document.createElement('span');
  left.append('Answered by pod ', bold(pod), ' on node ', bold(node || '?'));
  const right = document.createElement('span');
  right.append('PrintHub ', bold(`v${footer.dataset.version || '?'}`), ' · build ', bold(footer.dataset.sha || '?'));
  footer.append(left, right);
}

function bold(text) {
  const b = document.createElement('b');
  b.textContent = text;
  return b;
}

function rupees(n) {
  return `₹${Number(n || 0).toLocaleString('en-IN')}`;
}

function waitText(min) {
  if (!min) return 'Next';
  return `~${min} min`;
}

function emptyItem(text) {
  const li = document.createElement('li');
  li.className = 'empty';
  li.textContent = text;
  return li;
}
