// neon-db.js — Strato di persistenza Neon Postgres per «Le mie web app».
// Usato da server.js SOLO quando la variabile d'ambiente DATABASE_URL
// e' impostata (su Render, mai nel codice). Senza DATABASE_URL questo
// modulo non viene mai chiamato e l'app si comporta come prima
// (GitHub branch «dati-app» + disco locale).

// Tabella «apps»: una riga per app, con gli stessi campi di apps.json.
// Tabella «codici»: una riga per scheda personale (titolo e note).
// L'ordine di visualizzazione e' salvato in «sort_order» (posizione
// nell'elenco). Il CRUD dell'app resta quello di sempre (server.js
// lavora sull'elenco in memoria); questo modulo carica l'elenco da
// Postgres all'avvio e lo riscrive per intero a ogni salvataggio,
// in un'unica transazione.

async function createTables(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS apps (
      id          TEXT PRIMARY KEY,
      name        TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      price       TEXT NOT NULL DEFAULT '',
      url         TEXT NOT NULL,
      icon        TEXT NOT NULL DEFAULT '',
      sort_order  INTEGER NOT NULL DEFAULT 0,
      created_at  TIMESTAMPTZ
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS codici (
      id         TEXT PRIMARY KEY,
      titolo     TEXT NOT NULL,
      note       TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ
    )
  `);
}

// Ritorna l'elenco app nello stesso formato di data/apps.json:
// [{ id, name, description, price, url, icon, createdAt }]
async function loadApps(pool) {
  const res = await pool.query(
    'SELECT id, name, description, price, url, icon, created_at FROM apps ORDER BY sort_order ASC, created_at ASC NULLS FIRST'
  );
  return res.rows.map(r => ({
    id: r.id,
    name: r.name,
    description: r.description || '',
    price: r.price || '',
    url: r.url,
    icon: r.icon || '',
    createdAt: r.created_at ? new Date(r.created_at).toISOString() : undefined
  }));
}

// Ritorna l'elenco codici nello stesso formato delle schede:
// [{ id, titolo, note, createdAt }]
async function loadCodici(pool) {
  const res = await pool.query(
    'SELECT id, titolo, note, created_at FROM codici ORDER BY sort_order ASC, created_at ASC NULLS FIRST'
  );
  return res.rows.map(r => ({
    id: r.id,
    titolo: r.titolo,
    note: r.note || '',
    createdAt: r.created_at ? new Date(r.created_at).toISOString() : undefined
  }));
}

// Riscrive l'intero elenco in una transazione (DELETE + INSERT).
async function saveApps(pool, apps) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM apps');
    for (let i = 0; i < apps.length; i++) {
      const a = apps[i];
      await client.query(
        `INSERT INTO apps (id, name, description, price, url, icon, sort_order, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [a.id, a.name, a.description || '', a.price || '', a.url, a.icon || '', i, a.createdAt ? new Date(a.createdAt) : null]
      );
    }
    await client.query('COMMIT');
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (_) { /* transazione gia' chiusa */ }
    throw e;
  } finally {
    client.release();
  }
}

// Riscrive l'intero elenco codici in una transazione (DELETE + INSERT).
async function saveCodici(pool, codici) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM codici');
    for (let i = 0; i < codici.length; i++) {
      const c = codici[i];
      await client.query(
        `INSERT INTO codici (id, titolo, note, sort_order, created_at) VALUES ($1, $2, $3, $4, $5)`,
        [c.id, c.titolo, c.note || '', i, c.createdAt ? new Date(c.createdAt) : null]
      );
    }
    await client.query('COMMIT');
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (_) { /* transazione gia' chiusa */ }
    throw e;
  } finally {
    client.release();
  }
}

module.exports = { createTables, loadApps, saveApps, loadCodici, saveCodici };
