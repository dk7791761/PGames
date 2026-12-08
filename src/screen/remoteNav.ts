// The phone as a TV remote -- or a real TV remote or keyboard, whose arrow
// keys come through the same way. Arrow presses move a highlight to the nearest
// button or link in that direction; OK clicks it; Back closes whatever is open.
//
// The highlight is a separate ring drawn over the element rather than a CSS
// outline, because the cut-corner buttons clip their own outlines away. It only
// moves within the topmost layer (the intro, the game picker, a room card),
// starting on that layer's main button (marked `data-nav-default`), and it
// steps aside as soon as someone uses the mouse.

import type { NavKey } from '@shared/protocol';

const FOCUSABLE = 'a[href], button:not([disabled]), [data-nav]';
/** Ignore tiny movement differences when deciding what's "below" or "to the right". */
const SLACK = 6;

interface Box { x: number; y: number; left: number; right: number; top: number; bottom: number }

const box = (el: Element): Box => {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, right: r.right, top: r.top, bottom: r.bottom };
};

/** Gap between two ranges, 0 when they overlap. */
const gap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.max(a0, b0) - Math.min(a1, b1));

function visible(el: HTMLElement): boolean {
  if (el.closest('[aria-hidden="true"], [data-nav-skip]')) return false;
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return false;
  const style = getComputedStyle(el);
  return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) > 0.05;
}

/** The layer on top: the last open dialog, or the whole page. */
function scope(): HTMLElement {
  const dialogs = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].filter((d) => d.getBoundingClientRect().height > 0);
  return dialogs[dialogs.length - 1] ?? document.body;
}

export class RemoteNav {
  private current: HTMLElement | null = null;
  private ring: HTMLDivElement;
  private timer = 0;
  private active = false;

  constructor() {
    this.ring = document.createElement('div');
    this.ring.className = 'nav-ring';
    this.ring.setAttribute('aria-hidden', 'true');
    document.body.appendChild(this.ring);
    window.addEventListener('scroll', this.place, { passive: true, capture: true });
    window.addEventListener('resize', this.place);
    window.addEventListener('pointermove', this.onMouse, { passive: true });
  }

  destroy(): void {
    window.removeEventListener('scroll', this.place, { capture: true });
    window.removeEventListener('resize', this.place);
    window.removeEventListener('pointermove', this.onMouse);
    clearInterval(this.timer);
    this.ring.remove();
  }

  /** True while the click being made came from the remote. */
  clicking = false;

  /** The ring is showing: the remote (or the keyboard) is in charge, not the mouse. */
  get engaged(): boolean {
    return this.active;
  }

  press(key: NavKey): void {
    this.wake();
    const layer = scope();
    const items = [...layer.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(visible);
    if (!items.length) return;

    // A new layer opened (or the old element went away): start on its main button.
    const fresh = !this.current || !layer.contains(this.current) || !visible(this.current);
    if (fresh) {
      this.focus(layer.querySelector<HTMLElement>('[data-nav-default]') ?? this.firstInView(items));
      if (key !== 'back') return;
    }

    switch (key) {
      case 'ok':
        this.clicking = true;
        try { this.current?.click(); } finally { this.clicking = false; }
        // The click may have opened or closed a layer: once it has rendered,
        // move into whatever is on top now.
        requestAnimationFrame(() => requestAnimationFrame(this.reaim));
        return;
      case 'back':
        if (layer === document.body) {
          // Nothing open to close: back to the top of the page.
          window.scrollTo({ top: 0, behavior: 'smooth' });
          this.focus(layer.querySelector<HTMLElement>('[data-nav-default]') ?? items[0]!);
          return;
        }
        // Every layer closes on Escape (intro excepted, which has nowhere to go back to).
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        return;
      default: {
        const next = this.nearest(key, items);
        if (next) this.focus(next);
      }
    }
  }

  private nearest(key: Exclude<NavKey, 'ok' | 'back'>, items: HTMLElement[]): HTMLElement | null {
    const from = box(this.current!);
    let best: HTMLElement | null = null;
    let bestScore = Infinity;
    for (const el of items) {
      if (el === this.current || el.contains(this.current) || this.current!.contains(el)) continue;
      const to = box(el);
      let main: number, cross: number;
      if (key === 'down') { if (to.y <= from.y + SLACK) continue; main = to.top - from.bottom; cross = gap(from.left, from.right, to.left, to.right); }
      else if (key === 'up') { if (to.y >= from.y - SLACK) continue; main = from.top - to.bottom; cross = gap(from.left, from.right, to.left, to.right); }
      else if (key === 'right') { if (to.x <= from.x + SLACK) continue; main = to.left - from.right; cross = gap(from.top, from.bottom, to.top, to.bottom); }
      else { if (to.x >= from.x - SLACK) continue; main = from.left - to.right; cross = gap(from.top, from.bottom, to.top, to.bottom); }
      // Prefer things in line over things that are merely close.
      const score = Math.max(0, main) + cross * 3;
      if (score < bestScore) { bestScore = score; best = el; }
    }
    return best;
  }

  /** Keep the ring in the top layer, starting on its main button if it moved. */
  private reaim = (): void => {
    const layer = scope();
    if (this.current && layer.contains(this.current) && visible(this.current)) { this.place(); return; }
    const items = [...layer.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(visible);
    if (items.length) this.focus(layer.querySelector<HTMLElement>('[data-nav-default]') ?? this.firstInView(items));
    else this.place();
  };

  private firstInView(items: HTMLElement[]): HTMLElement {
    const inView = items.filter((el) => { const b = box(el); return b.top >= 0 && b.bottom <= innerHeight; });
    const pool = inView.length ? inView : items;
    return [...pool].sort((a, b) => box(a).top - box(b).top || box(a).left - box(b).left)[0]!;
  }

  private focus(el: HTMLElement): void {
    this.current = el;
    el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
    // A tall page scrolls the element to the middle so what's next is visible too.
    const b = box(el);
    if (b.top < 80 || b.bottom > innerHeight - 80) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    this.place();
  }

  private place = (): void => {
    if (!this.active || !this.current || !document.contains(this.current)) { this.ring.classList.remove('is-on'); return; }
    const r = this.current.getBoundingClientRect();
    const pad = 6;
    Object.assign(this.ring.style, {
      left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px`,
    });
    this.ring.classList.add('is-on');
  };

  private wake(): void {
    this.active = true;
    // Smooth scrolls and reveal animations move things; keep the ring on them.
    clearInterval(this.timer);
    this.timer = window.setInterval(this.place, 120);
  }

  /** The mouse is back: get out of the way until the remote is used again. */
  private onMouse = (e: PointerEvent): void => {
    if (!this.active || e.pointerType !== 'mouse' || (Math.abs(e.movementX) + Math.abs(e.movementY)) < 3) return;
    this.active = false;
    clearInterval(this.timer);
    this.ring.classList.remove('is-on');
  };
}
