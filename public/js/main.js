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
    return { hash, kind, filters, tracks, title: source.title, subtitle: ['Похожие треки', source.artist].filter(Boolean).join(' · '),
      art: source.video || artOf(tracks), seeds: [arg], source, canFilter: true, adaptive: true };
  }
  if (kind === 'mix') {
    const seeds = (params.get('ids') ?? '').split(',').filter(Boolean);
    if (!seeds.length) throw new Error('В миксе нет треков');
    const strategy = params.get('by') === 'centroid' ? 'centroid' : 'best_match';
    const { sources, tracks } = await dig.mix(api, seeds, strategy, { filters });
    const names = sources.map((s) => s.title);
    return { hash, kind, filters, strategy, tracks, seeds: sources.map((s) => s.id), title: names.slice(0, 2).join(' + ') + (names.length > 2 ? ` и ещё ${names.length - 2}` : ''),
      subtitle: 'Микс', art: artOf(sources) || artOf(tracks), canFilter: true, adaptive: true };
  }
  if (kind === 'playlist') {
    const p = await api.playlist(arg);
    return { hash, kind: 'cosine', id: arg, isPublic: p.is_public, tracks: p.tracks, title: p.name, subtitle: 'cosine.club', art: artOf(p.tracks) };
  }
  if (kind === 'favorites') {
    const tracks = store.getFavorites();
    return { hash, kind, tracks, title: 'Избранное', subtitle: 'На этом устройстве', art: artOf(tracks) };
  }
  const saved = store.findSaved(hash);
  if (!saved) throw new Error('Этой подборки на устройстве нет');
  return { ...saved, kind };
}

async function openPlaylist(kind, arg, params) {
  const token = route;
  const { hash } = location;
  let view = cache.get(hash);
  if (!view) {
    screen.innerHTML = views.loading(kind === 'similar' || kind === 'mix' ? 'Ищу похожие треки' : '');
    try {
      view = await loadPlaylist(kind, arg, params);
    } catch (error) {
      const saved = store.findSaved(hash);
      if (error.code === 'UNAUTHORIZED' || !saved) throw error;
      view = { ...saved, kind: 'local' };
      toast('Показываю сохранённую копию');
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
  if (!store.saveMix({ hash, title, subtitle, art: artOf(tracks), tracks })) { toast('Память телефона заполнена'); return null; }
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
  screen.innerHTML = views.loading('Проверяю ссылку');
  const abort = searchAbort = new AbortController();
  const found = await api.resolveLink(url ?? '', {
    signal: abort.signal,
    onPending: () => { if (token === route) screen.innerHTML = views.loading('Трек новый, cosine.club его слушает. Обычно это занимает до пары минут'); },
  });
  if (token !== route) return;
  if (found.submission) return location.replace(similarHash(found.submission));
  if (found.tracks.length === 1) return location.replace(similarHash(found.tracks[0].id));
  // A release: show its tracks and let the user pick.
  current = { hash: location.hash, kind: 'release', title: 'Треки по ссылке', subtitle: 'Выберите трек и найдите похожие', art: artOf(found.tracks), tracks: found.tracks };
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
  box.innerHTML = tracks.length ? views.rows(tracks) : views.empty('Ничего не нашлось', 'Ищите по артисту и названию или вставьте ссылку на трек.');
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
  await copy(text, 'Скопировано');
};
async function copy(text, done) {
  try { await navigator.clipboard.writeText(text); toast(done); } catch { toast('Браузер не дал скопировать'); }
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
    { id: 'similar', label: 'Найти похожие', icon: 'similar' },
    { id: 'basket', label: inBasket ? 'Убрать из микса' : 'Добавить в микс', icon: 'mix' },
    inCatalog && { id: 'add', label: 'Добавить в плейлист…', icon: 'plus' },
    { id: 'favorite', label: fav ? 'Убрать из избранного' : 'В избранное', icon: fav ? 'starred' : 'star' },
    view?.tracks.length > 2 && { id: 'order', label: 'Порядок для сета: от этого трека', icon: 'sort' },
    t.video && { id: 'youtube', label: 'Открыть в YouTube', icon: 'play' },
    safeUrl(t.source) && t.platform && { id: 'source', label: `Открыть релиз (${t.platform})`, icon: 'link' },
    { id: 'apple', label: 'Искать в Apple Music', icon: 'search' },
    { id: 'spotify', label: 'Искать в Spotify', icon: 'search' },
    { id: 'share', label: 'Поделиться', icon: 'share' },
    view?.kind === 'cosine' && { id: 'remove', label: 'Удалить из плейлиста', icon: 'trash', danger: true },
  ], views.trackHeader(t));

  if (pick === 'similar') go(similarHash(t.id));
  else if (pick === 'basket') toggleBasket(t);
  else if (pick === 'add') {
    const target = await choosePlaylist();
    if (target) toast(await api.addToPlaylist(target.id, t.id) ? `Добавлено в «${target.name}»` : 'Уже в плейлисте');
  } else if (pick === 'favorite') {
    const now = store.toggleFavorite(t);
    toast(now === null ? 'Память телефона заполнена' : now ? 'В избранном' : 'Убрано из избранного');
    if (view?.kind === 'favorites') render();
  } else if (pick === 'order') {
    toast('Считаю порядок…');
    const tracks = await dig.orderBy(api, t, view.tracks);
    view.tracks = tracks;
    if (store.findSaved(view.hash)) store.saveMix(snapshot(view));
    if (current === view) drawPlaylist();
    toast('Готово: дальше по списку звучание всё дальше от первого трека');
  } else if (pick === 'youtube') openTab(watchUrl(t.video));
  else if (pick === 'source') openTab(t.source);
  else if (pick === 'apple') openTab(`https://music.apple.com/search?term=${q}`);
  else if (pick === 'spotify') openTab(`https://open.spotify.com/search/${q}`);
  else if (pick === 'share') shareText(t.title, `${[t.artist, t.title].filter(Boolean).join(' - ')}\n${t.video ? watchUrl(t.video) : t.source}`);
  else if (pick === 'remove') {
    await api.removeFromPlaylist(view.id, t.id);
    view.tracks = view.tracks.filter((x) => x.id !== t.id);
    if (current === view) drawPlaylist();
    toast('Удалено из плейлиста');
  }
}

