/* Verdelago · Perdidos e Achados — Supabase-backed app on GitHub Pages.
   Behind a shared login (RLS: only authenticated read/write), so guest data is
   never public. Two roles (from the user's app_metadata):
     · manager      -> full dashboard (list, search, +Novo)
     · housekeeping -> upload-only: first-run name, then just photo + send */

// Auth options are spelled out rather than left to defaults so a future
// supabase-js default cannot quietly start logging staff out.
//   persistSession/autoRefreshToken: keep them signed in across app launches.
//   detectSessionInUrl:false        : we own the URL hash (the QR poster uses
//                                     #k=hk); nothing here ever arrives as an
//                                     OAuth/magic-link callback.
// NB storageKey is deliberately NOT set. Changing it would orphan every session
// already stored on every phone and sign the whole team out once.
const sb = supabase.createClient(CONFIG.url, CONFIG.anon, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
});
const HK_NAMES = (typeof CONFIG !== 'undefined' && Array.isArray(CONFIG.hkNames)) ? CONFIG.hkNames : [];

const SL = { found:'Encontrado', stored:'Armazenado', returned:'Devolvido', disposed:'Descartado' };
const CL = { Clothing:'Roupa', Electronics:'Eletrónica', Documents:'Documentos', Keys:'Chaves',
  'Bags & Luggage':'Malas e Bagagem', 'Jewelry & Watches':'Joias e Relógios', Toiletries:'Artigos de Higiene',
  'Books & Media':'Livros e Média', 'Sports Equipment':'Equip. Desportivo', 'Children Items':'Artigos de Criança', Other:'Outros' };
const CATS = Object.keys(CL);
const STORES = ['', 'Back Office - Caixa de L&F', 'Back Office - Cofres', 'Housekeeping Storage', 'Sala de Bagagens 1 (Trancada)', 'Sala de Bagagens 2 (Aberta)'];
const clabel = (c) => CL[c] || c || 'Outros';
const esc = (s) => String(s == null ? '' : s);
const $ = (id) => document.getElementById(id);

/* ---------- The bag tag ----------
   Housekeeping writes this reference on the bag the item goes into, so months
   later a bag on a shelf can be matched back to its record — which is the whole
   reason the number exists.

   It is the row id, dressed up: HSK-014. Not a new column, because adding one
   needs the Supabase service key this machine does not hold — and the id is
   already unique, permanent, assigned by the database and never reused, which
   is exactly what a physical label needs. Padded to 3 so every tag written this
   year is the same width on the bag; ids past 999 simply grow a digit. */
const refCode = (it) => 'HSK-' + String((it && it.id) != null ? it.id : '?').padStart(3, '0');
// "HSK-014", "hsk 14", "#14" and "14" must all reach item 14 — and nothing else.
// PA- is still accepted: it was the prefix for the first few hours this shipped,
// and anything already written on a bag has to keep working.
const refQuery = (q) => {
  const n = q.replace(/[^0-9a-z]/gi, '').toLowerCase().replace(/^(hsk|pa)/, '');
  return /^\d+$/.test(n) ? String(parseInt(n, 10)) : null;
};

/* ---------- Status follows the storage location ----------
   "Armazenado" and "está guardado em X" are the same fact stated twice, and
   staff were only ever setting the second one — so 46 items sat on the
   dashboard as "Encontrado" while being visibly filed in the Cofres. Nobody is
   going to remember to tick a status pill as well, so the status is derived:
   give an item a storage location and it is stored; take it away and it is back
   to merely found.

   Returned and discarded items are exempt. Those are end states, and where the
   thing happens to be sitting no longer says anything about them.
   Returns the status to apply, or null when it is already right. */
function statusForStorage(it, loc) {
  if (it.status === 'returned' || it.status === 'disposed') return null;
  const want = (loc || '').trim() ? 'stored' : 'found';
  return want === it.status ? null : want;
}

function guessCat(t) {
  t = (t || '').toLowerCase();
  const m = [
    [/óculos|oculos|sunglass|glasses/, 'Jewelry & Watches'], [/relógio|relogio|watch|pulseira|colar|anel|brinco|joia/, 'Jewelry & Watches'],
    [/carreg|charger|telem|phone|iphone|fones|headphone|auscult|cabo|power ?bank|portátil|laptop|tablet|camera|câmara/, 'Electronics'],
    [/passaporte|cartão|cartao|bilhete|documento|carta/, 'Documents'], [/chave|key/, 'Keys'],
    [/mala|mochila|saco|bolsa|carteira|bag|luggage/, 'Bags & Luggage'],
    [/toalha|roupa|casaco|camisa|t-?shirt|calç|chapéu|chapeu|boné|bone|fato|biquini|bikini|sapato|ténis|tenis|meia/, 'Clothing'],
    [/bola|raquete|touca|barbatana|prancha|bike|bicicleta/, 'Sports Equipment'],
    [/livro|revista|book|kobo|kindle/, 'Books & Media'],
    [/creme|escova|pasta|higiene|shampoo|perfume/, 'Toiletries'], [/criança|crianca|bebé|bebe|brinquedo|fralda|chupeta/, 'Children Items'],
  ];
  for (const [re, c] of m) if (re.test(t)) return c;
  return 'Other';
}

