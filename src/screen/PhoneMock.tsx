// A handset bezel around a real <Pad>. Used on the landing page, so the phone
// in the marketing shot is the same component the phone in your hand runs --
// change a game's layout and these update with it.

import { PLAYER_COLORS } from '@shared/protocol';
import type { StatePatch } from '@shared/protocol';
import type { GameDefinition } from '@games/types';
import { Pad } from '@ui/pad/Pad';

interface PhoneMockProps {
  game: GameDefinition;
  /** Seat number, only used to pick an accent color. */
  seat?: number;
  /** Scales the whole pad; 1 is handset size. */
  scale?: number;
  state?: StatePatch;
  className?: string;
  /** Overrides the seat colour -- the landing page shows the brand red. */
  accent?: string;
}

export function PhoneMock({ game, seat = 1, scale = 0.7, state, className, accent }: PhoneMockProps) {
  const color = accent ?? PLAYER_COLORS[(seat - 1) % PLAYER_COLORS.length]!;
  const filled = { ...placeholderFor(game), ...state };

  return (
    <div className={className ? `phone ${className}` : 'phone'} aria-hidden="true">
      <div className="phone-screen" style={{ '--pad-scale': scale } as React.CSSProperties}>
        <div className="phone-head">
          <span className="c-seat">
            <span className="dot is-live" />
            <span className="c-seat-id" style={{ color }}>P{seat}</span>
            <span className="c-seat-state">CONNECTED</span>
          </span>
          <h4>{game.title}</h4>
        </div>
        <Pad layout={game.layout} state={filled} accent={color} preview />
      </div>
    </div>
  );
}

/** Stand-in readouts so the mock never shows a row of em-dashes. */
function placeholderFor(game: GameDefinition): StatePatch {
  const patch: StatePatch = {};
  const samples: Record<string, string> = {
    position: '2/4', bestLap: '0:41.8', lap: 'Lap 2 of 3',
    taps: '128', timer: '8.4s', status: 'ALIVE',
    score: '2,140', gain: '+680', clock: '1:12', team: 'CYAN',
  };
  for (const stat of game.layout.stats ?? []) patch[stat.id] = samples[stat.id] ?? '--';
  if (game.layout.promptKey) patch[game.layout.promptKey] = samples[game.layout.promptKey] ?? '';
  return patch;
}
