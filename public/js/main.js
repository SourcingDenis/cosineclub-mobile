import * as api from './api.js';
import * as dig from './dig.js';
import * as files from './export.js';
import * as store from './store.js';
import * as views from './views.js';
import { changeTarget, choosePlaylist, deckActions, flushOutbox, forgetAccount, hideDeck, initDeck, onPopState, startDeck } from './deck.js';
import { confirmSheet, menu, promptSheet, sheet, toast } from './ui.js';
import { esc, findLink, safeUrl, shuffled, watchUrl } from './util.js';

const $ = (sel) => document.querySelector(sel);
const screen = $('#view');
const FILTERS = ['start_year', 'end_year', 'min_have', 'max_have', 'min_want', 'max_want', 'min_price', 'max_price'];

let signedIn = false;
let route = 0; // grows on every navigation, so late responses are dropped
let current = null; // the playlist on screen
let listed = []; // the tracks on screen, in order
let searchAbort = null;
const cache = new Map(); // opened mixes by hash, for the Back button

// ---- Playlists ----

const parseHash = () => {
  const [path, query] = location.hash.slice(1).split('?');
  return { parts: path.split('/').filter(Boolean).map(decodeURIComponent), params: new URLSearchParams(query) };
};
const similarHash = (id, filters = {}) => {
  const query = new URLSearchParams(filters);
  return `#/similar/${encodeURIComponent(id)}${query.size ? `?${query}` : ''}`;
};
const mixHash = (ids, strategy, filters = {}) => `#/mix?${new URLSearchParams({ ids: ids.join(','), by: strategy, ...filters })}`;
const artOf = (tracks) => tracks.find((t) => t.video)?.video ?? '';
const localHash = () => `#/local/${Date.now().toString(36)}`;

async function loadPlaylist(kind, arg, params) {
  const { hash } = location;
  const filters = Object.fromEntries(FILTERS.filter((f) => params.get(f)).map((f) => [f, params.get(f)]));
  if (kind === 'similar') {
    const { source, tracks } = await api.similar(arg, { filters });
    return { hash, kind, filters, tracks, title: source.title, subtitle: ['Similar tracks', source.artist].filter(Boolean).join(' · '),
      art: source.video || artOf(tracks), seeds: [arg], source, canFilter: true, adaptive: true };
  }
  if (kind === 'mix') {
    const seeds = (params.get('ids') ?? '').split(',').filter(Boolean);
    if (!seeds.length) throw new Error('This mix has no tracks');
    const strategy = params.get('by') === 'centroid' ? 'centroid' : 'best_match';
    const { sources, tracks } = await dig.mix(api, seeds, strategy, { filters });
    const names = sources.map((s) => s.title);
    return { hash, kind, filters, strategy, tracks, seeds: sources.map((s) => s.id), title: names.slice(0, 2).join(' + ') + (names.length > 2 ? ` + ${names.length - 2} more` : ''),
      subtitle: 'Mix', art: artOf(sources) || artOf(tracks), canFilter: true, adaptive: true };
  }
  if (kind === 'playlist') {
    const p = await api.playlist(arg);
    return { hash, kind: 'cosine', id: arg, isPublic: p.is_public, tracks: p.tracks, title: p.name, subtitle: 'cosine.club', art: artOf(p.tracks) };
  }
  if (kind === 'favorites') {
    const tracks = store.getFavorites();
    return { hash, kind, tracks, title: 'Favorites', subtitle: 'On this device', art: artOf(tracks) };
  }
  const saved = store.findSaved(hash);
  if (!saved) throw new Error('This playlist isn’t on this device');
  return { ...saved, kind };
}

async function openPlaylist(kind, arg, params) {
  const token = route;
  const { hash } = location;
  let view = cache.get(hash);
  if (!view) {
    screen.innerHTML = views.loading(kind === 'similar' || kind === 'mix' ? 'Finding similar tracks' : '');
    try {
      view = await loadPlaylist(kind, arg, params);
    } catch (error) {
      const saved = store.findSaved(hash);
      if (error.code === 'UNAUTHORIZED' || !saved) throw error;
      view = { ...saved, kind: 'local' };
      toast('Showing the saved copy');
    }
    if (token !== route) return;
    if (kind === 'similar' || kind === 'mix') {
      cache.set(hash, view);
      store.addRecent({ hash, title: view.title, subtitle: view.subtitle, art: view.art });
    }
  }
  current = view;
  drawPlaylist();
}

