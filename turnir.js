/* ===== POSEBNI TURNIRI - turnir.js =====
 * Pravila:
 *  - Kvalifikacije: 4 partije. Prije svake partije svi igrači se nasumično izvlače za stolove po 4
 *    (ako broj igrača nije djeljiv s 4, neki stolovi imaju 3 igrača).
 *  - Bodovi kao u ligi: 1. = 1, 2. = 2, 3. = 3, drek = 4 (za stolom od 3: 1, 2, drek = 4). Manje je bolje.
 *    Izjednačenje: manje drekova, manje muha, više 1., 2., 3. mjesta, a na kraju ždrijeb.
 *  - Završnica: poredak se dijeli na stolove po 4. Prvi stol igra jednu partiju za pobjedu,
 *    zadnji stol za poraz, a stolovi u sredini za poredak.
 * Turniri su odvojeni od lige i spremaju se u state.tournaments.
 */

const T_PARTIJE = 4;
const T_MIN = 8;
const T_LOCAL_KEY = 'arenaSud-turniri';

let tView = { mode: 'list', id: null };   // list | new | detail
let tDirty = false;                       // nespremljen unos u formi (auto-refresh tada ne crta ponovo)
let tCloudHasKey = null;                  // je li oblak vratio state.tournaments

// ---------- čista logika (bez DOM-a) ----------

function tTableSizes(n) {
  // Broj stolova = ceil(n/4); stolovi po 4, ostatak po 3. Nikad stol manji od 3.
  if (n < 3) return [n];
  const k = Math.ceil(n / 4);
  const fours = n - 3 * k;
  const sizes = [];
  for (let i = 0; i < k; i++) sizes.push(i < fours ? 4 : 3);
  return sizes;
}

function tRandInt(max) {
  try { return crypto.getRandomValues(new Uint32Array(1))[0] % max; }
  catch (e) { return Math.floor(Math.random() * max); }
}

function tShuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = tRandInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

function tDrawTables(playerIds) {
  const order = tShuffle(playerIds);
  const tables = [];
  let i = 0;
  for (const size of tTableSizes(order.length)) { tables.push(order.slice(i, i + size)); i += size; }
  return tables;
}

// Bodovi za mjesto: za stolom od 3 zadnji je drek (4 boda)
function tPoints(place, tableSize) {
  if (place === tableSize) return 4;
  return place;
}
function tIsDrek(place, tableSize) { return place === tableSize; }

function tGameComplete(game) {
  return !!(game && game.tables && game.results &&
    game.tables.every((tb, i) => game.results[i] && tb.every(pid => game.results[i].places[pid])));
}

function tQualiDone(t) {
  return t.games.length === T_PARTIJE && t.games.every(tGameComplete);
}

