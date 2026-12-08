// The big screen. Owns the room socket and switches between three views:
// the home page, the pairing card, and a running game.
//
// The screen stays the one place that changes what's on show. When the host's
// phone asks for something ("pick Ludo", "play again"), the server forwards it
// here and it runs through the same functions the screen's own buttons call.

import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_GAME_ID, getGame } from '@games/registry';
import type { GameDefinition, GameResult, QuizPack } from '@games/types';
import {
  PARTY_POINTS,
  type PartyRow, type ResultRow, type RoomBrand, type RoomState, type RosterPlayer, type SetState, type StatePatch,
} from '@shared/protocol';
import { awards, standings, type RoundRecord } from './awards';
import { Attract } from './Attract';
import { Finale } from './Finale';
import { buildJoinUrl, connect, type Connection } from '../lib/net';
import { QuickStart } from './QuickStart';
import { RemoteNav } from './remoteNav';
import { ATTRACT_IDLE_MS, EMPTY_RESET_MS, isKiosk, startKioskChrome } from './kiosk';
import { loadEvent, type EventBrand } from './event';
import { addToHall, clearHall, loadHall, type HallRow } from './hall';
import { getQuiz } from '../lib/quizzes';
import { Intro, markIntroSeen, seenIntro } from './sections/Intro';
import { loadScreenSeat, saveScreenSeat, type ScreenSeat } from './screenSeat';
import { Landing } from './sections/Landing';
import { PairingModal } from './PairingModal';
import { Stage, type StageHandle } from './Stage';
import './screen.css';

type View = 'landing' | 'pairing' | 'stage';

/** Keys a TV remote sends for Back (LG webOS, Samsung Tizen, Android TV). */
const BACK_KEYS = new Set(['GoBack', 'BrowserBack', 'Backspace']);
const BACK_KEY_CODES = new Set([461, 10009]);
const ARROWS: Record<string, 'up' | 'down' | 'left' | 'right'> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

const QUIZ_GAME_ID = 'trivia-rush';
/** In a set, how long the results show before the next game starts. */
const SET_NEXT_MS = 12_000;

