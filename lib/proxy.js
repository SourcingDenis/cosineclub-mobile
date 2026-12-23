// Thin proxy to the cosine.club API. It exists because the API does not allow
// cross-origin browser requests. It only forwards the endpoints the app uses.
const UPSTREAM = 'https://cosine.club/api/v1/';
const USER_AGENT = 'cosineclub-mobile/1.0';
const TIMEOUT_MS = 25_000;

const ID = '[A-Za-z0-9_-]+';
const ROUTES = [
  ['GET', 'search'],
  ['POST', 'tracks/match'],
  ['POST', 'tracks/rank'],
  ['GET', `tracks/${ID}`],
  ['GET', `tracks/${ID}/similar`],
  ['GET', `submissions/${ID}`],
  ['GET', `submissions/${ID}/similar`],
  ['POST', 'links/lookup'],
  ['POST', 'links/batches'],
  ['GET', `links/batches/${ID}`],
  ['GET', 'playlists'],
  ['POST', 'playlists'],
  ['GET', `playlists/${ID}`],
  ['PUT', `playlists/${ID}`],
  ['DELETE', `playlists/${ID}`],
  ['GET', `playlists/${ID}/tracks`],
  ['POST', `playlists/${ID}/tracks`],
  ['DELETE', `playlists/${ID}/tracks/${ID}`],
].map(([method, path]) => [method, new RegExp(`^${path}$`)]);

const fail = (status, code, message) =>
  Response.json({ success: false, code, message }, { status, headers: { 'Cache-Control': 'no-store' } });

/**
 * @param {Request} request
 * @param {{ fallbackKey?: string, fetch?: typeof fetch }} [options]
 *   fallbackKey is used when the browser sends no key. Only the local server
 *   passes it: on a public deployment it would open the owner's account to anyone.
 */
export async function handleProxy(request, { fallbackKey, fetch: doFetch = fetch } = {}) {
  const url = new URL(request.url);
  // Depending on the host, a rewrite keeps the original path or passes it as ?path=
  const path = url.pathname.startsWith('/api/v1/')
    ? url.pathname.slice('/api/v1/'.length)
    : url.searchParams.get('path') ?? '';
  url.searchParams.delete('path');

  if (!ROUTES.some(([method, re]) => method === request.method && re.test(path))) {
    return fail(404, 'RESOURCE_NOT_FOUND', 'Unknown endpoint');
  }
  // Other sites must not be able to use a key held by the local server.
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') {
    return fail(403, 'FORBIDDEN', 'Cross-site request');
  }
  const auth = request.headers.get('authorization') || (fallbackKey && `Bearer ${fallbackKey}`);
  if (!auth) return fail(401, 'UNAUTHORIZED', 'API key is missing');

  const headers = { Authorization: auth, 'User-Agent': USER_AGENT, Accept: 'application/json' };
  let body;
  if (request.method === 'POST' || request.method === 'PUT') {
    headers['Content-Type'] = 'application/json';
    body = await request.text();
  }

  let upstream;
  try {
    upstream = await doFetch(UPSTREAM + path + url.search, {
      method: request.method, headers, body, signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return fail(502, 'SERVICE_UNAVAILABLE', 'cosine.club did not respond');
  }

  const out = new Headers({ 'Cache-Control': 'no-store' });
  for (const name of ['content-type', 'retry-after']) {
    const value = upstream.headers.get(name);
    if (value) out.set(name, value);
  }
  return new Response(upstream.status === 204 ? null : upstream.body, { status: upstream.status, headers: out });
}
