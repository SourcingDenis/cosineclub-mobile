// HTML templates. Everything that comes from outside goes through esc().
import * as store from './store.js';
import { icon } from './icons.js';
import { esc, thumb, trackCount } from './util.js';

export const loading = (text = '') => `<div class="center"><i class="spin big"></i><p>${esc(text)}</p></div>`;

export const failure = (error) => `<div class="center"><h2>Не получилось</h2><p>${esc(error.message)}</p>
  <button class="btn" data-act="reload">Повторить</button>
  ${error.code === 'LINK' ? '<a class="btn soft" href="#/search">Найти по названию</a>' : ''}</div>`;

export const empty = (title, text) => `<div class="empty"><h2>${esc(title)}</h2><p>${esc(text)}</p></div>`;

export const login = () => `<section class="login">
  <img src="/icons/icon.svg" alt="" width="88" height="88">
  <h1>Вход через cosine.club</h1>
  <p>Войдите на сайте как обычно и скопируйте там ключ доступа. Нужно один раз, дальше приложение помнит вас само.</p>
  <a class="btn wide" href="https://cosine.club/account/api" target="_blank" rel="noopener">1. Войти на cosine.club</a>
  <button class="btn wide tint" data-act="paste-key">2. Вставить ключ и продолжить</button>
  <details><summary>Ввести ключ вручную</summary><form data-form="login">
    <input class="field" name="key" type="password" placeholder="Ключ доступа" aria-label="Ключ доступа" autocomplete="off" required>
    <button class="btn wide soft">Войти</button></form></details>
  <small>Пароль приложение не видит. Ключ хранится только на этом устройстве.</small></section>`;

export const linkForm = () => `<form class="link-form" data-form="link">
  ${icon.link}<input name="q" type="text" inputmode="url" placeholder="Ссылка или название" aria-label="Ссылка или название" autocomplete="off" autocapitalize="off">
  <button type="button" class="paste" data-act="paste">Вставить</button></form>`;

const cover = (m) => `<a class="cover" href="${esc(m.hash)}"><span class="art">${m.art ? `<img src="${esc(thumb(m.art))}" alt="" loading="lazy">` : icon.list}</span>
  <b>${esc(m.title)}</b><span>${esc(m.subtitle)}</span></a>`;

export const shelf = (title, mixes) => (mixes.length ? `<h2 class="section">${esc(title)}</h2><div class="shelf">${mixes.map(cover).join('')}</div>` : '');

export function home() {
  const basket = store.getBasket();
  return `<h1 class="large">Копать</h1>${linkForm()}
    <div class="tiles">
      <a href="#/basket">${icon.mix}<b>Микс из треков</b><span>${basket.length ? `Выбрано: ${basket.length}` : 'Похоже сразу на несколько'}</span></a>
      <a href="#/import">${icon.list}<b>Импорт треклиста</b><span>Сет или пачка ссылок</span></a>
    </div>
    ${shelf('Недавно открытые', store.getRecent()) || empty('С чего начать', 'Вставьте ссылку на трек. Получите до 99 похожих и разберёте их свайпами: вправо в плейлист, влево мимо.')}`;
}

const rowLink = (href, art, title, note) => `<a class="row" href="${esc(href)}"><span class="thumb">${art}</span>
  <span class="row-text"><b>${esc(title)}</b><span>${esc(note)}</span></span><i class="chev">${icon.back}</i></a>`;

