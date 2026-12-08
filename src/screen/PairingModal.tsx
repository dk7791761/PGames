// The pairing card: QR, the room code in six boxes, and the seats filling up.
// Shown over a dimmed landing page, exactly as in the comp.

import { useEffect } from 'react';
import { MAX_PLAYERS, type RoomBrand, type RosterPlayer } from '@shared/protocol';
import type { GameDefinition } from '@games/types';

interface PairingModalProps {
  game: GameDefinition;
  code: string | null;
  joinUrl: string | null;
  players: RosterPlayer[];
  hostId?: string | null;
  brand?: RoomBrand | null;
  /** The event logo saved on this screen, as an image URL. */
  logo?: string | null;
  onStart: () => void;
  onClose: () => void;
}

/** Enough empty seats to show there is room, without drawing eight every time. */
const SEAT_HINTS = 3;

export function PairingModal({ game, code, joinUrl, players, hostId = null, brand = null, logo = null, onStart, onClose }: PairingModalProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'Enter' && players.length >= game.minPlayers) onStart();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, onStart, players.length, game]);

  const ready = players.length >= game.minPlayers;
  const ghosts = Math.max(0, Math.min(SEAT_HINTS, MAX_PLAYERS - players.length));
  const site = joinUrl ? safeHost(joinUrl) : null;

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label={`Pairing for ${game.title}`}>
      <div className="pair card">
        <button className="pair-close" onClick={onClose} aria-label="Close pairing">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </button>

        <div className="pair-top">
          <button className="pair-back" onClick={onClose}>
            <span aria-hidden="true">←</span> Back
          </button>
          <span className="pair-logos">
            {logo && <img className="pair-event-logo" src={logo} alt="" />}
            <img className="pair-logo" src="/brand/pi-square-knockout.png" alt="Pi Square Technologies" />
          </span>
        </div>

        <span className="eyebrow">{brand?.name || 'Room ready'}</span>
        <h2>{game.title}</h2>
        <p>
          Point your camera at the code. Your phone becomes the controller.
        </p>

        <div className="pair-body">
          <div className="pair-qr">
            {joinUrl
              ? <img src={`/qr?data=${encodeURIComponent(joinUrl)}`} alt={`QR code to join room ${code}`} />
              : <div className="pair-qr-skeleton" />}
            <span className="pair-scanline" />
          </div>

          <div className="pair-info">
            <span className="pair-hint">
              {site ? <>Or go to <b>{site}/join</b> and enter the code</> : 'Opening the room...'}
            </span>

            <div className="code-boxes">
              {(code ?? '······').split('').map((char, i) => (
                <span className="code-box mono" key={i}>{char}</span>
              ))}
            </div>

            <div className="pair-joined">
              <span className={players.length ? 'dot is-live' : 'dot'} />
              {players.length} of {MAX_PLAYERS} players joined
            </div>

            <div className="seats">
              {players.map((p) => (
                <span
                  className={p.connected ? 'seat' : 'seat is-away'}
                  key={p.playerId}
                  style={{ background: p.color }}
                  title={p.connected ? p.name : `${p.name} (reconnecting)`}
                >
                  P{p.slot}
                </span>
              ))}
              {Array.from({ length: ghosts }, (_, i) => (
                <span className="seat is-empty" key={`ghost-${i}`}>+</span>
              ))}
            </div>

            {players.length > 0 && (
              <ul className="seat-names">
                {players.map((p) => (
                  <li key={p.playerId} className={p.connected ? undefined : 'is-away'}>
                    <i style={{ background: p.color }} />{p.name}
                    {p.playerId === hostId && <span className="seat-host">host</span>}
                    {!p.connected && <span className="seat-host">reconnecting</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="pair-actions">
          <button className="btn btn-primary btn-lg" onClick={onStart} disabled={!ready} data-nav-default>
            {ready ? game.startLabel : `Waiting for ${game.minPlayers - players.length} more`}
          </button>
          <button className="btn btn-ghost btn-lg" onClick={onClose}>Back to games</button>
        </div>
      </div>
    </div>
  );
}

function safeHost(url: string): string | null {
  try { return new URL(url).host; } catch { return null; }
}