function drawPlaylist() {
  listed = store.getHideHeard() ? current.tracks.filter((t) => !store.isHeard(t.id)) : current.tracks;
  screen.innerHTML = views.playlist(current, listed);
}

const snapshot = (view) => ({ hash: view.hash, title: view.title, subtitle: view.subtitle, art: view.art, tracks: view.tracks });

function saveLocal(title, subtitle, tracks) {
  const hash = localHash();
  if (!store.saveMix({ hash, title, subtitle, art: artOf(tracks), tracks })) { toast('This device’s storage is full'); return null; }
  return hash;
}

// ---- Router ----

async function render() {
  const token = ++route;
  searchAbort?.abort();
  current = null;
  listed = [];
  if ($('#sheet').open) $('#sheet').close();
  scrollTo(0, 0);
  $('#tabs').hidden = !signedIn;
  if (!signedIn) { screen.innerHTML = views.login(); return; }

  const { parts: [name = '', arg], params } = parseHash();
  $('#tabs').innerHTML = views.tabs({ search: 'search', library: 'library', playlist: 'library', local: 'library', favorites: 'library' }[name] ?? 'home');
  try {
    if (name === 'search') {
      screen.innerHTML = views.search(params.get('q') ?? '');
      if (params.get('q')) await runSearch(params.get('q'));
    } else if (name === 'library') {
      screen.innerHTML = views.library(null);
      let lists = [], error = null;
      try { lists = await api.playlists(); } catch (e) { if (e.code === 'UNAUTHORIZED') throw e; error = e; }
      if (token === route) screen.innerHTML = views.library(lists, error);
    } else if (name === 'link') await openLink(params.get('url'));
    else if (name === 'basket') screen.innerHTML = views.basket();
    else if (name === 'import') screen.innerHTML = views.importer();
    else if (['similar', 'mix', 'playlist', 'favorites', 'local'].includes(name)) await openPlaylist(name, arg, params);
    else screen.innerHTML = views.home();
  } catch (error) {
    if (token !== route || error.name === 'AbortError') return;
    if (error.code === 'UNAUTHORIZED') { signedIn = false; toast(error.message); return render(); }
    screen.innerHTML = views.failure(error);
  }
}

async function openLink(url) {
  const token = route;
  screen.innerHTML = views.loading('Checking the link');
  const abort = searchAbort = new AbortController();
  const found = await api.resolveLink(url ?? '', {
    signal: abort.signal,
    onPending: () => { if (token === route) screen.innerHTML = views.loading('This track is new, so cosine.club is listening to it. It can take a few minutes'); },
  });
  if (token !== route) return;
  if (found.submission) return location.replace(similarHash(found.submission));
  if (found.tracks.length === 1) return location.replace(similarHash(found.tracks[0].id));
  // A release: show its tracks and let the user pick.
  current = { hash: location.hash, kind: 'release', title: 'Tracks from the link', subtitle: 'Pick a track and find similar ones', art: artOf(found.tracks), tracks: found.tracks };
  drawPlaylist();
}

async function runSearch(q) {
  const token = route;
  searchAbort?.abort();
  const abort = searchAbort = new AbortController();
  const box = $('#results');
  if (q.trim().length < 2) { box.innerHTML = ''; listed = []; return; }
  box.innerHTML = views.loading();
  const tracks = await api.search(q.trim().slice(0, 200), { signal: abort.signal });
  if (token !== route || abort.signal.aborted) return;
  listed = tracks;
  box.innerHTML = tracks.length ? views.rows(tracks) : views.empty('Nothing found', 'Search by artist and title, or paste a track link.');
}

function openText(text) {
  const link = findLink(text);
  if (link) location.hash = `#/link?${new URLSearchParams({ url: link })}`;
  else if (text.trim()) location.hash = `#/search?${new URLSearchParams({ q: text.trim() })}`;
}

// ---- Menus ----

