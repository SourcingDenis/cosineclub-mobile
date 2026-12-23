import { getKey } from './store.js';
import { sleep, youtubeId } from './util.js';

export class ApiError extends Error {
  constructor(message, { code = 'UNKNOWN', status = 0 } = {}) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const MESSAGES = {
  UNAUTHORIZED: 'Нужен действующий API-ключ cosine.club',
  RATE_LIMITED: 'Слишком много запросов. Подождите минуту',
  TRACK_NOT_FOUND: 'Трек не найден',
  PLAYLIST_NOT_FOUND: 'Плейлист не найден',
  SERVICE_UNAVAILABLE: 'cosine.club сейчас не отвечает. Попробуйте ещё раз',
  INTERNAL_ERROR: 'На cosine.club произошла ошибка. Попробуйте ещё раз',
  QUERY_TOO_SHORT: 'Введите хотя бы 2 символа',
};

const REASONS = {
  private_video: 'Это видео закрыто настройками приватности',
  members_only: 'Видео доступно только спонсорам канала',
  deleted_video: 'Видео удалено или недоступно',
  age_restricted: 'У видео возрастное ограничение, cosine.club не может его прослушать',
  geo_restricted: 'Видео заблокировано в регионе cosine.club',
  live_stream: 'Прямые эфиры не поддерживаются',
  invalid_video_id: 'В ссылке неверный идентификатор видео',
  too_long: 'Видео длиннее 25 минут',
  drm_protected: 'Трек защищён DRM',
  spotify_no_preview: 'У трека нет превью в Spotify',
  timed_out: 'Анализ занял слишком много времени',
  processing_failed: 'Не удалось проанализировать трек',
  unsupported_service: 'Этот сервис не поддерживается. Подойдут YouTube, SoundCloud, Bandcamp, Spotify, Apple Music, Beatport, Discogs и Vocaroo',
  not_a_track: 'Это ссылка не на трек',
  spotify_non_track: 'Это ссылка не на трек',
  invalid_url: 'Это не похоже на ссылку',
  daily_limit: 'Лимит новых ссылок на сутки исчерпан (300)',
  too_many_pending: 'Слишком много ссылок уже в обработке',
  service_unavailable: 'cosine.club не ответил вовремя. Попробуйте через минуту',
};

async function request(path, { method = 'GET', query, body, signal } = {}) {
  const params = new URLSearchParams(Object.entries(query ?? {}).filter(([, v]) => v !== undefined && v !== '' && v !== null));
  const headers = {};
  const key = getKey();
  if (key) headers.Authorization = `Bearer ${key}`;
  if (body) headers['Content-Type'] = 'application/json';

  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fetch(`/api/v1/${path}${params.size ? `?${params}` : ''}`, {
        method, headers, signal, body: body && JSON.stringify(body),
      });
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      throw new ApiError('Нет соединения с интернетом', { code: 'OFFLINE' });
    }
    if (res.status === 204) return { data: null, retryAfter: 0 };
    const json = await res.json().catch(() => ({}));
    const retryAfter = Number(res.headers.get('retry-after')) || 0;
    if (res.ok) return { ...json, retryAfter };
    if (res.status === 429 && attempt < 2) {
      await sleep(Math.min(retryAfter || 10, 60) * 1000);
      continue;
    }
    throw new ApiError(MESSAGES[json.code] ?? json.message ?? `Ошибка ${res.status}`, { code: json.code, status: res.status });
  }
}

/** Keeps only the fields the app needs, so saved mixes stay small. */
export function toTrack(t) {
  return {
    id: String(t.id),
    artist: t.artist || '',
    title: t.title || t.track || t.name || '',
    video: t.video_id || '',
    score: t.score,
    source: t.sources?.find((s) => s.url)?.url || t.external_link || '',
    platform: t.sources?.find((s) => s.url)?.platform || '',
  };
}

export const search = async (q, { signal, limit = 40 } = {}) =>
  (await request('search', { query: { q, limit }, signal })).data.map(toTrack);

// Analyzed links that are not in the catalog are handled like tracks with an "s:" id.
const SUBMISSION = 's:';
export const isSubmission = (id) => id.startsWith(SUBMISSION);
const bareId = (id) => (isSubmission(id) ? id.slice(SUBMISSION.length) : id);
const submissionTrack = (s) => ({
  id: SUBMISSION + s.id, artist: '', title: s.title || 'Трек по ссылке',
  video: youtubeId(s.url) ?? '', source: s.url, platform: '',
});

/** Up to 99 catalog tracks (an API limit), closest first: { source, tracks }. */
export async function similar(id, { filters = {}, limit = 100, signal } = {}) {
  const base = isSubmission(id) ? 'submissions' : 'tracks';
  const { data } = await request(`${base}/${bareId(id)}/similar`, { query: { ...filters, limit }, signal });
  return {
    source: isSubmission(id) ? submissionTrack(data.submission) : toTrack(data.source_track),
    tracks: data.similar_tracks.map(toTrack),
  };
}

/** Sorts candidates by similarity to the seeds. Up to 50 seeds and 1000 candidates. */
export async function rank(seedIds, candidateIds, strategy = 'best_match') {
  const { data } = await request('tracks/rank', { method: 'POST', body: {
    seeds: seedIds.map((id) => ({ type: isSubmission(id) ? 'submission' : 'track', id: bareId(id) })),
    candidate_track_ids: candidateIds, strategy, limit: 1000,
  } });
  return data.results.map((r) => ({ ...toTrack(r.track), score: r.score }));
}

