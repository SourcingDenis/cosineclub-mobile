// Everything kept on the device lives in localStorage.
const PREFIX = 'cosine.';

function read(name, fallback) {
  try { return JSON.parse(localStorage.getItem(PREFIX + name)) ?? fallback; } catch { return fallback; }
}
function write(name, value) {
  try { localStorage.setItem(PREFIX + name, JSON.stringify(value)); return true; } catch { return false; }
}

export const getKey = () => read('key', '');
export const setKey = (key) => write('key', key);

export const getFavorites = () => read('favorites', []);
export const isFavorite = (id) => getFavorites().some((t) => t.id === id);
/** Returns the new state, or null when the storage is full. */
export function toggleFavorite(track) {
  const list = getFavorites();
  const had = list.some((t) => t.id === track.id);
  const next = had ? list.filter((t) => t.id !== track.id) : [track, ...list];
  return write('favorites', next) ? !had : null;
}

/** Saved mixes and playlists made on the device (hash "#/local/…"): { hash, title, subtitle, art, tracks, savedAt } */
export const getSaved = () => read('saved', []);
export const findSaved = (hash) => getSaved().find((m) => m.hash === hash);
export const saveMix = (mix) => write('saved', [{ ...mix, savedAt: Date.now() }, ...getSaved().filter((m) => m.hash !== mix.hash)]);
export const removeMix = (hash) => write('saved', getSaved().filter((m) => m.hash !== hash));

/** Recently opened mixes, without tracks: { hash, title, subtitle, art } */
export const getRecent = () => read('recent', []);
export const addRecent = (mix) => write('recent', [mix, ...getRecent().filter((m) => m.hash !== mix.hash)].slice(0, 20));

// Tracks already heard or judged, so the same record does not come up twice.
const HEARD_LIMIT = 10_000;
let heard = null;
const heardSet = () => (heard ??= new Set(read('heard', [])));
export const isHeard = (id) => heardSet().has(id);
export function markHeard(id) {
  if (isHeard(id)) return;
  heardSet().add(id);
  heard = new Set([...heard].slice(-HEARD_LIMIT));
  write('heard', [...heard]);
}
export const clearHeard = () => { heard = new Set(); write('heard', []); };
export const getHideHeard = () => read('hideHeard', false);
export const setHideHeard = (on) => write('hideHeard', on);

/** The cosine.club playlist right swipes go to: { id, name } */
export const getTarget = () => read('target', null);
export const setTarget = (target) => write('target', target);

/** Right swipes not yet saved on cosine.club: { playlist, track } */
export const getOutbox = () => read('outbox', []);
export const setOutbox = (items) => write('outbox', items);

/** Signing out removes account data; the library on the device stays. */
export const signOut = () => ['key', 'target', 'outbox'].forEach((name) => localStorage.removeItem(PREFIX + name));

/** Tracks picked for a mix. */
export const MIX_MAX = 10;
export const getBasket = () => read('basket', []);
export const setBasket = (tracks) => write('basket', tracks);