const shareText = async (title, text) => {
  if (navigator.share) {
    try { await navigator.share({ title, text }); return; } catch (error) { if (error.name === 'AbortError') return; }
  }
  await copy(text, 'Copied');
};
async function copy(text, done) {
  try { await navigator.clipboard.writeText(text); toast(done); } catch { toast('The browser blocked copying'); }
}
const openTab = (url) => { if (safeUrl(url)) window.open(url, '_blank', 'noopener'); };
const go = (hash) => {
  if (!document.body.classList.contains('deck-open')) { location.hash = hash; return; }
  addEventListener('popstate', () => { location.hash = hash; }, { once: true });
  hideDeck();
};

async function trackMenu(t) {
  const inDeck = document.body.classList.contains('deck-open');
  const view = inDeck ? null : current;
  const inCatalog = !api.isSubmission(t.id);
  const q = encodeURIComponent(`${t.artist} ${t.title}`.trim());
  const inBasket = store.getBasket().some((b) => b.id === t.id);
  const fav = store.isFavorite(t.id);
  const pick = await menu([
    { id: 'similar', label: 'Find similar tracks', icon: 'similar' },
    { id: 'basket', label: inBasket ? 'Remove from mix' : 'Add to mix', icon: 'mix' },
    inCatalog && { id: 'add', label: 'Add to playlist…', icon: 'plus' },
    { id: 'favorite', label: fav ? 'Remove from Favorites' : 'Add to Favorites', icon: fav ? 'starred' : 'star' },
    view?.tracks.length > 2 && { id: 'order', label: 'Set order: start from this track', icon: 'sort' },
    t.video && { id: 'youtube', label: 'Open in YouTube', icon: 'play' },
    safeUrl(t.source) && t.platform && { id: 'source', label: `Open release (${t.platform})`, icon: 'link' },
    { id: 'apple', label: 'Search Apple Music', icon: 'search' },
    { id: 'spotify', label: 'Search Spotify', icon: 'search' },
    { id: 'share', label: 'Share', icon: 'share' },
    view?.kind === 'cosine' && { id: 'remove', label: 'Remove from playlist', icon: 'trash', danger: true },
  ], views.trackHeader(t));

  if (pick === 'similar') go(similarHash(t.id));
  else if (pick === 'basket') toggleBasket(t);
  else if (pick === 'add') {
    const target = await choosePlaylist();
    if (target) toast(await api.addToPlaylist(target.id, t.id) ? `Added to “${target.name}”` : 'Already in the playlist');
  } else if (pick === 'favorite') {
    const now = store.toggleFavorite(t);
    toast(now === null ? 'This device’s storage is full' : now ? 'Added to Favorites' : 'Removed from Favorites');
    if (view?.kind === 'favorites') render();
  } else if (pick === 'order') {
    toast('Working out the order…');
    const tracks = await dig.orderBy(api, t, view.tracks);
    view.tracks = tracks;
    if (store.findSaved(view.hash)) store.saveMix(snapshot(view));
    if (current === view) drawPlaylist();
    toast('Done: the further down, the less it sounds like the first track');
  } else if (pick === 'youtube') openTab(watchUrl(t.video));
  else if (pick === 'source') openTab(t.source);
  else if (pick === 'apple') openTab(`https://music.apple.com/search?term=${q}`);
  else if (pick === 'spotify') openTab(`https://open.spotify.com/search/${q}`);
  else if (pick === 'share') shareText(t.title, `${[t.artist, t.title].filter(Boolean).join(' - ')}\n${t.video ? watchUrl(t.video) : t.source}`);
  else if (pick === 'remove') {
    await api.removeFromPlaylist(view.id, t.id);
    view.tracks = view.tracks.filter((x) => x.id !== t.id);
    if (current === view) drawPlaylist();
    toast('Removed from the playlist');
  }
}

function toggleBasket(t) {
  const basket = store.getBasket();
  if (basket.some((b) => b.id === t.id)) {
    store.setBasket(basket.filter((b) => b.id !== t.id));
    return toast('Removed from the mix');
  }
  if (basket.length >= store.MIX_MAX) return toast(`The mix already has ${store.MIX_MAX} tracks`);
  store.setBasket([...basket, t]);
  toast(`In the mix: ${basket.length + 1}. Make it from the Dig tab`);
}

