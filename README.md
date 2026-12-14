# Le mie web app — per Render

**Le mie web app**
«Magia con gli smartphone venti punto ventisette» di Gianluigi Razzovaglia
(forma scritta del titolo del libro: «Magia con gli smartphone 20.27»)

Pagina pubblica con tutte le app di Pistacchio e area admin privata per
aggiungerne di nuove.

## Come funziona

- **Pagina pubblica (`/`)**: la vede chiunque abbia il link. Per ogni app
  mostra icona, nome, descrizione e pulsante **Apri** con il link dell'app.
  Se un'app non ha icona, mostra un segnaposto pulito con l'iniziale del nome.
- **Area admin (`/admin`)**: accesso solo con email + password. Da lì
  Pistacchio aggiunge una nuova app inserendo **nome** e **link**
  (descrizione facoltativa) e, se vuole, l'**icona**:
  - carica un'immagine dal telefono o dal computer (PNG, JPG, WebP, GIF,
    SVG o ICO, max 2 MB): viene salvata sul server in `data/icons/`,
    con anteprima nel form, e mostrata nella pagina pubblica;
  - oppure incolla l'indirizzo web di un'icona già online.
  Le app si possono anche **modificare** ed **eliminare**. Ogni modifica
  compare subito nella pagina pubblica.

## Credenziali admin (importante)

Email e password dell'admin **non sono scritte in nessun file del progetto**.
Il server le legge dalle variabili d'ambiente:

- `ADMIN_EMAIL`
- `ADMIN_PASSWORD` — su Render è `sync: false` in `render.yaml`: la imposta
  Pistacchio a mano nella dashboard di Render e non passa da GitHub.
- `SESSION_SECRET` — generata automaticamente da Render, firma il cookie
  di sessione (HttpOnly, 12 ore). Il confronto della password avviene in
  modo sicuro (hash + confronto a tempo costante) e dopo 5 tentativi
  sbagliati il login si blocca per 10 minuti.

## Dati e persistenza (GitHub)

⚠️ Sul piano gratuito di Render il disco **non è persistente**: a ogni
riavvio/deploy `data/apps.json` e le icone su disco sparivano (successo
due volte il 2026-12-14). Soluzione definitiva e gratuita, scelta da
Pistacchio: **GitHub è l'archivio principale**.

Come funziona:

- Le app stanno in `data/apps.json`; le icone caricate **non sono più
  file su disco**: il pannello le riduce a max 256px e il server le
  salva **dentro** `apps.json` come data URI (`data:image/...;base64`),
  così elenco, prezzi e icone viaggiano insieme.
- All'avvio il server scarica `data/apps.json` dal branch **`dati-app`**
  del repository `pistacchiomagic-byte/Le_mie_web_app` (se il branch
  manca, lo crea da solo dal branch principale). Il disco locale è
  solo una cache.
- A ogni aggiunta/modifica/eliminazione dal pannello admin, il server
  fa un **commit** del nuovo `apps.json` sul branch `dati-app`.
  Branch separato apposta: i commit dei dati **non** fanno partire un
  nuovo deploy su Render (che segue solo il branch principale).
- Senza `GITHUB_TOKEN` il server torna al vecchio comportamento (solo
  disco locale, non persistente) e lo segnala nei log.

Cosa serve su Render (una volta sola, fa Pistacchio):

1. Su GitHub: **Settings → Developer settings → Personal access tokens
   → Fine-grained tokens → Generate new token**: repository access
   solo `Le_mie_web_app`, permesso **Contents: Read and write**.
2. Su Render (servizio `le-mie-web-app` → **Environment**): aggiungere
   `GITHUB_TOKEN` con quel token. Il token non va mai in chat, nel
   codice o nel repository: vive solo lì (`sync: false` in
   `render.yaml`, come `ADMIN_PASSWORD`).
3. Render si riavvia da solo al salvataggio delle variabili: da quel
   momento i dati sono persistenti. L'app aggiunta prima del fix e
   persa («Le mie Magic app», €9,99) va ricaricata una volta dal
   pannello: da lì in poi non si perde più.

## Avvio in locale

```bash
cd le-mie-app-render
npm install   # non installa nulla: non ci sono dipendenze
ADMIN_EMAIL=la-tua-email ADMIN_PASSWORD=una-password-di-prova npm start
```

Poi apri http://localhost:3000 (pubblica) e http://localhost:3000/admin (admin).

## Pubblicare su Render (passi esatti)

1. Crea un repository su GitHub e carica questa cartella
   (`le-mie-app-render`), come per Uniamoci e Assistente Magia.
2. Su [render.com](https://render.com): **New → Blueprint**, collega il
   repository: Render legge `render.yaml` e crea il servizio
   `le-mie-web-app` (piano Free, Build `npm install`, Start `npm start`).
   In alternativa: **New → Web Service**, stesso repository, stesse voci.
3. Quando Render chiede il valore di `ADMIN_PASSWORD` (è `sync: false`,
   quindi non è nel repository), Pistacchio inserisce **a mano, solo lì**,
   la sua password. `ADMIN_EMAIL` è già impostata in `render.yaml` con il
   suo indirizzo pubblico; `SESSION_SECRET` la genera Render da sola.
4. Render assegna il link pubblico (formato `https://<nome-servizio>.onrender.com`):
   quello è il link da condividere. Il primo caricamento può essere lento:
   il piano gratuito si "addormenta" se nessuno lo usa per un po'.
5. Verifica finale: apri il link pubblico (si vede l'elenco),
   poi `/admin`, fai il login e aggiungi una app di prova con icona.

## Struttura

- `server.js` — server Node.js (solo moduli standard, nessuna dipendenza):
  pagina pubblica, API, login admin con sessione firmata, upload icone.
- `public/index.html` + `public/app.js` — pagina pubblica.
- `public/admin.html` + `public/admin.js` — login e pannello admin.
- `public/style.css` — stile, pensato per il telefono.
- `package.json` — avvio con `npm start`.
- `render.yaml` — configurazione per Render (env var admin incluse,
  password con `sync: false`).
- `data/apps.json`, `data/icons/` — creati a runtime sul server.
