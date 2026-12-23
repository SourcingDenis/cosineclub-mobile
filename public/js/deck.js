// The player: a deck of cards. Right saves the track to a cosine.club playlist, left drops it.
import * as api from './api.js';
import * as store from './store.js';
import { icon } from './icons.js';
import { player } from './player.js';
import { menu, promptSheet, toast } from './ui.js';
import { clock, esc, thumb } from './util.js';

const $ = (sel) => document.querySelector(sel);
const RERANK_EVERY = 3;
const HEARD_AFTER = 20; // seconds
const SWIPE = 90; // pixels

let view = null; // the playlist being swiped
let history = []; // verdicts, for undo
let open = false;
let drag = null;
let busy = false;
let openTrackMenu = () => {};

// ---- Saving: swipes are queued on the device, so a bad connection loses nothing ----

let flushing = null;
const undone = new WeakSet();
const pending = store.getOutbox();

export function flushOutbox() {
  flushing ??= (async () => {
    while (pending.length) {
      const entry = pending[0];
      try {
        entry.added = await api.addToPlaylist(entry.playlist.id, entry.track.id);
        if (!entry.added && !undone.has(entry)) toast(`Уже есть в «${entry.playlist.name}»`);
      } catch (error) {
        if (error.code === 'PLAYLIST_NOT_FOUND' || error.status === 403) {
          // Keep the tracks; they go to whichever playlist is chosen next.
          if (store.getTarget()?.id === entry.playlist.id) store.setTarget(null);
          toast(`Плейлиста «${entry.playlist.name}» больше нет. Выберите другой`);
          render();
          return;
        }
        if (error.code !== 'TRACK_NOT_FOUND') {
          toast(`${error.message}. Сохраню позже`);
          return;
        }
        toast(`${entry.track.title}: трека больше нет в каталоге`);
      }
      pending.shift();
      store.setOutbox(pending);
    }
  })().finally(() => { flushing = null; });
  return flushing;
}

function save(track, playlist) {
  const entry = { playlist, track, added: false };
  pending.push(entry);
  if (!store.setOutbox(pending)) toast('Память телефона заполнена');
  flushOutbox();
  return entry;
}

async function unsave(entry) {
  undone.add(entry);
  await flushOutbox();
  const waiting = pending.indexOf(entry);
  if (waiting >= 0) {
    pending.splice(waiting, 1);
    store.setOutbox(pending);
  } else if (entry.added) {
    await api.removeFromPlaylist(entry.playlist.id, entry.track.id);
  }
}

export function forgetAccount() { pending.length = 0; }

/** Asks which playlist to save to: { id, name } or null. */
export async function choosePlaylist(title = 'Куда добавлять?') {
  let lists;
  try { lists = await api.playlists(); } catch (error) { toast(error.message); return null; }
  const pick = await menu([
    { id: 'new', label: 'Новый плейлист…', icon: 'plus' },
    ...lists.map((p) => ({ id: String(p.id), label: p.name, note: String(p.track_count), icon: 'list' })),
  ], `<h2>${esc(title)}</h2>`);
  if (!pick) return null;
  if (pick !== 'new') return { id: pick, name: lists.find((p) => String(p.id) === pick).name };
  const name = await promptSheet('Новый плейлист', view ? view.title : '', 'Создать');
  if (!name) return null;
  try {
    const made = await api.createPlaylist(name);
    return { id: String(made.id), name: made.name };
  } catch (error) { toast(error.message); return null; }
}

export async function changeTarget() {
  const target = await choosePlaylist('Вправо добавляет в…');
  if (!target) return null;
  store.setTarget(target);
  // Tracks stuck on a deleted playlist follow the new choice.
  if (!flushing && pending.length) {
    for (const entry of pending) entry.playlist = target;
    store.setOutbox(pending);
    flushOutbox();
  }
  render();
  return target;
}

// ---- Verdicts ----

export function startDeck(newView, tracks, start = 0) {
  view = newView;
  history = [];
  if (!player.play(tracks, start, view.title)) return toast('Здесь нет треков, которые можно слушать');
  showDeck();
}

