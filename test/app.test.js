import test from 'node:test';
import assert from 'node:assert/strict';
import { handleProxy } from '../lib/proxy.js';
import { deeper, findNames, interleave, mix, orderBy, parseTracklist, sameName } from '../public/js/dig.js';
import { esc, findLink, plural, youtubeId } from '../public/js/util.js';
import * as files from '../public/js/export.js';

const t = (id, extra = {}) => ({ id: String(id), artist: `A${id}`, title: `T${id}`, video: `video-${id}`, source: '', ...extra });
const call = (path, init, options) => handleProxy(new Request(`http://localhost${path}`, init), options);
const recorder = (response = () => Response.json({ ok: 1 })) => {
  const calls = [];
  return { calls, fetch: async (url, init) => { calls.push({ url, ...init }); return response(); } };
};

test('proxy forwards allowed requests with the browser key', async () => {
  const { calls, fetch } = recorder();
  const res = await call('/api/v1/tracks/1/similar?limit=5', { headers: { authorization: 'Bearer mine' } }, { fetch, fallbackKey: 'server' });
  assert.equal(res.status, 200);
  assert.equal(calls[0].url, 'https://cosine.club/api/v1/tracks/1/similar?limit=5');
  assert.equal(calls[0].headers.Authorization, 'Bearer mine');
});

test('proxy accepts a rewritten path parameter', async () => {
  const { calls, fetch } = recorder();
  await call('/api/proxy?path=tracks%2F1%2Fsimilar&limit=5', { headers: { authorization: 'Bearer k' } }, { fetch });
  assert.equal(calls[0].url, 'https://cosine.club/api/v1/tracks/1/similar?limit=5');
});

test('proxy refuses unknown paths, methods, cross-site calls and missing keys', async () => {
  const { calls, fetch } = recorder();
  const headers = { authorization: 'Bearer k' };
  assert.equal((await call('/api/v1/account', { headers }, { fetch })).status, 404);
  assert.equal((await call('/api/v1/tracks/..%2F..%2Fx', { headers }, { fetch })).status, 404);
  assert.equal((await call('/api/v1/search?q=ab', { method: 'DELETE', headers }, { fetch })).status, 404);
  assert.equal((await call('/api/v1/playlists', { headers: { 'sec-fetch-site': 'cross-site' } }, { fetch, fallbackKey: 'k' })).status, 403);
  assert.equal((await call('/api/v1/playlists', {}, { fetch })).status, 401);
  assert.equal(calls.length, 0);
});

test('proxy passes on 204, errors and Retry-After', async () => {
  const headers = { authorization: 'Bearer k' };
  const none = recorder(() => new Response(null, { status: 204 }));
  assert.equal((await call('/api/v1/playlists/1', { method: 'DELETE', headers }, none)).status, 204);
  const slow = recorder(() => Response.json({}, { status: 429, headers: { 'retry-after': '7' } }));
  const res = await call('/api/v1/playlists', { headers }, slow);
  assert.deepEqual([res.status, res.headers.get('retry-after')], [429, '7']);
  assert.equal((await call('/api/v1/playlists', { headers }, { fetch: async () => { throw new Error('down'); } })).status, 502);
});

test('links are found in shared text', () => {
  assert.equal(findLink('Послушай: https://youtu.be/FkUd5C8ApdI?si=x.'), 'https://youtu.be/FkUd5C8ApdI?si=x');
  assert.equal(findLink('youtu.be/FkUd5C8ApdI'), 'https://youtu.be/FkUd5C8ApdI');
  assert.equal(findLink('Joy Orbison'), null);
  for (const url of ['https://youtu.be/FkUd5C8ApdI', 'https://music.youtube.com/watch?v=FkUd5C8ApdI&list=x', 'https://m.youtube.com/shorts/FkUd5C8ApdI']) {
    assert.equal(youtubeId(url), 'FkUd5C8ApdI');
  }
  assert.equal(youtubeId('https://example.com/watch?v=FkUd5C8ApdI'), null);
  assert.equal(esc('<img src="x">'), '&lt;img src=&quot;x&quot;&gt;');
  assert.deepEqual([1, 3, 11, 22, 99].map((n) => plural(n, 'трек', 'трека', 'треков')), ['1 трек', '3 трека', '11 треков', '22 трека', '99 треков']);
});

