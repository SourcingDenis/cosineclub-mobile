// Bottom sheets and toasts.
import { icon } from './icons.js';
import { esc } from './util.js';

const $ = (sel) => document.querySelector(sel);
let toastTimer = 0;

export function toast(message, ms = 2800) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), ms);
}

/** Opens a sheet. Resolves with a picked value, submitted form fields, or null when dismissed. */
export function sheet(html) {
  const dialog = $('#sheet');
  if (dialog.open) dialog.close();
  dialog.innerHTML = `<div class="grip"></div>${html}`;
  dialog.showModal();
  return new Promise((resolve) => {
    let result = null;
    dialog.onclick = (e) => {
      const pick = e.target.closest('[data-pick]');
      if (pick) result = pick.dataset.pick;
      if (pick || e.target === dialog || e.target.closest('[data-close]')) dialog.close();
    };
    dialog.onsubmit = (e) => {
      e.preventDefault();
      result = Object.fromEntries(new FormData(e.target));
      dialog.close();
    };
    dialog.onclose = () => { dialog.innerHTML = ''; resolve(result); };
  });
}

/** items: [{ id, label, icon, danger, note }], falsy ones are skipped. */
export const menu = (items, header = '') => sheet(`${header}<div class="menu">${items.filter(Boolean).map((i) => `
  <button data-pick="${esc(i.id)}" class="${i.danger ? 'danger' : ''}">
    <span>${esc(i.label)}${i.note ? `<small>${esc(i.note)}</small>` : ''}</span>${icon[i.icon] ?? ''}
  </button>`).join('')}</div>`);

export const confirmSheet = async (title, text, action, danger = false) => (await sheet(`
  <h2>${esc(title)}</h2><p>${esc(text)}</p>
  <button class="btn wide ${danger ? 'btn-danger' : ''}" data-pick="yes">${esc(action)}</button>
  <button class="btn wide soft" data-close>Cancel</button>`)) === 'yes';

/** Asks for one line of text; null when dismissed or empty. */
export async function promptSheet(title, value, action) {
  const data = await sheet(`<h2>${esc(title)}</h2><form>
    <input class="field" name="value" value="${esc(value)}" maxlength="100" required autocomplete="off" autofocus aria-label="${esc(title)}">
    <button class="btn wide">${esc(action)}</button></form>`);
  return data?.value.trim() || null;
}
