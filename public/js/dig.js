// Digging tools built on top of the API. `api` is passed in so they can be tested.
import { findLink } from './util.js';

const MAX_CANDIDATES = 1000;
const MAX_SEEDS = 50;
const DEEPER_STEP = 10;

/** Runs fn over items, a few at a time, keeping the order. */
export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  }));
  return out;
}

/** Tracks from several lists, taken in turns so each list is represented, without duplicates. */
export function interleave(lists, exclude = new Set()) {
  const seen = new Set(exclude);
  const out = [];
  const longest = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < longest; i++) {
    for (const list of lists) {
      if (list[i] && !seen.has(list[i].id)) { seen.add(list[i].id); out.push(list[i]); }
    }
  }
  return out;
}

/** One playlist that sounds like all the seeds: { sources, tracks }. */
export async function mix(api, seedIds, strategy, { filters, size = 100 } = {}) {
  const seeds = [...new Set(seedIds)].slice(0, MAX_SEEDS);
  const perSeed = Math.min(100, Math.floor(MAX_CANDIDATES / seeds.length));
  const found = await mapLimit(seeds, 4, (id) => api.similar(id, { filters, limit: perSeed }));
  const pool = interleave(found.map((f) => f.tracks), new Set(seeds)).slice(0, MAX_CANDIDATES);
  const tracks = pool.length ? await api.rank(seeds, pool.map((t) => t.id), strategy) : [];
  return { sources: found.map((f) => f.source), tracks: tracks.slice(0, size) };
}

/**
 * The next tracks after the API's 99: neighbours of the neighbours, scored against the original seeds.
 * `offset` is how many of the shown tracks have been expanded already.
 */
export async function deeper(api, seedIds, shown, offset, { filters, strategy } = {}) {
  const from = shown.slice(offset, offset + DEEPER_STEP);
  const found = await mapLimit(from, 4, (t) => api.similar(t.id, { filters }));
  const known = new Set([...seedIds, ...shown.map((t) => t.id)]);
  const pool = interleave(found.map((f) => f.tracks), known).slice(0, MAX_CANDIDATES);
  const tracks = pool.length ? await api.rank(seedIds, pool.map((t) => t.id), strategy) : [];
  return { tracks: tracks.slice(0, 100), offset: offset + from.length };
}

/** Closest to the reference first, the reference itself on top. Tracks the API cannot score go last. */
export async function orderBy(api, reference, tracks) {
  const rest = tracks.filter((t) => t.id !== reference.id);
  const candidates = rest.filter((t) => !api.isSubmission(t.id)).slice(0, MAX_CANDIDATES);
  const ranked = candidates.length ? await api.rank([reference.id], candidates.map((t) => t.id)) : [];
  const done = new Set(ranked.map((t) => t.id));
  return [{ ...reference, score: undefined }, ...ranked, ...rest.filter((t) => !done.has(t.id)).map((t) => ({ ...t, score: undefined }))];
}

/** Splits pasted text into links and "Artist - Title" names. */
export function parseTracklist(text) {
  const links = new Set(), names = new Set(), skipped = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const link = findLink(line);
    if (link) { links.add(link); continue; }
    let name = line
      .replace(/^[[(]?\d{1,2}(:\d{2}){1,2}[\])]?\s*(-\s+)?/, '') // 01:23:45, [12:30]
      .replace(/^#?\d{1,3}[.):]\s*/, '') // 1. 02) 3:
      .replace(/^[[(]?\d{1,2}(:\d{2}){1,2}[\])]?\s*(-\s+)?/, '')
      .replace(/\s+[–—−]\s+/g, ' - ')
      .replace(/\s+\[[^\]]*\]$/, ''); // trailing [Label]
    if (/^\d{1,3} - .+ - /.test(name)) name = name.replace(/^\d{1,3} - /, '');
    const cut = name.indexOf(' - ');
    if (cut > 0 && name.slice(cut + 3).trim()) names.add(name.trim()); else skipped.push(line);
  }
  return { links: [...links], names: [...names], skipped };
}

const normalize = (s) => s.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '')
  .replace(/\s*\(\d+\)/g, '').replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Same artist and title apart from case, accents and punctuation. */
export function sameName(name, track) {
  const cut = name.indexOf(' - ');
  return normalize(name.slice(0, cut)) === normalize(track.artist) && normalize(name.slice(cut + 3)) === normalize(track.title);
}

/** Finds tracks by name. /tracks/match only accepts the top search hit, so misses get a wider search. */
export async function findNames(api, names, onProgress = () => {}) {
  const found = [];
  for (let i = 0; i < names.length; i += 50) {
    found.push(...await api.matchNames(names.slice(i, i + 50)));
    onProgress(found.length, names.length);
  }
  return mapLimit(names, 3, async (name, i) => {
    if (found[i] || name.length > 200) return found[i];
    return (await api.search(name, { limit: 10 })).find((t) => sameName(name, t)) ?? null;
  });
}
