// Le mie web app — Magia con gli smartphone venti punto ventisette.
// Versione autonoma per Render.
// Node.js solo con moduli standard: nessuna dipendenza da installare.
// Pagina pubblica: chiunque puo' vedere l'elenco delle app e aprirle.
// Area admin (/admin): accesso solo con email + password lette dalle
// variabili d'ambiente ADMIN_EMAIL e ADMIN_PASSWORD (impostate su Render,
// MAI scritte nel codice). Da li' si aggiungono/modificano/eliminano le app
// inserendo nome + link (descrizione facoltativa) e, se vuole, l'icona
// dell'app: immagine caricata dal telefono/computer (salvata in
// data/icons/ e servita da /icons/...) oppure indirizzo web di un'icona.
// Dati salvati in data/apps.json (file JSON sul disco del server,
// cartella modificabile con la variabile DATA_DIR).
//
// PERSISTENZA (fix 2026-12-14): sul piano gratuito di Render il disco
// NON e' persistente: a ogni riavvio/deploy data/apps.json e le icone
// sparivano. Ora, se su Render e' impostata la variabile GITHUB_TOKEN
// (token GitHub fine-grained, solo questo repo, permesso Contents
// Read/Write), il server sincronizza i dati sul repository GitHub
// stesso, su un branch dati separato (default: dati-app, cosi' i commit
// dei dati NON fanno partire un nuovo deploy, che su Render parte solo
// dal branch principale):
//   - all'avvio: se il branch dati non esiste lo crea dal branch
//     principale; poi scarica data/apps.json dal branch dati e lo usa
//     come fonte principale (il disco locale e' solo una cache);
//   - a ogni salvataggio: riscrive il file locale e fa commit del
//     nuovo data/apps.json sul branch dati.
// Le icone caricate non sono piu' file sul disco: vengono ridotte lato
// client (max 256px) e salvate DENTRO apps.json come data URI
// (data:image/...;base64,...), cosi' viaggiano insieme all'elenco e
// non si perdono piu'. Senza GITHUB_TOKEN il comportamento resta quello
// vecchio (solo disco locale, NON persistente su Render free).
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'apps.json');
const ICONS_DIR = path.join(DATA_DIR, 'icons');
const ICON_MAX_BYTES = 2 * 1024 * 1024; // icona: max 2 MB
const ICON_TYPES = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif', 'image/svg+xml': '.svg', 'image/x-icon': '.ico' };

// Email admin: quella impostata su Render; se manca, usa comunque
// l'email del proprietario (pubblica, e' nei contatti della pagina),
// cosi' l'accesso dipende solo dalla password.
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'pistacchiomagic@gmail.com').trim().toLowerCase();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
// Segreto per firmare il cookie di sessione. Su Render viene generato da
// render.yaml (SESSION_SECRET); in locale, se manca, se ne crea uno casuale
// a ogni avvio (le sessioni si chiudono riavviando il server).
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const SESSION_MS = 1000 * 60 * 60 * 12; // sessione admin: 12 ore

// ---------- Persistenza esterna gratuita su GitHub ----------
// Il token NON e' mai scritto nel codice: vive solo nelle variabili
// d'ambiente di Render (GITHUB_TOKEN, sync: false in render.yaml).
const GITHUB_TOKEN = process.env.GITHUB_TOKEN || '';
const GITHUB_REPO = process.env.GITHUB_REPO || 'pistacchiomagic-byte/Le_mie_web_app';
const GITHUB_DATA_BRANCH = process.env.GITHUB_DATA_BRANCH || 'dati-app';
const GITHUB_SOURCE_BRANCH = process.env.GITHUB_SOURCE_BRANCH || 'main';
const GITHUB_DATA_PATH = process.env.GITHUB_DATA_PATH || 'data/apps.json';
const GITHUB_API = (process.env.GITHUB_API || 'https://api.github.com').replace(/\/+$/, '');
const githubEnabled = () => !!GITHUB_TOKEN;
if (!githubEnabled()) {
  console.warn('ATTENZIONE: GITHUB_TOKEN non impostata: i dati restano SOLO sul disco locale ' +
    'e su Render (piano gratuito) si perdono a ogni riavvio/deploy. Vedi README, sezione Persistenza.');
}

