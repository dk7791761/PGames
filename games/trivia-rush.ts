// Trivia Rush -- four buttons, twelve questions, no time to think twice.
//
// Plays its own general-knowledge questions, or a company's own quiz from the
// quiz page (quiz.html), which the screen passes in as `options.quiz`. A custom
// quiz plays every question in the order it was written.
//
// The screen is the quiz board; each phone shows the same four answer buttons
// the board does. Points scale with how fast you lock an answer in, so the
// scoreboard keeps moving right up to the last question.

import {
  clamp, createLoop, createSurface, drawBackdrop, glow, grid, roundRect, text, withAlpha,
} from './engine.js';
import type {
  GameContext, GameDefinition, GameInstance, GameOptions, GamePlayer, GameResult,
} from './types.js';

const QUESTION_SECONDS = 12;
const REVEAL_SECONDS = 3;
const ROUNDS = 12;
const MAX_POINTS = 1000;
const FLOOR_POINTS = 250;   // awarded even for a last-second correct answer

interface Question {
  q: string;
  answers: [string, string, string, string];
  correct: 0 | 1 | 2 | 3;
}

/** Deliberately general-knowledge and short enough to read from a sofa. */
const BANK: Question[] = [
  { q: 'Which planet has the shortest day?', answers: ['Mercury', 'Jupiter', 'Mars', 'Venus'], correct: 1 },
  { q: 'What is the capital of Australia?', answers: ['Sydney', 'Canberra', 'Melbourne', 'Perth'], correct: 1 },
  { q: 'How many strings does a standard violin have?', answers: ['4', '5', '6', '7'], correct: 0 },
  { q: 'Which element has the chemical symbol "Au"?', answers: ['Silver', 'Argon', 'Gold', 'Aluminium'], correct: 2 },
  { q: 'In what decade was the first email sent?', answers: ['1950s', '1960s', '1970s', '1980s'], correct: 2 },
  { q: 'Which ocean is the deepest?', answers: ['Atlantic', 'Indian', 'Southern', 'Pacific'], correct: 3 },
  { q: 'What does "HTTP" stand for the transfer of?', answers: ['Hypertext', 'Hyperlink', 'Hypermedia', 'Hyperdata'], correct: 0 },
  { q: 'How many time zones does Russia span?', answers: ['7', '9', '11', '13'], correct: 2 },
  { q: 'Which country invented paper?', answers: ['Egypt', 'China', 'India', 'Greece'], correct: 1 },
  { q: 'What is the largest organ in the human body?', answers: ['Liver', 'Brain', 'Skin', 'Lungs'], correct: 2 },
  { q: 'A group of crows is called a...', answers: ['Pack', 'Murder', 'Flock', 'Shoal'], correct: 1 },
  { q: 'Which language has the most native speakers?', answers: ['English', 'Spanish', 'Hindi', 'Mandarin'], correct: 3 },
  { q: 'How many bones are in an adult human body?', answers: ['186', '206', '226', '246'], correct: 1 },
  { q: 'Which planet is closest to the Sun?', answers: ['Venus', 'Mercury', 'Earth', 'Mars'], correct: 1 },
  { q: 'What year did the Berlin Wall fall?', answers: ['1987', '1989', '1991', '1993'], correct: 1 },
  { q: 'Which gas do plants absorb from the air?', answers: ['Oxygen', 'Nitrogen', 'Carbon dioxide', 'Hydrogen'], correct: 2 },
];

const KEYS = ['a', 'b', 'c', 'd'] as const;
const TONES = ['#38bdf8', '#f97316', '#a855f7', '#22c55e'];

interface Contestant {
  player: GamePlayer;
  score: number;
  streak: number;
  correct: number;
  /** Index locked in for the current question, or null. */
  answer: number | null;
  answeredAt: number;
  lastGain: number;
}

type Phase = 'question' | 'reveal';

function shuffle<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