export function App() {
  const net = useRef<Connection | null>(null);
  if (!net.current) net.current = connect();

  const [online, setOnline] = useState(false);
  const [view, setView] = useState<View>('landing');
  /** Left running at an event: attract loop, resets itself, no cursor. */
  const [kiosk] = useState(isKiosk);
  /** Kiosk mode's resting screen is up. */
  const [attract, setAttract] = useState(kiosk);
  /** Bumped to put the home page back to how it opens (menus closed). */
  const [landingKey, setLandingKey] = useState(0);
  // The opener shows on a browser's first visit only; a deep link (#library,
  // #quiz=...) or kiosk mode skips it too.
  const [explored, setExplored] = useState(() => kiosk || location.hash.length > 1 || seenIntro());
  const [game, setGame] = useState<GameDefinition>(() => getGame(DEFAULT_GAME_ID)!);
  /** The game was picked from a phone: show the compact card, not the QR page. */
  const [compact, setCompact] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  const [lanIp, setLanIp] = useState<string | null>(null);
  const [room, setRoom] = useState<RoomState | null>(null);
  const [party, setParty] = useState<PartyRow[]>([]);
  const [quiz, setQuiz] = useState<QuizPack | null>(null);
  const [hall, setHall] = useState<HallRow[]>(() => loadHall());
  const [event, setEvent] = useState<EventBrand | null>(() => loadEvent());
  /** Bumped on every kick-off so <Stage> remounts and the game restarts. */
  const [round, setRound] = useState(0);
  /** Several games back to back, started from the host's phone. */
  const [set, setSet] = useState<SetState | null>(null);
  const setRef = useRef<SetState | null>(null);
  /** Each finished round of the current set, for its standings and awards. */
  const setRounds = useRef<RoundRecord[]>([]);
  const setTimer = useRef(0);

  const players: RosterPlayer[] = room?.players ?? [];

  // The live game, once the stage has mounted it.
  const stage = useRef<StageHandle | null>(null);
  /** Guards against opening a second room when the socket reconnects. */
  const roomOpen = useRef(false);
  /** A room was open when the socket dropped; try to take it back. */
  const roomLost = useRef(false);
  /** This tab's room and the token that proves it, for coming back to it. */
  const screenSeat = useRef<ScreenSeat | null>(loadScreenSeat());
  /** Back in a running game: the next roster shows who left while we were away. */
  const syncRoster = useRef(false);
  /** The round on screen has finished and its results card is showing. */
  const roundOver = useRef(false);
  // Handlers registered once read the latest values through these.
  const viewRef = useRef(view);
  viewRef.current = view;
  const playersRef = useRef(players);
  playersRef.current = players;
  const gameRef = useRef(game);
  gameRef.current = game;
  const eventRef = useRef(event);
  eventRef.current = event;
  const partyRef = useRef(party);
  partyRef.current = party;
  const compactRef = useRef(compact);
  compactRef.current = compact;
  const exploredRef = useRef(explored);
  exploredRef.current = explored;

  const brandOf = (e: EventBrand | null): RoomBrand | null => (e?.name ? { name: e.name } : null);

  /** The phone-as-remote: moves a highlight around whatever is on screen. */
  const remote = useRef<RemoteNav | null>(null);
  useEffect(() => {
    remote.current = new RemoteNav();
    return () => { remote.current?.destroy(); remote.current = null; };
  }, []);

  // A TV remote or keyboard drives the same highlight: arrows move it, Enter
  // presses what it's on, Back closes things. Not while typing, not during the
  // opener (it has its own keys), and not in a running game.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || !exploredRef.current) return;
      const t = e.target;
      if (t instanceof Element && t.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (viewRef.current === 'stage' && !roundOver.current) return;
      const nav = remote.current;
      if (!nav) return;
      const arrow = ARROWS[e.key];
      if (arrow) nav.press(arrow);
      else if (e.key === 'Enter' && nav.engaged) nav.press('ok');
      else if (BACK_KEYS.has(e.key) || BACK_KEY_CODES.has(e.keyCode)) nav.press('back');
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /* ------------------------------ actions -------------------------------- */

  /** `fromPhone`: picked with the phone (its game list or the remote), so the
   *  phone is already in and the compact card replaces the QR page. */
  const openRoom = useCallback((picked: GameDefinition, fromPhone = false) => {
    setGame(picked);
    setCompact(fromPhone && playersRef.current.length > 0);
    setView('pairing');
    // Reuse the room across game changes so phones already in the lobby stay in.
    if (roomOpen.current) net.current?.send({ type: 'switch-game', gameId: picked.id });
    else net.current?.send({ type: 'create-room', gameId: picked.id, brand: brandOf(eventRef.current) });
  }, []);

  const start = useCallback(() => {
    roundOver.current = false;
    net.current?.send({ type: 'start-game' });
    setRound((n) => n + 1);
    setView('stage');
  }, []);

  /* ------------------------------- sets ---------------------------------- */

  const publishSet = useCallback((next: SetState | null) => {
    setRef.current = next;
    setSet(next);
    net.current?.send({ type: 'set-state', set: next });
  }, []);

  /** Stop the set (if one is running) and cancel its countdown. */
  const endSet = useCallback(() => {
    window.clearTimeout(setTimer.current);
    setRounds.current = [];
    if (setRef.current) publishSet(null);
  }, [publishSet]);

  /** Straight on to the set's next game. */
  const advanceSet = useCallback(() => {
    window.clearTimeout(setTimer.current);
    const s = setRef.current;
    if (!s || s.done) return;
    const index = s.index + 1;
    const next = getGame(s.games[index]);
    if (!next) { endSet(); return; }
    publishSet({ ...s, index, nextAt: null });
    openRoom(next, compactRef.current);
    start();
  }, [endSet, openRoom, publishSet, start]);

  const startSet = useCallback((ids: string[]) => {
    const games = ids.filter((id) => !!getGame(id));
    if (games.length < 2) return;
    endSet();
    publishSet({ games, index: 0, nextAt: null, done: false });
    // From the home page the phone is the remote, so no QR page for the first game.
    openRoom(getGame(games[0])!, viewRef.current === 'pairing' ? compactRef.current : true);
    start();
  }, [endSet, openRoom, publishSet, start]);

  /* -------------------------- user actions -------------------------------- */
  // Anything the screen or the host does by hand ends a running set.

  const userStart = useCallback(() => { endSet(); start(); }, [endSet, start]);
  const pickGame = useCallback((g: GameDefinition, fromPhone = false) => { endSet(); openRoom(g, fromPhone); }, [endSet, openRoom]);

  const backToLobby = useCallback(() => {
    endSet();
    roundOver.current = false;
    net.current?.send({ type: 'end-game' });
    stage.current = null;
    setView('pairing');
  }, [endSet]);

  const exitToGames = useCallback(() => {
    endSet();
    roundOver.current = false;
    net.current?.send({ type: 'end-game' });
    stage.current = null;
    setView('landing');
  }, [endSet]);

  const pushState = useCallback((to: string | null, patch: StatePatch) => {
    net.current?.send({ type: 'state', to, patch });
  }, []);

  // finishRound is created once; it reaches the latest advanceSet through this.
  const advanceSetRef = useRef<() => void>(() => {});

  /** Score a finished round for the party, tell the phones, and save it. */
  const finishRound = useCallback((results: GameResult[]) => {
    roundOver.current = true;
    const c = net.current;
    if (!c) return;
    const roster = new Map(playersRef.current.map((p) => [p.playerId, p]));

    // Rank in the game's own order; equal scores side by side share a rank.
    const ranked: ResultRow[] = [];
    results.forEach((r, i) => {
      const prev = ranked[ranked.length - 1];
      const rank = i > 0 && prev && results[i - 1]!.score === r.score ? prev.rank : i + 1;
      ranked.push({ playerId: r.playerId, rank, score: r.score });
    });
    // PI-BOT counts for the ranking but isn't in the room, so it scores nothing.
    const real = ranked.filter((r) => roster.has(r.playerId));

    const rows = new Map(partyRef.current.map((r) => [r.playerId, { ...r }]));
    for (const r of real) {
      const p = roster.get(r.playerId)!;
      const row = rows.get(r.playerId) ?? { playerId: p.playerId, name: p.name, color: p.color, points: 0, wins: 0, team: p.team };
      row.name = p.name;
      row.color = p.color;
      row.team = p.team;
      row.points += PARTY_POINTS[r.rank - 1] ?? 0;
      if (r.rank === 1) row.wins += 1;
      rows.set(r.playerId, row);
    }
    const next = [...rows.values()].sort((a, b) => b.points - a.points || b.wins - a.wins);
    setParty(next);

    c.send({ type: 'party', rows: next });
    c.send({ type: 'round-over', headline: results[0] ? `${results[0].name} takes it` : 'Nobody finished' });
    if (real.length) c.send({ type: 'result', gameId: gameRef.current.id, rows: real });
    setHall(addToHall(real.map((r) => {
      const p = roster.get(r.playerId)!;
      return { name: p.name, color: p.color, rank: r.rank, points: PARTY_POINTS[r.rank - 1] ?? 0 };
    })));

    // In a set: note the round, then count down to the next game -- or, after
    // the last one, work out the set's standings and awards for the finale.
    const s = setRef.current;
    if (s && !s.done) {
      setRounds.current.push({
        gameId: gameRef.current.id,
        rows: ranked.map((r, i) => {
          const p = roster.get(r.playerId);
          return { ...r, name: p?.name ?? results[i]!.name, color: p?.color ?? results[i]!.color, real: !!p, team: p?.team ?? null };
        }),
      });
      if (s.index < s.games.length - 1) {
        publishSet({ ...s, nextAt: Date.now() + SET_NEXT_MS });
        setTimer.current = window.setTimeout(() => advanceSetRef.current(), SET_NEXT_MS);
      } else {
        const table = standings(setRounds.current);
        const teams = playersRef.current.some((p) => p.team !== null);
        publishSet({
          ...s, nextAt: null, done: true, standings: table,
          awards: awards(setRounds.current, table, teams, (id) => getGame(id)?.title ?? id),
        });
      }
    }
  }, [publishSet]);
  advanceSetRef.current = advanceSet;

  /* ------------------------------ socket --------------------------------- */

  useEffect(() => {
    const c = net.current!;
    const off = [
      c.onStatus((s) => {
        setOnline(s === 'open');
        if (s === 'closed' && roomOpen.current) {
          roomOpen.current = false;
          roomLost.current = true;
        }
        // Back online with a room to return to: the game carries on where it was.
        if (s === 'open' && roomLost.current && screenSeat.current) {
          roomLost.current = false;
          roomOpen.current = true;
          c.send({ type: 'reclaim-room', code: screenSeat.current.code, token: screenSeat.current.token, resume: true });
          return;
        }
        // The room opens with the site, so a phone can be the remote from the start.
        // A reloaded page goes back to the room it already had.
        if (s === 'open' && !roomOpen.current) {
          roomOpen.current = true;
          const seat = screenSeat.current;
          if (seat) c.send({ type: 'reclaim-room', code: seat.code, token: seat.token, resume: false });
          else c.send({ type: 'create-room', gameId: '', brand: brandOf(eventRef.current) });
        }
      }),
      c.on('room-created', ({ code: newCode, lanIp: ip, screenToken }) => {
        setCode(newCode);
        setLanIp(ip);
        setParty([]);
        roomOpen.current = true;
        screenSeat.current = { code: newCode, token: screenToken };
        saveScreenSeat(screenSeat.current);
      }),
      c.on('room-reclaimed', ({ code: newCode, lanIp: ip, resume }) => {
        setCode(newCode);
        setLanIp(ip);
        syncRoster.current = resume;
        if (!resume) setParty([]);
        // The server doesn't know where this page has got to.
        const v = viewRef.current;
        c.send({ type: 'screen-view', view: v === 'landing' ? 'home' : v === 'pairing' ? 'lobby' : 'game' });
      }),
      // The room is gone (a server restart or redeploy wipes every room, or it
      // waited too long): open a fresh one so the code on screen is live again.
      // Phones have to scan the new code; a running game drops to the lobby.
      c.on('error', ({ code: why }) => {
        if (why !== 'reclaim-failed' && why !== 'screen-replaced') return;
        screenSeat.current = null;
        saveScreenSeat(null);
        setCode(null);
        setRoom(null);
        const home = viewRef.current === 'landing';
        if (!home) { stage.current = null; setView('pairing'); }
        c.send({
          type: 'create-room',
          gameId: home ? '' : gameRef.current.id,
          brand: brandOf(eventRef.current),
        });
        roomOpen.current = true;
      }),
      c.on('room-state', ({ room: next }) => {
        if (syncRoster.current) {
          syncRoster.current = false;
          const here = new Set(next.players.map((p) => p.playerId));
          for (const p of playersRef.current) if (!here.has(p.playerId)) stage.current?.removePlayer(p.playerId);
        }
        setRoom(next);
      }),
      c.on('player-joined', ({ player }) => stage.current?.addPlayer(player)),
      c.on('player-left', ({ playerId, reason }) => {
        const remaining = playersRef.current.filter((p) => p.playerId !== playerId);
        stage.current?.removePlayer(playerId);
        // The last player chose to leave: close the game and go back to the
        // games menu. A dropped phone does not count -- it may come back.
        if (reason === 'left' && remaining.length === 0 && viewRef.current !== 'landing') {
          if (viewRef.current === 'stage') c.send({ type: 'end-game' });
          stage.current = null;
          setView('landing');
        }
      }),
      c.on('input', ({ playerId, state }) => stage.current?.input(playerId, state)),
      c.on('host-command', ({ command }) => {
        const v = viewRef.current;
        switch (command.action) {
          case 'pick': {
            const picked = getGame(command.gameId);
            if (!picked) return;
            if (v === 'stage') { c.send({ type: 'end-game' }); stage.current = null; }
            // From the home page (the phone as remote): the compact card. With a
            // room card already up (e.g. the full QR page for latecomers), keep
            // whichever card is showing and just change the game.
            pickGame(picked, v === 'pairing' ? compactRef.current : true);
            return;
          }
          case 'nav':
            // The remote drives the home page, menus and room cards, not a running game.
            if (v !== 'stage' || roundOver.current) remote.current?.press(command.key);
            return;
          case 'home':
            if (v === 'stage') exitToGames();
            else setView('landing');
            return;
          case 'start': {
            const enough = playersRef.current.length >= gameRef.current.minPlayers;
            if ((v === 'pairing' && enough) || (v === 'stage' && roundOver.current)) userStart();
            return;
          }
          case 'again':
            if (v === 'stage') userStart();
            return;
          case 'set':
            startSet(command.gameIds);
            return;
          case 'next':
            if (setRef.current?.nextAt) advanceSet();
            return;
          case 'stop-set':
            endSet();
            return;
          case 'end':
          case 'lobby':
            if (v === 'stage') backToLobby();
            return;
        }
      }),
    ];
    return () => off.forEach((fn) => fn());
  }, [pickGame, userStart, backToLobby, exitToGames, startSet, advanceSet, endSet]);

  // Phones follow the screen: a remote on the home page, a lobby, or a pad.
  const screenView = view === 'landing' ? 'home' : view === 'pairing' ? 'lobby' : 'game';
  useEffect(() => {
    if (code) net.current?.send({ type: 'screen-view', view: screenView });
  }, [screenView, code]);

  // An event saved after the room opened still reaches it.
  useEffect(() => {
    if (roomOpen.current) net.current?.send({ type: 'brand', brand: brandOf(event) });
  }, [event]);

  // Learn the LAN address before a room exists.
  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((d: { lanIp?: string }) => { if (d.lanIp) setLanIp((v) => v ?? d.lanIp!); })
      .catch(() => { /* the socket will supply it when a room opens */ });
  }, []);

  // #quiz=<id> (from the quiz page's "Play on this screen"): open a Trivia
  // Rush room with that quiz. Quizzes live in this browser, so the link works
  // on the computer the quiz was made or opened on. Checked on load and
  // whenever the address changes.
  useEffect(() => {
    const openQuiz = () => {
      const id = /^#quiz=([a-f0-9]{10})$/.exec(location.hash)?.[1];
      const trivia = getGame(QUIZ_GAME_ID);
      if (!id || !trivia) return;
      const q = getQuiz(id);
      history.replaceState(null, '', location.pathname);
      if (!q) return;
      setQuiz({ id: q.id, title: q.title, questions: q.questions });
      setExplored(true);
      pickGame(trivia);
    };
    openQuiz();
    window.addEventListener('hashchange', openQuiz);
    return () => window.removeEventListener('hashchange', openQuiz);
  }, [pickGame]);

  /* ------------------------------- kiosk --------------------------------- */

  useEffect(() => (kiosk ? startKioskChrome() : undefined), [kiosk]);

  const connected = players.filter((p) => p.connected).length;

  /** Back to the attract loop, with the home page as it first opens. */
  const rest = useCallback(() => {
    setLandingKey((n) => n + 1);
    window.scrollTo({ top: 0 });
    setAttract(true);
  }, []);

  // Someone scanned in: their phone is the remote now.
  useEffect(() => { if (connected > 0) setAttract(false); }, [connected]);

  // The home page left alone with nobody in the room: back to the attract loop.
  useEffect(() => {
    if (!kiosk || attract || view !== 'landing' || connected > 0) return;
    let timer = 0;
    const wait = () => { clearTimeout(timer); timer = window.setTimeout(rest, ATTRACT_IDLE_MS); };
    const events = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;
    events.forEach((ev) => window.addEventListener(ev, wait, { passive: true }));
    wait();
    return () => { clearTimeout(timer); events.forEach((ev) => window.removeEventListener(ev, wait)); };
  }, [kiosk, attract, view, connected, rest]);

  // A room or game with every phone gone: close it and start over.
  useEffect(() => {
    if (!kiosk || view === 'landing' || connected > 0) return;
    const timer = window.setTimeout(() => {
      if (viewRef.current === 'stage') exitToGames();
      else { endSet(); setView('landing'); }
      setParty([]);
      rest();
    }, EMPTY_RESET_MS);
    return () => clearTimeout(timer);
  }, [kiosk, view, connected, exitToGames, endSet, rest]);

  /* ------------------------------- render -------------------------------- */

  return (
    <>
      {view === 'landing' && !explored && <Intro onExplore={() => { markIntroSeen(); setExplored(true); }} />}
      {view === 'stage' ? (
        <Stage
          key={round}
          game={game}
          players={players}
          options={{ quiz: game.id === QUIZ_GAME_ID ? quiz : null }}
          party={party}
          teams={room?.teams ?? false}
          onReady={(handle) => { stage.current = handle; }}
          onPush={pushState}
          onFinish={finishRound}
          onLeave={backToLobby}
          onExit={exitToGames}
          onPlayAgain={userStart}
          upNext={set && !set.done && set.nextAt
            ? { title: getGame(set.games[set.index + 1])?.title ?? 'Next game', at: set.nextAt }
            : null}
          onNextNow={advanceSet}
          onStopSet={endSet}
        />
      ) : (
        <Landing
          key={landingKey}
          kiosk={kiosk}
          lanIp={lanIp}
          online={online}
          onPick={(g) => pickGame(g, remote.current?.clicking ?? false)}
          event={event}
          onEvent={setEvent}
          tonight={party}
          hall={hall}
          onClearHall={() => { clearHall(); setHall([]); }}
          remote={{
            code,
            joinUrl: lanIp && code ? buildJoinUrl(lanIp, code) : null,
            host: players.find((p) => p.playerId === room?.hostId && p.connected) ?? null,
            players: players.filter((p) => p.connected),
          }}
        />
      )}

      {attract && view === 'landing' && (
        <Attract
          code={code}
          joinUrl={lanIp && code ? buildJoinUrl(lanIp, code) : null}
          event={event}
          onDismiss={() => setAttract(false)}
        />
      )}

      {view === 'stage' && set?.done && (
        <Finale
          event={room?.brand?.name ?? null}
          standings={set.standings ?? []}
          awards={set.awards ?? []}
          games={set.games.map((id) => getGame(id)?.title ?? id)}
          onRoom={backToLobby}
          onHome={exitToGames}
        />
      )}

      {view === 'pairing' && compact && (
        <QuickStart
          game={game.id === QUIZ_GAME_ID && quiz ? { ...game, title: quiz.title } : game}
          code={code}
          joinUrl={lanIp && code ? buildJoinUrl(lanIp, code) : null}
          players={players}
          hostId={room?.hostId ?? null}
          brand={room?.brand ?? null}
          onStart={userStart}
          onBack={() => setView('landing')}
        />
      )}

      {view === 'pairing' && !compact && (
        <PairingModal
          game={game.id === QUIZ_GAME_ID && quiz ? { ...game, title: quiz.title } : game}
          code={code}
          joinUrl={lanIp && code ? buildJoinUrl(lanIp, code) : null}
          players={players}
          hostId={room?.hostId}
          brand={room?.brand ?? brandOf(event)}
          logo={event?.logo ?? null}
          onStart={userStart}
          onClose={() => setView('landing')}
        />
      )}
    </>
  );
}