// ---------- Persistenza Neon Postgres (DATABASE_URL) ----------
// Se su Render e' impostata DATABASE_URL (connection string del progetto
// Neon «pistacchio-apps», MAI scritta nel codice), l'elenco app viene
// salvato su Neon Postgres (tabella «apps», vedi neon-db.js) e Neon e'
// la fonte principale all'avvio. Se DATABASE_URL NON e' impostata il
// comportamento e' ESATTAMENTE quello di prima (GitHub + disco locale):
// il deploy di questa versione non rompe nulla prima che la variabile
// venga impostata su Render.
const neonDb = require('./neon-db');
const DATABASE_URL = process.env.DATABASE_URL || '';
let pgPool = null;
const pgEnabled = () => !!pgPool;
if (DATABASE_URL) {
  try {
    const { Pool } = require('pg');
    const needsSsl = /sslmode=require/i.test(DATABASE_URL) || /\.neon\.tech/i.test(DATABASE_URL);
    pgPool = new Pool({ connectionString: DATABASE_URL, ...(needsSsl ? { ssl: { rejectUnauthorized: false } } : {}) });
    pgPool.on('error', e => console.error('Neon: errore del pool Postgres:', e.message));
    console.log('Neon: DATABASE_URL presente, persistenza Postgres attiva (tabella apps).');
  } catch (e) {
    console.error('Neon: impossibile inizializzare Postgres (' + e.message + '): uso GitHub/disco come prima.');
    pgPool = null;
  }
}

if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
  console.warn('ATTENZIONE: ADMIN_EMAIL e/o ADMIN_PASSWORD non impostate: ' +
    'l\'area admin restera\' inaccessibile finche\' non le imposti (su Render: Environment).');
}

// ---------- Dati ----------
function defaultData() {
  // Pagina dedicata solo alla magia: nessuna app pre-caricata.
  return { apps: [], codici: [] };
}

function loadData() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(DATA_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
      if (parsed && Array.isArray(parsed.apps)) {
        // Rimuove l'eventuale vecchia app di esempio «Uniamoci»:
        // questa pagina e' solo per le app di magia.
        return { apps: parsed.apps.filter(a => a.id !== 'esempio-uniamoci'), codici: [] };
      }
    }
  } catch (e) { console.error('Errore lettura dati:', e.message); }
  const d = defaultData();
  saveLocal(d); // solo locale: all'avvio la push su GitHub non e' ancora pronta
  return d;
}
let db = loadData();

function saveLocal(data = db) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = DATA_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ apps: data.apps }, null, 2));
    fs.renameSync(tmp, DATA_FILE);
  } catch (e) { console.error('Errore salvataggio dati:', e.message); }
}

function saveData(data = db) {
  saveLocal(data);
  scheduleGithubPush();
  scheduleNeonPush();
}

