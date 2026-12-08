// Hosts a Unity WebGL build (under /public) on the stage in place of the canvas.
//
// The Unity page is same-origin, so the host can talk to it two ways:
//  - postMessage, for builds that expose a bridge (`bh:input`, `ws:play`, ...);
//    messages sent before the build reports ready are queued, not dropped.
//  - synthetic mouse/pointer events on its canvas, for builds whose only real
//    input is clicking. `cursor()` gives each phone a pointer on the stage that
//    it can steer and click with.

import { clamp } from './engine.js';

export interface FrameCursor {
  /** Move by a delta in stage fractions (0..1 spans the whole stage). */
  nudge(dx: number, dy: number): void;
  /** Press and release the left button at the cursor. */
  click(): void;
  remove(): void;
}

export interface UnityFrame {
  post(message: Record<string, unknown>): void;
  /** Click at a stage fraction, for build UI that has no bridge message. */
  clickAt(fx: number, fy: number): void;
  /** Does the running scene have a GameObject with this name? Null when it
   *  cannot tell: not loaded yet, or the page does not expose `unityInstance`. */
  hasObject(name: string): boolean | null;
  cursor(color: string, label: string): FrameCursor;
  destroy(): void;
}

type UnityWindow = Window & typeof globalThis & {
  unityInstance?: { SendMessage(object: string, method: string, arg: string): void };
};

export function mountUnityFrame(
  canvas: HTMLCanvasElement,
  src: string,
  /** `type` the build posts to its parent once `createUnityInstance` resolves. */
  readyType: string,
  onReady?: () => void,
): UnityFrame {
  const host = canvas.parentElement!;
  canvas.style.display = 'none';

  const frame = document.createElement('iframe');
  frame.src = src;
  frame.title = src;
  frame.allow = 'fullscreen; autoplay';
  frame.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:0;display:block;background:#000';
  host.appendChild(frame);

  let ready = false;
  const queue: Record<string, unknown>[] = [];

  const onMessage = (e: MessageEvent) => {
    if (e.source !== frame.contentWindow || e.data?.type !== readyType) return;
    ready = true;
    for (const m of queue.splice(0)) frame.contentWindow?.postMessage(m, location.origin);
    onReady?.();
  };
  window.addEventListener('message', onMessage);

  const cursors = new Set<HTMLElement>();

  /** Dispatch a mouse + pointer sequence on the Unity canvas at stage fraction (fx, fy). */
  function pointerAt(fx: number, fy: number, kinds: string[]): void {
    const win = frame.contentWindow as (Window & typeof globalThis) | null;
    const target = win?.document.querySelector<HTMLCanvasElement>('#unity-canvas');
    if (!win || !target) return;
    const r = target.getBoundingClientRect();
    const clientX = r.left + fx * r.width;
    const clientY = r.top + fy * r.height;
    for (const kind of kinds) {
      const init = {
        bubbles: true, cancelable: true, view: win, clientX, clientY, screenX: clientX, screenY: clientY,
        button: 0, buttons: kind.endsWith('down') ? 1 : 0,
      };
      const event = kind.startsWith('pointer')
        ? new win.PointerEvent(kind, { ...init, pointerId: 1, pointerType: 'mouse', isPrimary: true })
        : new win.MouseEvent(kind, init);
      target.dispatchEvent(event);
    }
  }

  function clickAt(fx: number, fy: number): void {
    pointerAt(fx, fy, ['pointermove', 'mousemove', 'pointerdown', 'mousedown']);
    // A real click has a gap between press and release; Unity samples input
    // once a frame and can miss both edges if they land in the same one.
    setTimeout(() => pointerAt(fx, fy, ['pointerup', 'mouseup', 'click']), 70);
  }

  /** Unity reports a missing SendMessage target by logging, synchronously, and a
   *  present object with no such method by a different line. So send a method
   *  nobody implements and listen for the "not found" line. */
  function hasObject(name: string): boolean | null {
    const win = frame.contentWindow as UnityWindow | null;
    const unity = ready ? win?.unityInstance : undefined;
    if (!win || !unity) return null;
    const con = win.console;
    const methods = ['log', 'warn', 'error'] as const;
    const originals = methods.map((m) => con[m]);
    let missing = false;
    methods.forEach((m, i) => {
      con[m] = (...args: unknown[]) => {
        const line = String(args[0]);
        if (line.includes('SendMessage')) missing ||= line.includes('not found');
        else originals[i]!.apply(con, args);
      };
    });
    try {
      unity.SendMessage(name, '__sidekickProbe', '');
    } catch {
      return null;
    } finally {
      methods.forEach((m, i) => { con[m] = originals[i]!; });
    }
    return !missing;
  }

  return {
    clickAt,
    hasObject,

    post(message) {
      if (ready) frame.contentWindow?.postMessage(message, location.origin);
      else queue.push(message);
    },

    cursor(color, label) {
      let x = 0.5, y = 0.5;
      const el = document.createElement('div');
      el.style.cssText =
        'position:absolute;left:50%;top:50%;pointer-events:none;z-index:2;transition:transform 120ms';
      el.innerHTML =
        `<svg width="30" height="34" viewBox="0 0 30 34" style="display:block;filter:drop-shadow(0 2px 6px rgba(0,0,0,.6))">` +
        `<path d="M3 2l22 16-10 2 6 11-5 2-6-11-7 7z" fill="${color}" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>` +
        `<span style="position:absolute;left:24px;top:26px;padding:2px 6px;border-radius:6px;background:${color};` +
        `color:#050912;font:700 11px/1.2 system-ui,sans-serif;white-space:nowrap">${escapeHtml(label)}</span>`;
      host.appendChild(el);
      cursors.add(el);

      const place = () => { el.style.left = `${x * 100}%`; el.style.top = `${y * 100}%`; };

      return {
        nudge(dx, dy) {
          if (!dx && !dy) return;
          x = clamp(x + dx, 0, 1);
          y = clamp(y + dy, 0, 1);
          place();
          pointerAt(x, y, ['pointermove', 'mousemove']);
        },
        click() {
          clickAt(x, y);
          el.style.transform = 'scale(0.8)';
          setTimeout(() => { el.style.transform = ''; }, 120);
        },
        remove() {
          el.remove();
          cursors.delete(el);
        },
      };
    },

    destroy() {
      window.removeEventListener('message', onMessage);
      for (const el of cursors) el.remove();
      cursors.clear();
      frame.src = 'about:blank'; // releases the WebGL context and wasm heap now
      frame.remove();
      canvas.style.display = '';
    },
  };
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