function compress(file) {
  return new Promise(res => {
    if (!/^image\//.test(file.type)) return res(file);
    const url = URL.createObjectURL(file), im = new Image();
    im.onload = () => {
      URL.revokeObjectURL(url); let { width: w, height: h } = im; const max = 1600;
      if (Math.max(w, h) > max) { const s = max / Math.max(w, h); w = Math.round(w * s); h = Math.round(h * s); }
      const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(im, 0, 0, w, h);
      c.toBlob(b => res(b || file), 'image/jpeg', 0.7);
    };
    im.onerror = () => { URL.revokeObjectURL(url); res(file); };
    im.src = url;
  });
}

const nameKey = (s) => (s || '').trim().toLowerCase();

// Every person who enters a name gets a row in `staff` — so managers can see who
// is using the app, since when, and everything each of them has registered.
function deviceId() {
  try {
    let d = localStorage.getItem('device_id');
    if (!d) { d = 'd' + Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem('device_id', d); }
    return d;
  } catch (e) { return null; }
}
async function recordStaff(name) {
  const key = nameKey(name);
  if (!key) return;
  try {
    await sb.from('staff').upsert(
      { name: name.trim(), name_key: key, device_id: deviceId(), last_seen: new Date().toISOString() },
      { onConflict: 'name_key' }
    );
  } catch (e) { /* never block a registration because the register failed */ }
}

// Shared insert+upload used by BOTH the manager form and the housekeeping form.
async function createItem(fields, files) {
  const { data: row, error } = await sb.from('items').insert({
    // saying where it is being put away at registration already stores it
    title: fields.title, category: fields.category || guessCat(fields.title),
    status: (fields.storage_location || '').trim() ? 'stored' : 'found',
    found_location: fields.found_location || '', storage_location: fields.storage_location || '',
    found_by: fields.found_by || '', found_by_key: nameKey(fields.found_by), source: fields.source || 'app',
  }).select().single();
  if (error) throw error;
  // O artigo já está gravado; uma foto que falhe não pode desfazer isso. Mas
  // também não pode desaparecer sem ninguém saber — era o que acontecia: o
  // `if (!ue)` descartava a falha e o registo ficava sem fotografia, sem aviso
  // nenhum a quem o registou. Agora contam-se as falhas e quem regista é
  // avisado no ecrã de confirmação.
  const paths = [];
  let falhas = 0;
  for (let i = 0; i < files.length; i++) {
    const blob = await compress(files[i]);
    const p = `${row.id}/${Date.now()}-${i}.jpg`;
    const { error: ue } = await sb.storage.from('items').upload(p, blob, { contentType: 'image/jpeg', upsert: true });
    if (ue) { falhas++; console.error('[lf] falhou enviar foto', { item: row.id, i, error: ue }); }
    else paths.push(p);
  }
  if (paths.length) await sb.from('items').update({ photos: paths }).eq('id', row.id);
  return { row, falhas };
}

/* Aviso no ecrã de confirmação quando alguma foto não subiu. */
function avisarFotos(elId, falhas) {
  const el = $(elId); if (!el) return;
  if (!falhas) { el.hidden = true; return; }
  el.textContent = falhas === 1
    ? 'O artigo ficou registado, mas 1 fotografia não chegou a subir. Abre o artigo e volta a adicioná-la.'
    : `O artigo ficou registado, mas ${falhas} fotografias não chegaram a subir. Abre o artigo e volta a adicioná-las.`;
  el.hidden = false;
}

/* ================= One-year sign-in ================= */
// Supabase can enforce this server-side (sessions_timebox) but only on paid
// plans, so we hold the clock here: the session itself refreshes forever, and
// after a year we deliberately sign out and ask for the password again.
const YEAR_MS = 365 * 24 * 60 * 60 * 1000;
function stampAuth() { try { localStorage.setItem('auth_since', String(Date.now())); } catch (e) {} }
function authAge() {
  try { const v = parseInt(localStorage.getItem('auth_since') || '0', 10); return v ? Date.now() - v : null; }
  catch (e) { return null; }
}
async function enforceYear(session) {
  const age = authAge();
  if (age === null) { stampAuth(); return session; }   // first time we've seen it — start the clock
  if (age > YEAR_MS) {
    await sb.auth.signOut();
    try { localStorage.removeItem('auth_since'); } catch (e) {}
    return null;
  }
  return session;
}

/* ================= Auth / routing ================= */
function showLogin(msg) {
  $('appwrap').hidden = true; $('hk').hidden = true; $('login').style.display = 'flex';
  if (msg) { const e = $('login-err'); e.textContent = msg; e.style.display = 'block'; }
}
function route(session) {
  $('login').style.display = 'none';
  const role = (session.user.app_metadata && session.user.app_metadata.role) || 'manager';
  if (role === 'housekeeping') initHK(); else showApp();
}
async function doLogin() {
  const u = $('u').value.trim(), p = $('p').value;
  if (!u || !p) return;
  // lowercase on purpose: phone keyboards auto-capitalise the first letter, so
  // "Verdelago" must reach the same account as "verdelago".
  const email = (u.includes('@') ? u : u + '@verdelago.pt').toLowerCase();
  $('login-btn').disabled = true; $('login-btn').textContent = 'A entrar…';
  const { data, error } = await sb.auth.signInWithPassword({ email, password: p });
  $('login-btn').disabled = false; $('login-btn').textContent = 'Entrar';
  if (error || !data.session) { const e = $('login-err'); e.textContent = 'Utilizador ou palavra-passe inválidos.'; e.style.display = 'block'; return; }
  stampAuth();
  route(data.session);
}
$('login-btn').addEventListener('click', doLogin);
$('p').addEventListener('keyup', (e) => { if (e.key === 'Enter') doLogin(); });
$('logout').addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });

/* ================= Manager dashboard ================= */
let ITEMS = [], status = '', signedCache = {}, view = 'items';
async function showApp() {
  $('appwrap').hidden = false; $('hk').hidden = true;
  await loadItems();
}
/* ---------- Assinar URLs de fotos, em lotes ----------
   O Storage do Supabase recusa mais de 1000 caminhos por pedido. Verificado
   contra este próprio projeto: 1000 caminhos -> HTTP 200; 1001 -> HTTP 400
   {"message":"body/paths must NOT have more than 1000 items"}.

   O loadItems() pedia TODAS as primeiras fotos num pedido só. Assim que o
   catálogo passou dos 1000 artigos com foto, o pedido começou a rebentar — e
   como só se lia `data` (o `error` era deitado fora), o `(data || [])` engolia
   a falha e TODAS as miniaturas ficavam em branco de uma vez, sem nada na
   consola. Daí "as fotos deixaram de aparecer" logo a seguir a uma leva de
   registos novos.

   Lotes de 500 para ter folga, e o erro passa a aparecer na consola. */
const SIGN_BATCH = 500;
async function signMany(paths, expiresIn = 3600) {
  const out = [];
  for (let i = 0; i < paths.length; i += SIGN_BATCH) {
    const chunk = paths.slice(i, i + SIGN_BATCH);
    const { data, error } = await sb.storage.from('items').createSignedUrls(chunk, expiresIn);
    if (error) { console.error('[lf] falhou assinar fotos', { desde: i, n: chunk.length, error }); continue; }
    out.push(...(data || []));
  }
  return out;
}

/* O PostgREST corta a resposta num número máximo de linhas definido no
   servidor. Esta consulta não tinha .limit() nem .range() nenhum, portanto
   dependia inteiramente desse corte — e quando o catálogo o ultrapassasse, os
   artigos mais antigos desapareciam da lista sem aviso. Passa a pedir por
   páginas até vir uma página incompleta. A ordem (found_date, id) é estável,
   por isso a paginação não salta nem repete. */
const PAGE = 1000;
async function fetchAllItems() {
  const all = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await sb.from('items').select('*')
      .order('found_date', { ascending: false }).order('id', { ascending: false })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    all.push(...(data || []));
    if (!data || data.length < PAGE) return all;
  }
}

