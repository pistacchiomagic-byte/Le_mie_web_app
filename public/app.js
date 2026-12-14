// Pagina pubblica: carica l'elenco delle app e crea le schede.
// Tutti i testi arrivano dal server e vengono inseriti con textContent,
// mai come HTML, per evitare codice indesiderato nelle schede.
async function loadApps() {
  const grid = document.getElementById('apps');
  const empty = document.getElementById('empty');
  const errorBox = document.getElementById('error');
  try {
    const res = await fetch('/api/apps');
    if (!res.ok) throw new Error('risposta ' + res.status);
    const data = await res.json();
    const apps = data.apps || [];
    grid.textContent = '';
    empty.hidden = apps.length > 0;
    for (const app of apps) {
      const card = document.createElement('article');
      card.className = 'card';

      if (app.icon) {
        const img = document.createElement('img');
        img.className = 'icon';
        img.src = app.icon;
        img.alt = '';
        img.loading = 'lazy';
        img.onerror = () => { img.replaceWith(placeholder(app.name)); };
        card.appendChild(img);
      } else {
        card.appendChild(placeholder(app.name));
      }

      const title = document.createElement('h2');
      title.textContent = app.name;
      card.appendChild(title);

      if (app.description) {
        const desc = document.createElement('p');
        desc.className = 'desc';
        desc.textContent = app.description;
        card.appendChild(desc);
      }

      if (app.price) {
        const price = document.createElement('p');
        price.className = 'price';
        price.textContent = app.price;
        card.appendChild(price);
      }

      const open = document.createElement('a');
      open.className = 'btn';
      open.href = app.url;
      open.target = '_blank';
      open.rel = 'noopener';
      open.textContent = 'Apri';
      card.appendChild(open);

      grid.appendChild(card);
    }
  } catch (e) {
    errorBox.hidden = false;
  }
}

function placeholder(name) {
  const div = document.createElement('div');
  div.className = 'icon placeholder';
  div.setAttribute('aria-hidden', 'true');
  div.textContent = (name || '?').trim().charAt(0).toUpperCase() || '?';
  return div;
}

loadApps();
