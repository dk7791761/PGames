// The phone app: join (or quietly take your seat back), wait in the lobby --
// where the host picks the games -- then drive whatever gamepad the chosen game
// asked for.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getGame } from '@games/registry';
import {
  PLAYER_COLORS,
  type HostAction, type InputState, type PartyRow, type PlayerInfo, type RoomState, type SetState, type StatePatch,
} from '@shared/protocol';
import { connect, type Connection, type ConnectionStatus } from '../lib/net';
import { Pad } from '@ui/pad/Pad';
import { buzz } from '@ui/pad/haptics';
import { GameGrid, HostPanel, MyStats, PlayerList, RemotePad, SetFinale, TeamTag, Tonight, UpNextLine } from './Lobby';
import { clearSeat, loadProfile, loadSeat, recordRound, saveProfile, saveSeat, type Profile } from './profile';
import './controller.css';

type Phase = 'join' | 'rejoining' | 'lobby' | 'playing';

/** Axes are continuous, so they are sampled rather than sent on every change. */
const AXIS_INTERVAL_MS = 1000 / 30;

export function App() {
  const roomFromLink = useMemo(
    () => (new URLSearchParams(location.search).get('room') ?? '').toUpperCase(),
    [],
  );
  // A seat to take back: same room as the link (or no link at all), not too old.
  const savedSeat = useMemo(() => {
    const seat = loadSeat();
    return seat && (!roomFromLink || roomFromLink === seat.code) ? seat : null;
  }, [roomFromLink]);

  const net = useRef<Connection | null>(null);
  if (!net.current) net.current = connect();

  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [phase, setPhase] = useState<Phase>(savedSeat ? 'rejoining' : 'join');
  /** What's typed in the join form's room code box. */
  const [joinCode, setJoinCode] = useState(roomFromLink || savedSeat?.code || '');
  const [profile, setProfile] = useState<Profile>(() => loadProfile());
  const [me, setMe] = useState<PlayerInfo | null>(null);
  const [gameId, setGameId] = useState<string | null>(null);
  const [room, setRoom] = useState<RoomState | null>(null);
  const [state, setState] = useState<StatePatch>({});
  const [party, setParty] = useState<PartyRow[]>([]);
  const [roundOver, setRoundOver] = useState<string | null>(null);
  const [set, setSet] = useState<SetState | null>(null);
  const [error, setError] = useState('');

  const game = gameId ? getGame(gameId) : undefined;
  const isHost = !!me && room?.hostId === me.playerId;
  const host = room?.players.find((p) => p.playerId === room.hostId);

  /** The seat this phone holds, for taking it back after a drop. */
  const seat = useRef(savedSeat);
  /** The room code of the join or rejoin in flight, saved with the seat. */
  const joinedCode = useRef(savedSeat?.code ?? '');
  const prevStatus = useRef<ConnectionStatus>('connecting');

  /* ------------------------------ socket --------------------------------- */

  useEffect(() => {
    const c = net.current!;
    // Taking a saved seat back after a reload. Sends are queued until the socket opens.
    if (seat.current) c.send({ type: 'rejoin', code: seat.current.code, token: seat.current.token });

    const off = [
      c.onStatus((s) => {
        setStatus(s);
        // The socket came back after a drop: ask for the same seat again.
        if (s === 'open' && prevStatus.current === 'closed' && seat.current) {
          c.send({ type: 'rejoin', code: seat.current.code, token: seat.current.token });
        }
        prevStatus.current = s;
      }),
      c.on('screen-back', () => setError('')),
      c.on('joined', ({ player, gameId: id, started, token, rejoined }) => {
        setMe(player);
        setGameId(id);
        setError('');
        setPhase(started ? 'playing' : 'lobby');
        seat.current = { code: joinedCode.current, token, at: Date.now() };
        saveSeat(joinedCode.current, token);
        if (!rejoined) buzz(30);
      }),
      c.on('room-state', ({ room: next }) => {
        setRoom(next);
        setGameId(next.gameId || null);
        // Our name or colour may have been adjusted by the room.
        setMe((m) => (m ? next.players.find((p) => p.playerId === m.playerId) ?? m : m));
      }),
      c.on('room-game-changed', ({ gameId: id }) => {
        setGameId(id || null);
        setState({});
        setRoundOver(null);
        setPhase('lobby');
      }),
      c.on('game-started', ({ gameId: id }) => {
        setGameId(id);
        setState({});
        setRoundOver(null);
        setPhase('playing');
        buzz([20, 40, 20]);
      }),
      c.on('game-ended', () => { setPhase('lobby'); setState({}); setRoundOver(null); }),
      c.on('state', ({ patch }) => {
        // `rumble` is a command, not a readout: buzz and keep it out of state.
        const { rumble, ...rest } = patch as { rumble?: number | number[] };
        if (rumble !== undefined) buzz(rumble);
        if (Object.keys(rest).length) setState((prev) => ({ ...prev, ...rest }));
      }),
      c.on('party', ({ rows }) => setParty(rows)),
      c.on('set-state', ({ set: next }) => setSet(next)),
      c.on('round-over', ({ headline }) => { setRoundOver(headline); buzz([30, 60, 30]); }),
      c.on('your-result', ({ gameId: id, rank, score, points }) => { recordRound(id, rank, score, points); }),
      c.on('error', ({ code: why, message }) => {
        setError(message);
        if (why === 'rejoin-failed' || why === 'kicked' || why === 'room-not-found' || why === 'room-full' || why === 'room-locked' || why === 'room-closed') {
          // The seat is gone (or never was): back to the join form.
          seat.current = null;
          clearSeat();
          setMe(null);
          setRoom(null);
          setPhase('join');
        }
      }),
    ];
    return () => off.forEach((fn) => fn());
  }, []);

  /* ------------------------- outbound input loop ------------------------- */

  // The live control state lives in a ref: writing it must not re-render the
  // pad 60 times a second.
  const input = useRef<InputState>({});
  const dirty = useRef(false);

  const flush = useCallback(() => {
    dirty.current = false;
    net.current?.send({ type: 'input', state: { ...input.current } });
  }, []);

  useEffect(() => {
    if (phase !== 'playing') return;
    const timer = setInterval(() => { if (dirty.current) flush(); }, AXIS_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [phase, flush]);

  const onAxis = useCallback((id: string, value: number) => {
    // Quantize: a gyro emits continuously, and 1/100 of a degree is not a turn.
    const q = Math.round(value * 100) / 100;
    if (input.current[id] === q) return;
    input.current[id] = q;
    dirty.current = true;
  }, []);

  const onButton = useCallback((id: string, down: boolean) => {
    if (input.current[id] === down) return;
    input.current[id] = down;
    // Buttons are discrete: send both edges straight away. Sampling them would
    // swallow any press and release that land inside the same interval, which
    // is most of them in a game built on fast tapping.
    flush();
  }, [flush]);

  /* ------------------------------ actions -------------------------------- */

  const join = () => {
    const roomCode = joinCode.trim().toUpperCase();
    const who = profile.name.trim();
    if (roomCode.length < 6) { setError('Room codes are six characters.'); return; }
    if (!who) { setError('Pick a name first.'); return; }
    saveProfile({ ...profile, name: who });
    setError('');
    joinedCode.current = roomCode;
    net.current?.send({ type: 'join', code: roomCode, name: who, color: profile.color });
  };

  const leave = () => {
    // Say so before closing, so the screen can tell a deliberate exit from a drop.
    net.current?.send({ type: 'leave' });
    seat.current = null;
    clearSeat();
    setTimeout(() => {
      net.current?.close();
      location.href = '/controller.html';
    }, 150);
  };

  const sendHost = (a: HostAction) => net.current?.send({ type: 'host', ...a });

  /* ------------------------------- views --------------------------------- */

  if (phase === 'join') {
    return (
      <JoinView
        code={joinCode}
        profile={profile}
        error={error}
        status={status}
        onCode={setJoinCode}
        onProfile={(p) => { setProfile(p); saveProfile(p); }}
        onSubmit={join}
      />
    );
  }

  if (phase === 'rejoining' || !me || !room) return <Splash message="Taking your seat…" />;

  const brand = room.brand?.name;

  // The screen is on its home page: the host's phone is its remote.
  if (phase === 'lobby' && room.screenView === 'home') {
    return (
      <main className="c-shell is-lobby">
        <SeatBar me={me} status={status} onBack={leave} />
        {brand && <p className="c-brandline">{brand}</p>}
        {isHost ? (
          <>
            <div className="c-lobby-head">
              <h1>Remote</h1>
              <p className="c-blurb">Move around the TV with the arrows and press OK to choose. Or pick a game below.</p>
            </div>
            <RemotePad sendHost={sendHost} />
            <section className="c-host">
              <div className="c-host-head"><h2>Pick a game</h2><span>Skips the QR page</span></div>
              <GameGrid selected="" sendHost={sendHost} />
            </section>
          </>
        ) : (
          <div className="c-lobby-head">
            <h1>You're in</h1>
            <div className="c-waiting">
              <span className="c-waiting-ring" style={{ borderTopColor: me.color }} />
              {host ? `${host.name} is choosing a game on the TV` : 'Waiting for the screen…'}
            </div>
          </div>
        )}
        <Tonight rows={party} teams={room.teams} me={me} />
        <PlayerList room={room} me={me} isHost={isHost} sendHost={sendHost} />
        {error && <p className="c-error">{error}</p>}
        <footer className="c-lobby-foot">
          <MyStats />
          <button className="c-leave" onClick={leave}>Leave room</button>
        </footer>
      </main>
    );
  }

  if (phase === 'lobby') {
    return (
      <main className="c-shell is-lobby">
        <SeatBar me={me} status={status} onBack={leave} />
        {brand && <p className="c-brandline">{brand}</p>}
        <div className="c-lobby-head">
          <h1>{game ? game.title : 'In the room'}</h1>
          {room.teams && me && <TeamLine room={room} me={me} />}
          {!isHost && (
            <div className="c-waiting">
              <span className="c-waiting-ring" style={{ borderTopColor: me.color }} />
              {host ? `Waiting for ${host.name} to ${game ? 'start' : 'pick a game'}` : 'Waiting for the screen to start…'}
            </div>
          )}
          {!isHost && game && <p className="c-blurb">{game.blurb}</p>}
        </div>

        {isHost && <HostPanel room={room} game={game} sendHost={sendHost} />}
        <Tonight rows={party} teams={room.teams} me={me} />
        <PlayerList room={room} me={me} isHost={isHost} sendHost={sendHost} />
        {error && <p className="c-error">{error}</p>}

        <footer className="c-lobby-foot">
          <MyStats />
          <button className="c-leave" onClick={leave}>Leave room</button>
        </footer>
      </main>
    );
  }

  if (!game) return <Splash message="Starting…" />;

  return (
    <main className="c-shell is-playing">
      <SeatBar me={me} status={status} title={game.title} onBack={leave} />
      <Pad
        layout={game.layout}
        state={state}
        accent={me.color}
        onAxis={onAxis}
        onButton={onButton}
      />
      <footer className="c-foot">
        <span className="c-haptics">
          <span className="dot is-live" /> Haptics {game.layout.haptics === false ? 'off' : 'on'}
        </span>
        {isHost && <button className="c-leave is-small is-quiet" onClick={() => sendHost({ action: 'end' })}>End game</button>}
        <button className="c-leave is-small" onClick={leave}>Leave room</button>
      </footer>

      {set?.done && <SetFinale set={set} me={me} isHost={isHost} sendHost={sendHost} />}

      {roundOver && !set?.done && set && set.nextAt && (
        <div className="c-roundover" role="dialog" aria-label="Round over">
          <div className="c-roundover-card">
            <span className="c-roundover-kicker">Game {set.index + 1} of {set.games.length} done</span>
            <h2>{roundOver}</h2>
            <UpNextLine set={set} />
            <Tonight rows={party} teams={room.teams} me={me} />
            {isHost ? (
              <div className="c-roundover-actions">
                <button className="btn btn-primary btn-lg" onClick={() => sendHost({ action: 'next' })}>Start now</button>
                <button className="btn btn-ghost btn-lg" onClick={() => sendHost({ action: 'stop-set' })}>Stop the set</button>
              </div>
            ) : (
              <p className="c-roundover-wait">The next game starts by itself.</p>
            )}
          </div>
        </div>
      )}

      {roundOver && !(set && (set.done || set.nextAt)) && (
        <div className="c-roundover" role="dialog" aria-label="Round over">
          <div className="c-roundover-card">
            <span className="c-roundover-kicker">Round over</span>
            <h2>{roundOver}</h2>
            <Tonight rows={party} teams={room.teams} me={me} />
            {isHost ? (
              <div className="c-roundover-actions">
                <button className="btn btn-primary btn-lg" onClick={() => sendHost({ action: 'again' })}>Play again</button>
                <button className="btn btn-ghost btn-lg" onClick={() => sendHost({ action: 'lobby' })}>Pick another game</button>
              </div>
            ) : (
              <p className="c-roundover-wait">{host ? `${host.name} picks what's next.` : 'The screen picks what is next.'}</p>
            )}
          </div>
        </div>
      )}
    </main>
  );
}

/* -------------------------------------------------------------- pieces ---- */

function TeamLine({ room, me }: { room: RoomState; me: PlayerInfo }) {
  const mine = room.players.find((p) => p.playerId === me.playerId);
  if (!mine || mine.team === null) return null;
  return <p className="c-teamline">You're on <TeamTag team={mine.team} /></p>;
}

function SeatBar({ me, status, title, onBack }: { me: PlayerInfo; status: ConnectionStatus; title?: string; onBack: () => void }) {
  return (
    <header className="c-head">
      <button className="c-back" onClick={onBack} aria-label="Leave the room">
        <span aria-hidden="true">←</span> Back
      </button>
      <div className="c-seat">
        <span className={status === 'open' ? 'dot is-live' : 'dot'} />
        <span className="c-seat-id" style={{ color: me.color }}>P{me.slot}</span>
        <span className="c-seat-state">
          {status === 'open' ? 'CONNECTED' : status === 'connecting' ? 'CONNECTING' : 'RECONNECTING'}
        </span>
      </div>
      {title && <h2 className="c-title">{title}</h2>}
      <span className="c-signal" aria-hidden="true">
        <i /><i /><i />
      </span>
    </header>
  );
}

function Splash({ message }: { message: string }) {
  return (
    <main className="c-shell">
      <div className="c-lobby">
        <span className="c-waiting-ring" />
        <p>{message}</p>
      </div>
    </main>
  );
}

interface JoinViewProps {
  code: string;
  profile: Profile;
  error: string;
  status: ConnectionStatus;
  onCode: (v: string) => void;
  onProfile: (p: Profile) => void;
  onSubmit: () => void;
}

function JoinView({ code, profile, error, status, onCode, onProfile, onSubmit }: JoinViewProps) {
  return (
    <main className="c-shell">
      <form
        className="c-join"
        onSubmit={(e) => { e.preventDefault(); onSubmit(); }}
      >
        <button type="button" className="c-back" onClick={() => { location.href = '/'; }}>
          <span aria-hidden="true">←</span> Back
        </button>
        <div className="c-brand">
          <img src="/brand/pi-square-knockout.png" alt="Pi Square Technologies" />
        </div>
        <h1>Join the room</h1>
        <p>Enter the six-character code showing on the big screen.</p>

        <label className="c-field">
          <span>Room code</span>
          <input
            className="c-code-input mono"
            value={code}
            onChange={(e) => onCode(e.target.value.toUpperCase().slice(0, 6))}
            placeholder="7K2QD8"
            inputMode="text"
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            maxLength={6}
          />
        </label>

        <label className="c-field">
          <span>Your name</span>
          <input
            className="c-name-input"
            value={profile.name}
            onChange={(e) => onProfile({ ...profile, name: e.target.value.slice(0, 12) })}
            placeholder="Sam"
            autoComplete="nickname"
            maxLength={12}
          />
        </label>

        <fieldset className="c-field c-colors">
          <legend>Your colour</legend>
          <div>
            {PLAYER_COLORS.map((c) => (
              <button
                type="button"
                key={c}
                className={c === profile.color ? 'is-on' : undefined}
                style={{ background: c }}
                aria-label={`Colour ${c}`}
                aria-pressed={c === profile.color}
                onClick={() => onProfile({ ...profile, color: c })}
              />
            ))}
          </div>
          <small>If someone in the room already has it, you'll get the next free one.</small>
        </fieldset>

        <button className="btn btn-primary btn-lg c-submit" type="submit" disabled={status !== 'open'}>
          {status === 'open' ? 'Join room' : 'Connecting...'}
        </button>
        {error && <p className="c-error">{error}</p>}
      </form>
    </main>
  );
}
