const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ENTITIES[c]);

/** First http(s) link in a text, e.g. what YouTube's share sheet passes on. */
export function findLink(text) {
  const match = String(text ?? '').match(/https?:\/\/[^\s<>"]+/i);
  if (match) return match[0].replace(/[),.;!?]+$/, '');
  const bare = String(text ?? '').trim();
  return /^(www\.|m\.|music\.)?(youtube\.com|youtu\.be)\/\S+$/i.test(bare) ? `https://${bare}` : null;
}

export function youtubeId(link) {
  let url;
  try { url = new URL(link); } catch { return null; }
  const host = url.hostname.replace(/^(www|m|music)\./, '');
  let id = null;
  if (host === 'youtu.be') id = url.pathname.split('/')[1];
  else if (host === 'youtube.com') {
    id = url.searchParams.get('v') ?? url.pathname.match(/^\/(?:shorts|live|embed)\/([^/]+)/)?.[1];
  }
  return /^[\w-]{11}$/.test(id ?? '') ? id : null;
}

export const safeUrl = (url) => (/^https?:\/\//i.test(url ?? '') ? url : null);
export const watchUrl = (videoId) => `https://www.youtube.com/watch?v=${videoId}`;
export const thumb = (videoId) => (videoId ? `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/mqdefault.jpg` : '');

export function plural(n, one, few, many) {
  const d = n % 10, h = n % 100;
  const word = d === 1 && h !== 11 ? one : d >= 2 && d <= 4 && (h < 12 || h > 14) ? few : many;
  return `${n} ${word}`;
}
export const trackCount = (n) => plural(n, 'трек', 'трека', 'треков');

export const clock = (sec) => {
  const s = Math.max(0, Math.floor(sec || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function shuffled(list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
