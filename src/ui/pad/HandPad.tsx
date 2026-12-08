// Your hand in Last Card. The card on the table and the colour in play sit at
// the top; your cards fill the rest, with the ones you can play lit up on your
// turn. Tap a card to pick it up, then tap it again (or Play) to put it down.
// A wild asks for a colour first.
//
// Sends `${id}I` (the card's place in the hand), `${id}C` (a wild's colour,
// 0-3 in CARD_COLORS order) and then presses `${id}Go`. `mode` is
// `play:<token>` or `drawn:<token>` when it's your turn; a new token re-arms.

import { useEffect, useRef, useState } from 'react';
import { CARD_COLORS, COLOR_HEX, COLOR_NAME, cardMark, cardName, colorOf, isWild, valueOf, type CardColor } from '@shared/cards';
import { buzz } from './haptics';

interface HandPadProps {
  id: string;
  mode: string;
  hand: string;
  playable: string;
  top: string;
  color: string;
  haptics: boolean;
  onAxis?: (id: string, value: number) => void;
  onButton?: (id: string, down: boolean) => void;
  preview?: boolean;
}

const SAMPLE = { hand: 'r7,rS,y2,gD,b9,bR,wW,wF', playable: '11000111', top: 'r4', color: 'r' };

export function HandPad(props: HandPadProps) {
  const { id, haptics, preview } = props;
  const mode = preview ? 'play:0' : props.mode;
  const hand = (preview ? SAMPLE.hand : props.hand).split(',').filter(Boolean);
  const playable = preview ? SAMPLE.playable : props.playable;
  const top = preview ? SAMPLE.top : props.top;
  const color = (preview ? SAMPLE.color : props.color) as CardColor | '';

  const [kind, token = ''] = mode.split(':');
  const myTurn = kind === 'play' || kind === 'drawn';
  const [picked, setPicked] = useState<number | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [sent, setSent] = useState(false);

  // A new turn, or a changed hand, starts clean.
  const handKey = hand.join(',');
  useEffect(() => { setPicked(null); setChoosing(false); setSent(false); }, [token, handKey]);

  const emitAxis = useRef(props.onAxis);
  const emitButton = useRef(props.onButton);
  emitAxis.current = props.onAxis;
  emitButton.current = props.onButton;

  const canPlay = (i: number) => myTurn && !sent && playable[i] === '1';

  const send = (i: number, colorIndex: number) => {
    if (preview) return;
    emitAxis.current?.(`${id}I`, i);
    emitAxis.current?.(`${id}C`, colorIndex);
    emitButton.current?.(`${id}Go`, true);
    setTimeout(() => emitButton.current?.(`${id}Go`, false), 120);
    if (haptics) buzz([16, 30, 24]);
    setSent(true);
    setChoosing(false);
  };

  const play = (i: number) => {
    const code = hand[i];
    if (!code || !canPlay(i)) return;
    if (isWild(code)) { setPicked(i); setChoosing(true); return; }
    send(i, 0);
  };

  const tap = (i: number) => {
    if (!canPlay(i)) { if (myTurn && haptics) buzz(8); return; }
    if (picked === i) play(i);
    else { setPicked(i); if (haptics) buzz(10); }
  };

  const pickedCode = picked !== null ? hand[picked] : undefined;

  return (
    <div className={`hand-pad${myTurn ? ' is-turn' : ''}`}>
      <div className="hand-table">
        <span className="hand-table-label">On the table</span>
        {top ? <Card code={top} small /> : <span className="hand-card is-small is-empty" />}
        {color && (
          <span className="hand-color">
            <i style={{ background: COLOR_HEX[color] }} />
            {COLOR_NAME[color]}
          </span>
        )}
      </div>

      <div className="hand-cards" role="list" aria-label="Your hand">
        {hand.map((code, i) => (
          <button
            key={`${code}-${i}`}
            type="button"
            role="listitem"
            className={[
              'hand-slot',
              myTurn && !canPlay(i) ? 'is-dim' : '',
              canPlay(i) ? 'is-playable' : '',
              picked === i ? 'is-picked' : '',
            ].filter(Boolean).join(' ')}
            onClick={() => tap(i)}
            aria-label={`${cardName(code)}${canPlay(i) ? ', can be played' : ''}`}
            disabled={preview}
          >
            <Card code={code} />
          </button>
        ))}
        {!hand.length && <p className="hand-empty">No cards</p>}
      </div>

      {myTurn && pickedCode && !choosing && !sent && (
        <button type="button" className="hand-play" onClick={() => play(picked!)}>
          Play {cardName(pickedCode)}
        </button>
      )}

      {choosing && (
        <div className="hand-choose" role="dialog" aria-label="Choose a colour">
          <p>Choose a colour</p>
          <div className="hand-choose-grid">
            {CARD_COLORS.map((c, ci) => (
              <button key={c} type="button" style={{ background: COLOR_HEX[c] }} onClick={() => send(picked!, ci)}>
                {COLOR_NAME[c]}
              </button>
            ))}
          </div>
          <button type="button" className="hand-choose-cancel" onClick={() => setChoosing(false)}>Cancel</button>
        </div>
      )}
    </div>
  );
}

/** One card face, drawn in HTML and a little SVG. */
export function Card({ code, small }: { code: string; small?: boolean }) {
  const c = colorOf(code);
  const v = valueOf(code);
  return (
    <span className={`hand-card${small ? ' is-small' : ''}${c === 'w' ? ' is-wild' : ''}`} style={{ '--card': COLOR_HEX[c] } as React.CSSProperties}>
      <span className="hand-corner">{corner(v)}</span>
      <span className="hand-mark">
        {v === 'S' ? <SkipIcon /> : v === 'R' ? <ReverseIcon /> : v === 'W' ? <Wheel /> : v === 'F' ? <><Wheel /><b className="hand-four">+4</b></> : <b>{cardMark(code)}</b>}
      </span>
      <span className="hand-corner is-end">{corner(v)}</span>
    </span>
  );
}

const corner = (v: string) => (v === 'S' ? '⊘' : v === 'R' ? '⇄' : v === 'W' ? '★' : v === 'F' ? '+4' : v === 'D' ? '+2' : v);

function SkipIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="3" />
      <path d="M6.5 17.5 17.5 6.5" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

function ReverseIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 9h13l-3.5-3.5M20 15H7l3.5 3.5" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Wheel() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 12V3a9 9 0 0 1 9 9z" fill={COLOR_HEX.r} />
      <path d="M12 12h9a9 9 0 0 1-9 9z" fill={COLOR_HEX.y} />
      <path d="M12 12v9a9 9 0 0 1-9-9z" fill={COLOR_HEX.g} />
      <path d="M12 12H3a9 9 0 0 1 9-9z" fill={COLOR_HEX.b} />
    </svg>
  );
}
