// The event a company is hosting: its name and logo, saved on this screen only.
// The name goes to the room so phones show it too; the logo stays on the screen
// (it is an image, and phones don't need it to play).

export interface EventBrand {
  name: string;
  /** A small PNG or JPEG data URL, already shrunk by shrinkLogo(). */
  logo: string | null;
}

const KEY = 'pg:event';

export function loadEvent(): EventBrand | null {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as EventBrand | null;
    return raw && typeof raw.name === 'string' && (raw.name || raw.logo) ? raw : null;
  } catch {
    return null;
  }
}

export function saveEvent(e: EventBrand | null): void {
  try {
    if (e && (e.name || e.logo)) localStorage.setItem(KEY, JSON.stringify(e));
    else localStorage.removeItem(KEY);
  } catch {
    // Private mode or full storage: the event still applies until the page reloads.
  }
}

/** Read an image file and shrink it to fit 320×120, so it stays small enough to
 *  keep in browser storage. Rejects anything that isn't an image. */
export function shrinkLogo(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) { reject(new Error('That file is not an image.')); return; }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 320 / img.width, 120 / img.height);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That image could not be read.')); };
    img.src = url;
  });
}
