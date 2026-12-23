import { watchUrl } from './util.js';

const line = (t) => [t.artist, t.title].filter(Boolean).join(' - ');
const link = (t) => (t.video ? watchUrl(t.video) : t.source);
const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

export const toNames = (tracks) => tracks.map(line).join('\n');
export const toLinks = (tracks) => tracks.map(link).filter(Boolean).join('\n');

export const toM3U = (title, tracks) =>
  ['#EXTM3U', `#PLAYLIST:${title}`, ...tracks.filter((t) => t.video).flatMap((t) => [`#EXTINF:-1,${line(t)}`, link(t)])].join('\n') + '\n';

// The BOM makes Excel read the file as UTF-8.
export const toCSV = (tracks) =>
  '\ufeff' + [['Title', 'Artist', 'Similarity', 'YouTube', 'Source'], ...tracks.map((t) =>
    [t.title, t.artist, t.score?.toFixed(4), t.video && watchUrl(t.video), t.source])]
    .map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';

export const toJSON = (title, tracks) => JSON.stringify({
  title,
  tracks: tracks.map((t) => ({ id: t.id, artist: t.artist, title: t.title, score: t.score, youtube: t.video ? watchUrl(t.video) : null, source: t.source || null })),
}, null, 2);

/** YouTube opens up to 50 ids as a temporary playlist. */
export const toYouTubeQueues = (tracks) => {
  const ids = [...new Set(tracks.map((t) => t.video).filter(Boolean))];
  const out = [];
  for (let i = 0; i < ids.length; i += 50) out.push(`https://www.youtube.com/watch_videos?video_ids=${ids.slice(i, i + 50).join(',')}`);
  return out;
};

export const fileName = (title, ext) => `${title.replace(/[\\/:*?"<>|\s\x00-\x1f]+/g, ' ').trim().slice(0, 80) || 'cosine'}.${ext}`;

/** The share sheet on phones ("Save to Files", AirDrop, messengers), a download elsewhere. */
export async function sendFile(name, type, content) {
  const file = new File([content], name, { type });
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (error) { if (error.name === 'AbortError') return; }
  }
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
