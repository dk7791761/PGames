// The phone's lobby pieces: what the host can do (pick a game, start, teams,
// lock, remove someone, pass host), the player list, tonight's party scores
// and the player's own stats.

import { useEffect, useRef, useState } from 'react';
import { GAMES, SOLO_BOT } from '@games/registry';
import { buzz } from '@ui/pad/haptics';
import { clearStats, loadStats, type Stats } from './profile';
import type { GameDefinition } from '@games/types';
import {
  MAX_SET_GAMES, TEAM_COLORS, TEAM_NAMES,
  type HostAction, type NavKey, type PartyRow, type PlayerInfo, type RoomState, type RosterPlayer, type SetState,
} from '@shared/protocol';

type SendHost = (a: HostAction) => void;

const players = (g: GameDefinition) =>
  g.minPlayers === g.maxPlayers ? `${g.minPlayers} player${g.minPlayers === 1 ? '' : 's'}` : `${g.minPlayers}–${g.maxPlayers}`;

/** The host's controls while the room waits between games. */
export function HostPanel({ room, game, sendHost }: { room: RoomState; game: GameDefinition | undefined; sendHost: SendHost }) {
  const count = room.players.length;
  const enough = !!game && count >= game.minPlayers;
  const [mode, setMode] = useState<'one' | 'set'>('one');
  const [queue, setQueue] = useState<string[]>([]);

  if (mode === 'set') {
    const add = (id: string) => setQueue((q) => (q.length < MAX_SET_GAMES ? [...q, id] : q));
    const title = (id: string) => GAMES.find((g) => g.id === id)?.title ?? id;
    return (
      <section className="c-host">
        <div className="c-host-head"><h2>Line up a set</h2><span>You're the host</span></div>
        <ModeSwitch mode={mode} onMode={setMode} />
        <p className="c-hint">Tap games in the order you want them (the same game can go in more than once). They play back to back, then everyone sees the podium and awards.</p>
        {queue.length > 0 && (
          <ol className="c-queue" aria-label="The set so far">
            {queue.map((id, i) => (
              <li key={`${id}-${i}`}>
                <span>{i + 1}. {title(id)}</span>
                <button aria-label={`Remove ${title(id)}`} onClick={() => setQueue((q) => q.filter((_, j) => j !== i))}>×</button>
              </li>
            ))}
            <li><button className="c-link" onClick={() => setQueue([])}>Clear</button></li>
          </ol>
        )}
        <GameGrid selected="" order={queue} onPick={add} sendHost={sendHost} />
        <button className="btn btn-primary btn-lg c-start" disabled={queue.length < 2} onClick={() => { sendHost({ action: 'set', gameIds: queue }); setQueue([]); setMode('one'); }}>
          {queue.length < 2 ? 'Pick at least two games' : `Start the set · ${queue.length} games`}
        </button>
      </section>
    );
  }

  return (
    <section className="c-host">
      <div className="c-host-head">
        <h2>Pick a game</h2>
        <span>You're the host</span>
      </div>
      <ModeSwitch mode={mode} onMode={setMode} />
      <GameGrid selected={room.gameId} sendHost={sendHost} />

      <button
        className="btn btn-primary btn-lg c-start"
        disabled={!enough}
        onClick={() => sendHost({ action: 'start' })}
      >
        {!game
          ? 'Pick a game first'
          : !enough
            ? `${game.title} needs ${game.minPlayers - count} more`
            : count === 1 && SOLO_BOT.has(game.id)
              ? 'Start vs PI-BOT'
              : `Start ${game.title}`}
      </button>
      {game && count === 1 && SOLO_BOT.has(game.id) && (
        <p className="c-hint">Just you for now, so PI-BOT takes the other side. Friends can still join with code <b>{room.code}</b>.</p>
      )}
      {!(game && count === 1 && SOLO_BOT.has(game.id)) && (
        <p className="c-hint">Others can join with code <b>{room.code}</b>.</p>
      )}

      <div className="c-switches">
        <Switch label="Play in teams" on={room.teams} onChange={(on) => sendHost({ action: 'teams', on })} />
        <Switch label="Lock the room" hint="New phones can't join" on={room.locked} onChange={(on) => sendHost({ action: 'lock', on })} />
      </div>
      <button className="c-link" onClick={() => sendHost({ action: 'home' })}>Browse on the TV instead</button>
    </section>
  );
}

function ModeSwitch({ mode, onMode }: { mode: 'one' | 'set'; onMode: (m: 'one' | 'set') => void }) {
  return (
    <div className="c-mode" role="tablist" aria-label="How many games">
      <button role="tab" aria-selected={mode === 'one'} className={mode === 'one' ? 'is-on' : undefined} onClick={() => onMode('one')}>One game</button>
      <button role="tab" aria-selected={mode === 'set'} className={mode === 'set' ? 'is-on' : undefined} onClick={() => onMode('set')}>A set of games</button>
    </div>
  );
}

/** Every game, as a two-column list. Tapping one picks it for the room, or --
 *  when lining up a set -- adds it to the order shown by the numbers. */