function tTieRand(t, pid) {
  // stabilan "ždrijeb" za potpuno izjednačene: hash(id + seed)
  const s = pid + '|' + (t.seed || 0);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

function tCompare(a, b) {
  if (a.bodovi !== b.bodovi) return a.bodovi - b.bodovi;
  if (a.drekovi !== b.drekovi) return a.drekovi - b.drekovi;
  if (a.muhe !== b.muhe) return a.muhe - b.muhe;
  if (a.p1 !== b.p1) return b.p1 - a.p1;
  if (a.p2 !== b.p2) return b.p2 - a.p2;
  if (a.p3 !== b.p3) return b.p3 - a.p3;
  return 0;
}

function tQualiStandings(t) {
  const st = {};
  t.players.forEach(p => {
    st[p.id] = { id: p.id, name: p.name, bodovi: 0, partije: 0, p1: 0, p2: 0, p3: 0, drekovi: 0, muhe: 0, plasmani: [] };
  });
  t.games.forEach((g, gi) => {
    if (!g || !g.tables) return;
    g.tables.forEach((tb, ti) => {
      const res = g.results && g.results[ti];
      tb.forEach(pid => {
        const s = st[pid]; if (!s) return;
        const place = res && res.places[pid];
        if (!place) { s.plasmani[gi] = null; return; }
        const drek = tIsDrek(place, tb.length);
        s.plasmani[gi] = { place, drek, size: tb.length };
        s.partije++;
        s.bodovi += tPoints(place, tb.length);
        if (drek) { s.drekovi++; s.muhe += res.muhe || 0; }
        else if (place === 1) s.p1++;
        else if (place === 2) s.p2++;
        else if (place === 3) s.p3++;
      });
    });
  });
  const list = Object.values(st).sort((a, b) => tCompare(a, b) || (tTieRand(t, a.id) - tTieRand(t, b.id)));
  // gusti poredak za prikaz (izjednačeni dijele broj), ali redoslijed liste je strog
  let rank = 0, prev = null;
  list.forEach((s, i) => {
    if (!prev || tCompare(prev, s) !== 0) rank = i + 1;
    s.rank = rank;
    s.tied = prev && tCompare(prev, s) === 0;
    prev = s;
  });
  return list;
}

function tFinalGroupSizes(n) {
  // Stolovi za završnicu odozgo prema dolje: prvi i zadnji po 4 kad god je moguće
  const sizes = tTableSizes(n);           // četvorke su na početku
  if (sizes.length >= 2 && sizes[sizes.length - 1] !== 4 && sizes.filter(s => s === 4).length >= 2) {
    const idx = sizes.lastIndexOf(4);
    sizes.splice(idx, 1);
    sizes.push(4);
  }
  return sizes;
}

function tBuildFinals(t) {
  const order = tQualiStandings(t).map(s => s.id);
  const sizes = tFinalGroupSizes(order.length);
  const groups = [];
  let i = 0;
  sizes.forEach((size, gi) => {
    const players = order.slice(i, i + size);
    const from = i + 1, to = i + size;
    let label;
    if (gi === 0) label = 'Za pobjedu';
    else if (gi === sizes.length - 1) label = 'Za poraz';
    else label = 'Za poredak';
    groups.push({ label, from, to, players, result: null });
    i += size;
  });
  return groups;
}

function tFinalRanking(t) {
  // Konačni poredak: unutar svake grupe po mjestu u finalnoj partiji; dok nema rezultata, po kvalifikacijama
  const quali = tQualiStandings(t);
  const qById = Object.fromEntries(quali.map(q => [q.id, q]));
  if (!t.finals) return quali.map((q, i) => ({ ...q, pos: i + 1, finalPlace: null, group: null }));
  const out = [];
  t.finals.forEach(g => {
    const done = g.result && g.players.every(pid => g.result.places[pid]);
    const ordered = done
      ? [...g.players].sort((a, b) => g.result.places[a] - g.result.places[b])
      : [...g.players];
    ordered.forEach((pid, k) => {
      out.push({ ...qById[pid], pos: g.from + k, finalPlace: done ? g.result.places[pid] : null,
        finalDrek: done && tIsDrek(g.result.places[pid], g.players.length),
        finalMuhe: done && tIsDrek(g.result.places[pid], g.players.length) ? (g.result.muhe || 0) : 0,
        group: g });
    });
  });
  return out;
}

function tFinalsDone(t) {
  return !!(t.finals && t.finals.every(g => g.result && g.players.every(pid => g.result.places[pid])));
}

function tStatus(t) {
  if (tFinalsDone(t)) return { key: 'done', text: 'Završen' };
  if (t.finals) return { key: 'finals', text: 'Završnica' };
  const played = t.games.filter(tGameComplete).length;
  return { key: 'quali', text: `Kvalifikacije ${played}/${T_PARTIJE}` };
}

function tParseNames(text) {
  const seen = new Set();
  return String(text || '').split(/[\n,;]+/).map(s => s.trim()).filter(s => {
    if (!s) return false;
    const k = s.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k); return true;
  });
}

// ---------- spremanje ----------

