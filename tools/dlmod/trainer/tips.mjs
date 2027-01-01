// words-to-icons, https://github.com/MrHakan/words-to-icons
// Copyright (c) 2027 MrHakan. SPDX-License-Identifier: MIT
// Here it listens to data-hint, since data-tip opens an item's or ability's card.
//
// Shows the name of a picture when the mouse points at it, when the keyboard reaches it, and while a finger holds it.
// The browser's own title attribute does only the first of the three, and slowly.
//
//   <button data-hint aria-label="Undo"><svg …></svg></button>      the tip is the aria-label
//   <span data-hint="Seconds since the start" …>                    or a text of its own
//   <button data-hint data-key="N" aria-label="New" …>            "New (N)", but only "New" under a finger
//   <button data-hint data-hint-tap aria-label="A long …" …>       a button that only explains: a tap or a click shows it too
//   import { nameTips } from './tips.js'; nameTips();              once for the whole page, also for what is added later
//
// Colours: --tip-back and --tip-ink on :root. Everything else is in `look` below.
const look = { position: 'fixed', zIndex: '2147483647', maxWidth: '260px', padding: '5px 9px', borderRadius: '4px', font: '500 13px/1.3 system-ui, sans-serif', background: 'var(--tip-back, #16202b)', color: 'var(--tip-ink, #fff)', pointerEvents: 'none', width: 'max-content' };

export function nameTips({ wait = 150, hold = 350 } = {}) {
  const box = document.createElement('div'), stop = new AbortController(), on = (type, run, capture = false) => addEventListener(type, run, { capture, signal: stop.signal });
  box.className = 'name-tip'; box.setAttribute('aria-hidden', 'true'); Object.assign(box.style, look);
  let now = null, timer = 0, held = false;

  const hide = () => { clearTimeout(timer); now = null; box.remove(); };
  const show = (el, finger = held) => {
    const text = el.dataset.hint || el.getAttribute('aria-label'); if (!text || !el.isConnected) return;
    box.textContent = el.dataset.key && !finger ? `${text} (${el.dataset.key})` : text; (el.closest('dialog[open], [popover]') || document.body).append(box); // above an open dialog
    const r = el.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight, below = r.bottom + 6 + h < innerHeight && !finger; // a finger covers what is below it
    box.style.left = `${Math.max(6, Math.min(innerWidth - w - 6, r.left + r.width / 2 - w / 2))}px`; box.style.top = `${Math.max(6, below ? r.bottom + 6 : r.top - h - 6)}px`;
  };
  const later = (el, ms, then) => { if (el === now) return; hide(); if (el) { now = el; timer = setTimeout(() => { then?.(); show(el); }, ms); } };
  const of = (e) => e.target.closest?.('[data-hint]');

  on('pointerover', (e) => { if (e.pointerType !== 'touch') later(of(e), wait); });
  on('focusin', (e) => { if (e.target.matches?.(':focus-visible')) later(of(e), wait); });
  on('pointerdown', (e) => { held = false; if (e.pointerType === 'touch') later(of(e), hold, () => { held = true; }); else hide(); });
  // letting go after reading the name does not press the button
  on('click', (e) => {
    if (held && of(e)) { e.preventDefault(); e.stopPropagation(); } held = false; hide();
    const el = e.target.closest?.('[data-hint-tap]'); if (el) { now = el; show(el, e.pointerType === 'touch'); }
  }, true);
  on('pointerup', (e) => { if (e.pointerType === 'touch') hide(); });
  on('pointercancel', () => { held = false; hide(); }); on('focusout', hide); on('scroll', hide, true); on('keydown', hide); on('blur', hide);
  return () => { stop.abort(); hide(); };
}