async function viewMenu() {
  const view = current;
  const own = view.kind === 'cosine';
  const pick = await menu([
    view.tracks.length > 1 && !view.seeds && { id: 'similar', label: 'Similar to the whole playlist', icon: 'similar' },
    { id: 'cosine', label: own ? 'Copy to another playlist…' : 'Save to cosine.club…', icon: 'library' },
    { id: 'export', label: 'Export…', icon: 'share' },
    (own || view.kind === 'local') && { id: 'rename', label: 'Rename', icon: 'edit' },
    own && { id: 'public', label: view.isPublic ? 'Make private' : 'Make public', icon: 'link' },
    own && { id: 'delete', label: 'Delete playlist', icon: 'trash', danger: true },
  ], `<h2>${esc(view.title)}</h2>`);

  if (pick === 'similar') {
    // Up to 25 seeds, spread evenly over the playlist.
    const step = Math.max(1, view.tracks.length / 25);
    const ids = Array.from({ length: Math.min(25, view.tracks.length) }, (_, i) => view.tracks[Math.floor(i * step)].id);
    location.hash = mixHash(ids, 'best_match');
  } else if (pick === 'cosine') await saveToCosine(view);
  else if (pick === 'export') await exportMenu(view);
  else if (pick === 'rename') {
    const name = await promptSheet('Name', view.title, 'Save');
    if (!name) return;
    if (own) await api.updatePlaylist(view.id, { name });
    view.title = name;
    if (!own) store.saveMix(snapshot(view));
    if (current === view) drawPlaylist();
  } else if (pick === 'public') {
    await api.updatePlaylist(view.id, { is_public: !view.isPublic });
    view.isPublic = !view.isPublic;
    toast(view.isPublic ? 'Anyone can see this playlist' : 'Only you can see this playlist');
  } else if (pick === 'delete' && await confirmSheet('Delete playlist?', `“${view.title}” will be deleted from your cosine.club account. This can’t be undone.`, 'Delete', true)) {
    await api.deletePlaylist(view.id);
    if (store.getTarget()?.id === view.id) store.setTarget(null);
    location.hash = '#/library';
  }
}

async function saveToCosine(view) {
  const tracks = view.tracks.filter((t) => !api.isSubmission(t.id));
  if (!tracks.length) return toast('These tracks aren’t in the cosine.club catalog');
  const target = await choosePlaylist('Save to…');
  if (!target) return;
  let done = 0;
  try {
    for (const t of tracks) { // one by one, to keep the order
      if (done % 5 === 0) toast(`Saving ${done} of ${tracks.length}`, 60_000);
      await api.addToPlaylist(target.id, t.id);
      done++;
    }
    toast(`Saved to “${target.name}”`);
  } catch (error) {
    toast(`Saved ${done} of ${tracks.length}. ${error.message}`, 6000);
  }
}

async function exportMenu({ title, tracks }) {
  const queues = files.toYouTubeQueues(tracks);
  const pick = await menu([
    ...queues.map((_, i) => ({ id: `yt${i}`, label: queues.length > 1 ? `Open in YouTube, part ${i + 1}` : 'Open in YouTube', note: 'A queue of up to 50 tracks', icon: 'play' })),
    { id: 'names', label: 'Copy the list', note: '“Artist - Title”, for moving to Apple Music or Spotify', icon: 'list' },
    { id: 'links', label: 'Copy links', icon: 'link' },
    { id: 'csv', label: 'CSV file', icon: 'share' },
    { id: 'm3u', label: 'M3U file', icon: 'share' },
    { id: 'json', label: 'JSON file', icon: 'share' },
  ], '<h2>Export</h2>');
  if (pick?.startsWith('yt')) openTab(queues[pick.slice(2)]);
  else if (pick === 'names') await copy(files.toNames(tracks), 'List copied');
  else if (pick === 'links') await copy(files.toLinks(tracks), 'Links copied');
  else if (pick === 'csv') await files.sendFile(files.fileName(title, 'csv'), 'text/csv', files.toCSV(tracks));
  else if (pick === 'm3u') await files.sendFile(files.fileName(title, 'm3u8'), 'audio/x-mpegurl', files.toM3U(title, tracks));
  else if (pick === 'json') await files.sendFile(files.fileName(title, 'json'), 'application/json', files.toJSON(title, tracks));
}