test('tracklists are cleaned up', () => {
  const { names, links, skipped } = parseTracklist(`1. Joy Orbison - Hyph Mngo
[00:04:30] James Blake – CMYK [R&S]
12:30 Mala - Alicia
02 - Skream - Summer Dreams
03. [15:00] 808 State - Pacific 707
2562 - S.O.S.
https://youtu.be/FkUd5C8ApdI
ID
Joy Orbison - Hyph Mngo`);
  assert.deepEqual(names, ['Joy Orbison - Hyph Mngo', 'James Blake - CMYK', 'Mala - Alicia', 'Skream - Summer Dreams', '808 State - Pacific 707', '2562 - S.O.S.']);
  assert.deepEqual(links, ['https://youtu.be/FkUd5C8ApdI']);
  assert.deepEqual(skipped, ['ID']);
});

test('names match loosely, but not to other tracks', () => {
  assert.ok(sameName('mala - alicia', { artist: 'Mala (2)', title: 'Alicia' }));
  assert.ok(sameName('Simon and Garfunkel - America', { artist: 'Simon & Garfunkel', title: 'America' }));
  assert.ok(!sameName('Mala - Alicia', { artist: 'Mala', title: 'Alicia (Remix)' }));
});

test('unmatched names get a wider search', async () => {
  const api = {
    matchNames: async (names) => names.map((n) => (n === 'A1 - T1' ? t(1) : null)),
    search: async (q) => (q === 'A2 - T2' ? [t(9), t(2)] : [t(9)]),
  };
  assert.deepEqual((await findNames(api, ['A1 - T1', 'A2 - T2', 'X - Y'])).map((x) => x?.id), ['1', '2', undefined]);
});

const fakeApi = (neighbours) => ({
  isSubmission: (id) => id.startsWith('s:'),
  similar: async (id) => ({ source: t(id), tracks: (neighbours[id] ?? []).map((n) => t(n)) }),
  rank: async (seeds, ids) => ids.map((id) => t(id, { score: 1 / Number(id) })).sort((a, b) => b.score - a.score),
});

test('a mix leaves out the seeds and duplicates', async () => {
  const { tracks, sources } = await mix(fakeApi({ 1: [2, 5, 4], 2: [1, 4, 3] }), ['1', '2'], 'centroid');
  assert.deepEqual(tracks.map((x) => x.id), ['3', '4', '5']);
  assert.equal(sources.length, 2);
  assert.deepEqual(interleave([[t(1), t(2)], [t(3)]]).map((x) => x.id), ['1', '3', '2']);
});

test('digging deeper returns only new tracks and moves on', async () => {
  const api = fakeApi({ 2: [1, 3, 8], 3: [7, 8] });
  const first = await deeper(api, ['1'], [t(2), t(3)], 0);
  assert.deepEqual(first.tracks.map((x) => x.id), ['7', '8']);
  assert.equal(first.offset, 2);
});

test('ordering keeps every track, unscored ones last', async () => {
  const out = await orderBy(fakeApi({}), t(3), [t('s:x'), t(5), t(3), t(4)]);
  assert.deepEqual(out.map((x) => x.id), ['3', '4', '5', 's:x']);
});

test('exports', () => {
  const list = [t(1, { title: 'Say "Hi"', score: 0.87654 }), t(2, { video: '', source: 'https://x.bandcamp.com/a' })];
  assert.match(files.toCSV(list), /"Say ""Hi""","A1","0\.8765"/);
  assert.equal(files.toM3U('Mix', list), '#EXTM3U\n#PLAYLIST:Mix\n#EXTINF:-1,A1 - Say "Hi"\nhttps://www.youtube.com/watch?v=video-1\n');
  assert.equal(files.toLinks(list).split('\n')[1], 'https://x.bandcamp.com/a');
  assert.equal(files.toYouTubeQueues(Array.from({ length: 99 }, (_, i) => t(i))).length, 2);
  assert.equal(files.fileName('a/b: "c"', 'csv'), 'a b c.csv');
});