function tLocalLoad() {
  try { const v = JSON.parse(localStorage.getItem(T_LOCAL_KEY)); return Array.isArray(v) ? v : null; } catch (e) { return null; }
}
function tLocalSave() {
  try { localStorage.setItem(T_LOCAL_KEY, JSON.stringify(state.tournaments || [])); } catch (e) {}
}
// Poziva se iz loadFromCloud nakon učitavanja
function tAfterCloudLoad(data) {
  tCloudHasKey = !!(data && Array.isArray(data.tournaments));
  if (!tCloudHasKey) {
    const local = tLocalLoad();
    if (local && (!state.tournaments || state.tournaments.length === 0)) state.tournaments = local;
  }
  if (!Array.isArray(state.tournaments)) state.tournaments = [];
}
async function tSave(msg) {
  tLocalSave();
  tDirty = false;
  await saveToCloud();
  if (msg) showToast(msg);
}
function tGet(id) { return (state.tournaments || []).find(t => t.id === id); }

// ---------- prikaz ----------

function renderTurniri() {
  if (!Array.isArray(state.tournaments)) state.tournaments = [];
  const wrap = document.getElementById('turniriWrap');
  if (!wrap) return;
  if (tView.mode === 'new' && isAdmin) wrap.innerHTML = tNewFormHtml();
  else if (tView.mode === 'detail' && tGet(tView.id)) wrap.innerHTML = tDetailHtml(tGet(tView.id));
  else { tView = { mode: 'list', id: null }; wrap.innerHTML = tListHtml(); }
}

function tWarnHtml() {
  if (tCloudHasKey !== false || !(state.tournaments || []).length) return '';
  return `<div class="card t-warn">⚠️ Turniri su zasad spremljeni samo na ovom uređaju jer ih oblak (Google Script) nije vratio.
    Ako ih ni nakon osvježavanja ne vide ostali, Google Script treba spremati cijeli podatak, uključujući <code>tournaments</code>.</div>`;
}

function tListHtml() {
  const list = [...(state.tournaments || [])].sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.id.localeCompare(a.id));
  const newBtn = isAdmin ? `<button class="btn btn-primary" onclick="tOpenNew()">➕ Novi turnir</button>` : '';
  if (!list.length) {
    return `${tWarnHtml()}<div class="empty-state" style="display:block;">
      <div class="pacman-big">ᗤ · · · ·</div>
      <p>Još nema posebnih turnira.${isAdmin ? '' : ' Admin ga može napraviti nakon prijave.'}</p>${newBtn}</div>`;
  }
  return `${tWarnHtml()}<div class="t-list-actions">${newBtn}</div><div class="t-list">` + list.map(t => {
    const st = tStatus(t);
    const winner = st.key === 'done' ? tFinalRanking(t)[0] : null;
    return `<button class="t-item card" onclick="tOpen('${t.id}')">
      <span class="t-item-name">${escHtml(t.name)}</span>
      <span class="t-item-meta">${t.date ? formatDate(t.date) + ' · ' : ''}${t.players.length} igrača</span>
      <span class="t-badge t-badge-${st.key}">${st.text}</span>
      ${winner ? `<span class="t-item-win">🏆 ${escHtml(winner.name)}</span>` : ''}
    </button>`;
  }).join('') + `</div>`;
}

function tTodayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function tNewFormHtml() {
  const chips = state.players.map(p =>
    `<button type="button" class="t-chip" onclick="tAddName(this.dataset.n)" data-n="${escHtml(p.name)}">+ ${escHtml(p.name)}</button>`).join('');
  return `<div class="card t-new">
    <h3>🏟️ Novi turnir</h3>
    <div class="round-meta">
      <div class="form-group"><label>Naziv turnira</label><input type="text" id="tName" class="form-input" placeholder="npr. Božićni turnir" maxlength="60" /></div>
      <div class="form-group"><label>Datum</label><input type="date" id="tDate" class="form-input" value="${tTodayStr()}" /></div>
    </div>
    <div class="form-group">
      <label>Igrači (jedan po retku, najmanje ${T_MIN})</label>
      <textarea id="tNames" class="form-input t-names" rows="8" placeholder="Tuta&#10;Enzo&#10;WimpLo&#10;..." oninput="tCountNames()"></textarea>
      <div class="t-count" id="tCount">0 igrača</div>
    </div>
    ${chips ? `<div class="form-group"><label>Brzo dodaj igrače iz lige</label><div class="t-chips">${chips}</div></div>` : ''}
    <p class="hint">S točno 8 igrača stolovi se izvlače uz video ždrijeba (Pacman = Stol 1, Brixton = Stol 2). Za stolom su 4 igrača. Ako broj igrača nije djeljiv s 4, neki stolovi imaju 3 igrača (tamo je zadnji drek i nosi 4 boda).</p>
    <div class="form-actions">
      <button class="btn btn-primary" onclick="tCreate()">💾 Napravi turnir</button>
      <button class="btn btn-ghost" onclick="tBack()">Odustani</button>
    </div>
  </div>`;
}

