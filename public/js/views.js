// HTML templates. Everything that comes from outside goes through esc().
import * as store from './store.js';
import { icon } from './icons.js';
import { esc, thumb, trackCount } from './util.js';

export const loading = (text = '') => `<div class="center"><i class="spin big"></i><p>${esc(text)}</p></div>`;

export const failure = (error) => `<div class="center"><h2>That didn’t work</h2><p>${esc(error.message)}</p>
  <button class="btn" data-act="reload">Try again</button>
  ${error.code === 'LINK' ? '<a class="btn soft" href="#/search">Search by name</a>' : ''}</div>`;

export const empty = (title, text) => `<div class="empty"><h2>${esc(title)}</h2><p>${esc(text)}</p></div>`;

export const login = () => `<section class="login">
  <img src="/icons/icon.svg" alt="" width="88" height="88">
  <h1>Sign in with cosine.club</h1>
  <p>Sign in on the site as usual and copy your API key there. You only do this once on each device.</p>
  <a class="btn wide" href="https://cosine.club/account/api" target="_blank" rel="noopener">1. Sign in on cosine.club</a>
  <button class="btn wide tint" data-act="paste-key">2. Paste key and continue</button>
  <details><summary>Type the key instead</summary><form data-form="login">
    <input class="field" name="key" type="password" placeholder="API key" aria-label="API key" autocomplete="off" required>
    <button class="btn wide soft">Sign in</button></form></details>
  <small>The app never sees your password. The key is stored only on this device.</small></section>`;

export const linkForm = () => `<form class="link-form" data-form="link">
  ${icon.link}<input name="q" type="text" inputmode="url" placeholder="Link or track name" aria-label="Link or track name" autocomplete="off" autocapitalize="off">
  <button type="button" class="paste" data-act="paste">Paste</button></form>`;

const cover = (m) => `<a class="cover" href="${esc(m.hash)}"><span class="art">${m.art ? `<img src="${esc(thumb(m.art))}" alt="" loading="lazy">` : icon.list}</span>
  <b>${esc(m.title)}</b><span>${esc(m.subtitle)}</span></a>`;

export const shelf = (title, mixes) => (mixes.length ? `<h2 class="section">${esc(title)}</h2><div class="shelf">${mixes.map(cover).join('')}</div>` : '');

export function home() {
  const basket = store.getBasket();
  return `<h1 class="large">Dig</h1>${linkForm()}
    <div class="tiles">
      <a href="#/basket">${icon.mix}<b>Mix tracks</b><span>${basket.length ? `Picked: ${basket.length}` : 'Sounds like several at once'}</span></a>
      <a href="#/import">${icon.list}<b>Import tracklist</b><span>A DJ set or a list of links</span></a>
    </div>
    ${shelf('Recently opened', store.getRecent()) || empty('Start with a link', 'Paste a track link to get up to 99 similar tracks. Swipe right to add one to your playlist, left to skip it.')}`;
}

const rowLink = (href, art, title, note) => `<a class="row" href="${esc(href)}"><span class="thumb">${art}</span>
  <span class="row-text"><b>${esc(title)}</b><span>${esc(note)}</span></span><i class="chev">${icon.back}</i></a>`;