async function filterSheet() {
  const view = current;
  const data = await sheet(views.filterForm(view.filters));
  if (!data) return;
  const filters = data === 'reset' ? {} : data === 'rare' ? { max_have: '100', min_want: '50' }
    : Object.fromEntries(Object.entries(data).filter(([, v]) => v.trim()));
  location.hash = view.kind === 'mix' ? mixHash(view.seeds, view.strategy, filters) : similarHash(view.seeds[0], filters);
}

async function settings() {
  const target = store.getTarget();
  const pick = await menu([
    { id: 'target', label: 'Playlist for right swipes', note: target?.name ?? 'Not chosen', icon: 'library' },
    { id: 'heard', label: 'Clear heard tracks', icon: 'eyeOff' },
    store.getKey() && { id: 'out', label: 'Sign out', icon: 'close', danger: true },
  ], '<h2>Settings</h2>');
  if (pick === 'target') await changeTarget();
  else if (pick === 'heard') { store.clearHeard(); toast('Heard tracks cleared'); }
  else if (pick === 'out') {
    const waiting = store.getOutbox().length;
    if (waiting && !await confirmSheet('Sign out?', `Tracks not saved yet: ${waiting}. They will be lost.`, 'Sign out', true)) return;
    store.signOut();
    forgetAccount();
    cache.clear();
    location.hash = '#/';
    location.reload();
  }
}

// ---- Import ----

async function runImport(text) {
  const token = route;
  const box = $('#report');
  const { links, names, skipped } = dig.parseTracklist(text);
  if (links.length > 100) return toast('Up to 100 links at a time');
  const found = [];
  const missing = skipped.map((input) => ({ input, reason: 'Needs “Artist - Title”' }));
  box.innerHTML = views.loading('Finding tracks');
  try {
    if (names.length) {
      (await dig.findNames(api, names)).forEach((t, i) => (t ? found.push(t) : missing.push({ input: names[i], reason: 'Not in the catalog' })));
    }
    if (links.length) {
      let results = await api.lookupLinks(links);
      const fresh = results.filter((r) => r.state === 'new').map((r) => r.input);
      if (fresh.length && token === route && await confirmSheet('Some links are new', `cosine.club hasn’t heard ${fresh.length} of ${links.length} yet. Submit them for analysis? It can take a few minutes and counts toward the limit of 300 new links a day.`, 'Submit')) {
        const sent = new Map((await api.submitLinks(fresh, {
          onProgress: (done, all) => { if (token === route) box.innerHTML = views.loading(`${done} of ${all} done`); },
        })).map((r) => [r.input, r]));
        results = results.map((r) => sent.get(r.input) ?? r);
      }
      for (const r of results) {
        if (r.state === 'ok') found.push(...r.tracks);
        else missing.push({ input: r.input, reason: r.state === 'new' ? 'Not analyzed' : r.reason });
      }
    }
  } catch (error) {
    if (token === route) box.innerHTML = views.failure(error).replace('data-act="reload"', 'data-act="retry-import"');
    return;
  }
  const tracks = dig.interleave([found]);
  const day = new Date().toLocaleDateString('en', { day: 'numeric', month: 'long' });
  const hash = tracks.length ? saveLocal(`Import, ${day}`, 'Tracklist', tracks) : null;
  if (token !== route) return;
  box.innerHTML = views.report(hash ? tracks.length : 0, missing, hash);
  box.scrollIntoView({ behavior: 'smooth' });
}

// ---- Events ----