function toggleBasket(t) {
  const basket = store.getBasket();
  if (basket.some((b) => b.id === t.id)) {
    store.setBasket(basket.filter((b) => b.id !== t.id));
    return toast('Убрано из микса');
  }
  if (basket.length >= store.MIX_MAX) return toast(`В миксе уже ${store.MIX_MAX} треков`);
  store.setBasket([...basket, t]);
  toast(`В миксе: ${basket.length + 1}. Собрать можно на главной`);
}

async function viewMenu() {
  const view = current;
  const own = view.kind === 'cosine';
  const pick = await menu([
    view.tracks.length > 1 && !view.seeds && { id: 'similar', label: 'Похожие на весь плейлист', icon: 'similar' },
    { id: 'cosine', label: own ? 'Копировать в другой плейлист…' : 'Сохранить в cosine.club…', icon: 'library' },
    { id: 'export', label: 'Экспорт…', icon: 'share' },
    (own || view.kind === 'local') && { id: 'rename', label: 'Переименовать', icon: 'edit' },
    own && { id: 'public', label: view.isPublic ? 'Сделать приватным' : 'Сделать публичным', icon: 'link' },
    own && { id: 'delete', label: 'Удалить плейлист', icon: 'trash', danger: true },
  ], `<h2>${esc(view.title)}</h2>`);

  if (pick === 'similar') {
    // Up to 25 seeds, spread evenly over the playlist.
    const step = Math.max(1, view.tracks.length / 25);
    const ids = Array.from({ length: Math.min(25, view.tracks.length) }, (_, i) => view.tracks[Math.floor(i * step)].id);
    location.hash = mixHash(ids, 'best_match');
  } else if (pick === 'cosine') await saveToCosine(view);
  else if (pick === 'export') await exportMenu(view);
  else if (pick === 'rename') {
    const name = await promptSheet('Название', view.title, 'Сохранить');
    if (!name) return;
    if (own) await api.updatePlaylist(view.id, { name });
    view.title = name;
    if (!own) store.saveMix(snapshot(view));
    if (current === view) drawPlaylist();
  } else if (pick === 'public') {
    await api.updatePlaylist(view.id, { is_public: !view.isPublic });
    view.isPublic = !view.isPublic;
    toast(view.isPublic ? 'Плейлист виден всем' : 'Плейлист виден только вам');
  } else if (pick === 'delete' && await confirmSheet('Удалить плейлист?', `«${view.title}» исчезнет из вашего аккаунта cosine.club. Вернуть его нельзя.`, 'Удалить', true)) {
    await api.deletePlaylist(view.id);
    if (store.getTarget()?.id === view.id) store.setTarget(null);
    location.hash = '#/library';
  }
}

async function saveToCosine(view) {
  const tracks = view.tracks.filter((t) => !api.isSubmission(t.id));
  if (!tracks.length) return toast('Этих треков нет в каталоге cosine.club');
  const target = await choosePlaylist('Сохранить в…');
  if (!target) return;
  let done = 0;
  try {
    for (const t of tracks) { // one by one, to keep the order
      if (done % 5 === 0) toast(`Сохраняю ${done} из ${tracks.length}`, 60_000);
      await api.addToPlaylist(target.id, t.id);
      done++;
    }
    toast(`«${target.name}»: сохранено`);
  } catch (error) {
    toast(`Сохранено ${done} из ${tracks.length}. ${error.message}`, 6000);
  }
}