// ---------- Sincronizzazione GitHub (Contents API, solo moduli standard) ----------
async function githubRequest(method, apiPath, body, raw = false) {
  const res = await fetch(GITHUB_API + apiPath, {
    method,
    headers: {
      'Authorization': 'Bearer ' + GITHUB_TOKEN,
      'Accept': raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'le-mie-web-app-server',
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  return res;
}

// Assicura che il branch dati esista: se manca, lo crea dalla testa
// del branch principale del repository.
async function ensureDataBranch() {
  const ref = await githubRequest('GET', `/repos/${GITHUB_REPO}/git/ref/heads/${GITHUB_DATA_BRANCH}`);
  if (ref.ok) return true;
  if (ref.status !== 404) { console.error('GitHub: controllo branch dati, HTTP', ref.status); return false; }
  const main = await githubRequest('GET', `/repos/${GITHUB_REPO}/git/ref/heads/${GITHUB_SOURCE_BRANCH}`);
  if (!main.ok) { console.error('GitHub: branch principale non trovato, HTTP', main.status); return false; }
  const mainJson = await main.json();
  const created = await githubRequest('POST', `/repos/${GITHUB_REPO}/git/refs`, {
    ref: 'refs/heads/' + GITHUB_DATA_BRANCH, sha: mainJson.object.sha
  });
  if (!created.ok && created.status !== 422) { console.error('GitHub: creazione branch dati fallita, HTTP', created.status); return false; }
  console.log('GitHub: branch dati «' + GITHUB_DATA_BRANCH + '» pronto.');
  return true;
}

// Scarica data/apps.json dal branch dati. Ritorna null se non esiste.
async function pullFromGithub() {
  const res = await githubRequest('GET',
    `/repos/${GITHUB_REPO}/contents/${GITHUB_DATA_PATH}?ref=${encodeURIComponent(GITHUB_DATA_BRANCH)}`, null, true);
  if (res.status === 404) return null;
  if (!res.ok) { console.error('GitHub: download dati fallito, HTTP', res.status); return undefined; }
  try {
    const parsed = JSON.parse(await res.text());
    if (parsed && Array.isArray(parsed.apps)) {
      return { apps: parsed.apps.filter(a => a.id !== 'esempio-uniamoci') };
    }
  } catch (e) { console.error('GitHub: dati remoti non validi:', e.message); }
  return undefined;
}

// Commit di data/apps.json sul branch dati (serializzato, con un retry
// se lo sha e' cambiato nel frattempo).
let pushQueue = Promise.resolve();
let pushTimer = null;
function scheduleGithubPush() {
  if (!githubEnabled()) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushQueue = pushQueue.then(pushToGithub).catch(e => console.error('GitHub: push fallito:', e.message));
  }, 1200);
}
async function pushToGithub() {
  const content = Buffer.from(JSON.stringify({ apps: db.apps }, null, 2), 'utf8').toString('base64')
  for (let attempt = 0; attempt < 2; attempt++) {
    let sha;
    const head = await githubRequest('GET',
      `/repos/${GITHUB_REPO}/contents/${GITHUB_DATA_PATH}?ref=${encodeURIComponent(GITHUB_DATA_BRANCH)}`);
    if (head.ok) { const j = await head.json(); sha = j.sha; }
    else if (head.status !== 404) { console.error('GitHub: lettura sha fallita, HTTP', head.status); return; }
    const put = await githubRequest('PUT', `/repos/${GITHUB_REPO}/contents/${GITHUB_DATA_PATH}`, {
      message: 'Aggiorna elenco app (dal pannello admin)',
      content, branch: GITHUB_DATA_BRANCH, ...(sha ? { sha } : {})
    });
    if (put.ok) { console.log('GitHub: dati salvati sul branch «' + GITHUB_DATA_BRANCH + '».'); return; }
    if (put.status !== 409 && put.status !== 422) {
      const t = await put.text().catch(() => '');
      console.error('GitHub: salvataggio fallito, HTTP', put.status, t.slice(0, 200)); return;
    }
  }
  console.error('GitHub: salvataggio non riuscito dopo 2 tentativi.');
}

// All'avvio: il branch dati di GitHub e' la fonte principale; il disco
// locale (effimero su Render free) e' solo una cache.
async function syncFromGithubAtBoot() {
  if (!githubEnabled()) return;
  try {
    if (!(await ensureDataBranch())) return;
    const remote = await pullFromGithub();
    if (remote && Array.isArray(remote.apps)) {
      db = remote;
      db.codici = db.codici || [];
      saveLocal();
      console.log('GitHub: caricati dati remoti (' + db.apps.length + ' app).');
    } else if (remote === null && db.apps.length) {
      console.log('GitHub: nessun dato remoto, carico su GitHub i dati locali.');
      await pushToGithub();
    }
  } catch (e) { console.error('GitHub: sincronizzazione iniziale fallita:', e.message); }
}

// ---------- Sincronizzazione Neon Postgres ----------
let neonPushQueue = Promise.resolve();
let neonPushTimer = null;
function scheduleNeonPush() {
  if (!pgEnabled()) return;
  clearTimeout(neonPushTimer);
  neonPushTimer = setTimeout(() => {
    neonPushQueue = neonPushQueue
      .then(() => neonDb.saveApps(pgPool, db.apps))
      .then(() => console.log('Neon: elenco app salvato (' + db.apps.length + ' app).'))
      .catch(e => console.error('Neon: salvataggio fallito:', e.message));
  }, 600);
}
let codiciNeonPushQueue = Promise.resolve();
let codiciNeonPushTimer = null;
function scheduleCodiciNeonPush() {
  if (!pgEnabled()) return;
  clearTimeout(codiciNeonPushTimer);
  codiciNeonPushTimer = setTimeout(() => {
    codiciNeonPushQueue = codiciNeonPushQueue
    .then(() => neonDb.saveCodici(pgPool, db.codici))
    .then(() => console.log('Neon: elenco codici salvato (' + db.codici.length + ' schede).'))
    .catch(e => console.error('Neon: salvataggio codici fallito:', e.message));
  }, 600);
}

// All'avvio, se Neon e' attivo e' lui la fonte principale.
// Se la tabella e' ancora vuota (prima migrazione), i dati vengono
// caricati dalla vecchia fonte (GitHub/disco) e poi scritti su Neon:
// nessuna app gia' presente va persa nel passaggio.
async function syncFromNeonAtBoot() {
  if (!pgEnabled()) return false;
  try {
    await neonDb.createTables(pgPool);
    const remote = await neonDb.loadApps(pgPool);
    if (remote.length) {
      db = { apps: remote, codici: await neonDb.loadCodici(pgPool) };
      saveLocal();
      console.log('Neon: caricati dati da Postgres (' + db.apps.length + ' app).');
      return true;
    }
    console.log('Neon: tabella apps vuota, carico i dati dalla vecchia fonte e li migro su Neon.');
    await syncFromGithubAtBoot();
    db.codici = await neonDb.loadCodici(pgPool);
    await neonDb.saveApps(pgPool, db.apps);
    console.log('Neon: migrazione iniziale completata (' + db.apps.length + ' app).');
    return true;
  } catch (e) {
    console.error('Neon: sincronizzazione iniziale fallita (' + e.message + '): proseguo con GitHub/disco.');
    return false;
  }
}

const uid = () => Date.now().toString(36) + crypto.randomBytes(4).toString('hex');

// ---------- Sicurezza: confronto e sessione firmati ----------
function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function signSession() {
  const payload = Buffer.from(JSON.stringify({ exp: Date.now() + SESSION_MS })).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return payload + '.' + sig;
}

function validSession(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return false;
  const [payload, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return typeof data.exp === 'number' && data.exp > Date.now();
  } catch { return false; }
}

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
const isAdmin = (req) => validSession(parseCookies(req).session);

// Tentativi di login: massimo 5 ogni 10 minuti per indirizzo IP.
const loginAttempts = new Map();
function loginBlocked(ip) {
  const now = Date.now();
  const list = (loginAttempts.get(ip) || []).filter(t => now - t < 10 * 60 * 1000);
  loginAttempts.set(ip, list);
  return list.length >= 5;
}
function recordLoginAttempt(ip) {
  const list = loginAttempts.get(ip) || [];
  list.push(Date.now());
  loginAttempts.set(ip, list);
}

// ---------- Utilita' HTTP ----------
function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', c => { body += c; if (body.length > 3e6) req.destroy(); });
    req.on('end', () => {
      if (!body) return resolve({});
      try { resolve(JSON.parse(body)); } catch { reject(new Error('JSON non valido')); }
    });
    req.on('error', reject);
  });
}