async function loadItems() {
  let rows;
  try { rows = await fetchAllItems(); }
  catch (error) {
    console.error('[lf] falhou carregar artigos', error);
    $('empty').hidden = false; $('empty').querySelector('.empty-state__title').textContent = 'Erro ao carregar';
    return;
  }
  ITEMS = rows;
  const firsts = ITEMS.filter(i => i.photos && i.photos.length).map(i => i.photos[0]);
  if (firsts.length) { (await signMany(firsts)).forEach(x => { if (x.signedUrl) signedCache[x.path] = x.signedUrl; }); }
  buildCats(); updateCounts(); renderList();
}
function buildCats() {
  const sel = $('catf'); sel.length = 1;
  [...new Set(ITEMS.filter(onShelf).map(i => i.category).filter(Boolean))].sort((a, b) => clabel(a).localeCompare(clabel(b), 'pt'))
    .forEach(c => { const o = document.createElement('option'); o.value = c; o.textContent = clabel(c); sel.appendChild(o); });
}
// A "prateleira" é o que ainda está cá. Um artigo devolvido ao hóspede ou
// descartado já saiu: não pertence à lista de entrada, só ao seu próprio
// separador. O descartado estava a faltar aqui — ficava à vista em "Todos"
// como se ainda estivesse na arrecadação.
const onShelf = (it) => it.status !== 'returned' && it.status !== 'disposed';
function updateCounts() {
  const live = ITEMS.filter(onShelf);
  const s = { all: live.length, found: live.filter(i => i.status === 'found').length,
    stored: live.filter(i => i.status === 'stored').length,
    returned: ITEMS.filter(i => i.status === 'returned').length,
    disposed: ITEMS.filter(i => i.status === 'disposed').length };
  document.querySelectorAll('#pills .fpill__n').forEach(n => n.textContent = s[n.dataset.c]);
}
function currentList() {
  const q = $('q').value.trim().toLowerCase(), cat = $('catf').value;
  // Someone standing at the shelf with a labelled bag types the number off it.
  // Matched against the whole id, never as a substring — otherwise "10" would
  // hand back everything from 100 to 109 as well.
  const ref = q ? refQuery(q) : null;
  return ITEMS.filter(it => {
    // an explicit pill means exactly that status; "Todos" means everything still
    // on the shelf, i.e. not already handed back
    if (status) { if (it.status !== status) return false; }
    else if (!onShelf(it)) return false;
    if (cat && it.category !== cat) return false;
    if (!q) return true;
    if (ref && String(it.id) === ref) return true;
    return [it.title, it.description, it.found_location, it.found_by, it.linked_room, clabel(it.category)].join(' ').toLowerCase().includes(q);
  });
}
function tile(it, idx) {
  const days = it.found_date ? Math.floor((Date.now() - new Date(it.found_date).getTime()) / 864e5) : -1;
  const left = 90 - days, tc = left <= 7 ? 'tchip--urgent' : (left <= 30 ? 'tchip--warn' : 'tchip--ok');
  const a = document.createElement('div');
  a.className = 'item-tile'; a.style.animationDelay = Math.min(idx * 32, 400) + 'ms'; a.tabIndex = 0;
  const url = it.photos && it.photos.length ? signedCache[it.photos[0]] : null;
  a.innerHTML = url
    ? `<img class="item-tile__img" loading="lazy" src="${url}" alt=""><div class="item-tile__overlay"></div>`
    : `<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;"><svg width="52" height="52" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,.12)" stroke-width="1"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg></div>`;
  // a returned or discarded item has no deadline left to count down
  const open = it.status !== 'returned' && it.status !== 'disposed';
  const top = document.createElement('div'); top.className = 'item-tile__top';
  top.innerHTML = `<span class="gbadge gbadge--${esc(it.status)}"><span class="gbadge__dot"></span>${SL[it.status] || esc(it.status)}</span>` + (days >= 0 && open ? `<span class="tchip ${tc}">${left <= 0 ? 'Expirado!' : left + 'd'}</span>` : '');
  const bot = document.createElement('div'); bot.className = 'item-tile__bottom';
  // the ref leads the tile: scanning the grid against a number written on a bag
  // is the fastest way to find an item, so it has to be readable without opening
  bot.innerHTML = `<div class="tile-ref">${refCode(it)}</div><div class="item-tile__title"></div><div class="item-tile__meta"></div>`;
  bot.querySelector('.item-tile__title').textContent = it.title || 'Artigo';
  bot.querySelector('.item-tile__meta').textContent = it.found_location || clabel(it.category);
  a.appendChild(top); a.appendChild(bot);
  // every tile opens the full record — items without a photo included
  a.addEventListener('click', () => openDetail(it));
  a.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(it); } });
  return a;
}
function render() {
  const list = currentList(), g = $('grid');
  g.textContent = '';
  const f = document.createDocumentFragment(); list.forEach((it, i) => f.appendChild(tile(it, i))); g.appendChild(f);
  if (view !== 'items') return;          // another tab owns the header count and what's visible
  $('empty').hidden = list.length > 0; g.style.display = list.length ? 'grid' : 'none';
  $('count').textContent = `${list.length} ${list.length === 1 ? 'artigo' : 'artigos'}`;
}
// "Devolvidos" is a filter like the others, but it shows the return log (who
// took it, when) instead of plain tiles — that is the whole point of looking
// at returns.
function renderList() {
  if (view !== 'items') return;
  const isRet = status === 'returned';
  $('returns').hidden = !isRet;
  if (!isRet) { render(); return; }
  $('grid').style.display = 'none'; $('grid').textContent = ''; $('empty').hidden = true;
  renderReturns();
}
$('pills').addEventListener('click', (e) => {
  const p = e.target.closest('.fpill'); if (!p) return; e.preventDefault();
  status = p.dataset.status;
  document.querySelectorAll('#pills .fpill').forEach(x => x.classList.toggle('fpill--active', x === p));
  renderList();
});
$('q').addEventListener('input', renderList);
$('catf').addEventListener('change', renderList);

/* ---------- Equipa: who is using the app, and what each of them registered ---------- */
let STAFF = [];
const fmtDay = (s) => { if (!s) return '—'; const d = new Date(s); return isNaN(d) ? '—' : d.toLocaleDateString('pt-PT', { day:'2-digit', month:'2-digit', year:'numeric' }); };