async function exportMenu({ title, tracks }) {
  const queues = files.toYouTubeQueues(tracks);
  const pick = await menu([
    ...queues.map((_, i) => ({ id: `yt${i}`, label: queues.length > 1 ? `Открыть в YouTube, часть ${i + 1}` : 'Открыть в YouTube', note: 'Очередь до 50 треков', icon: 'play' })),
    { id: 'names', label: 'Скопировать список', note: '«Артист - Название», для переноса в Apple Music и Spotify', icon: 'list' },
    { id: 'links', label: 'Скопировать ссылки', icon: 'link' },
    { id: 'csv', label: 'Файл CSV', icon: 'share' },
    { id: 'm3u', label: 'Файл M3U', icon: 'share' },
    { id: 'json', label: 'Файл JSON', icon: 'share' },
  ], '<h2>Экспорт</h2>');
  if (pick?.startsWith('yt')) openTab(queues[pick.slice(2)]);
  else if (pick === 'names') await copy(files.toNames(tracks), 'Список скопирован');
  else if (pick === 'links') await copy(files.toLinks(tracks), 'Ссылки скопированы');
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
    { id: 'target', label: 'Плейлист для свайпа вправо', note: target?.name ?? 'Не выбран', icon: 'library' },
    { id: 'heard', label: 'Забыть услышанное', icon: 'eyeOff' },
    store.getKey() && { id: 'out', label: 'Выйти', icon: 'close', danger: true },
  ], '<h2>Настройки</h2>');
  if (pick === 'target') await changeTarget();
  else if (pick === 'heard') { store.clearHeard(); toast('История прослушивания очищена'); }
  else if (pick === 'out') {
    const waiting = store.getOutbox().length;
    if (waiting && !await confirmSheet('Выйти?', `Ещё не сохранено треков: ${waiting}. Они пропадут.`, 'Выйти', true)) return;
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
  if (links.length > 100) return toast('За один раз можно до 100 ссылок');
  const found = [];
  const missing = skipped.map((input) => ({ input, reason: 'Нужно «Артист - Название»' }));
  box.innerHTML = views.loading('Ищу треки');
  try {
    if (names.length) {
      (await dig.findNames(api, names)).forEach((t, i) => (t ? found.push(t) : missing.push({ input: names[i], reason: 'Нет в каталоге' })));
    }
    if (links.length) {
      let results = await api.lookupLinks(links);
      const fresh = results.filter((r) => r.state === 'new').map((r) => r.input);
      if (fresh.length && token === route && await confirmSheet('Есть новые ссылки', `cosine.club ещё не слышал ${fresh.length} из ${links.length}. Отправить на анализ? Это может занять несколько минут и расходует лимит: 300 ссылок в сутки.`, 'Отправить')) {
        const sent = new Map((await api.submitLinks(fresh, {
          onProgress: (done, all) => { if (token === route) box.innerHTML = views.loading(`Готово ${done} из ${all}`); },
        })).map((r) => [r.input, r]));
        results = results.map((r) => sent.get(r.input) ?? r);
      }
      for (const r of results) {
        if (r.state === 'ok') found.push(...r.tracks);
        else missing.push({ input: r.input, reason: r.state === 'new' ? 'Не проанализирована' : r.reason });
      }
    }
  } catch (error) {
    if (token === route) box.innerHTML = views.failure(error).replace('data-act="reload"', 'data-act="retry-import"');
    return;
  }
  const tracks = dig.interleave([found]);
  const day = new Date().toLocaleDateString('ru', { day: 'numeric', month: 'long' });
  const hash = tracks.length ? saveLocal(`Импорт, ${day}`, 'Треклист', tracks) : null;
  if (token === route) box.innerHTML = views.report(hash ? tracks.length : 0, missing, hash);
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
  'play-track': (el) => startDeck(current ?? { title: 'Поиск' }, listed, Number(el.dataset.i)),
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
    toast(key ? 'В буфере не ключ. Скопируйте его на странице cosine.club' : 'Вставьте ключ в поле ниже');
  },
  async paste(el) {
    let text = '';
    try { text = await navigator.clipboard.readText(); } catch { toast('Вставьте ссылку в поле вручную'); }
    if (text.trim()) openText(text); else el.form.elements.q.focus();
  },
  'save-view': () => {
    if (store.findSaved(current.hash)) {
      store.removeMix(current.hash);
      toast('Убрано с устройства');
    } else {
      toast(store.saveMix(snapshot(current)) ? 'Сохранено на устройстве' : 'Память телефона заполнена');
    }
    drawPlaylist();
  },
  async 'new-playlist'() {
    const name = await promptSheet('Новый плейлист', '', 'Создать');
    if (!name) return;
    await api.createPlaylist(name);
    render();
  },
  async deeper(el) {
    const view = current;
    el.disabled = true;
    el.innerHTML = '<i class="spin"></i>Слушаю соседей';
    try {
      const { tracks, offset } = await dig.deeper(api, view.seeds, view.tracks, view.offset ?? 0, { filters: view.filters, strategy: view.strategy });
      view.offset = offset;
      view.tracks = [...view.tracks, ...tracks];
      toast(tracks.length ? `Нашлось ещё: ${tracks.length}` : 'Здесь новых треков нет. Нажмите ещё раз, чтобы взять следующих соседей');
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
      toast(error.code === 'UNAUTHORIZED' ? 'cosine.club не принял этот ключ' : error.message);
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