export async function verdict(right) {
  const track = player.current;
  if (!track || busy || player.state.finished) return;
  const entry = { track, index: player.state.index, right };
  if (right) {
    if (api.isSubmission(track.id)) {
      resetCard();
      return toast('Этого трека нет в каталоге cosine.club, в плейлист его не добавить');
    }
    busy = true;
    const target = store.getTarget() ?? await changeTarget();
    busy = false;
    if (!target || player.current !== track) return resetCard();
    entry.saved = save(track, target);
  }
  history.push(entry);
  store.markHeard(track.id);
  flyAway(right);
  player.next();
  if (right) rerank();
}

async function undo() {
  const entry = history.pop();
  if (!entry) return;
  player.jump(entry.index);
  if (!entry.saved) return;
  try { await unsave(entry.saved); toast('Убрано из плейлиста'); } catch (error) { toast(error.message); }
}

/** Every few likes, moves the remaining tracks closest to the liked ones to the front. */
async function rerank() {
  const likes = history.filter((h) => h.right).map((h) => h.track.id);
  if (!view.adaptive || likes.length % RERANK_EVERY) return;
  const [next, ...tail] = player.rest;
  const ids = tail.filter((t) => !api.isSubmission(t.id)).map((t) => t.id).slice(0, 1000);
  if (ids.length < 3) return;
  const current = view;
  try {
    const ranked = await api.rank(likes.slice(-50), ids);
    const rest = new Map(player.rest.map((t) => [t.id, t]));
    if (current !== view || !rest.size) return;
    const kept = rest.has(next.id) ? [next] : [];
    kept.forEach((t) => rest.delete(t.id));
    const ordered = ranked.filter((t) => rest.has(t.id)).map((t) => rest.get(t.id));
    ordered.forEach((t) => rest.delete(t.id));
    player.replaceRest([...kept, ...ordered, ...rest.values()]);
    toast('Колода подстроена под ваш выбор');
  } catch { /* the deck simply keeps its order */ }
}

// ---- Screen ----

export function showDeck() {
  if (!open) window.history.pushState({ deck: true }, '');
  open = true;
  document.body.classList.add('deck-open');
  $('#deck').inert = false;
  $('#view').inert = $('#tabs').inert = $('#mini').inert = true;
  render();
}
export const hideDeck = () => { if (open) window.history.back(); };
export function onPopState() {
  if (!open) return;
  open = false;
  document.body.classList.remove('deck-open');
  $('#deck').inert = true;
  $('#view').inert = $('#tabs').inert = $('#mini').inert = false;
  render();
}

const card = (t, cls) => `
  <article class="card ${cls}">
    <div class="glow" style="background-image:url('${esc(thumb(t.video))}')"></div>
    <div class="slot"><img src="${esc(thumb(t.video))}" alt=""></div>
    <div class="card-text"><h2>${esc(t.title)}</h2><p>${esc(t.artist)}</p>
      ${t.score ? `<span class="match">похоже на ${Math.round(t.score * 100)}%</span>` : ''}</div>
    <b class="stamp yes">БЕРУ</b><b class="stamp no">МИМО</b>
  </article>`;

let shown = null; // what the card on screen was drawn for