function cleanAppInput(body) {
  const name = String(body.name || '').trim().slice(0, 80);
  const description = String(body.description || '').trim().slice(0, 300);
  const price = String(body.price || '').trim().slice(0, 30);
  const url = String(body.url || '').trim();
  const icon = String(body.icon || '').trim().slice(0, 1500000);
  if (!name) return { error: 'Il nome dell\'app e\' obbligatorio.' };
  if (!url) return { error: 'Il link dell\'app e\' obbligatorio.' };
  let parsed;
  try { parsed = new URL(url); } catch { return { error: 'Link non valido: controlla che sia completo, per esempio https://…' }; }
  if (!['http:', 'https:'].includes(parsed.protocol)) return { error: 'Il link deve iniziare con http:// o https://' };
  if (icon) {
    // Icona incorporata (data URI, la forma persistente), vecchia icona
    // caricata sul server (/icons/nomefile) oppure indirizzo web esterno.
    if (icon.startsWith('data:')) {
      if (!/^data:image\/(png|jpeg|webp|gif|svg\+xml|x-icon);base64,[a-z0-9+/=\s]+$/i.test(icon)) {
        return { error: 'Icona incorporata non valida.' };
      }
      if (icon.length > 1200000) return { error: 'Icona troppo grande: usa un\'immagine piu\' piccola.' };
    } else if (!icon.startsWith('/icons/')) {
      let iconUrl;
      try { iconUrl = new URL(icon); } catch { return { error: 'Indirizzo dell\'icona non valido.' }; }
      if (!['http:', 'https:'].includes(iconUrl.protocol)) return { error: 'L\'indirizzo dell\'icona deve iniziare con http:// o https://' };
    }
  }
  return { name, description, price, url: parsed.toString(), icon };
}
function cleanCodiceInput(body) {
  const titolo = String(body.titolo || '').trim().slice(0, 80);
  const note = String(body.note || '').trim().slice(0, 4000);
  if (!titolo) return { error: 'Il nome dell\'effetto è obbligatorio.' };
  return { titolo, note };
}