function create(
  canvas: HTMLCanvasElement,
  api: GameContext,
  roster: GamePlayer[],
  options?: GameOptions,
): GameInstance {
  const surface = createSurface(canvas);
  const { ctx } = surface;
  const players = new Map<string, Contestant>();
  const custom = options?.quiz?.questions.length ? options.quiz : null;
  const deck: Question[] = custom ? custom.questions.map((q) => ({ ...q })) : shuffle(BANK).slice(0, ROUNDS);
  const heading = custom ? `${custom.title.toUpperCase()}  ·  ` : '';

  let round = 0;
  let phase: Phase = 'question';
  let phaseClock = 0;
  let over = false;

  function addPlayer(player: GamePlayer): void {
    if (players.has(player.playerId)) return;
    players.set(player.playerId, {
      player, score: 0, streak: 0, correct: 0, answer: null, answeredAt: 0, lastGain: 0,
    });
  }

  function removePlayer(id: string): void { players.delete(id); }

  roster.forEach(addPlayer);

  // After the last question the round counter runs one past the deck; keep
  // drawing the last question behind the results card.
  const question = (): Question => deck[Math.min(round, deck.length - 1)]!;

  function update(dt: number): void {
    if (over) return;
    phaseClock += dt;

    if (phase === 'question') {
      const everyoneIn = players.size > 0 && [...players.values()].every((p) => p.answer !== null);
      if (everyoneIn || phaseClock >= QUESTION_SECONDS) toReveal();
    } else if (phaseClock >= REVEAL_SECONDS) {
      round++;
      if (round >= deck.length) return finish();
      toQuestion();
    }
    publish();
  }

  function toQuestion(): void {
    phase = 'question';
    phaseClock = 0;
    for (const p of players.values()) { p.answer = null; p.answeredAt = 0; p.lastGain = 0; }
    const q = question();
    // The phone renders its own buttons from the layout; it needs the text.
    api.push(null, {
      phase: 'question',
      question: q.q,
      choiceA: q.answers[0], choiceB: q.answers[1],
      choiceC: q.answers[2], choiceD: q.answers[3],
      round: `Question ${round + 1} of ${deck.length}`,
      locked: '',
    });
    // Carry each player's running score into the new question so the pad is
    // never showing a dash.
    for (const [id, p] of players) {
      api.push(id, { score: String(p.score), gain: p.lastGain ? `+${p.lastGain}` : '--' });
    }
  }

  function toReveal(): void {
    phase = 'reveal';
    phaseClock = 0;
    const q = question();
    for (const [id, p] of players) {
      const right = p.answer === q.correct;
      if (right) {
        // Faster answers are worth more, tapering to a floor.
        const speed = 1 - clamp(p.answeredAt / QUESTION_SECONDS, 0, 1);
        p.lastGain = Math.round(FLOOR_POINTS + (MAX_POINTS - FLOOR_POINTS) * speed);
        p.score += p.lastGain;
        p.streak++;
        p.correct++;
        api.rumble(id, [20, 40, 20]);
      } else {
        p.lastGain = 0;
        p.streak = 0;
        if (p.answer !== null) api.rumble(id, 80);
      }
      api.push(id, {
        phase: 'reveal',
        question: right ? 'Correct!' : `Answer: ${q.answers[q.correct]}`,
        locked: KEYS[q.correct]!,
        score: String(p.score),
        gain: p.lastGain ? `+${p.lastGain}` : '--',
      });
    }
  }

  function onInput(id: string, state: Record<string, unknown>): void {
    if (phase !== 'question' || over) return;
    const p = players.get(id);
    if (!p || p.answer !== null) return;
    const picked = KEYS.findIndex((k) => state[k] === true);
    if (picked < 0) return;
    p.answer = picked;
    p.answeredAt = phaseClock;
    api.rumble(id, 15);
    api.push(id, { locked: KEYS[picked]!, question: 'Locked in. Hold tight...' });
  }

  function leaderboard(): Contestant[] {
    return [...players.values()].sort((a, b) => b.score - a.score);
  }

  function publish(): void {
    const top = leaderboard()[0];
    api.hud([
      { label: 'QUESTION', value: `${Math.min(round + 1, deck.length)} / ${deck.length}` },
      {
        label: 'TIME',
        value: phase === 'question' ? `${Math.max(0, QUESTION_SECONDS - phaseClock).toFixed(0)}s` : 'REVEAL',
        color: '#f3f4f6',
      },
      { label: 'LEADER', value: top ? top.player.name : '--', color: top?.player.color },
      { label: 'SCORE', value: top ? String(top.score) : '0', color: '#22c55e' },
    ]);
  }

  function finish(): void {
    if (over) return;
    over = true;
    const results: GameResult[] = leaderboard().map((p) => ({
      playerId: p.player.playerId,
      name: p.player.name,
      color: p.player.color,
      score: p.score,
      detail: `${p.correct} of ${deck.length} correct`,
    }));
    api.finish(results);
  }

  /* ------------------------------- render -------------------------------- */

  function draw(): void {
    const { w, h } = surface;
    drawBackdrop(ctx, w, h, '#ED1C24');
    grid(ctx, w, h, 56);

    const q = question();
    const pad = Math.min(72, w * 0.07);

    text(ctx, `${heading}QUESTION ${round + 1} OF ${deck.length}`, pad, 62, {
      size: 13, color: '#9aa1ad', align: 'left', mono: true,
    });
    wrapped(q.q, pad, 112, w - pad * 2, Math.min(44, w * 0.038));

    drawTimer(w, pad);
    drawAnswers(w, h, pad, q);
    drawScores(w, h, pad);
  }

  function wrapped(str: string, x: number, y: number, maxW: number, size: number): void {
    ctx.font = `600 ${size}px "Space Grotesk", system-ui, sans-serif`;
    ctx.fillStyle = '#f3f4f6';
    ctx.textAlign = 'left';
    const words = str.split(' ');
    let line = '';
    let cy = y;
    for (const word of words) {
      const test = line ? `${line} ${word}` : word;
      if (ctx.measureText(test).width > maxW && line) {
        ctx.fillText(line, x, cy);
        cy += size * 1.25;
        line = word;
      } else {
        line = test;
      }
    }
    ctx.fillText(line, x, cy);
  }

  function drawTimer(w: number, pad: number): void {
    const left = phase === 'question' ? Math.max(0, QUESTION_SECONDS - phaseClock) : 0;
    const frac = phase === 'question' ? left / QUESTION_SECONDS : 0;
    const barW = w - pad * 2;
    const y = 150;
    ctx.fillStyle = 'rgba(255,255,255,.06)';
    roundRect(ctx, pad, y, barW, 6, 3); ctx.fill();
    const color = frac < 0.25 ? '#f97316' : '#ED1C24';
    glow(ctx, color, 14, () => {
      ctx.fillStyle = color;
      roundRect(ctx, pad, y, Math.max(4, barW * frac), 6, 3);
      ctx.fill();
    });
  }

  function drawAnswers(w: number, h: number, pad: number, q: Question): void {
    const cols = 2;
    const gap = 18;
    const boxW = (w - pad * 2 - gap) / cols;
    const top = 200;
    // Fill the board rather than leaving a gap under the answers; 130px is the
    // scoreboard strip along the bottom.
    const boxH = Math.max(88, Math.min(180, (h - top - 130 - gap) / 2));

    q.answers.forEach((answer, i) => {
      const x = pad + (i % cols) * (boxW + gap);
      const y = top + Math.floor(i / cols) * (boxH + gap);
      const tone = TONES[i]!;
      const revealed = phase === 'reveal';
      const isRight = i === q.correct;
      const dim = revealed && !isRight;

      ctx.save();
      ctx.globalAlpha = dim ? 0.3 : 1;
      if (revealed && isRight) {
        glow(ctx, '#22c55e', 30, () => {
          ctx.fillStyle = withAlpha('#22c55e', 0.18);
          roundRect(ctx, x, y, boxW, boxH, 16); ctx.fill();
        });
        ctx.strokeStyle = '#22c55e';
      } else {
        ctx.fillStyle = 'rgba(16,17,21,.85)';
        roundRect(ctx, x, y, boxW, boxH, 16); ctx.fill();
        ctx.strokeStyle = withAlpha(tone, 0.35);
      }
      ctx.lineWidth = 1.5;
      roundRect(ctx, x, y, boxW, boxH, 16); ctx.stroke();

      // Letter chip.
      ctx.fillStyle = tone;
      roundRect(ctx, x + 18, y + boxH / 2 - 18, 36, 36, 10); ctx.fill();
      text(ctx, KEYS[i]!.toUpperCase(), x + 36, y + boxH / 2 + 7, {
        size: 18, color: '#04121c', weight: 700,
      });

      ctx.font = `600 ${Math.min(24, boxW * 0.09)}px "Space Grotesk", system-ui, sans-serif`;
      ctx.fillStyle = '#f3f4f6';
      ctx.textAlign = 'left';
      ctx.fillText(answer, x + 70, y + boxH / 2 + 8);

      // Who locked this one in.
      const takers = [...players.values()].filter((p) => p.answer === i);
      takers.slice(0, 6).forEach((p, n) => {
        ctx.fillStyle = p.player.color;
        ctx.beginPath();
        ctx.arc(x + boxW - 22 - n * 20, y + 20, 8, 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.restore();
    });
  }

  function drawScores(w: number, h: number, pad: number): void {
    const board = leaderboard().slice(0, 8);
    if (!board.length) return;
    const y = h - 78;
    text(ctx, 'SCOREBOARD', pad, y - 16, { size: 12, color: '#9aa1ad', align: 'left', mono: true });

    const chipW = Math.min(168, (w - pad * 2) / Math.max(board.length, 1) - 10);
    board.forEach((p, i) => {
      const x = pad + i * (chipW + 10);
      ctx.fillStyle = 'rgba(16,17,21,.85)';
      roundRect(ctx, x, y, chipW, 50, 12); ctx.fill();
      ctx.strokeStyle = withAlpha(p.player.color, 0.3);
      ctx.lineWidth = 1;
      roundRect(ctx, x, y, chipW, 50, 12); ctx.stroke();

      ctx.fillStyle = p.player.color;
      ctx.beginPath(); ctx.arc(x + 20, y + 25, 9, 0, Math.PI * 2); ctx.fill();

      text(ctx, p.player.name, x + 38, y + 21, { size: 13, color: '#f3f4f6', align: 'left' });
      text(ctx, String(p.score), x + 38, y + 39, {
        size: 14, color: '#38bdf8', align: 'left', mono: true,
      });
      if (phase === 'reveal' && p.lastGain) {
        text(ctx, `+${p.lastGain}`, x + chipW - 12, y + 32, {
          size: 13, color: '#22c55e', align: 'right', mono: true,
        });
      }
    });
  }

  const loop = createLoop((dt) => { update(dt); draw(); });

  return {
    start: () => { toQuestion(); loop.start(); },
    stop: () => { loop.stop(); surface.dispose(); },
    input: onInput,
    addPlayer,
    removePlayer,
  };
}

export const triviaRush: GameDefinition = {
  id: 'trivia-rush',
  title: 'Trivia Rush',
  genre: 'QUIZ',
  blurb: 'Four answer buttons on every phone and twelve seconds a question. Plays your own quiz too.',
  minPlayers: 1,
  maxPlayers: 8,
  accent: ['#ED1C24', '#7a0c11'],
  thumbnail: '/thumbnails/trivia-rush.svg',
  startLabel: 'Start the quiz',
  layout: {
    stats: [
      { id: 'score', label: 'SCORE' },
      { id: 'gain', label: 'LAST ROUND' },
    ],
    promptKey: 'question',
    main: { kind: 'none' },
    rows: [
      [
        { kind: 'button', id: 'a', label: 'A', tone: 'a', labelKey: 'choiceA' },
        { kind: 'button', id: 'b', label: 'B', tone: 'b', labelKey: 'choiceB' },
      ],
      [
        { kind: 'button', id: 'c', label: 'C', tone: 'c', labelKey: 'choiceC' },
        { kind: 'button', id: 'd', label: 'D', tone: 'd', labelKey: 'choiceD' },
      ],
    ],
    haptics: true,
  },
  create,
};