function tPlaceIcon(place, size) {
  if (tIsDrek(place, size)) return '💩';
  return ['🥇', '🥈', '🥉'][place - 1] || place;
}

function tCellHtml(pl) {
  if (!pl) return `<td class="hist-cell hist-empty">—</td>`;
  if (pl.drek) return `<td class="hist-cell hist-drek">&#128169;</td>`;
  return `<td class="hist-cell hist-${pl.place}">${pl.place}</td>`;
}

function tDetailHtml(t) {
  const st = tStatus(t);
  const quali = tQualiStandings(t);
  const name = id => escHtml((t.players.find(p => p.id === id) || {}).name || '?');

  // --- konačni poredak (ako je završnica gotova) ---
  let finalHtml = '';
  if (t.finals) {
    const fr = tFinalRanking(t);
    const done = tFinalsDone(t);
    finalHtml = `<div class="t-section">
      <div class="kolo-tablica-header"><span class="kolo-title">${done ? '🏆 Konačni poredak' : '⏳ Poredak (završnica u tijeku)'}</span></div>
      <div class="table-wrap" style="margin-bottom:0;"><div class="scroll-container"><table class="liga-table">
        <thead><tr><th class="col-rank sticky-col">#</th><th class="col-name sticky-col2">Igrač</th>
          <th class="col-num">Završnica</th><th class="col-num" title="Bodovi iz kvalifikacija">Kval. bod</th></tr></thead>
        <tbody>${fr.map((r, i) => {
          const last = done && i === fr.length - 1;
          const title = done && i === 0 ? ' 🏆' : last ? ' 💩' : '';
          const fp = r.finalPlace ? `${tPlaceIcon(r.finalPlace, r.group.players.length)}${r.finalMuhe ? ` <small>🪰${r.finalMuhe}</small>` : ''}` : '—';
          return `<tr><td class="col-rank sticky-col"><span class="rank-badge rank-${r.pos <= 3 && r.finalPlace ? r.pos : 'other'}">${r.finalPlace ? r.pos : '·'}</span></td>
            <td class="col-name sticky-col2"><div class="player-name-cell"><span>${escHtml(r.name)}${title}</span></div></td>
            <td class="col-num">${fp}</td><td class="col-num">${r.bodovi}</td></tr>`;
        }).join('')}</tbody></table></div></div></div>`;
  }

  // --- završnica: stolovi ---
  let finalsTablesHtml = '';
  if (t.finals) {
    finalsTablesHtml = `<div class="t-section"><div class="kolo-tablica-header"><span class="kolo-title">🏁 Završnica (jedna partija)</span></div>
      <div class="t-tables">${t.finals.map((g, gi) => {
        const icon = g.label === 'Za pobjedu' ? '🏆' : g.label === 'Za poraz' ? '💩' : '🎯';
        const title = `${icon} ${g.label} <small>(${g.from}.–${g.to}. mjesto)</small>`;
        return tTableCardHtml(t, 'f', gi, g.players, g.result, title, name);
      }).join('')}</div>
      ${tHasForm('f', t.finals.map(g => [g.players, g.result])) ? tSaveAllBtn(t, 'f') : ''}
      ${isAdmin && !t.finals.some(g => g.result) ? `<div class="form-actions"><button class="btn btn-ghost btn-sm" onclick="tCancelFinals('${t.id}')">↩️ Poništi završnicu</button></div>` : ''}
    </div>`;
  }

  // --- kvalifikacije: tablica ---
  const qualiTable = `<div class="t-section">
    <div class="kolo-tablica-header"><span class="kolo-title">📊 Kvalifikacije</span>
      <span class="kolo-date"> · manje bodova je bolje</span></div>
    <div class="table-wrap" style="margin-bottom:0;"><div class="scroll-container"><table class="liga-table">
      <thead><tr><th class="col-rank sticky-col">#</th><th class="col-name sticky-col2">Igrač</th>
        ${Array.from({ length: T_PARTIJE }, (_, i) => `<th class="col-num">P${i + 1}</th>`).join('')}
        <th class="col-rez">Bod</th><th class="col-num">🥇</th><th class="col-num">🥈</th><th class="col-num">🥉</th><th class="col-num">💩</th><th class="col-num">🪰</th></tr></thead>
      <tbody>${quali.map(q => `<tr>
        <td class="col-rank sticky-col"><span class="rank-badge rank-${q.partije && q.rank <= 3 ? q.rank : 'other'}">${q.partije ? q.rank : '·'}</span></td>
        <td class="col-name sticky-col2"><div class="player-name-cell"><span>${escHtml(q.name)}</span></div></td>
        ${Array.from({ length: T_PARTIJE }, (_, i) => tCellHtml(q.plasmani[i])).join('')}
        <td class="col-rez">${q.partije ? q.bodovi : '—'}</td>
        <td class="col-num">${q.p1}</td><td class="col-num">${q.p2}</td><td class="col-num">${q.p3}</td><td class="col-num">${q.drekovi}</td><td class="col-num">${q.muhe}</td>
      </tr>`).join('')}</tbody></table></div></div>
    <p class="hint">Izjednačeni: odlučuje manje drekova, pa manje muha, pa više 1., 2. i 3. mjesta, a na kraju ždrijeb.</p>
  </div>`;

  // --- kvalifikacije: partije ---
  let gamesHtml = '', activeHtml = '';
  for (let gi = T_PARTIJE - 1; gi >= 0; gi--) {
    const g = t.games[gi];
    const prevDone = gi === 0 || tGameComplete(t.games[gi - 1]);
    if (!g) {
      if (isAdmin && prevDone && gi === t.games.length && !t.finals) {
        activeHtml += `<div class="partija-card t-draw"><div class="partija-header"><span class="partija-num">PARTIJA ${gi + 1}</span></div>
          <button class="btn btn-primary" onclick="tDraw('${t.id}', ${gi})">🎲 Izvuci stolove za partiju ${gi + 1}</button></div>`;
      }
      continue;
    }
    const noResults = !g.results || g.results.every(r => !r);
    const html = `<div class="t-section"><div class="kolo-tablica-header"><span class="kolo-title">PARTIJA ${gi + 1}</span>
        ${tGameComplete(g) ? '<span class="kolo-date"> · ✅ odigrana</span>' : ''}
        ${g.show ? `<button class="btn btn-ghost btn-sm" style="margin-left:auto" onclick="tShowDraw('${t.id}', ${gi})">▶ Pogledaj ždrijeb</button>` : ''}
        ${isAdmin && noResults && !t.finals ? `<button class="btn btn-ghost btn-sm" style="${g.show ? '' : 'margin-left:auto'}" onclick="tDraw('${t.id}', ${gi})">🎲 Ponovi ždrijeb</button>` : ''}</div>
      <div class="t-tables">${g.tables.map((tb, ti) => tTableCardHtml(t, 'q' + gi, ti, tb, g.results && g.results[ti], g.show ? ['Stol 1 · Pacman', 'Stol 2 · Brixton'][ti] : `Stol ${ti + 1}`, name)).join('')}</div>
      ${!t.finals && tHasForm('q' + gi, g.tables.map((tb, ti) => [tb, g.results && g.results[ti]])) ? tSaveAllBtn(t, 'q' + gi) : ''}</div>`;
    if (tGameComplete(g)) gamesHtml += html; else activeHtml += html;
  }

  // --- gumb za završnicu ---
  let finalsBtn = '';
  if (isAdmin && !t.finals && tQualiDone(t)) {
    const sizes = tFinalGroupSizes(t.players.length);
    finalsBtn = `<div class="card t-cta"><div>Sve 4 partije su odigrane. Završnica: ${sizes.length} ${sizes.length === 1 ? 'stol' : 'stola'}
      (prvi za pobjedu, zadnji za poraz${sizes.length > 2 ? ', ostali za poredak' : ''}).</div>
      <button class="btn btn-primary" onclick="tStartFinals('${t.id}')">🏁 Kreni u završnicu</button></div>`;
  }

  return `${tWarnHtml()}<div class="t-head">
      <button class="btn btn-ghost btn-sm" onclick="tBack()">← Svi turniri</button>
      <div class="t-head-title"><span class="kolo-title">${escHtml(t.name)}</span>
        <span class="kolo-date">${t.date ? formatDate(t.date) + ' · ' : ''}${t.players.length} igrača</span></div>
      <span class="t-badge t-badge-${st.key}">${st.text}</span>
      ${isAdmin ? `<button class="btn btn-sm btn-danger" onclick="tDelete('${t.id}')" title="Obriši turnir">🗑️</button>` : ''}
    </div>
    ${finalHtml}${finalsTablesHtml}${finalsBtn}${activeHtml}${qualiTable}${gamesHtml}`;
}