export function render() {
  const { state, current } = player;
  const mini = $('#mini');
  mini.hidden = !current || state.finished;
  document.body.classList.toggle('has-mini', !mini.hidden);
  $('#video').hidden = !current || state.finished;
  if (!current) return;

  const playIcon = state.loading ? '<i class="spin"></i>' : state.playing ? icon.pause : icon.play;
  const playLabel = state.playing ? 'Пауза' : 'Играть';
  const key = `${state.index}:${current.id}:${player.rest[0]?.id}:${state.finished}`;
  if (shown !== key) {
    shown = key;
    mini.innerHTML = `<button class="mini-main" data-act="deck"><span class="slot"></span>
      <span class="mini-text"><b>${esc(current.title)}</b><span>${esc(current.artist)}</span></span></button>
      <button class="round" data-act="toggle"></button>`;
    $('#deck').innerHTML = `
      <header><button class="round" data-act="hide-deck" aria-label="Свернуть">${icon.down}</button>
        <div><small>${state.finished ? 'Готово' : `${state.index + 1} из ${state.queue.length}`}</small><b>${esc(state.from)}</b></div>
        <button class="round" data-act="deck-menu" aria-label="Ещё" ${state.finished ? 'disabled' : ''}>${icon.more}</button></header>
      <div class="stack">${state.finished ? doneCard() : `${player.rest[0] ? card(player.rest[0], 'under') : ''}${card(current, 'top')}`}</div>
      <div class="controls">
        <div class="seek"><input type="range" min="0" max="1000" value="0" aria-label="Позиция" ${state.finished ? 'disabled' : ''}><span id="now">0:00</span><span id="total"></span></div>
        <div class="verdicts">
          <button class="v no" data-act="left" aria-label="Мимо" ${state.finished ? 'disabled' : ''}>${icon.close}</button>
          <button class="v small" data-act="undo" aria-label="Вернуть предыдущий">${icon.undo}</button>
          <button class="v small" data-act="toggle" ${state.finished ? 'disabled' : ''}></button>
          <button class="v yes" data-act="right" aria-label="Добавить в плейлист" ${state.finished ? 'disabled' : ''}>${icon.check}</button>
        </div>
        <button class="target" data-act="target"></button>
      </div>`;
    document.body.classList.remove('need-tap');
  }
  document.querySelectorAll('[data-act="toggle"]').forEach((b) => { b.innerHTML = playIcon; b.ariaLabel = playLabel; });
  $('[data-act="undo"]').disabled = !history.length;
  const target = store.getTarget();
  $('.target').innerHTML = `${icon.library}<span>${target ? `Вправо: <b>${esc(target.name)}</b>` : 'Выбрать плейлист'}</span>`;
  place();
}

function doneCard() {
  const count = history.filter((h) => h.right).length;
  return `<article class="card done"><h2>Колода разобрана</h2>
    <p>${count ? `Добавлено в плейлист: ${count}` : 'В этот раз ничего не взяли'}</p>
    <button class="btn" data-act="hide-deck">Закрыть</button></article>`;
}

/** The YouTube frame must not move in the DOM (it would reload), so it floats over the active slot. */
function place() {
  const slot = $(open ? '#deck .top .slot' : '#mini .slot');
  const video = $('#video');
  if (!slot || video.hidden) return;
  // offset* ignores the card's drag transform.
  let left = 0, top = 0;
  for (let el = slot; el; el = el.offsetParent) { left += el.offsetLeft; top += el.offsetTop; }
  Object.assign(video.style, { left: `${left}px`, top: `${top}px`, width: `${slot.offsetWidth}px`, height: `${slot.offsetHeight}px` });
}

function moveCard(dx, dy = 0) {
  const top = $('#deck .top');
  if (!top) return;
  const transform = `translate(${dx}px, ${dy}px) rotate(${dx / 22}deg)`;
  const video = $('#video');
  const box = top.offsetParent;
  const cx = box.offsetLeft + top.offsetLeft + top.offsetWidth / 2;
  const cy = box.offsetTop + top.offsetTop + top.offsetHeight / 2;
  video.style.transformOrigin = `${cx - parseFloat(video.style.left)}px ${cy - parseFloat(video.style.top)}px`;
  top.style.transform = video.style.transform = transform;
  top.querySelector('.yes').style.opacity = Math.max(0, Math.min(1, dx / SWIPE));
  top.querySelector('.no').style.opacity = Math.max(0, Math.min(1, -dx / SWIPE));
}

function resetCard() {
  document.body.classList.add('settle');
  moveCard(0);
  setTimeout(() => document.body.classList.remove('settle'), 250);
}