export const library = (lists, error) => {
  const saved = store.getSaved();
  const favorites = store.getFavorites();
  return `<div class="topline"><h1 class="large">Медиатека</h1><button class="round" data-act="settings" aria-label="Настройки">${icon.gear}</button></div>
    ${rowLink('#/favorites', icon.starred, 'Избранное', trackCount(favorites.length))}
    <div class="topline"><h2 class="section">Плейлисты cosine.club</h2><button class="round" data-act="new-playlist" aria-label="Новый плейлист">${icon.plus}</button></div>
    ${error ? `<p class="note">${esc(error.message)}</p>` : lists ? lists.map((p) => rowLink(`#/playlist/${p.id}`, icon.list, p.name, `${trackCount(p.track_count)}${p.is_public ? ' · публичный' : ''}`)).join('') || '<p class="note">Пока нет ни одного</p>' : loading()}
    <h2 class="section">На этом устройстве</h2>
    ${saved.map((m) => rowLink(m.hash, m.art ? `<img src="${esc(thumb(m.art))}" alt="" loading="lazy">` : icon.list, m.title, `${m.subtitle} · ${trackCount(m.tracks.length)}`)).join('') || '<p class="note">Сохранённые подборки появятся здесь и откроются без интернета</p>'}`;
};

const row = (t, i) => `<li class="row ${store.isHeard(t.id) ? 'heard' : ''}" data-id="${esc(t.id)}">
  <button class="row-main" data-act="play-track" data-i="${i}" ${t.video ? '' : 'disabled'}>
    <span class="thumb">${t.video ? `<img src="${esc(thumb(t.video))}" alt="" loading="lazy">` : icon.list}</span>
    <span class="row-text"><b>${esc(t.title)}</b><span>${esc(t.artist)}</span></span>
    ${t.score ? `<span class="score">${Math.round(t.score * 100)}%</span>` : ''}</button>
  <button class="round" data-act="track-menu" data-i="${i}" aria-label="Действия: ${esc(t.title)}">${icon.more}</button></li>`;

export const rows = (tracks) => `<ol class="rows">${tracks.map(row).join('')}</ol>`;

export function playlist(view, visible) {
  const filters = Object.keys(view.filters ?? {}).length;
  const saved = !!store.findSaved(view.hash);
  const hidden = view.tracks.length - visible.length;
  return `<div class="hero"><div class="hero-bg" style="${view.art ? `background-image:url('${esc(thumb(view.art))}')` : ''}"></div>
    <div class="bar"><button class="round" data-act="back" aria-label="Назад">${icon.back}</button><span></span>
      ${view.kind === 'cosine' || view.kind === 'favorites' ? '' : `<button class="round" data-act="save-view" aria-label="${saved ? 'Убрать с устройства' : 'Сохранить на устройстве'}" aria-pressed="${saved}">${saved ? icon.check : icon.plus}</button>`}
      <button class="round" data-act="view-menu" aria-label="Ещё">${icon.more}</button></div>
    <div class="hero-art">${view.art ? `<img src="${esc(thumb(view.art))}" alt="">` : icon.list}</div>
    <h1>${esc(view.title)}</h1><p class="by">${esc(view.subtitle)}</p>
    <p class="meta">${trackCount(view.tracks.length)}${hidden ? ` · скрыто ${hidden}` : ''}</p>
    <div class="cta"><button class="btn" data-act="play-all" ${visible.length ? '' : 'disabled'}>${icon.play}Листать</button>
      <button class="btn tint" data-act="shuffle" ${visible.length ? '' : 'disabled'}>${icon.shuffle}Перемешать</button></div></div>
    ${view.kind === 'mix' ? `<div class="segment" role="group" aria-label="Как смешивать">
      <button data-act="strategy" data-value="centroid" aria-pressed="${view.strategy === 'centroid'}">Общее звучание</button>
      <button data-act="strategy" data-value="best_match" aria-pressed="${view.strategy !== 'centroid'}">Близко к любому</button></div>` : ''}
    <div class="chips">
      ${view.canFilter ? `<button data-act="filters" aria-pressed="${!!filters}">${icon.filter}Фильтры${filters ? ` · ${filters}` : ''}</button>` : ''}
      <button data-act="hide-heard" aria-pressed="${store.getHideHeard()}">${icon.eyeOff}Скрыть услышанное</button></div>
    ${visible.length ? rows(visible) : view.tracks.length
      ? empty('Всё уже услышано', 'Отключите «Скрыть услышанное», чтобы увидеть список.')
      : empty('Пусто', filters ? 'С такими фильтрами ничего не нашлось.' : 'Здесь пока нет треков.')}
    ${view.seeds?.length && view.tracks.length ? `<button class="btn wide soft deeper" data-act="deeper">Копать глубже</button>` : ''}`;
}

export const search = (q) => `<h1 class="large">Поиск</h1>
  <form class="link-form" data-form="search">${icon.search}<input name="q" type="search" value="${esc(q)}" placeholder="Артист, трек или ссылка" aria-label="Поиск" autocomplete="off" autocapitalize="off" enterkeyhint="search"></form>
  <div id="results"></div>`;

export function basket() {
  const tracks = store.getBasket();
  return `<div class="bar"><button class="round" data-act="back" aria-label="Назад">${icon.back}</button></div>
    <h1 class="large">Микс из треков</h1>
    <p class="note">Выберите от 2 до ${store.MIX_MAX} треков. Подборка будет похожа на них вместе. Добавить трек можно из меню «…» в любом списке.</p>
    ${tracks.length ? `<ol class="rows">${tracks.map((t, i) => `<li class="row"><span class="row-main">
      <span class="thumb"><img src="${esc(thumb(t.video))}" alt=""></span><span class="row-text"><b>${esc(t.title)}</b><span>${esc(t.artist)}</span></span></span>
      <button class="round" data-act="basket-remove" data-i="${i}" aria-label="Убрать: ${esc(t.title)}">${icon.close}</button></li>`).join('')}</ol>` : ''}
    <a class="btn wide soft" href="#/search">${icon.search}Найти трек</a>
    <button class="btn wide" data-act="make-mix" ${tracks.length < 2 ? 'disabled' : ''}>Собрать микс</button>`;
}

export const importer = () => `<div class="bar"><button class="round" data-act="back" aria-label="Назад">${icon.back}</button></div>
  <h1 class="large">Импорт</h1>
  <p class="note">По одному на строку: «Артист - Название» или ссылка (до 100). Номера и таймкоды уберутся сами.</p>
  <form data-form="import"><textarea class="field" name="text" rows="10" required aria-label="Треклист" placeholder="[00:00] Joy Orbison - Hyph Mngo&#10;[04:30] James Blake - CMYK&#10;https://youtu.be/…"></textarea>
  <button class="btn wide">Найти треки</button></form><div id="report"></div>`;

export const report = (found, missing, hash) => `<h2 class="section">Найдено ${found} из ${found + missing.length}</h2>
  ${found ? `<a class="btn wide" href="${esc(hash)}">Открыть плейлист</a>` : ''}
  ${missing.length ? `<ul class="missing">${missing.map((m) => `<li><b>${esc(m.input)}</b>${m.reason ? `<span>${esc(m.reason)}</span>` : ''}</li>`).join('')}</ul>` : ''}`;

export const filterForm = (f) => {
  const field = (name, label, placeholder) => `<label>${label}<input class="field" name="${name}" inputmode="numeric" pattern="[0-9]*" value="${esc(f[name])}" placeholder="${placeholder}"></label>`;
  return `<h2>Фильтры</h2><p>По данным Discogs. Треки без этих данных будут скрыты.</p><form class="filters">
    ${field('start_year', 'Год с', '1990')}${field('end_year', 'Год по', '1999')}
    ${field('min_have', 'Владельцев от', '0')}${field('max_have', 'Владельцев до', '100')}
    ${field('min_want', 'Хотят купить, от', '50')}${field('max_want', 'Хотят купить, до', '')}
    ${field('min_price', 'Цена от', '0')}${field('max_price', 'Цена до', '20')}
    <button class="btn wide">Применить</button><button type="button" class="btn soft half" data-pick="reset">Сбросить</button>
    <button type="button" class="btn soft half" data-pick="rare">Только редкое</button></form>`;
};

export const trackHeader = (t) => `<header class="sheet-track"><span class="thumb">${t.video ? `<img src="${esc(thumb(t.video))}" alt="">` : icon.list}</span>
  <span class="row-text"><b>${esc(t.title)}</b><span>${esc(t.artist)}</span></span></header>`;

export const tabs = (active) => [['#/', 'home', 'Копать'], ['#/search', 'search', 'Поиск'], ['#/library', 'library', 'Медиатека']]
  .map(([href, name, label]) => `<a href="${href}" ${active === name ? 'aria-current="page"' : ''}>${icon[name]}<span>${label}</span></a>`).join('');