function tTableCardHtml(t, phase, ti, players, result, title, name) {
  const size = players.length;
  const done = result && players.every(pid => result.places[pid]);
  const key = `${phase}-${ti}`;
  if (done && !(isAdmin && tView.edit === key)) {
    const sorted = [...players].sort((a, b) => result.places[a] - result.places[b]);
    return `<div class="partija-card t-table"><div class="partija-header"><span class="partija-num">${title}</span>
        ${isAdmin && !(phase !== 'f' && t.finals) ? `<button class="btn btn-ghost btn-sm" style="margin-left:auto" onclick="tEdit('${key}')">✏️</button>` : ''}</div>
      ${sorted.map(pid => {
        const pl = result.places[pid];
        const muhe = tIsDrek(pl, size) && result.muhe ? ` <span class="t-muhe">🪰${result.muhe}</span>` : '';
        return `<div class="result-row"><span class="result-place">${tPlaceIcon(pl, size)}</span><span class="result-name">${name(pid)}</span>${muhe}</div>`;
      }).join('')}</div>`;
  }
  if (!isAdmin) {
    return `<div class="partija-card t-table"><div class="partija-header"><span class="partija-num">${title}</span><span class="kolo-date" style="margin-left:auto">čeka rezultat</span></div>
      ${players.map(pid => `<div class="result-row"><span class="result-place">·</span><span class="result-name">${name(pid)}</span></div>`).join('')}</div>`;
  }
  // unos rezultata: za svako mjesto odaberi igrača s tog stola
  const opts = sel => `<option value="">-- odaberi --</option>` + players.map(pid =>
    `<option value="${pid}"${sel === pid ? ' selected' : ''}>${name(pid)}</option>`).join('');
  const current = place => result ? (players.find(pid => result.places[pid] === place) || '') : '';
  let rows = '';
  for (let place = 1; place <= size; place++) {
    rows += `<div class="t-pick"><span class="result-place">${tPlaceIcon(place, size)}</span>
      <select class="form-input" data-tkey="${key}" data-place="${place}" onchange="tDirty=true">${opts(current(place))}</select></div>`;
  }
  rows += `<div class="t-pick t-pick-muhe"><span class="result-place">🪰</span><label>Muhe (drek):</label>
    <select class="form-input" data-tkey="${key}" data-muhe="1" onchange="tDirty=true">${[0, 1, 2, 3, 4].map(v => `<option value="${v}"${result && result.muhe === v ? ' selected' : ''}>${v}</option>`).join('')}</select></div>`;
  return `<div class="partija-card t-table t-editing"><div class="partija-header"><span class="partija-num">${title}</span></div>
    ${players.length ? `<div class="t-who">${players.map(name).join(' · ')}</div>` : ''}
    ${rows}
    ${done ? `<div class="form-actions"><button class="btn btn-ghost btn-sm" onclick="tEdit(null)">Odustani</button></div>` : ''}</div>`;
}