const actions = {
  ...deckActions,
  reload: render,
  'retry-import': () => $('form[data-form="import"]').requestSubmit(),
  back: () => (window.history.length > 1 ? window.history.back() : (location.hash = '#/')),
  settings,
  filters: filterSheet,
  'view-menu': viewMenu,
  'track-menu': (el) => trackMenu(listed[el.dataset.i]),
  'play-track': (el) => startDeck(current ?? { title: 'Search' }, listed, Number(el.dataset.i)),
  'play-all': () => startDeck(current, listed),
  shuffle: () => startDeck({ ...current, adaptive: false }, shuffled(listed)),
  strategy: (el) => { location.replace(mixHash(current.seeds, el.dataset.value, current.filters)); },
  'hide-heard': () => { store.setHideHeard(!store.getHideHeard()); drawPlaylist(); },
  'basket-remove': (el) => { store.setBasket(store.getBasket().filter((_, i) => i !== Number(el.dataset.i))); render(); },
  'make-mix': () => { location.hash = mixHash(store.getBasket().map((t) => t.id), 'centroid'); },
  async 'paste-key'() {
    let key = '';
    try { key = (await navigator.clipboard.readText()).trim(); } catch { /* handled below */ }
    if (key && !/\s/.test(key)) return forms.login({ key });
    screen.querySelector('details').open = true;
    toast(key ? 'That isn’t a key. Copy it from the cosine.club page' : 'Paste the key into the field below');
  },
  async paste(el) {
    let text = '';
    try { text = await navigator.clipboard.readText(); } catch { toast('Paste the link into the field yourself'); }
    if (text.trim()) openText(text); else el.form.elements.q.focus();
  },
  'save-view': () => {
    if (store.findSaved(current.hash)) {
      store.removeMix(current.hash);
      toast('Removed from this device');
    } else {
      toast(store.saveMix(snapshot(current)) ? 'Saved on this device' : 'This device’s storage is full');
    }
    drawPlaylist();
  },
  async 'new-playlist'() {
    const name = await promptSheet('New playlist', '', 'Create');
    if (!name) return;
    await api.createPlaylist(name);
    render();
  },
  async deeper(el) {
    const view = current;
    el.disabled = true;
    el.innerHTML = '<i class="spin"></i>Digging';
    try {
      const { tracks, offset } = await dig.deeper(api, view.seeds, view.tracks, view.offset ?? 0, { filters: view.filters, strategy: view.strategy });
      view.offset = offset;
      view.tracks = [...view.tracks, ...tracks];
      toast(tracks.length ? `New tracks: ${tracks.length}` : 'Nothing new this time. Tap again to look further');
    } finally {
      if (current === view) drawPlaylist();
    }
  },
};

const forms = {
  link: ({ q }) => openText(q),
  search({ q }) {
    if (findLink(q)) return openText(q);
    window.history.replaceState(window.history.state, '', `#/search?${new URLSearchParams({ q })}`);
    document.activeElement?.blur();
  },
  import: ({ text }) => runImport(text),
  async login({ key }) {
    store.setKey(key.trim());
    try {
      await api.checkKey();
      signedIn = true;
      render();
    } catch (error) {
      store.setKey('');
      toast(error.code === 'UNAUTHORIZED' ? 'cosine.club didn’t accept this key' : error.message);
    }
  },
};

const guard = async (fn) => {
  try { await fn(); } catch (error) {
    if (error.name === 'AbortError') return;
    console.error(error);
    toast(error.message);
  }
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (el && !el.disabled) guard(() => actions[el.dataset.act](el));
});
screen.addEventListener('submit', (e) => {
  e.preventDefault();
  guard(() => forms[e.target.dataset.form](Object.fromEntries(new FormData(e.target))));
});
let searchTimer = 0;
screen.addEventListener('input', (e) => {
  if (e.target.form?.dataset.form !== 'search' || findLink(e.target.value)) return;
  clearTimeout(searchTimer);
  const token = route;
  searchTimer = setTimeout(() => token === route && guard(() => runSearch(e.target.value)), 350);
});
addEventListener('hashchange', render);
addEventListener('popstate', onPopState);

async function boot() {
  // Links shared from other apps (Android) or an iOS Shortcut arrive as query parameters.
  const params = new URLSearchParams(location.search);
  const shared = findLink(['url', 'text', 'title'].map((k) => params.get(k) ?? '').join('\n'));
  if (location.search) window.history.replaceState(null, '', shared ? `/#/link?${new URLSearchParams({ url: shared })}` : `/${location.hash}`);

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  initDeck({ trackMenu });
  if (store.getKey()) signedIn = true;
  else signedIn = await api.checkKey().then(() => true, () => false); // the local server may hold a key
  render();
  if (signedIn) flushOutbox();
}
boot();