// Legge il corpo grezzo (per l'upload multipart dell'icona).
function readRawBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > limit) { req.destroy(); reject(new Error('File troppo grande')); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// Estrae il primo file da un corpo multipart/form-data (parser minimo,
// sufficiente per un singolo campo file).
function extractMultipartFile(buffer, contentType) {
  const m = String(contentType || '').match(/boundary=(?:"([^"]+)"|([^;]+))/);
  if (!m) return null;
  const boundary = Buffer.from('--' + (m[1] || m[2]));
  let start = buffer.indexOf(boundary);
  while (start !== -1) {
    const headerEnd = buffer.indexOf('\r\n\r\n', start);
    if (headerEnd === -1) return null;
    const headers = buffer.slice(start, headerEnd).toString('utf8');
    const dataStart = headerEnd + 4;
    const next = buffer.indexOf(boundary, dataStart);
    if (next === -1) return null;
    if (/content-disposition:[^\r\n]*filename=/i.test(headers)) {
      const typeMatch = headers.match(/content-type:\s*([^\r\n]+)/i);
      let dataEnd = next;
      if (dataEnd >= 2 && buffer[dataEnd - 2] === 13 && buffer[dataEnd - 1] === 10) dataEnd -= 2;
      return { contentType: typeMatch ? typeMatch[1].trim().toLowerCase() : '', data: buffer.slice(dataStart, dataEnd) };
    }
    start = next;
  }
  return null;
}

// Se l'icona e' un file locale non piu' usato, lo cancella dal disco.
function deleteLocalIcon(icon) {
  if (!icon || !icon.startsWith('/icons/')) return;
  if (db.apps.some(a => a.icon === icon)) return;
  const file = path.join(ICONS_DIR, path.basename(icon));
  try { if (fs.existsSync(file)) fs.unlinkSync(file); } catch (e) { console.error('Errore cancellazione icona:', e.message); }
}

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
function serveStatic(req, res, urlPath) {
  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const file = path.join(PUBLIC_DIR, rel);
  if (!file.startsWith(PUBLIC_DIR) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Pagina non trovata');
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}

// ---------- Server ----------
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost');
  const p = u.pathname;
  try {
    // API pubblica: elenco app
    if (req.method === 'GET' && p === '/api/apps') {
      return sendJson(res, 200, { apps: db.apps.map(({ id, name, url, description, price, icon }) => ({ id, name, url, description, price: price || '', icon: icon || '' })) });
    }

    // Icone caricate dall'admin (file salvati in DATA_DIR/icons)
    if (req.method === 'GET' && p.startsWith('/icons/')) {
      const file = path.join(ICONS_DIR, path.basename(p));
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Icona non trovata');
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'public, max-age=86400' });
      return fs.createReadStream(file).pipe(res);
    }

    // Login admin
    if (req.method === 'POST' && p === '/api/login') {
      const ip = req.socket.remoteAddress || 'sconosciuto';
      if (loginBlocked(ip)) return sendJson(res, 429, { error: 'Troppi tentativi. Riprova tra qualche minuto.' });
      const body = await readBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const ok = ADMIN_EMAIL && ADMIN_PASSWORD && safeEqual(email, ADMIN_EMAIL) && safeEqual(password, ADMIN_PASSWORD);
      if (!ok) {
        recordLoginAttempt(ip);
        return sendJson(res, 401, { error: 'Email o password non corrette.' });
      }
      loginAttempts.delete(ip);
      const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Set-Cookie': `session=${signSession()}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_MS / 1000}${secure}`
      });
      return res.end(JSON.stringify({ ok: true }));
    }

    // Logout admin
    if (req.method === 'POST' && p === '/api/logout') {
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Set-Cookie': 'session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0'
      });
      return res.end(JSON.stringify({ ok: true }));
    }

    // Stato sessione (la pagina admin lo usa per mostrare login o pannello)
    if (req.method === 'GET' && p === '/api/me') {
      return sendJson(res, 200, { admin: isAdmin(req) });
    }

    // API admin: richiedono sessione valida
    if (p.startsWith('/api/admin/')) {
      if (!isAdmin(req)) return sendJson(res, 401, { error: 'Accesso non autorizzato. Fai il login.' });

      if (req.method === 'GET' && p === '/api/admin/apps') {
        return sendJson(res, 200, { apps: db.apps });
      }
      // Upload icona: riceve il file immagine e lo restituisce come
      // data URI da salvare DENTRO l'app (in apps.json). Cosi' l'icona
      // non sta sul disco effimero di Render e viene sincronizzata su
      // GitHub insieme all'elenco. Il client riduce l'immagine a max
      // 256px prima dell'invio; qui si accettano al massimo ~800 KB.
      if (req.method === 'POST' && p === '/api/admin/upload-icon') {
        const raw = await readRawBody(req, ICON_MAX_BYTES + 512 * 1024);
        const file = extractMultipartFile(raw, req.headers['content-type']);
        if (!file || !file.data.length) return sendJson(res, 400, { error: 'Nessuna immagine ricevuta.' });
        const ext = ICON_TYPES[file.contentType];
        if (!ext) return sendJson(res, 400, { error: 'Formato non valido: usa PNG, JPG, WebP, GIF, SVG o ICO.' });
        if (file.data.length > 800 * 1024) return sendJson(res, 400, { error: 'Immagine troppo grande dopo la riduzione: riprova con un\'icona piu\' piccola.' });
        const dataUri = 'data:' + file.contentType + ';base64,' + file.data.toString('base64');
        return sendJson(res, 201, { icon: dataUri });
      }
      if (req.method === 'POST' && p === '/api/admin/apps') {
        const clean = cleanAppInput(await readBody(req));
        if (clean.error) return sendJson(res, 400, { error: clean.error });
        const app = { id: uid(), ...clean, createdAt: new Date().toISOString() };
        db.apps.push(app);
        saveData();
        return sendJson(res, 201, { app });
      }
      const m = p.match(/^\/api\/admin\/apps\/(.+)$/);
      if (m) {
        const id = decodeURIComponent(m[1]);
        const idx = db.apps.findIndex(a => a.id === id);
        if (idx === -1) return sendJson(res, 404, { error: 'App non trovata.' });
        if (req.method === 'PUT') {
          const clean = cleanAppInput(await readBody(req));
          if (clean.error) return sendJson(res, 400, { error: clean.error });
          const oldIcon = db.apps[idx].icon;
          db.apps[idx] = { ...db.apps[idx], ...clean };
          saveData();
          if (oldIcon && oldIcon !== clean.icon) deleteLocalIcon(oldIcon);
          return sendJson(res, 200, { app: db.apps[idx] });
        }
        if (req.method === 'DELETE') {
          const oldIcon = db.apps[idx].icon;
          db.apps.splice(idx, 1);
          saveData();
          deleteLocalIcon(oldIcon);
          return sendJson(res, 200, { ok: true });
        }
      }

      if (req.method === 'GET' && p === '/api/admin/codici') {
        return sendJson(res, 200, { codici: db.codici });
      }
      if (req.method === 'POST' && p === '/api/admin/codici') {
        const clean = cleanCodiceInput(await readBody(req));
        if (clean.error) return sendJson(res, 400, { error: clean.error });
        const codice = { id: uid(), ...clean, createdAt: new Date().toISOString() };
        db.codici.push(codice);
        scheduleCodiciNeonPush();
        return sendJson(res, 201, { codice });
      }
      const mc = p.match(/^\/api\/admin\/codici\/(.+)$/);
      if (mc) {
        const id = decodeURIComponent(mc[1]);
        const idx = db.codici.findIndex(c => c.id === id);
        if (idx === -1) return sendJson(res, 404, { error: 'Scheda non trovata.' });
        if (req.method === 'PUT') {
          const clean = cleanCodiceInput(await readBody(req));
          if (clean.error) return sendJson(res, 400, { error: clean.error });
          db.codici[idx] = { ...db.codici[idx], ...clean };
          scheduleCodiciNeonPush();
          return sendJson(res, 200, { codice: db.codici[idx] });
        }
        if (req.method === 'DELETE') {
          db.codici.splice(idx, 1);
          scheduleCodiciNeonPush();
          return sendJson(res, 200, { ok: true });
        }
      }
      
      return sendJson(res, 404, { error: 'Risorsa non trovata.' });
    }

    // Pagina admin
    if (req.method === 'GET' && p === '/admin') return serveStatic(req, res, '/admin.html');
    if (req.method === 'GET') return serveStatic(req, res, p);

    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Metodo non consentito');
  } catch (e) {
    console.error(e);
    sendJson(res, 500, { error: 'Errore del server.' });
  }
});

server.listen(PORT, async () => {
  console.log(`Le mie web app: server in ascolto sulla porta ${PORT}`);
  // Neon (se attivo) e' la fonte principale; altrimenti GitHub come prima.
  const neonOk = await syncFromNeonAtBoot();
  if (!neonOk) await syncFromGithubAtBoot();
});
