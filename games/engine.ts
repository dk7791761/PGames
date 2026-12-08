// Small shared toolkit for canvas games: a DPR-correct surface, a fixed-cap
// render loop, and the drawing primitives all four games reach for.

export interface Surface {
  ctx: CanvasRenderingContext2D;
  /** CSS pixels -- always draw in these; the DPR transform is already applied. */
  readonly w: number;
  readonly h: number;
  dispose(): void;
}

export function createSurface(canvas: HTMLCanvasElement): Surface {
  const ctx = canvas.getContext('2d', { alpha: false })!;
  const state = { w: 0, h: 0 };

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    state.w = canvas.clientWidth || canvas.parentElement?.clientWidth || 960;
    state.h = canvas.clientHeight || canvas.parentElement?.clientHeight || 540;
    canvas.width = Math.round(state.w * dpr);
    canvas.height = Math.round(state.h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize();

  const ro = new ResizeObserver(resize);
  ro.observe(canvas);

  return {
    ctx,
    get w() { return state.w; },
    get h() { return state.h; },
    dispose: () => ro.disconnect(),
  };
}

export interface Loop {
  start(): void;
  stop(): void;
}

/** requestAnimationFrame loop with dt clamped, so a backgrounded tab does not
 *  resume with a half-second step that tunnels everything through everything. */
export function createLoop(step: (dt: number, elapsed: number) => void): Loop {
  let raf = 0;
  let last = 0;
  let elapsed = 0;
  let running = false;

  const frame = (t: number) => {
    if (!running) return;
    const dt = Math.min(0.05, (t - last) / 1000 || 0);
    last = t;
    elapsed += dt;
    step(dt, elapsed);
    raf = requestAnimationFrame(frame);
  };

  return {
    start() {
      if (running) return;
      running = true;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    },
    stop() {
      running = false;
      cancelAnimationFrame(raf);
    },
  };
}

/* ------------------------------- drawing ---------------------------------- */

export function roundRect(
  ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number,
): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** Fill with an outer glow, then reset shadow state. Games lean on this a lot;
 *  leaving shadowBlur set is the classic way to tank canvas performance. */
export function glow(
  ctx: CanvasRenderingContext2D, color: string, blur: number, draw: () => void,
): void {
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = blur;
  draw();
  ctx.restore();
}

/** Background wash shared by every game so the screen reads as one product. */
export function drawBackdrop(ctx: CanvasRenderingContext2D, w: number, h: number, tint: string): void {
  ctx.fillStyle = '#050507';
  ctx.fillRect(0, 0, w, h);
  const g = ctx.createRadialGradient(w / 2, h * 0.1, 0, w / 2, h * 0.1, Math.max(w, h) * 0.9);
  g.addColorStop(0, withAlpha(tint, 0.16));
  g.addColorStop(1, 'rgba(5,5,7,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

export function grid(ctx: CanvasRenderingContext2D, w: number, h: number, size = 48): void {
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,.04)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x <= w; x += size) { ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, h); }
  for (let y = 0; y <= h; y += size) { ctx.moveTo(0, y + 0.5); ctx.lineTo(w, y + 0.5); }
  ctx.stroke();
  ctx.restore();
}

export function withAlpha(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

export const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
/** Frame-rate independent easing toward a target. */
export const approach = (v: number, target: number, rate: number, dt: number): number =>
  lerp(v, target, 1 - Math.exp(-rate * dt));

export const num = (state: Record<string, unknown>, key: string): number =>
  typeof state[key] === 'number' ? (state[key] as number) : 0;
export const bool = (state: Record<string, unknown>, key: string): boolean => state[key] === true;

/** Centered label in the shared display face. */
export function text(
  ctx: CanvasRenderingContext2D, str: string, x: number, y: number,
  opts: { size?: number; color?: string; weight?: number; align?: CanvasTextAlign; mono?: boolean } = {},
): void {
  const { size = 16, color = '#e8eef7', weight = 600, align = 'center', mono = false } = opts;
  ctx.font = `${weight} ${size}px ${mono ? '"JetBrains Mono", ui-monospace, monospace' : '"Space Grotesk", system-ui, sans-serif'}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.fillText(str, x, y);
}
