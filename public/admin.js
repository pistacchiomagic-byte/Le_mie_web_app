// Area admin: login, elenco app, aggiunta/modifica/eliminazione,
// caricamento icona (file dal telefono/computer, con anteprima)
// oppure icona da indirizzo web.
const $ = (id) => document.getElementById(id);
let uploadedIcon = '';   // percorso '/icons/...' dell'immagine appena caricata
let currentIcon = '';    // icona salvata dell'app in modifica (o '')

async function api(path, options = {}) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...options });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ('Errore ' + res.status));
  return data;
}

function showError(id, msg) {
  const el = $(id);
  el.textContent = msg || '';
  el.hidden = !msg;
}

// ---------- Anteprima icona ----------
function setPreview(src, name) {
  const box = $('icon-preview');
  const parent = box.parentNode;
  let el;
  if (src) {
    el = document.createElement('img');
    el.className = 'icon';
    el.alt = '';
    el.src = src;
    el.onerror = () => setPreview('', name);
  } else {
    el = document.createElement('div');
    el.className = 'icon placeholder';
    el.setAttribute('aria-hidden', 'true');
    el.textContent = (name || '?').trim().charAt(0).toUpperCase() || '?';
  }
  el.id = 'icon-preview';
  parent.replaceChild(el, box);
  $('icon-remove').hidden = !(uploadedIcon || currentIcon || $('app-icon-url').value.trim());
}

function effectiveIcon() {
  return uploadedIcon || $('app-icon-url').value.trim() || currentIcon || '';
}

// ---------- Sessione ----------
async function init() {
  const me = await api('/api/me').catch(() => ({ admin: false }));
  $('login-box').hidden = !!me.admin;
  $('admin-box').hidden = !me.admin;
  if (me.admin) {
    loadAdminApps();
    loadAdminCodici();
  }
}

$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  showError('login-error', '');
  try {
    await api('/api/login', {
      method: 'POST',
      body: JSON.stringify({ email: $('login-email').value, password: $('login-password').value })
    });
    $('login-password').value = '';
    init();
  } catch (err) { showError('login-error', err.message); }
});

$('forgot-link').addEventListener('click', (e) => {
  e.preventDefault();
  $('forgot-box').hidden = !$('forgot-box').hidden;
});

$('logout-btn').addEventListener('click', async () => {
  await api('/api/logout', { method: 'POST' }).catch(() => {});
  location.reload();
});

// ---------- Icona: upload e URL ----------
// Riduce l'immagine a max 256px (canvas) prima dell'invio: l'icona viene
// salvata dentro i dati dell'app come data URI e sincronizzata su GitHub,
// quindi deve restare piccola. SVG/GIF/ICO o errori: file originale.
async function downscaleIcon(file) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return file;
  try {
    const url = URL.createObjectURL(file);
    const img = await new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = rej;
      i.src = url;
    });
    const scale = Math.min(1, 256 / Math.max(img.naturalWidth, img.naturalHeight));
    if (scale >= 1 && file.size <= 100 * 1024) { URL.revokeObjectURL(url); return file; }
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    URL.revokeObjectURL(url);
    const type = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
    const blob = await new Promise(res => canvas.toBlob(res, type, 0.85));
    return blob || file;
  } catch { return file; }
}

$('app-icon-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  // Anteprima immediata dal file scelto, prima ancora del caricamento.
  setPreview(URL.createObjectURL(file), $('app-name').value);
  try {
    const form = new FormData();
    form.append('icon', await downscaleIcon(file));
    const res = await fetch('/api/admin/upload-icon', { method: 'POST', body: form });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ('Errore ' + res.status));
    uploadedIcon = data.icon;
    $('app-icon-url').value = '';
    setPreview(uploadedIcon, $('app-name').value);
  } catch (err) {
    uploadedIcon = '';
    showError('form-error', err.message);
    setPreview(effectiveIcon(), $('app-name').value);
  }
});

$('app-icon-url').addEventListener('input', () => {
  if ($('app-icon-url').value.trim()) uploadedIcon = '';
  setPreview(effectiveIcon(), $('app-name').value);
});
$('app-name').addEventListener('input', () => setPreview(effectiveIcon(), $('app-name').value));
$('icon-remove').addEventListener('click', () => {
  uploadedIcon = '';
  currentIcon = '';
  $('app-icon-url').value = '';
  $('app-icon-file').value = '';
  setPreview('', $('app-name').value);
});

// ---------- Elenco e salvataggio ----------
async function loadAdminApps() {
  const box = $('admin-apps');
  const data = await api('/api/admin/apps');
  const apps = data.apps || [];
  $('admin-empty').hidden = apps.length > 0;
  box.textContent = '';
  for (const app of apps) {
    const row = document.createElement('div');
    row.className = 'admin-row';

    if (app.icon) {
      const img = document.createElement('img');
      img.className = 'icon small-icon';
      img.src = app.icon;
      img.alt = '';
      img.onerror = () => { img.style.display = 'none'; };
      row.appendChild(img);
    } else {
      const ph = document.createElement('div');
      ph.className = 'icon placeholder small-icon';
      ph.textContent = (app.name || '?').trim().charAt(0).toUpperCase() || '?';
      row.appendChild(ph);
    }

    const info = document.createElement('div');
    info.className = 'admin-info';
    const name = document.createElement('strong');
    name.textContent = app.name;
    const link = document.createElement('a');
    link.href = app.url;
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = app.url;
    info.append(name, document.createElement('br'), link);
    row.appendChild(info);

    const edit = document.createElement('button');
    edit.className = 'btn secondary';
    edit.textContent = 'Modifica';
    edit.addEventListener('click', () => startEdit(app));
    const del = document.createElement('button');
    del.className = 'btn danger';
    del.textContent = 'Elimina';
    del.addEventListener('click', async () => {
      if (!confirm('Eliminare «' + app.name + '»?')) return;
      await api('/api/admin/apps/' + encodeURIComponent(app.id), { method: 'DELETE' });
      if ($('app-id').value === app.id) resetForm();
      loadAdminApps();
    });
    row.append(edit, del);
    box.appendChild(row);
  }
}