async function loadStaff() {
  const { data } = await sb.from('staff').select('*').order('name');
  STAFF = data || [];
  renderTeam();
}
function renderTeam() {
  const box = $('team');
  // people who registered items but predate the register still deserve a row
  const seen = new Map(STAFF.map(s => [s.name_key, { ...s }]));
  for (const it of ITEMS) {
    const k = (it.found_by || '').trim().toLowerCase();
    if (!k) continue;
    if (!seen.has(k)) seen.set(k, { name: it.found_by.trim(), name_key: k, first_seen: null, last_seen: null, legacy: true });
  }
  const people = [...seen.values()].map(p => {
    const items = ITEMS.filter(i => (i.found_by || '').trim().toLowerCase() === p.name_key);
    return { ...p, items };
  }).sort((a, b) => b.items.length - a.items.length || a.name.localeCompare(b.name, 'pt'));

  if (!people.length) { box.innerHTML = '<div class="empty-state" style="padding:60px 20px;"><div class="empty-state__title">Ainda ninguém registou o nome</div></div>'; return; }

  box.innerHTML = people.map((p, idx) => `
    <div class="person" data-i="${idx}">
      <div class="person__head">
        <span class="person__chev">›</span>
        <span class="person__name"></span>
        <span class="person__count">${p.items.length} ${p.items.length === 1 ? 'artigo' : 'artigos'}</span>
        <span class="person__meta">
          ${p.first_seen ? 'Desde ' + fmtDay(p.first_seen) : 'Registos anteriores à app'}<br>
          ${p.last_seen ? 'Última vez ' + fmtDay(p.last_seen) : ''}
        </span>
      </div>
      <div class="person__items" hidden></div>
    </div>`).join('');

  // names via textContent so a staff-entered name can never inject markup
  box.querySelectorAll('.person').forEach((el, i) => {
    const p = people[i];
    el.querySelector('.person__name').textContent = p.name;
    el.querySelector('.person__head').addEventListener('click', async () => {
      const wrap = el.querySelector('.person__items');
      const open = !wrap.hidden;
      wrap.hidden = open; el.classList.toggle('person--open', !open);
      if (!open && !wrap.dataset.filled) {
        const paths = p.items.filter(x => x.photos && x.photos.length).map(x => x.photos[0]);
        let signed = {};
        if (paths.length) {
          (await signMany(paths)).forEach(s => { if (s.signedUrl) signed[s.path] = s.signedUrl; });
        }
        wrap.innerHTML = p.items.map(it => {
          const u = it.photos && it.photos.length ? signed[it.photos[0]] : null;
          return `<div class="pitem">${u ? `<img src="${u}" alt="">` : ''}<div class="pitem__b"><div class="pitem__t"></div><div class="pitem__d">${fmtDay(it.found_date)}${it.found_location ? ' · ' + '' : ''}</div></div></div>`;
        }).join('');
        wrap.querySelectorAll('.pitem').forEach((n, j) => { n.querySelector('.pitem__t').textContent = p.items[j].title || 'Artigo'; });
        wrap.dataset.filled = '1';
      }
    });
  });
}
$('view-seg').addEventListener('click', (e) => {
  const t = e.target.closest('.vtab'); if (!t) return;
  view = t.dataset.view;
  document.querySelectorAll('#view-seg .vtab').forEach(x => x.classList.toggle('vtab--active', x === t));
  $('filters').hidden = view !== 'items';
  $('team').hidden = view !== 'team';
  $('empty').hidden = true;
  if (view === 'items') { renderList(); }
  else { $('grid').style.display = 'none'; $('returns').hidden = true; loadStaff(); }
});

/* ================= Full-screen layers (detail, upload, lightbox) =================
   Every layer must be closable three ways — its own visible Voltar/×, the Esc
   key, and the phone's Back button — otherwise a phone with no visible browser
   chrome traps the user until they reload. Each open pushes a history entry;
   the close buttons just go back, and popstate does the actual closing, so the
   stack and the DOM can never disagree. */
const LAYERS = [];
function pushLayer(closeFn) {
  LAYERS.push(closeFn);
  document.body.style.overflow = 'hidden';
  try { history.pushState({ lf: LAYERS.length }, ''); } catch (e) {}
}
function closeLayer() {                       // called by Voltar / × / Esc
  if (!LAYERS.length) return;
  try { history.back(); } catch (e) { runTopLayer(); }
}
function runTopLayer() {
  const fn = LAYERS.pop();
  if (fn) fn();
  if (!LAYERS.length) document.body.style.overflow = '';
}
window.addEventListener('popstate', () => { if (LAYERS.length) runTopLayer(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && LAYERS.length) closeLayer(); });

/* ================= Item detail ================= */
const fmtDate = (s) => {
  if (!s) return null;
  const d = new Date(s);
  return isNaN(d) ? String(s) : d.toLocaleDateString('pt-PT', { day: '2-digit', month: 'short', year: 'numeric' });
};
// "Origem" only earns a row when it tells reception something they can act on.
// 75 of 76 items say they came from the old system, which is noise — so those
// show nothing at all rather than a line nobody can interpret.
const SOURCE_L = { app: 'Registado na app', housekeeping: 'Registado pelo housekeeping', web: 'Registado na app' };
const slabel = (s) => SOURCE_L[s] || '';
const ST_FLOW = [['found', 'Encontrado'], ['stored', 'Armazenado'], ['returned', 'Devolvido'], ['disposed', 'Descartado']];

/* ---------- The return record ----------
   Who took the item, when, and against what ID belongs in its own columns
   (claimed_by / claimed_date / claimed_notes) — but adding columns needs the
   Supabase service key, which this machine does not hold. So it is stored as
   one tagged JSON line inside `notes`: machine-readable, never shown raw to
   staff, and a straight lift into real columns the day they exist. */
const RT_RE = /^\[devolucao\]\s*(\{.*\})[ \t]*$/m;
function parseReturn(notes) {
  const m = (notes || '').match(RT_RE);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch (e) { return null; }
}
function stripReturn(notes) {
  return (notes || '').replace(RT_RE, '').replace(/\n{3,}/g, '\n\n').trim();
}
function withReturn(notes, rec) {
  const base = stripReturn(notes);
  return (base ? base + '\n\n' : '') + '[devolucao] ' + JSON.stringify(rec);
}

let DV = null;                 // item currently on screen
let dvPhotos = [], dvIdx = 0;  // signed urls for its photos

async function openDetail(it) {
  DV = it; dvPhotos = []; dvIdx = 0;
  $('dv-top-title').textContent = it.title || 'Artigo';
  $('dv').hidden = false;
  $('dv').scrollTop = 0;
  pushLayer(() => { $('dv').hidden = true; DV = null; });
  renderDetail();
  if (it.photos && it.photos.length) {
    const signed = await signMany(it.photos);
    if (DV !== it) return;                     // closed (or another item opened) while signing
    dvPhotos = signed.map(d => d.signedUrl).filter(Boolean);
    renderDetail();
  }
}
$('dv-back').addEventListener('click', closeLayer);

function row(k, v, opts) {
  if (v == null || v === '' ) { if (!(opts && opts.always)) return ''; }
  const empty = (v == null || v === '');
  const d = document.createElement('div'); d.className = 'dv-row';
  const kk = document.createElement('span'); kk.className = 'dv-row__k'; kk.textContent = k;
  const vv = document.createElement('span'); vv.className = 'dv-row__v' + (empty ? ' dv-row__v--muted' : '') + (opts && opts.mono && !empty ? ' refchip' : '');
  vv.textContent = empty ? '—' : String(v);              // textContent: staff-entered text can never inject markup
  d.appendChild(kk); d.appendChild(vv);
  return d.outerHTML;
}

