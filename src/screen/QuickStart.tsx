// The compact room card, shown instead of the full QR page when the game was
// picked from a phone. The phone is already in, so the card is about starting:
// the game, who's here, a small code for anyone else, and Start.

import { useEffect } from 'react';
import { SOLO_BOT } from '@games/registry';
import type { GameDefinition } from '@games/types';
import type { RoomBrand, RosterPlayer } from '@shared/protocol';

interface QuickStartProps {
  game: GameDefinition;
  code: string | null;
  joinUrl: string | null;
  players: RosterPlayer[];
  hostId: string | null;
  brand: RoomBrand | null;
  onStart: () => void;
  onBack: () => void;
}

export function QuickStart({ game, code, joinUrl, players, hostId, brand, onStart, onBack }: QuickStartProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onBack(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onBack]);

  const host = players.find((p) => p.playerId === hostId);
  const ready = players.length >= game.minPlayers;
  const solo = players.length === 1 && SOLO_BOT.has(game.id);
  const site = joinUrl ? safeHost(joinUrl) : null;

  return (
    <div className="qs-overlay" role="dialog" aria-modal="true" aria-label={`${game.title}, ready to start`}>
      <div className="qs-card">
        <img className="qs-thumb" src={game.thumbnail} alt="" />

        <div className="qs-main">
          {brand?.name && <span className="qs-brand">{brand.name}</span>}
          <h2>{game.title}</h2>
          <ul className="qs-players">
            {players.map((p) => (
              <li key={p.playerId} className={p.connected ? undefined : 'is-away'}>
                <i style={{ background: p.color }} />{p.name}
                {p.playerId === hostId && <small>host</small>}
              </li>
            ))}
          </ul>
          <p className="qs-note">
            {solo
              ? 'Just you? You’ll play against PI-BOT. Anyone can still join before you start.'
              : ready
                ? `Start here, or ${host ? `${host.name} can start` : 'start'} from the phone.`
                : `Needs ${game.minPlayers - players.length} more player${game.minPlayers - players.length === 1 ? '' : 's'} to start.`}
          </p>
          <div className="qs-actions">
            <button className="qs-start" onClick={onStart} disabled={!ready} data-nav-default>
              {solo ? 'Start vs PI-BOT' : 'Start game'}
            </button>
            <button className="qs-back" onClick={onBack}>Back</button>
          </div>
        </div>

        <div className="qs-join">
          {joinUrl
            ? <img src={`/qr?data=${encodeURIComponent(joinUrl)}`} alt={`QR code to join room ${code}`} />
            : <span className="qs-qr-empty" />}
          <span className="qs-join-title">Others can join</span>
          <span className="qs-code">{code ?? '······'}</span>
          {site && <span className="qs-site">{site}/join</span>}
        </div>
      </div>
    </div>
  );
}

function safeHost(url: string): string | null {
  try { return new URL(url).host; } catch { return null; }
}