export function GameGrid({ selected, sendHost, order, onPick }: { selected: string; sendHost: SendHost; order?: string[]; onPick?: (id: string) => void }) {
  return (
    <ul className="c-games" role="listbox" aria-label="Games">
      {GAMES.map((g) => {
        const places = order ? order.flatMap((id, i) => (id === g.id ? [i + 1] : [])) : [];
        const on = g.id === selected || places.length > 0;
        return (
        <li key={g.id}>
          <button
            role="option"
            aria-selected={on}
            className={on ? 'is-on' : undefined}
            onClick={() => (onPick ? onPick(g.id) : sendHost({ action: 'pick', gameId: g.id }))}
          >
            {places.length > 0 && <span className="c-order">{places.join(', ')}</span>}
            <img src={g.thumbnail} alt="" />
            <span className="c-game-title">{g.title}</span>
            <span className="c-game-meta">{players(g)}</span>
          </button>
        </li>
        );
      })}
    </ul>
  );
}

/** The end of a set on the phone: your place, your awards, the standings. */
export function SetFinale({ set, me, isHost, sendHost }: { set: SetState; me: PlayerInfo; isHost: boolean; sendHost: SendHost }) {
  const table = set.standings ?? [];
  const place = table.findIndex((r) => r.playerId === me.playerId);
  const mine = (set.awards ?? []).filter((a) => a.playerId === me.playerId);
  const ord = (n: number) => (n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`);
  return (
    <div className="c-roundover" role="dialog" aria-label="Set results">
      <div className="c-roundover-card">
        <span className="c-roundover-kicker">Set complete · {set.games.length} games</span>
        <h2>{place >= 0 ? `You came ${ord(place + 1)}` : 'The set is over'}</h2>
        {place >= 0 && <p className="c-finale-points">{table[place]!.points} points · {table[place]!.wins} win{table[place]!.wins === 1 ? '' : 's'}</p>}
        {mine.length > 0 && (
          <ul className="c-awards">
            {mine.map((a) => <li key={a.title}><b>{a.title}</b><span>{a.detail}</span></li>)}
          </ul>
        )}
        <Tonight rows={table} teams={table.some((r) => r.team !== null)} me={me} title="Set standings" />
        {isHost
          ? <button className="btn btn-primary btn-lg" onClick={() => sendHost({ action: 'lobby' })}>Back to the room</button>
          : <p className="c-roundover-wait">The podium is on the TV.</p>}
      </div>
    </div>
  );
}

/** "Up next: Ludo · in 9s" on the phone between a set's games. */
export function UpNextLine({ set }: { set: SetState }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(t);
  }, []);
  const next = GAMES.find((g) => g.id === set.games[set.index + 1]);
  if (!next || !set.nextAt) return null;
  const secs = Math.max(0, Math.ceil((set.nextAt - now) / 1000));
  return <p className="c-upnext">Up next: <b>{next.title}</b> <span>{secs > 0 ? `in ${secs}s` : 'starting…'}</span></p>;
}

/** The phone as the TV's remote: arrows move the highlight, OK chooses, Back
 *  closes. Holding an arrow keeps moving, like a TV remote. */
export function RemotePad({ sendHost }: { sendHost: SendHost }) {
  const repeat = useRef<{ delay?: number; tick?: number }>({});
  const stop = () => { clearTimeout(repeat.current.delay); clearInterval(repeat.current.tick); };
  useEffect(() => stop, []);

  const press = (key: NavKey, hold: boolean) => {
    stop();
    sendHost({ action: 'nav', key });
    buzz(8);
    if (!hold) return;
    repeat.current.delay = window.setTimeout(() => {
      repeat.current.tick = window.setInterval(() => sendHost({ action: 'nav', key }), 160);
    }, 420);
  };
  const props = (key: NavKey, hold = true) => ({
    onPointerDown: (e: React.PointerEvent) => { e.preventDefault(); press(key, hold); },
    onPointerUp: stop,
    onPointerLeave: stop,
    onPointerCancel: stop,
  });

  return (
    <section className="c-remote" aria-label="TV remote">
      <div className="c-dpad">
        <button className="c-dpad-up" aria-label="Up" {...props('up')}><Chevron rotate={0} /></button>
        <button className="c-dpad-left" aria-label="Left" {...props('left')}><Chevron rotate={-90} /></button>
        <button className="c-dpad-ok" {...props('ok', false)}>OK</button>
        <button className="c-dpad-right" aria-label="Right" {...props('right')}><Chevron rotate={90} /></button>
        <button className="c-dpad-down" aria-label="Down" {...props('down')}><Chevron rotate={180} /></button>
      </div>
      <button className="c-remote-btn" {...props('back', false)}>← Back</button>
    </section>
  );
}

function Chevron({ rotate }: { rotate: number }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" style={{ transform: `rotate(${rotate}deg)` }} aria-hidden="true">
      <path d="M5 15l7-7 7 7" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Switch({ label, hint, on, onChange }: { label: string; hint?: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button className={on ? 'c-switch is-on' : 'c-switch'} role="switch" aria-checked={on} onClick={() => onChange(!on)}>
      <span className="c-switch-text">
        <span>{label}</span>
        {hint && <small>{hint}</small>}
      </span>
      <span className="c-switch-track"><i /></span>
    </button>
  );
}

/** Everyone in the room. The host gets remove / team / make-host on each row. */
export function PlayerList({ room, me, isHost, sendHost }: { room: RoomState; me: PlayerInfo; isHost: boolean; sendHost: SendHost }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <section className="c-people">
      <h3>In the room <span>{room.players.length}</span></h3>
      <ul>
        {room.players.map((p) => (
          <li key={p.playerId} className={p.connected ? undefined : 'is-away'}>
            <div className="c-person">
              <i style={{ background: p.color }} />
              <span className="c-person-name">
                {p.name}
                {p.playerId === me.playerId && <small> (you)</small>}
              </span>
              {p.playerId === room.hostId && <span className="c-tag">Host</span>}
              {!p.connected && <span className="c-tag is-dim">Reconnecting</span>}
              {room.teams && p.team !== null && <TeamTag team={p.team} />}
              {isHost && p.playerId !== me.playerId && (
                <button className="c-more" aria-expanded={open === p.playerId} onClick={() => setOpen(open === p.playerId ? null : p.playerId)}>
                  {open === p.playerId ? 'Close' : 'Options'}
                </button>
              )}
            </div>
            {isHost && open === p.playerId && (
              <PersonActions p={p} teams={room.teams} sendHost={(a) => { sendHost(a); setOpen(null); }} />
            )}
          </li>
        ))}
      </ul>
      {isHost && room.teams && (
        <p className="c-people-note">Tap Options on a player to move them to the other team.</p>
      )}
    </section>
  );
}

function PersonActions({ p, teams, sendHost }: { p: RosterPlayer; teams: boolean; sendHost: SendHost }) {
  return (
    <div className="c-person-actions">
      {teams && p.team !== null && (
        <button onClick={() => sendHost({ action: 'team', playerId: p.playerId, team: p.team === 0 ? 1 : 0 })}>
          Move to Team {TEAM_NAMES[p.team === 0 ? 1 : 0]}
        </button>
      )}
      <button onClick={() => sendHost({ action: 'transfer', playerId: p.playerId })}>Make host</button>
      <button className="is-danger" onClick={() => sendHost({ action: 'kick', playerId: p.playerId })}>Remove from room</button>
    </div>
  );
}

export function TeamTag({ team }: { team: 0 | 1 }) {
  return (
    <span className="c-team">
      <i style={{ background: TEAM_COLORS[team] }} />{TEAM_NAMES[team]}
    </span>
  );
}

/** Points carried across the games played in this room tonight. */
export function Tonight({ rows, teams, me, title = 'Tonight' }: { rows: PartyRow[]; teams: boolean; me: PlayerInfo | null; title?: string }) {
  if (!rows.some((r) => r.points > 0)) return null;
  const totals = ([0, 1] as const).map((t) => rows.filter((r) => r.team === t).reduce((n, r) => n + r.points, 0));
  return (
    <section className="c-tonight">
      <h3>{title}</h3>
      {teams && (
        <div className="c-tonight-teams">
          {([0, 1] as const).map((t) => (
            <span key={t}><i style={{ background: TEAM_COLORS[t] }} />Team {TEAM_NAMES[t]} <b>{totals[t]}</b></span>
          ))}
        </div>
      )}
      <ol>
        {rows.map((r, i) => (
          <li key={r.playerId} className={r.playerId === me?.playerId ? 'is-me' : undefined}>
            <span className="c-rank">{i + 1}</span>
            <i style={{ background: r.color }} />
            <span className="c-person-name">{r.name}</span>
            <span className="c-points">{r.points} pt{r.points === 1 ? '' : 's'}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** The player's own record, kept on this phone. */
export function MyStats() {
  const [open, setOpen] = useState(false);
  const [stats, setStats] = useState<Stats>(() => loadStats());

  if (!open) return <button className="c-link" onClick={() => { setStats(loadStats()); setOpen(true); }}>Your stats</button>;
  return (
    <section className="c-stats">
      <h3>Your stats</h3>
      {stats.played === 0 ? <p>Nothing yet. Finish a game and it will show up here.</p> : (
        <>
          <dl>
            <div><dt>Games</dt><dd>{stats.played}</dd></div>
            <div><dt>Wins</dt><dd>{stats.wins}</dd></div>
            <div><dt>Points</dt><dd>{stats.points}</dd></div>
          </dl>
          <ul>
            {Object.entries(stats.games).sort((a, b) => b[1].played - a[1].played).map(([id, g]) => (
              <li key={id}>
                <span>{GAMES.find((x) => x.id === id)?.title ?? id}</span>
                <span>{g.wins} of {g.played} won</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="c-stats-note">Kept on this phone only.</p>
      {stats.played > 0 && (
        <button className="c-link is-danger" onClick={() => { clearStats(); setStats(loadStats()); }}>
          Clear my stats
        </button>
      )}
    </section>
  );
}