/** A copy of the card flies off, while the next track starts within the same tap. */
function flyAway(right) {
  const top = $('#deck .top');
  if (!top) return;
  const ghost = top.cloneNode(true);
  ghost.classList.replace('top', 'ghost');
  ghost.inert = true;
  $('#video').style.transform = '';
  requestAnimationFrame(() => {
    $('#deck .stack')?.append(ghost);
    const from = ghost.style.transform || 'none';
    ghost.animate([{ transform: from, opacity: 1 }, { transform: `translate(${right ? 130 : -130}%, 4%) rotate(${right ? 22 : -22}deg)`, opacity: 0.4 }],
      { duration: 260, easing: 'ease-in' }).finished.finally(() => ghost.remove());
  });
}

function bindDrag() {
  const deck = $('#deck');
  deck.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('.top') || busy || !e.isPrimary) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, at: performance.now(), moved: false };
    deck.setPointerCapture(e.pointerId);
  });
  deck.addEventListener('pointermove', (e) => {
    if (drag?.id !== e.pointerId) return;
    drag.dx = e.clientX - drag.x;
    if (Math.abs(drag.dx) > 6) drag.moved = true;
    if (drag.moved) moveCard(drag.dx, (e.clientY - drag.y) * 0.3);
  });
  const end = (e) => {
    if (drag?.id !== e.pointerId) return;
    const { dx, at, moved } = drag;
    drag = null;
    if (e.type === 'pointercancel') return resetCard();
    if (!moved) return player.toggle();
    const flick = Math.abs(dx) > 35 && Math.abs(dx) / (performance.now() - at) > 0.6;
    if (Math.abs(dx) > SWIPE || flick) verdict(dx > 0); else resetCard();
  };
  deck.addEventListener('pointerup', end);
  deck.addEventListener('pointercancel', end);
}

function tick() {
  const { now, total } = player.time();
  if (player.state.playing && now > HEARD_AFTER) store.markHeard(player.current.id);
  const range = $('#deck .seek input');
  if (!open || !range || !total) return;
  if (!range.matches(':active')) {
    range.value = Math.round((now / total) * 1000);
    range.style.setProperty('--at', `${(now / total) * 100}%`);
    $('#now').textContent = clock(now);
  }
  $('#total').textContent = clock(total);
}

const NOTICES = {
  unavailable: 'YouTube не загрузился. Проверьте соединение',
  skipped: 'Видео недоступно, включаю следующее',
  blocked: 'YouTube не даёт воспроизводить видео. Выключите VPN или iCloud Private Relay',
};

export function initDeck({ trackMenu }) {
  openTrackMenu = trackMenu;
  player.init({
    onChange: () => { if (player.state.playing) document.body.classList.remove('need-tap'); render(); },
    onNotice: (kind) => {
      if (kind !== 'tap') return toast(NOTICES[kind], 5000);
      // Lets the tap reach YouTube's own play button.
      document.body.classList.add('need-tap');
      if (open) toast('Нажмите ▶ на самом видео', 5000);
    },
  });
  bindDrag();
  $('#deck').addEventListener('input', (e) => {
    if (e.target.type !== 'range') return;
    const at = e.target.value / 1000;
    e.target.style.setProperty('--at', `${at * 100}%`);
    $('#now').textContent = clock(at * player.time().total);
  });
  $('#deck').addEventListener('change', (e) => {
    if (e.target.type === 'range') player.seek((e.target.value / 1000) * player.time().total);
  });
  document.addEventListener('keydown', (e) => {
    if (!open || $('#sheet').open || e.target.matches('input')) return;
    if (e.key === 'ArrowRight') verdict(true);
    else if (e.key === 'ArrowLeft') verdict(false);
    else if (e.key === 'Escape') hideDeck();
    else if (e.key === ' ' && !e.target.matches('button')) player.toggle();
    else return;
    e.preventDefault();
  });
  new ResizeObserver(place).observe(document.body);
  addEventListener('resize', place);
  addEventListener('online', flushOutbox);
  setInterval(tick, 500);
}

export const deckActions = {
  deck: showDeck,
  'hide-deck': hideDeck,
  toggle: () => player.toggle(),
  left: () => verdict(false),
  right: () => verdict(true),
  undo,
  target: changeTarget,
  'deck-menu': () => openTrackMenu(player.current),
};