export const library = (lists, error) => {
  const saved = store.getSaved();
  const favorites = store.getFavorites();
  return `<div class="topline"><h1 class="large">Library</h1><button class="round" data-act="settings" aria-label="Settings">${icon.gear}</button></div>
    ${rowLink('#/favorites', icon.starred, 'Favorites', trackCount(favorites.length))}
    <div class="topline"><h2 class="section">cosine.club playlists</h2><button class="round" data-act="new-playlist" aria-label="New playlist">${icon.plus}</button></div>
    ${error ? `<p class="note">${esc(error.message)}</p>` : lists ? lists.map((p) => rowLink(`#/playlist/${p.id}`, icon.list, p.name, `${trackCount(p.track_count)}${p.is_public ? ' · public' : ''}`)).join('') || '<p class="note">No playlists yet</p>' : loading()}
    <h2 class="section">On this device</h2>
    ${saved.map((m) => rowLink(m.hash, m.art ? `<img src="${esc(thumb(m.art))}" alt="" loading="lazy">` : icon.list, m.title, `${m.subtitle} · ${trackCount(m.tracks.length)}`)).join('') || '<p class="note">Playlists you save here open without internet</p>'}`;
};

const row = (t, i) => `<li class="row ${store.isHeard(t.id) ? 'heard' : ''}" data-id="${esc(t.id)}">
  <button class="row-main" data-act="play-track" data-i="${i}" ${t.video ? '' : 'disabled'}>
    <span class="thumb">${t.video ? `<img src="${esc(thumb(t.video))}" alt="" loading="lazy">` : icon.list}</span>
    <span class="row-text"><b>${esc(t.title)}</b><span>${esc(t.artist)}</span></span>
    ${t.score ? `<span class="score">${Math.round(t.score * 100)}%</span>` : ''}</button>
  <button class="round" data-act="track-menu" data-i="${i}" aria-label="Actions: ${esc(t.title)}">${icon.more}</button></li>`;

export const rows = (tracks) => `<ol class="rows">${tracks.map(row).join('')}</ol>`;

export function playlist(view, visible) {
  const filters = Object.keys(view.filters ?? {}).length;
  const saved = !!store.findSaved(view.hash);
  const hidden = view.tracks.length - visible.length;
  return `<div class="hero"><div class="hero-bg" style="${view.art ? `background-image:url('${esc(thumb(view.art))}')` : ''}"></div>
    <div class="bar"><button class="round" data-act="back" aria-label="Back">${icon.back}</button><span></span>
      ${view.kind === 'cosine' || view.kind === 'favorites' ? '' : `<button class="round" data-act="save-view" aria-label="${saved ? 'Remove from this device' : 'Save on this device'}" aria-pressed="${saved}">${saved ? icon.check : icon.plus}</button>`}
      <button class="round" data-act="view-menu" aria-label="More">${icon.more}</button></div>
    <div class="hero-art">${view.art ? `<img src="${esc(thumb(view.art))}" alt="">` : icon.list}</div>
    <h1>${esc(view.title)}</h1><p class="by">${esc(view.subtitle)}</p>
    <p class="meta">${trackCount(view.tracks.length)}${hidden ? ` · ${hidden} hidden` : ''}</p>
    <div class="cta"><button class="btn" data-act="play-all" ${visible.length ? '' : 'disabled'}>${icon.play}Swipe</button>
      <button class="btn tint" data-act="shuffle" ${visible.length ? '' : 'disabled'}>${icon.shuffle}Shuffle</button></div></div>
    ${view.kind === 'mix' ? `<div class="segment" role="group" aria-label="How to mix">
      <button data-act="strategy" data-value="centroid" aria-pressed="${view.strategy === 'centroid'}">Shared sound</button>
      <button data-act="strategy" data-value="best_match" aria-pressed="${view.strategy !== 'centroid'}">Close to any</button></div>` : ''}
    <div class="chips">
      ${view.canFilter ? `<button data-act="filters" aria-pressed="${!!filters}">${icon.filter}Filters${filters ? ` · ${filters}` : ''}</button>` : ''}
      <button data-act="hide-heard" aria-pressed="${store.getHideHeard()}">${icon.eyeOff}Hide heard</button></div>
    ${visible.length ? rows(visible) : view.tracks.length
      ? empty('You’ve heard it all', 'Turn off “Hide heard” to see the list.')
      : empty('Empty', filters ? 'Nothing matches these filters.' : 'No tracks here yet.')}
    ${view.seeds?.length && view.tracks.length ? `<button class="btn wide soft deeper" data-act="deeper">Dig deeper</button>` : ''}`;
}

export const search = (q) => `<h1 class="large">Search</h1>
  <form class="link-form" data-form="search">${icon.search}<input name="q" type="search" value="${esc(q)}" placeholder="Artist, track or link" aria-label="Search" autocomplete="off" autocapitalize="off" enterkeyhint="search"></form>
  <div id="results"></div>`;

export function basket() {
  const tracks = store.getBasket();
  return `<div class="bar"><button class="round" data-act="back" aria-label="Back">${icon.back}</button></div>
    <h1 class="large">Mix tracks</h1>
    <p class="note">Pick 2 to ${store.MIX_MAX} tracks to get a playlist that sounds like all of them. Add tracks from the “…” menu in any list.</p>
    ${tracks.length ? `<ol class="rows">${tracks.map((t, i) => `<li class="row"><span class="row-main">
      <span class="thumb"><img src="${esc(thumb(t.video))}" alt=""></span><span class="row-text"><b>${esc(t.title)}</b><span>${esc(t.artist)}</span></span></span>
      <button class="round" data-act="basket-remove" data-i="${i}" aria-label="Remove: ${esc(t.title)}">${icon.close}</button></li>`).join('')}</ol>` : ''}
    <a class="btn wide soft" href="#/search">${icon.search}Find a track</a>
    <button class="btn wide" data-act="make-mix" ${tracks.length < 2 ? 'disabled' : ''}>Make the mix</button>`;
}

export const importer = () => `<div class="bar"><button class="round" data-act="back" aria-label="Back">${icon.back}</button></div>
  <h1 class="large">Import</h1>
  <p class="note">One per line: “Artist - Title” or a link (up to 100). Numbers and timestamps are removed for you.</p>
  <form data-form="import"><textarea class="field" name="text" rows="10" required aria-label="Tracklist" placeholder="[00:00] Joy Orbison - Hyph Mngo&#10;[04:30] James Blake - CMYK&#10;https://youtu.be/…"></textarea>
  <button class="btn wide">Find tracks</button></form><div id="report"></div>`;

export const report = (found, missing, hash) => `<h2 class="section">Found ${found} of ${found + missing.length}</h2>
  ${found ? `<a class="btn wide" href="${esc(hash)}">Open playlist</a>` : ''}
  ${missing.length ? `<ul class="missing">${missing.map((m) => `<li><b>${esc(m.input)}</b>${m.reason ? `<span>${esc(m.reason)}</span>` : ''}</li>`).join('')}</ul>` : ''}`;

export const filterForm = (f) => {
  const field = (name, label, placeholder) => `<label>${label}<input class="field" name="${name}" inputmode="numeric" pattern="[0-9]*" value="${esc(f[name])}" placeholder="${placeholder}"></label>`;
  return `<h2>Filters</h2><p>Based on Discogs data. Tracks without it are hidden.</p><form class="filters">
    ${field('start_year', 'Year from', '1990')}${field('end_year', 'Year to', '1999')}
    ${field('min_have', 'Owners, min', '0')}${field('max_have', 'Owners, max', '100')}
    ${field('min_want', 'Wantlists, min', '50')}${field('max_want', 'Wantlists, max', '')}
    ${field('min_price', 'Price, min', '0')}${field('max_price', 'Price, max', '20')}
    <button class="btn wide">Apply</button><button type="button" class="btn soft half" data-pick="reset">Reset</button>
    <button type="button" class="btn soft half" data-pick="rare">Rare only</button></form>`;
};

export const trackHeader = (t) => `<header class="sheet-track"><span class="thumb">${t.video ? `<img src="${esc(thumb(t.video))}" alt="">` : icon.list}</span>
  <span class="row-text"><b>${esc(t.title)}</b><span>${esc(t.artist)}</span></span></header>`;

export const tabs = (active) => [['#/', 'home', 'Dig'], ['#/search', 'search', 'Search'], ['#/library', 'library', 'Library']]
  .map(([href, name, label]) => `<a href="${href}" ${active === name ? 'aria-current="page"' : ''}>${icon[name]}<span>${label}</span></a>`).join('');