// Ima li u ovoj fazi barem jedan stol s formom za unos (admin)
function tHasForm(phase, list) {
  if (!isAdmin) return false;
  return list.some(([players, result], ti) => {
    const done = result && players.every(pid => result.places[pid]);
    return !done || tView.edit === `${phase}-${ti}`;
  });
}
function tSaveAllBtn(t, phase) {
  return `<div class="form-actions t-saveall"><button class="btn btn-primary" onclick="tSaveAll('${t.id}', '${phase}')">💾 Spremi sve stolove</button></div>`;
}

// ---------- akcije ----------

function tOpen(id) { tView = { mode: 'detail', id }; tDirty = false; renderTurniri(); window.scrollTo(0, 0); }
function tOpenNew() { if (!isAdmin) { openAdminModal(); return; } tView = { mode: 'new', id: null }; tDirty = true; renderTurniri(); }
function tBack() { tView = { mode: 'list', id: null }; tDirty = false; renderTurniri(); }
function tEdit(key) { tView.edit = key; tDirty = !!key; renderTurniri(); }

function tCountNames() {
  const n = tParseNames(document.getElementById('tNames').value).length;
  const el = document.getElementById('tCount');
  const sizes = tTableSizes(n);
  el.textContent = n < T_MIN ? `${n} igrača (treba najmanje ${T_MIN})`
    : `${n} igrača · ${sizes.length} stola po partiji (${sizes.join(' + ')})`;
  el.classList.toggle('t-count-bad', n < T_MIN);
}
function tAddName(n) {
  const ta = document.getElementById('tNames');
  const names = tParseNames(ta.value);
  if (names.some(x => x.toLowerCase() === n.toLowerCase())) { showToast(`${n} je već na popisu`); return; }
  ta.value = (ta.value.trim() ? ta.value.trim() + '\n' : '') + n;
  tCountNames();
}