function resetForm() {
  $('app-form').reset();
  $('app-id').value = '';
  uploadedIcon = '';
  currentIcon = '';
  $('form-title').textContent = 'Aggiungi una nuova app';
  $('save-btn').textContent = 'Salva app';
  $('cancel-edit').hidden = true;
  showError('form-error', '');
  $('form-ok').hidden = true;
  setPreview('', '');
}

function startEdit(app) {
  resetForm();
  $('app-id').value = app.id;
  $('app-name').value = app.name || '';
  $('app-url').value = app.url || '';
  $('app-description').value = app.description || '';
  $('app-price').value = app.price || '';
  currentIcon = app.icon || '';
  if (currentIcon && !currentIcon.startsWith('/icons/') && !currentIcon.startsWith('data:')) $('app-icon-url').value = currentIcon;
  $('form-title').textContent = 'Modifica app';
  $('save-btn').textContent = 'Salva modifiche';
  $('cancel-edit').hidden = false;
  setPreview(currentIcon, app.name);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
$('cancel-edit').addEventListener('click', resetForm);

$('app-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  showError('form-error', '');
  $('form-ok').hidden = true;
  const id = $('app-id').value;
  const payload = {
    name: $('app-name').value,
    url: $('app-url').value,
    description: $('app-description').value,
    price: $('app-price').value,
    icon: effectiveIcon()
  };
  try {
    if (id) await api('/api/admin/apps/' + encodeURIComponent(id), { method: 'PUT', body: JSON.stringify(payload) });
    else await api('/api/admin/apps', { method: 'POST', body: JSON.stringify(payload) });
    resetForm();
    const ok = $('form-ok');
    ok.textContent = 'Fatto! L\'app è già visibile nella pagina pubblica.';
    ok.hidden = false;
    loadAdminApps();
  } catch (err) { showError('form-error', err.message); }
});

// ---------- Codici di accesso ----------
async function loadAdminCodici() {
  const box = $('admin-codici');
  const data = await api('/api/admin/codici');
  const codici = data.codici || [];
  box.textContent = '';
  for (const codice of codici) {
    const row = document.createElement('div');
    row.className = 'admin-row';
    const info = document.createElement('div');
    info.className = 'admin-info';
    const titolo = document.createElement('strong');
    titolo.textContent = codice.titolo;
    info.appendChild(titolo);
    const note = document.createElement('div');
    note.className = 'admin-note';
    (codice.note || '').split('\n').forEach((riga, i) => {
      if (i > 0) note.appendChild(document.createElement('br'));
      note.appendChild(document.createTextNode(riga));
    });
    info.appendChild(note);
    row.appendChild(info);
    const edit = document.createElement('button');
    edit.className = 'btn secondary';
    edit.textContent = 'Modifica';
    edit.addEventListener('click', () => startEditCodice(codice));
    const del = document.createElement('button');
    del.className = 'btn danger';
    del.textContent = 'Elimina';
    del.addEventListener('click', async () => {
      if (!confirm('Eliminare «' + codice.titolo + '»?')) return;
      await api('/api/admin/codici/' + encodeURIComponent(codice.id), { method: 'DELETE' });
      if ($('codice-id').value === codice.id) resetCodiceForm();
      loadAdminCodici();
    });
    row.append(edit, del);
    box.appendChild(row);
  }
}
function resetCodiceForm() {
  $('codice-form').reset();
  $('codice-id').value = '';
  $('save-codice-btn').textContent = 'Salva scheda';
  $('cancel-codice-edit').hidden = true;
  showError('codice-form-error', '');
  $('codice-form-ok').hidden = true;
}

function startEditCodice(codice) {
  resetCodiceForm();
  $('codice-id').value = codice.id;
  $('codice-titolo').value = codice.titolo || '';
  $('codice-note').value = codice.note || '';
  $('save-codice-btn').textContent = 'Salva modifiche';
  $('cancel-codice-edit').hidden = false;
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
$('cancel-codice-edit').addEventListener('click', resetCodiceForm);

$('codice-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  showError('codice-form-error', '');
  $('codice-form-ok').hidden = true;
  const id = $('codice-id').value;
  const payload = { titolo: $('codice-titolo').value, note: $('codice-note').value };
  try {
    if (id) await api('/api/admin/codici/' + encodeURIComponent(id), { method: 'PUT', body: JSON.stringify(payload) });
    else await api('/api/admin/codici', { method: 'POST', body: JSON.stringify(payload) });
    resetCodiceForm();
    const ok = $('codice-form-ok');
    ok.textContent = 'Fatto! La scheda è salvata.';
    ok.hidden = false;
    loadAdminCodici();
  } catch (err) { showError('codice-form-error', err.message); }
});


  init();