function renderDetail() {
  const it = DV; if (!it) return;
  const body = $('dv-body');
  const days = it.found_date ? Math.floor((Date.now() - new Date(it.found_date).getTime()) / 864e5) : -1;
  const left = 90 - days;
  const tcol = left <= 7 ? '#DC2626' : (left <= 30 ? '#D97706' : '#2E5E4E');
  const pct = Math.max(0, Math.min(100, (days / 90) * 100));
  const active = it.status !== 'returned' && it.status !== 'disposed';

  const hero = dvPhotos.length
    ? `<div class="dv-hero" id="dv-hero"><img src="${dvPhotos[dvIdx]}" alt="">${dvPhotos.length > 1 ? `<span class="dv-hero__n">${dvIdx + 1} / ${dvPhotos.length}</span>` : ''}</div>`
    : (it.photos && it.photos.length
        ? `<div class="dv-hero"><span style="color:#8FA096;font-size:.85rem;">A carregar foto…</span></div>`
        : `<div class="dv-hero" style="cursor:default;"><svg width="58" height="58" viewBox="0 0 24 24" fill="none" stroke="rgba(46,94,78,.20)" stroke-width="1"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg></div>`);

  const thumbs = dvPhotos.length > 1
    ? `<div class="dv-thumbs">${dvPhotos.map((u, i) => `<div class="dv-thumb${i === dvIdx ? ' dv-thumb--on' : ''}" data-i="${i}"><img src="${u}" alt=""></div>`).join('')}</div>`
    : '';

  const ret = parseReturn(it.notes);
  const notes = [it.description, stripReturn(it.notes)].filter(Boolean).join('\n\n');

  body.innerHTML = `
    ${hero}${thumbs}
    <div class="dv-head">
      <h1 class="dv-title" id="dv-title"></h1>
      <span class="gbadge gbadge--${esc(it.status)}" style="flex:0 0 auto;margin-top:6px;"><span class="gbadge__dot"></span>${SL[it.status] || esc(it.status)}</span>
    </div>
    <p class="dv-sub" id="dv-sub"></p>

    <div class="dv-card">
      ${row('Referência', refCode(it), { always: true, mono: true })}
      ${row('Local encontrado', it.found_location, { always: true })}
      ${row('Onde está guardado', it.storage_location, { always: true })}
      ${row('Categoria', clabel(it.category))}
      ${row('Encontrado por', it.found_by, { always: true })}
      ${row('Data', fmtDate(it.found_date), { always: true })}
      ${row('Registado em', fmtDate(it.created_at))}
      ${row('Origem', slabel(it.source))}
      ${row('Quarto', it.linked_room)}
      ${row('Devolvido a', ret && ret.to)}
      ${row('Data devolução', ret && fmtDate(ret.when))}
      ${row('Notas devolução', ret && ret.note)}
    </div>

    ${notes ? `<div class="dv-label">Notas</div><div class="dv-card"><div class="dv-notes" id="dv-notes"></div></div>` : ''}

    ${active && days >= 0 ? `
      <div class="dv-card">
        <div class="dv-timer">
          <div class="dv-timer__head">
            <span class="dv-timer__label">Prazo de 3 meses</span>
            <span class="dv-timer__val" style="color:${tcol};">${left <= 0 ? 'Expirado!' : left + 'd restantes'}</span>
          </div>
          <div class="dv-timer__track"><div class="dv-timer__fill" style="width:${pct}%;background:${tcol};"></div></div>
          <div class="dv-timer__foot"><span>${fmtDate(it.found_date) || ''}</span><span>${days}d de 90</span></div>
        </div>
      </div>` : ''}

    <div class="dv-saving" id="dv-saving" hidden>A guardar…</div>

    ${active ? `<button class="dv-cta" id="dv-return">Devolver ao hóspede</button>` : ''}
    <button class="dv-edit" id="dv-edit">Editar informações</button>

    <div class="dv-label">Estado</div>
    <div class="dv-pills" id="dv-status">
      ${ST_FLOW.map(([v, l]) => `<button class="dv-pill${it.status === v ? ' dv-pill--on' : ''}" data-st="${v}">${l}</button>`).join('')}
    </div>

    ${active ? `
      <div class="dv-label">Mover para</div>
      <div class="dv-pills" id="dv-store">
        ${STORES.filter(Boolean).map(s => `<button class="dv-pill${it.storage_location === s ? ' dv-pill--on' : ''}" data-loc="${esc(s)}">${esc(s)}</button>`).join('')}
      </div>` : ''}

    ${it.status === 'returned' ? `<button class="dv-revert" id="dv-revert">reverter devolução</button>` : ''}`;

  $('dv-title').textContent = it.title || 'Artigo';
  $('dv-sub').textContent = [clabel(it.category), fmtDate(it.found_date)].filter(Boolean).join(' · ');
  if (notes) $('dv-notes').textContent = notes;

  const heroEl = $('dv-hero');
  if (heroEl) heroEl.addEventListener('click', () => openLb(dvPhotos, dvIdx));
  body.querySelectorAll('.dv-thumb').forEach(t => t.addEventListener('click', () => { dvIdx = +t.dataset.i; renderDetail(); }));

  $('dv-status').querySelectorAll('.dv-pill').forEach(b => b.addEventListener('click', () => {
    const st = b.dataset.st;
    if (st === it.status) return;
    // "Devolvido" must capture who took it — never a silent status flip
    if (st === 'returned') { openReturn(it); return; }
    if (st !== 'found' && st !== 'stored') { saveDetail({ status: st }); return; }
    const patch = { status: st, notes: stripReturn(it.notes) };
    // the other half of the same rule: saying it is NOT stored retires the
    // location, which would otherwise sit there claiming the opposite
    if (st === 'found') patch.storage_location = '';
    saveDetail(patch);
  }));

  const store = $('dv-store');
  if (store) store.querySelectorAll('.dv-pill').forEach(b => b.addEventListener('click', () => {
    // tapping the current location again clears it
    const loc = it.storage_location === b.dataset.loc ? '' : b.dataset.loc;
    const patch = { storage_location: loc };
    const st = statusForStorage(it, loc);
    if (st) patch.status = st;                  // moving it is what makes it "Armazenado"
    saveDetail(patch);
  }));

  const cta = $('dv-return');
  if (cta) cta.addEventListener('click', () => openReturn(it));
  $('dv-edit').addEventListener('click', () => openEdit(it));
  const rev = $('dv-revert');
  if (rev) rev.addEventListener('click', () => {
    if (!confirm('Reverter a devolução deste artigo?')) return;
    saveDetail({ status: 'found', notes: stripReturn(it.notes) });
  });
}

