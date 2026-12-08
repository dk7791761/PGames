// The shareable recap of a set: one portrait image (1080×1350, the shape chat
// apps and social posts show best) with the podium, the awards and the games
// played. Drawn in the browser and downloaded; nothing is uploaded.

import type { Award, PartyRow } from '@shared/protocol';

const W = 1080;
const H = 1350;
const RED = '#ED1C24';

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/** Fit `text` into `max` px by trimming it with an ellipsis. */
function fit(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t}…`;
}

export async function drawRecap(opts: {
  event: string | null;
  standings: PartyRow[];
  awards: Award[];
  games: string[];
  date?: Date;
}): Promise<Blob | null> {
  await document.fonts?.ready;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Ground: near-black with a red glow behind the podium.
  ctx.fillStyle = '#08090C';
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W / 2, 470, 0, W / 2, 470, 620);
  glow.addColorStop(0, 'rgba(237, 28, 36, 0.32)');
  glow.addColorStop(1, 'rgba(237, 28, 36, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = RED;
  ctx.fillRect(0, H - 10, W, 10);

  const logo = await loadImage('/brand/pi-square-knockout.png');
  if (logo) ctx.drawImage(logo, 72, 64, 150, (150 * logo.height) / logo.width);

  const date = (opts.date ?? new Date()).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#8A94A3';
  ctx.font = '500 26px Barlow, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(date, W - 72, 100);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#8A94A3';
  ctx.font = '600 24px "Chakra Petch", sans-serif';
  ctx.fillText('GAME NIGHT RESULTS', 72, 210);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'italic 700 64px "Chakra Petch", sans-serif';
  ctx.fillText(fit(ctx, opts.event || 'PI-GAMING', W - 144), 72, 280);

  // Podium: second, first, third.
  const top = opts.standings.slice(0, 3);
  const slots = [
    { i: 1, x: 205, h: 170 },
    { i: 0, x: 540, h: 230 },
    { i: 2, x: 875, h: 130 },
  ];
  const base = 640;
  for (const s of slots) {
    const p = top[s.i];
    if (!p) continue;
    const w = 280;
    ctx.fillStyle = s.i === 0 ? RED : '#1a1d23';
    ctx.fillRect(s.x - w / 2, base - s.h, w, s.h);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.font = '700 64px "Chakra Petch", sans-serif';
    ctx.fillText(String(s.i + 1), s.x, base - s.h + 78);
    ctx.font = '600 22px Barlow, sans-serif';
    ctx.fillStyle = s.i === 0 ? '#ffe3e4' : '#a3abb7';
    ctx.fillText(`${p.points} pts`, s.x, base - s.h + 112);
    // Name and colour above the block.
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(s.x, base - s.h - 92, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = `600 ${s.i === 0 ? 40 : 32}px "Chakra Petch", sans-serif`;
    ctx.fillText(fit(ctx, p.name, w), s.x, base - s.h - 30);
  }

  // Everyone else.
  ctx.textAlign = 'left';
  let y = base + 70;
  const rest = opts.standings.slice(3, 8);
  if (rest.length) {
    ctx.font = '500 26px Barlow, sans-serif';
    for (const [i, p] of rest.entries()) {
      ctx.fillStyle = '#6f7784';
      ctx.fillText(`${i + 4}`, 72, y);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(122, y - 9, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#e9ecf0';
      ctx.fillText(fit(ctx, p.name, 500), 146, y);
      ctx.fillStyle = '#a3abb7';
      ctx.textAlign = 'right';
      ctx.fillText(`${p.points} pts`, W - 72, y);
      ctx.textAlign = 'left';
      y += 40;
    }
    y += 20;
  }

  // Awards.
  if (opts.awards.length) {
    ctx.fillStyle = '#8A94A3';
    ctx.font = '600 24px "Chakra Petch", sans-serif';
    ctx.fillText('AWARDS', 72, y);
    y += 44;
    for (const a of opts.awards.slice(0, 5)) {
      ctx.fillStyle = RED;
      ctx.font = '600 28px "Chakra Petch", sans-serif';
      ctx.fillText(a.title, 72, y);
      const tw = ctx.measureText(a.title).width;
      ctx.fillStyle = '#ffffff';
      ctx.font = '600 28px Barlow, sans-serif';
      ctx.fillText(fit(ctx, a.name, 330), 72 + tw + 18, y);
      ctx.fillStyle = '#a3abb7';
      ctx.font = '400 22px Barlow, sans-serif';
      ctx.fillText(fit(ctx, a.detail, W - 144), 72, y + 30);
      y += 76;
    }
  }

  // Games played and the footer.
  ctx.fillStyle = '#6f7784';
  ctx.font = '400 22px Barlow, sans-serif';
  ctx.fillText(fit(ctx, `Played: ${opts.games.join(' · ')}`, W - 144), 72, H - 82);
  ctx.textAlign = 'right';
  ctx.fillText('PI-GAMING by Pi Square Technologies', W - 72, H - 44);
  ctx.textAlign = 'left';

  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
}

export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