async function tCreate() {
  const name = document.getElementById('tName').value.trim() || 'Turnir';
  const date = document.getElementById('tDate').value;
  const names = tParseNames(document.getElementById('tNames').value);
  if (names.length < T_MIN) { showToast(`Treba najmanje ${T_MIN} igrača`, true); return; }
  const base = Date.now().toString(36);
  const t = {
    id: 't' + base, name, date, seed: tRandInt(1e9),
    players: names.map((n, i) => ({ id: `${base}-${i}`, name: n })),
    games: [], finals: null
  };
  state.tournaments.push(t);
  tView = { mode: 'detail', id: t.id };
  renderTurniri();
  await tSave('Turnir napravljen! 🏟️');
}

async function tDraw(id, gi) {
  const t = tGet(id); if (!t || !isAdmin) return;
  if (t.games[gi] && t.games[gi].results && t.games[gi].results.some(r => r) ) { showToast('Partija već ima rezultate', true); return; }
  if (t.players.length === 8 && typeof DrawShow !== 'undefined') {
    // 8 igrača: ždrijeb s videom. Redom izvučeni idu naizmjence u Pacman (Stol 1) i Brixton (Stol 2).
    const order = tShuffle(t.players.map(p => p.id));
    t.games[gi] = { tables: [order.filter((_, i) => i % 2 === 0), order.filter((_, i) => i % 2 === 1)], results: [], show: { order } };
    tShowDraw(t, gi, true);   // pokreni odmah, unutar klika (zbog zvuka)
    renderTurniri();
    await tSave(`Stolovi za partiju ${gi + 1} izvučeni 🎲`);
    return;
  }
  t.games[gi] = { tables: tDrawTables(t.players.map(p => p.id)), results: [] };
  renderTurniri();
  await tSave(`Stolovi za partiju ${gi + 1} izvučeni 🎲`);
}

function tShowDraw(t, gi, autoplay) {
  if (typeof t === 'string') t = tGet(t);
  const g = t && t.games[gi];
  if (!g || !g.show || typeof DrawShow === 'undefined') return;
  const nm = id => (t.players.find(p => p.id === id) || {}).name || '?';
  DrawShow.open({ names: g.show.order.map(nm), title: `${t.name} · Partija ${gi + 1}`, autoplay: !!autoplay });
}