/* ---------- return dialog ---------- */
let rtItem = null;
function openReturn(it) {
  rtItem = it;
  $('rt-item').textContent = it.title || 'Artigo';
  $('rt-to').value = ''; $('rt-note').value = '';
  $('rt-go').disabled = false; $('rt-go').textContent = 'Confirmar devolução';
  $('rt').hidden = false;
  pushLayer(() => { $('rt').hidden = true; rtItem = null; });
  setTimeout(() => $('rt-to').focus(), 60);
}
$('rt-cancel').addEventListener('click', closeLayer);
$('rt-back').addEventListener('click', closeLayer);
$('rt-note').addEventListener('keyup', (e) => { if (e.key === 'Enter') $('rt-go').click(); });
$('rt-go').addEventListener('click', async () => {
  const it = rtItem; if (!it) return;
  const rec = { to: $('rt-to').value.trim(), note: $('rt-note').value.trim(), when: new Date().toISOString() };
  $('rt-go').disabled = true; $('rt-go').textContent = 'A guardar…';
  const patch = { status: 'returned', notes: withReturn(it.notes, rec) };
  const { error } = await sb.from('items').update(patch).eq('id', it.id);
  if (error) {
    $('rt-go').disabled = false; $('rt-go').textContent = 'Confirmar devolução';
    alert('Não foi possível guardar: ' + (error.message || error)); return;
  }
  Object.assign(it, patch);
  closeLayer();                                   // back to the item, now marked returned
  if (DV === it) renderDetail();
  updateCounts(); renderList();
});

/* ---------- Devoluções tab: the return log ---------- */
function renderReturns() {
  const box = $('returns');
  // currentList() so the search box and category filter work here too
  const list = currentList().filter(i => i.status === 'returned')
    .map(i => ({ i, r: parseReturn(i.notes) }))
    .sort((a, b) => new Date(b.r && b.r.when || b.i.updated_at || 0) - new Date(a.r && a.r.when || a.i.updated_at || 0));

  $('count').textContent = `${list.length} ${list.length === 1 ? 'devolução' : 'devoluções'}`;

  if (!list.length) {
    box.innerHTML = `<div class="empty-state" style="padding:60px 20px;">
      <div class="empty-state__title">Ainda não há devoluções</div>
      <div style="font-size:.85rem;color:#79837C;margin-top:8px;">Abra um artigo e toque em <b>Devolver ao hóspede</b> para registar a entrega.</div>
    </div>`;
    return;
  }

  box.innerHTML = list.map(({ i, r }) => {
    const u = i.photos && i.photos.length ? signedCache[i.photos[0]] : null;
    return `<div class="rlog" data-id="${i.id}">
      ${u ? `<img class="rlog__img" loading="lazy" src="${u}" alt="">` : `<div class="rlog__ph">◻</div>`}
      <div class="rlog__b">
        <div class="rlog__t"></div>
        <div class="rlog__to"></div>
        <div class="rlog__note"></div>
        <div class="rlog__d">${refCode(i)} · ${fmtDate(r && r.when) || fmtDate(i.updated_at) || '—'}</div>
      </div>
    </div>`;
  }).join('');

  // guest names via textContent — never innerHTML
  box.querySelectorAll('.rlog').forEach((el, n) => {
    const { i, r } = list[n];
    el.querySelector('.rlog__t').textContent = i.title || 'Artigo';
    el.querySelector('.rlog__to').textContent = r && r.to ? 'Devolvido a ' + r.to : 'Devolvido';
    const note = el.querySelector('.rlog__note');
    if (r && r.note) note.textContent = r.note; else note.remove();
    el.addEventListener('click', () => openDetail(i));
  });
}

async function saveDetail(patch) {
  const it = DV; if (!it) return;
  const box = $('dv-saving'); if (box) box.hidden = false;
  const { error } = await sb.from('items').update(patch).eq('id', it.id);
  if (box) box.hidden = true;
  if (error) { alert('Não foi possível guardar: ' + (error.message || error)); return; }
  Object.assign(it, patch);                       // ITEMS holds the same object reference
  renderDetail(); updateCounts(); renderList();
}

/* ================= Edit an item ================= */
/* Records are typed in a hurry, often one-handed on a phone in a corridor, so
   nearly every one of them needs correcting later: the wrong room, a name spelt
   differently, a date that was actually yesterday. Everything on this form is a
   plain column — status, storage and the return record keep their own dedicated
   controls on the detail sheet and are deliberately not duplicated here. */
let EDIT = null;
CATS.forEach(c => { const o = document.createElement('option'); o.value = c; o.textContent = clabel(c); $('ed-cat').appendChild(o); });
STORES.forEach(s => { const o = document.createElement('option'); o.value = s; o.textContent = s || '— não definido —'; $('ed-store').appendChild(o); });

function openEdit(it) {
  EDIT = it;
  $('ed-ref').textContent = refCode(it);
  $('ed-title').value = it.title || '';
  $('ed-cat').value = CATS.includes(it.category) ? it.category : 'Other';
  $('ed-loc').value = it.found_location || '';
  $('ed-room').value = it.linked_room || '';
  $('ed-store').value = STORES.includes(it.storage_location) ? it.storage_location : '';
  $('ed-by').value = it.found_by || '';
  // <input type=date> speaks only yyyy-mm-dd; found_date is a date column, but
  // an imported row can still carry a full timestamp, so keep just the day
  $('ed-date').value = (it.found_date || '').slice(0, 10);
  // The detail sheet shows description and notes as one block of text, so the
  // form edits them as one field too — and saves it all into `notes`, where the
  // real free text has always lived. The [devolucao] record is stripped out
  // here and put back on save: staff must never see or edit that raw JSON.
  $('ed-notes').value = [it.description, stripReturn(it.notes)].filter(Boolean).join('\n\n');
  $('ed-sending').hidden = true;
  $('ed').hidden = false;
  $('ed').scrollTop = 0;
  pushLayer(() => { $('ed').hidden = true; EDIT = null; });
}
$('ed-close').addEventListener('click', closeLayer);
$('ed-cancel').addEventListener('click', closeLayer);

$('ed-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const it = EDIT; if (!it) return;
  const title = $('ed-title').value.trim();
  if (!title) { $('ed-title').focus(); return; }
  const by = $('ed-by').value.trim();
  const text = $('ed-notes').value.trim();
  const ret = parseReturn(it.notes);

  const patch = {
    title,
    category: $('ed-cat').value,
    found_location: $('ed-loc').value.trim(),
    linked_room: $('ed-room').value.trim(),
    storage_location: $('ed-store').value,
    found_by: by,
    found_by_key: nameKey(by),          // the Equipa view groups on this, not on found_by
    found_date: $('ed-date').value || it.found_date,
    description: '',                    // folded into notes, see openEdit
    notes: ret ? withReturn(text, ret) : text,
  };

  // Only when the location actually moved. Saving an unrelated edit must not
  // quietly overrule a status someone set by hand on the detail sheet.
  if (patch.storage_location !== (it.storage_location || '')) {
    const st = statusForStorage(it, patch.storage_location);
    if (st) patch.status = st;
  }

  $('ed-sending').hidden = false;
  const { error } = await sb.from('items').update(patch).eq('id', it.id);
  $('ed-sending').hidden = true;
  if (error) { alert('Não foi possível guardar: ' + (error.message || error)); return; }

  Object.assign(it, patch);             // ITEMS holds the same object reference
  closeLayer();                         // back to the item, now showing the new values
  if (DV === it) renderDetail();
  buildCats(); updateCounts(); renderList();
});

