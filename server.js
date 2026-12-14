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

if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
  console.warn('ATTENZIONE: ADMIN_EMAIL e/o ADMIN_PASSWORD non impostate: ' +
    'l\'area admin restera\' inaccessibile finche\' non le imposti (su Render: Environment).');
}

// ---------- Dati ----------
function defaultData() {
  // Pagina dedicata solo alla magia: nessuna app pre-caricata.
  return { apps: [] };
}

function loadData() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(DATA_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
      if (parsed && Array.isArray(parsed.apps)) {
        // Rimuove l'eventuale vecchia app di esempio «Uniamoci»:
        // questa pagina e' solo per le app di magia.
        return { apps: parsed.apps.filter(a => a.id !== 'esempio-uniamoci') };
      }
    }
  } catch (e) { console.error('Errore lettura dati:', e.message); }
  const d = defaultData();
  saveData(d);
  return d;
}
let db = loadData();

function saveData(data = db) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = DATA_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, DATA_FILE);
  } catch (e) { console.error('Errore salvataggio dati:', e.message); }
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
    req.on('data', c => { body += c; if (body.length > 1e6) req.destroy(); });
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
  const icon = String(body.icon || '').trim().slice(0, 1000);
  if (!name) return { error: 'Il nome dell\'app e\' obbligatorio.' };
  if (!url) return { error: 'Il link dell\'app e\' obbligatorio.' };
  let parsed;
  try { parsed = new URL(url); } catch { return { error: 'Link non valido: controlla che sia completo, per esempio https://…' }; }
  if (!['http:', 'https:'].includes(parsed.protocol)) return { error: 'Il link deve iniziare con http:// o https://' };
  if (icon) {
    // Icona caricata sul server (/icons/nomefile) oppure indirizzo web esterno.
    if (!icon.startsWith('/icons/')) {
      let iconUrl;
      try { iconUrl = new URL(icon); } catch { return { error: 'Indirizzo dell\'icona non valido.' }; }
      if (!['http:', 'https:'].includes(iconUrl.protocol)) return { error: 'L\'indirizzo dell\'icona deve iniziare con http:// o https://' };
    }
  }
  return { name, description, price, url: parsed.toString(), icon };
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
      // Upload icona: riceve il file immagine e lo salva sul server.
      // Risponde con { icon: '/icons/<file>' } da salvare nell'app.
      if (req.method === 'POST' && p === '/api/admin/upload-icon') {
        const raw = await readRawBody(req, ICON_MAX_BYTES + 512 * 1024);
        const file = extractMultipartFile(raw, req.headers['content-type']);
        if (!file || !file.data.length) return sendJson(res, 400, { error: 'Nessuna immagine ricevuta.' });
        const ext = ICON_TYPES[file.contentType];
        if (!ext) return sendJson(res, 400, { error: 'Formato non valido: usa PNG, JPG, WebP, GIF, SVG o ICO.' });
        if (file.data.length > ICON_MAX_BYTES) return sendJson(res, 400, { error: 'Immagine troppo grande: massimo 2 MB.' });
        fs.mkdirSync(ICONS_DIR, { recursive: true });
        const filename = uid() + ext;
        fs.writeFileSync(path.join(ICONS_DIR, filename), file.data);
        return sendJson(res, 201, { icon: '/icons/' + filename });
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

server.listen(PORT, () => console.log(`Le mie web app: server in ascolto sulla porta ${PORT}`));