function tReadTable(key, players) {
  const places = {}, used = new Set();
  for (let place = 1; place <= players.length; place++) {
    const sel = document.querySelector(`select[data-tkey="${key}"][data-place="${place}"]`);
    const pid = sel && sel.value;
    if (!pid) return { error: 'Odaberi igrača za svako mjesto' };
    if (used.has(pid)) return { error: 'Isti igrač je na dva mjesta' };
    used.add(pid); places[pid] = place;
  }
  const m = document.querySelector(`select[data-tkey="${key}"][data-muhe]`);
  return { places, muhe: parseInt(m ? m.value : 0) || 0 };
}

// Jedan gumb: spremi sve stolove te faze koji imaju upisan rezultat
async function tSaveAll(id, phase) {
  const t = tGet(id); if (!t || !isAdmin) return;
  let list;
  if (phase === 'f') list = (t.finals || []).map(g => ({ players: g.players, set: r => { g.result = r; } }));
  else {
    const g = t.games[parseInt(phase.slice(1))]; if (!g) return;
    if (!g.results) g.results = [];
    list = g.tables.map((tb, ti) => ({ players: tb, set: r => { g.results[ti] = r; } }));
  }
  const todo = [];
  for (let ti = 0; ti < list.length; ti++) {
    const key = `${phase}-${ti}`;
    const sels = [...document.querySelectorAll(`select[data-tkey="${key}"][data-place]`)];
    if (!sels.length) continue;                       // stol je već spremljen i nije u uređivanju
    if (sels.every(x => !x.value)) continue;          // stol još nije upisan, preskoči
    const r = tReadTable(key, list[ti].players);
    if (r.error) { showToast(`Stol ${ti + 1}: ${r.error.toLowerCase()}`, true); return; }
    todo.push([list[ti], r]);
  }
  if (!todo.length) { showToast('Upiši rezultat barem jednog stola', true); return; }
  todo.forEach(([item, r]) => item.set(r));
  tView.edit = null;
  renderTurniri();
  let msg = todo.length === 1 ? 'Rezultat spremljen ✅' : `Spremljeno ${todo.length} stola ✅`;
  if (phase === 'f' && tFinalsDone(t)) msg = `🏆 Pobjednik turnira: ${tFinalRanking(t)[0].name}!`;
  await tSave(msg);
}

async function tSaveTable(id, key) {
  const t = tGet(id); if (!t || !isAdmin) return;
  const [phase, tiStr] = key.split('-');
  const ti = parseInt(tiStr);
  let players, setResult;
  if (phase === 'f') {
    const g = t.finals && t.finals[ti]; if (!g) return;
    players = g.players; setResult = r => { g.result = r; };
  } else {
    const gi = parseInt(phase.slice(1));
    const g = t.games[gi]; if (!g) return;
    players = g.tables[ti];
    setResult = r => { if (!g.results) g.results = []; g.results[ti] = r; };
  }
  const r = tReadTable(key, players);
  if (r.error) { showToast(r.error, true); return; }
  setResult(r);
  tView.edit = null;
  renderTurniri();
  let msg = 'Rezultat spremljen ✅';
  if (phase === 'f' && tFinalsDone(t)) msg = `🏆 Pobjednik turnira: ${tFinalRanking(t)[0].name}!`;
  await tSave(msg);
}

async function tStartFinals(id) {
  const t = tGet(id); if (!t || !isAdmin || !tQualiDone(t)) return;
  t.finals = tBuildFinals(t);
  renderTurniri();
  await tSave('Završnica je postavljena 🏁');
}

async function tCancelFinals(id) {
  const t = tGet(id); if (!t || !isAdmin) return;
  if (t.finals && t.finals.some(g => g.result)) { showToast('Završnica već ima rezultate', true); return; }
  if (!confirm('Poništiti završnicu i vratiti se na kvalifikacije?')) return;
  t.finals = null;
  renderTurniri();
  await tSave('Završnica poništena');
}

async function tDelete(id) {
  const t = tGet(id); if (!t || !isAdmin) return;
  if (!confirm(`Obrisati turnir "${t.name}"? Ovo se ne može vratiti.`)) return;
  state.tournaments = state.tournaments.filter(x => x.id !== id);
  tBack();
  await tSave('Turnir obrisan');
}