/* ================= Lightbox ================= */
let lbSet = [], lbIdx = 0;
function openLb(urls, start) {
  lbSet = (urls || []).filter(Boolean); lbIdx = start || 0;
  if (!lbSet.length) return;
  lbPaint();
  $('lb').hidden = false;
  pushLayer(() => { $('lb').hidden = true; });
}
function lbPaint() {
  $('lb-img').src = lbSet[lbIdx];
  const c = $('lb-count');
  if (c) { c.textContent = lbSet.length > 1 ? `${lbIdx + 1} / ${lbSet.length}` : ''; c.hidden = lbSet.length < 2; }
  const multi = lbSet.length > 1;
  $('lb').querySelector('.pv').hidden = !multi;
  $('lb').querySelector('.nx').hidden = !multi;
}
function lbStep(d) { lbIdx = (lbIdx + d + lbSet.length) % lbSet.length; lbPaint(); }
$('lb').querySelector('.cl').addEventListener('click', closeLayer);
$('lb').querySelector('.pv').addEventListener('click', (e) => { e.stopPropagation(); lbStep(-1); });
$('lb').querySelector('.nx').addEventListener('click', (e) => { e.stopPropagation(); lbStep(1); });
// tapping the dark area closes too — the × alone is easy to miss on a phone
$('lb').addEventListener('click', (e) => { if (e.target.id === 'lb') closeLayer(); });

/* manager +Novo modal */
let selected = [];
CATS.forEach(c => { const o = document.createElement('option'); o.value = c; o.textContent = clabel(c); $('up-cat').appendChild(o); });
STORES.forEach(s => { const o = document.createElement('option'); o.value = s; o.textContent = s || '— não definido —'; $('up-store').appendChild(o); });
$('new-btn').addEventListener('click', () => {
  resetUp(); $('up').hidden = false;
  pushLayer(() => { $('up').hidden = true; resetUp(); });
});
$('up-close').addEventListener('click', closeLayer);
$('up-back').addEventListener('click', closeLayer);
function resetUp() { selected = []; $('up-prev').innerHTML = ''; $('up-form').reset(); $('up-sending').hidden = true; $('up-done').hidden = true; }
$('up-title').addEventListener('input', () => { $('up-cat').value = guessCat($('up-title').value); });
$('up-img').addEventListener('change', function () { Array.prototype.forEach.call(this.files, f => { if (selected.length < 5) selected.push(f); }); renderPrev($('up-prev'), selected); });
function renderPrev(box, arr) {
  box.innerHTML = '';
  arr.forEach((file, i) => {
    const w = document.createElement('div'); w.className = 'pwrap';
    const im = document.createElement('img'); const r = new FileReader(); r.onload = e => im.src = e.target.result; r.readAsDataURL(file); w.appendChild(im);
    const b = document.createElement('button'); b.type = 'button'; b.className = 'rm'; b.innerHTML = '&times;'; b.onclick = () => { arr.splice(i, 1); renderPrev(box, arr); }; w.appendChild(b);
    box.appendChild(w);
  });
}
$('up-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const title = $('up-title').value.trim(); if (!title) return;
  $('up-sending').hidden = false;
  try {
    const { row, falhas } = await createItem({ title, category: $('up-cat').value, found_location: $('up-loc').value.trim(), storage_location: $('up-store').value, found_by: $('up-by').value.trim(), source: 'app' }, selected);
    $('up-ref').textContent = refCode(row);      // to be written on the bag
    avisarFotos('up-photowarn', falhas);
    $('up-sending').hidden = true; $('up-done').hidden = false; await loadItems();
  } catch (err) { $('up-sending').hidden = true; alert('Não foi possível registar: ' + (err.message || err)); }
});
// stay on the sheet — closing and reopening would push a second history entry
$('up-again').addEventListener('click', resetUp);

/* ================= Housekeeping (upload-only) ================= */
let hkFiles = [];
// Optional, because housekeeping often registers an item in the corridor before
// it goes anywhere. Left blank the item arrives as "Encontrado"; filled in, the
// same rule as everywhere else marks it "Armazenado" on the spot, so reception
// is not left to chase where it went.
STORES.forEach(s => {
  const o = document.createElement('option');
  o.value = s; o.textContent = s || '— ainda não —';
  $('hk-store').appendChild(o);
});
function initHK() {
  $('appwrap').hidden = true; $('hk').hidden = false;
  let name = ''; try { name = localStorage.getItem('hk_name') || ''; } catch (e) {}
  if (name) startHKMain(name); else showOnboard();
}
function showOnboard() {
  $('hk-main').hidden = true; $('hk-onboard').hidden = false;
  const chips = $('hk-chips'); chips.innerHTML = ''; let picked = '';
  HK_NAMES.forEach(n => {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = n;
    b.onclick = () => { picked = n; $('hk-name-input').value = n; chips.querySelectorAll('button').forEach(x => x.classList.toggle('sel', x === b)); };
    chips.appendChild(b);
  });
  $('hk-ob-go').onclick = () => {
    const val = ($('hk-name-input').value || picked || '').trim();
    if (!val) { $('hk-name-input').focus(); return; }
    try { localStorage.setItem('hk_name', val); } catch (e) {}
    recordStaff(val);              // register the person the moment they identify themselves
    startHKMain(val);
  };
}
function startHKMain(name) {
  $('hk-onboard').hidden = true; $('hk-main').hidden = false;
  $('hk-name').textContent = name;
  $('hk-sending').hidden = true; $('hk-done').hidden = true;
}
$('hk-menu').addEventListener('click', () => { $('hk-pop').hidden = !$('hk-pop').hidden; });
$('hk-change').addEventListener('click', () => { $('hk-pop').hidden = true; try { localStorage.removeItem('hk_name'); } catch (e) {} showOnboard(); });
$('hk-logout').addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });
$('hk-img').addEventListener('change', function () { Array.prototype.forEach.call(this.files, f => { if (hkFiles.length < 5) hkFiles.push(f); }); renderPrev($('hk-prev'), hkFiles); });
$('hk-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const title = $('hk-title').value.trim(); if (!title) return;
  let name = ''; try { name = localStorage.getItem('hk_name') || ''; } catch (e2) {}
  $('hk-sending').hidden = false;
  try {
    const { row, falhas } = await createItem({ title, found_location: $('hk-loc').value.trim(), storage_location: $('hk-store').value, found_by: name, source: 'housekeeping' }, hkFiles);
    recordStaff(name);             // keeps last_seen current
    $('hk-ref').textContent = refCode(row);      // to be written on the bag
    avisarFotos('hk-photowarn', falhas);

    hkFiles = []; $('hk-prev').innerHTML = ''; $('hk-form').reset();
    $('hk-sending').hidden = true; $('hk-done').hidden = false;
  } catch (err) { $('hk-sending').hidden = true; alert('Não foi possível registar: ' + (err.message || err)); }
});
$('hk-again').addEventListener('click', () => { $('hk-done').hidden = true; });