/** Up to 50 "Artist - Title" names; the result has a track or null for each. */
export async function matchNames(names) {
  const { data } = await request('tracks/match', { method: 'POST', body: { names, similar_limit: 1 } });
  return data.results.map((r) => (r.track ? toTrack(r.track) : null));
}

const describe = (r) => REASONS[r.reason] ?? r.message ?? 'Не удалось обработать ссылку';

function settle(result) {
  if (result.tracks?.length) return { tracks: result.tracks.map(toTrack) };
  if (result.submission_id && result.status === 'analyzed') return { submission: SUBMISSION + result.submission_id };
  const ready = result.items?.find((i) => i.submission_id && i.status === 'analyzed');
  if (ready && result.status !== 'pending') return { submission: SUBMISSION + ready.submission_id };
  return null;
}

/**
 * Turns a link into something with similar tracks: { tracks } or { submission }.
 * Links cosine.club has not seen are submitted and polled until analyzed.
 */
export async function resolveLink(url, { onPending = () => {}, signal, timeoutMs = 300_000 } = {}) {
  let result = (await request('links/lookup', { method: 'POST', body: { urls: [url] }, signal })).data.results[0];
  const found = settle(result);
  if (found) return found;
  if (result.status === 'invalid' || (result.status === 'failed' && !result.retryable)) {
    throw new ApiError(describe(result), { code: 'LINK' });
  }

  onPending();
  const deadline = Date.now() + timeoutMs;
  // Submitting a link that is already pending joins its batch and costs nothing.
  let batch = await request('links/batches', { method: 'POST', body: { urls: [url] }, signal });
  for (;;) {
    result = batch.data.results[0];
    const done = settle(result);
    if (done) return done;
    if (result.status !== 'pending') throw new ApiError(describe(result), { code: 'LINK' });
    if (Date.now() > deadline) throw new ApiError('Анализ ещё идёт. Откройте эту ссылку чуть позже', { code: 'LINK' });
    await sleep(Math.min(Math.max(batch.retryAfter || 3, 1), 15) * 1000);
    signal?.throwIfAborted();
    batch = await request(`links/batches/${batch.data.id}`, { signal });
  }
}

const submissionInfo = async (id) => submissionTrack((await request(`submissions/${bareId(id)}`)).data);

async function linkResult(result) {
  const found = settle(result);
  if (found?.tracks) return { state: 'ok', input: result.input, tracks: found.tracks };
  if (found) return { state: 'ok', input: result.input, tracks: [await submissionInfo(found.submission)] };
  const isNew = result.status === 'unknown' || result.status === 'pending' || (result.status === 'failed' && result.retryable);
  return { state: isNew ? 'new' : 'failed', input: result.input, tracks: [], reason: describe(result) };
}

/** One { state: 'ok' | 'new' | 'failed', input, tracks, reason } per link. Submits nothing. */
export async function lookupLinks(urls) {
  const { data } = await request('links/lookup', { method: 'POST', body: { urls } });
  return Promise.all(data.results.map(linkResult));
}

/** Submits up to 100 links and waits for them. Uses the daily allowance. */
export async function submitLinks(urls, { onProgress = () => {}, timeoutMs = 600_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let batch = await request('links/batches', { method: 'POST', body: { urls } });
  while (batch.data.status !== 'done' && Date.now() < deadline) {
    onProgress(urls.length - batch.data.counts.pending, urls.length);
    await sleep(Math.min(Math.max(batch.retryAfter || 3, 1), 15) * 1000);
    batch = await request(`links/batches/${batch.data.id}`);
  }
  return Promise.all(batch.data.results.map(linkResult));
}

async function allPages(path) {
  const out = [];
  for (let page = 1; ; page++) {
    const { data, meta } = await request(path, { query: { limit: 100, page } });
    out.push(...data);
    if (!meta?.has_more || !data.length) return out;
  }
}

/** Throws UNAUTHORIZED when the key is wrong. */
export const checkKey = () => request('playlists', { query: { limit: 1 } });

export const playlists = () => allPages('playlists');
export async function playlist(id) {
  const [{ data }, tracks] = await Promise.all([request(`playlists/${id}`), allPages(`playlists/${id}/tracks`)]);
  return { ...data, tracks: tracks.map(toTrack) };
}
export const createPlaylist = async (name) =>
  (await request('playlists', { method: 'POST', body: { name, is_public: false } })).data;
export const updatePlaylist = (id, body) => request(`playlists/${id}`, { method: 'PUT', body });
export const deletePlaylist = (id) => request(`playlists/${id}`, { method: 'DELETE' });
export const removeFromPlaylist = (id, trackId) => request(`playlists/${id}/tracks/${trackId}`, { method: 'DELETE' });

/** Returns false if the track was already there. */
export async function addToPlaylist(id, trackId) {
  try {
    await request(`playlists/${id}/tracks`, { method: 'POST', body: { track_id: trackId } });
    return true;
  } catch (error) {
    if (error.code === 'TRACK_ALREADY_EXISTS') return false;
    throw error;
  }
}