/* ================= Install prompt (phones/tablets only) ================= */
// Desktop Chrome also fires beforeinstallprompt, so reception was being told to
// "instalar a aplicação no telemóvel" while sitting at the front-desk PC.
const isHandheld = () => window.matchMedia('(pointer: coarse)').matches &&
                         Math.min(screen.width, screen.height) <= 900;
// Already installed? Then never nag. iOS reports it on navigator.standalone,
// everyone else through the display-mode media query.
const isInstalled = () => window.matchMedia('(display-mode: standalone)').matches ||
                          window.navigator.standalone === true;
// iPadOS 13+ deliberately reports itself as "Macintosh", so the touch-point
// count is the only reliable way to tell an iPad from a real Mac.
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) ||
                    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

// "Agora não" used to hide the bar for that page view only, so it came back on
// every single open. Snooze it properly.
const SNOOZE_KEY = 'install_snooze_until';
function installSnoozed() {
  try { return Date.now() < parseInt(localStorage.getItem(SNOOZE_KEY) || '0', 10); } catch (e) { return false; }
}
function snoozeInstall(days) {
  try { localStorage.setItem(SNOOZE_KEY, String(Date.now() + days * 864e5)); } catch (e) {}
}

let deferredPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault(); deferredPrompt = e;
  if (!isHandheld() || isInstalled() || installSnoozed()) return;
  const bar = $('install-bar'); if (bar) bar.hidden = false;
});

/* Safari has never supported beforeinstallprompt — on iPhone/iPad that event
   NEVER fires, so the install bar could not appear at all and staff had no way
   to know the app was installable. On iOS the only route is Share → "Adicionar
   ao Ecrã Principal", done by hand, so show that instruction instead of a
   button that cannot do anything. */
function maybeShowIOSInstall() {
  if (!isIOS() || isInstalled() || installSnoozed()) return;
  const bar = $('install-bar'), txt = $('install-txt'), go = $('install-go');
  if (!bar || !txt) return;
  txt.innerHTML = 'Para instalar: toque em ' +
    '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" ' +
    'stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;margin:0 1px">' +
    '<path d="M12 16V4"/><polyline points="8 8 12 4 16 8"/>' +
    '<path d="M20 14v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-5"/></svg>' +
    ' em baixo e depois <b>Adicionar ao Ecrã Principal</b>';
  if (go) go.hidden = true;            // nothing for it to trigger on iOS
  $('install-no').textContent = 'Entendido';
  bar.hidden = false;
}
window.addEventListener('appinstalled', () => { const b = $('install-bar'); if (b) b.hidden = true; deferredPrompt = null; });
document.addEventListener('DOMContentLoaded', () => {
  const btn = $('install-go');
  if (btn) btn.addEventListener('click', async () => {
    if (!deferredPrompt) { $('install-bar').hidden = true; return; }
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    deferredPrompt = null; $('install-bar').hidden = true;
  });
  const dismiss = $('install-no');
  if (dismiss) dismiss.addEventListener('click', () => {
    $('install-bar').hidden = true;
    snoozeInstall(14);                 // don't ask again for a fortnight
  });
  // iOS gets no event to hang this off, so it is offered directly. The login
  // screen sits above the bar (z-index 1500 vs 1400), so this stays out of the
  // way until someone is actually signed in.
  maybeShowIOSInstall();
});
/* ================= Build stamp + self-update ================= */
// Shown in the navbar so anyone can say which build they are actually running —
// "it must be cached" is a guess until someone can read the number off screen.
const BUILD = 'v19';
const stamp = $('build'); if (stamp) stamp.textContent = BUILD;

if ('serviceWorker' in navigator) {
  // If a worker was already in charge, a new one taking over means new assets
  // are live — reload once so staff are never left on the previous build.
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    reloading = true; location.reload();
  });
  window.addEventListener('load', () => {
    // updateViaCache:'none' — never let the HTTP cache hand back an old sw.js,
    // which would freeze the whole update path.
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
      .then((reg) => reg.update().catch(() => {}))
      .catch(() => {});
  });
}

/* ================= Boot ================= */
// A QR poster carries #k=<code>. The code maps to a login below, so the
// housekeeping team never types (or even sees) a password: scan → signed in →
// asked only for their name. The code is not the password; swapping it later
// only means reprinting the poster.
const QR_LOGINS = {
  hk: { email: 'housekeeping@verdelago.pt', password: 'Housekeeping2026' },
};
async function tryQrLogin() {
  const m = (location.hash || '').match(/[#&]k=([A-Za-z0-9_-]+)/);
  if (!m) return null;
  const creds = QR_LOGINS[m[1]];
  // clear the hash immediately so the code isn't left sitting in the address bar
  history.replaceState(null, '', location.pathname + location.search);
  if (!creds) return null;
  const { data, error } = await sb.auth.signInWithPassword({ email: creds.email, password: creds.password });
  if (error || !data.session) return null;
  stampAuth();
  return data.session;
}

/* Keeping people signed in, especially on iOS.
   An installed PWA is suspended, not closed: when iOS resumes it, the timer
   supabase-js uses to refresh the access token may simply not have fired while
   the app was frozen, so the first request after resume can go out with a dead
   token and look like a logout. Re-checking the session whenever the app comes
   back to the foreground forces a refresh at exactly that moment. */
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    sb.auth.getSession().catch(() => {});
  }
});

// Only a real sign-out should ever bounce someone to the login screen. A failed
// token refresh must not: it is usually just the resort wifi dropping.
sb.auth.onAuthStateChange((event) => {
  if (event === 'SIGNED_OUT') showLogin();
});

(async () => {
  // A network wobble at launch must not look like "you are logged out": read the
  // stored session, and if that throws, try once more before giving up.
  let session = null;
  for (const attempt of [1, 2]) {
    try {
      const { data } = await sb.auth.getSession();
      session = (data && data.session) || null;
      break;
    } catch (e) {
      if (attempt === 2) break;
      await new Promise(r => setTimeout(r, 800));
    }
  }
  if (session) {
    const still = await enforceYear(session);
    if (still) { route(still); return; }
    showLogin('Passou um ano desde a última entrada. Introduza a palavra-passe novamente.');
    return;
  }
  const qr = await tryQrLogin();
  if (qr) { route(qr); return; }
  showLogin();
})();
