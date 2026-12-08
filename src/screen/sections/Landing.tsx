// The home page: what the big screen shows once Explore is pressed and before a
// room is open. Nav, a hero with real gameplay, how a game starts, the games,
// the phone controllers, and a footer. Page styles are in home.css; the shared
// tokens, buttons, tiles and the game picker are in landing.css, all scoped
// under `.pg` so the pairing card and stage keep their own look.

import { useEffect, useRef, useState } from 'react';
import { GAMES } from '@games/registry';
import type { GameDefinition } from '@games/types';
import { CODE_LENGTH, MAX_PLAYERS, type PartyRow, type RosterPlayer, type StatePatch } from '@shared/protocol';
import type { HallRow } from '../hall';
import { PhoneMock } from '../PhoneMock';
import { saveEvent, shrinkLogo, type EventBrand } from '../event';
import { exitKioskHref } from '../kiosk';
import { forgetIntro } from './Intro';
import './landing.css';
import './home.css';
import { lockScroll } from '../../lib/scrollLock';

/** The room the screen opens as the site loads, which every phone joins. */
export interface RemoteRoom {
  code: string | null;
  joinUrl: string | null;
  /** The phone driving the screen, once one has joined. */
  host: RosterPlayer | null;
  /** Everyone connected right now. */
  players: RosterPlayer[];
}

interface LandingProps {
  /** LAN address the relay is reachable on, once the socket has told us. */
  lanIp: string | null;
  online: boolean;
  onPick: (game: GameDefinition) => void;
  event: EventBrand | null;
  onEvent: (e: EventBrand | null) => void;
  /** The room that opens with the site, for using a phone as the remote. */
  remote: RemoteRoom;
  /** Tonight's party scores and this screen's hall of fame (both kept locally). */
  tonight: PartyRow[];
  hall: HallRow[];
  onClearHall: () => void;
  /** Running as an unattended kiosk (`?kiosk=1`). */
  kiosk?: boolean;
}

/** Tile and chip colour per genre -- the four game accents never touch chrome. */
const GENRE_ACCENT: Record<string, string> = {
  RACING: '#ED1C24',
  PARTY: '#F5A623',
  PUZZLE: '#7C4DFF',
  QUIZ: '#35E0E8',
  SPORTS: '#2EE59D',
  WORD: '#FF4FA3',
  ARCADE: '#7C4DFF',
  BOARD: '#F5A623',
};
const accentFor = (genre: string) => GENRE_ACCENT[genre] ?? '#ED1C24';

/** How the home page describes each game. Plain, specific, in our own words;
 *  a game missing here falls back to the blurb in its definition. */
const DESCRIPTIONS: Record<string, string> = {
  'tic-tac-toe': 'Best of three, with a clock on every turn. Your squares light up on your phone. Play a friend or PI-BOT.',
  'penalty-shootout': 'Swipe up to shoot, swipe sideways to dive. Five kicks each, then sudden death.',
  ludo: 'Quick Ludo for up to four, or one of you against PI-BOT. The first to get two tokens home wins.',
  carrom: 'Slide the striker, pull back and let go. Pocket your coins and cover the queen. First to five points.',
  'black-hole': 'Roll a hole around a city and swallow everything smaller than you. One player steers.',
  'water-sort': 'Pour the colours until every tube holds one. Everyone gets a pointer on the same board.',
  'arrow-puzzle': 'Send every arrow off the board, one at a time, without them hitting each other. Good to solve together.',
  'gravity-switch': 'Flip gravity up, down, left or right to roll the block home. Each level is a new maze.',
  jump: 'Hop across the river from log to stone before the wolf catches you. Watch out for the crocodiles.',
  'trivia-rush': 'Twelve general-knowledge questions, or your own quiz. Faster right answers score more.',
  'most-likely': 'Who’s most likely to reply-all by accident? Everyone votes on their phone. Score by reading the room. Best with 4 or more.',
  'mini-golf': 'Six holes with sand, water, a windmill and a sliding gate. Everyone putts at once: pull back on your phone and let go. Fewest strokes wins.',
  'last-card': 'Match the colour or the symbol and be first to empty your hand. Your cards stay hidden on your phone. Forget to call Last card and anyone can catch you.',
  bowling: 'Ten frames, and everyone bowls at once on their own lane. Swipe up on your phone to bowl, and curve the swipe to hook it into the pocket.',
};

type ExternalGame = { title: string; url: string; accent: string };

/** Browser-hosted games that open on their own sites. */
const EXTERNAL_GAMES: readonly ExternalGame[] = [
  { title: "Twist Drop", url: "https://twistdrop.pages.dev/", accent: "#35E0E8" },
  { title: "Brick Breaker", url: "https://brickbreaker-95j.pages.dev/", accent: "#F5A623" },
  { title: "Jamescape Game", url: "https://jamescapegame.pages.dev/", accent: "#7C4DFF" },
  { title: "Snake Arena", url: "https://snakearena-aoe.pages.dev/", accent: "#2EE59D" },
  { title: "Tic Tac Toe (Web)", url: "https://tictactoe-e7j.pages.dev/", accent: "#ED1C24" },
  { title: "Superlative Selkie", url: "https://superlative-selkie-188f6f.netlify.app/", accent: "#35E0E8" },
  { title: "Extraordinary Gecko", url: "https://extraordinary-gecko-50c7a0.netlify.app/", accent: "#F5A623" },
  { title: "Gangster City", url: "https://ganstercity.netlify.app/", accent: "#7C4DFF" },
  { title: "Fast Foodss", url: "https://fast-foodss.netlify.app/", accent: "#F5A623" },
  { title: "Hospital Rushs", url: "https://hospitalrushs.netlify.app/", accent: "#ED1C24" },
  { title: "Tennis Portal", url: "https://tennis-portal.netlify.app/", accent: "#2EE59D" },
  { title: "Attack Hole 2", url: "https://attackhole2.netlify.app/", accent: "#7C4DFF" },
  { title: "Regal Queijadas", url: "https://regal-queijadas-66828a.netlify.app/", accent: "#35E0E8" },
  { title: "Shooter Jeet", url: "https://shooterjeet.netlify.app/", accent: "#ED1C24" },
  { title: "Bus Jam", url: "https://bus-jam.netlify.app/", accent: "#F5A623" },
  { title: "Tranquil Sopapillas", url: "https://tranquil-sopapillas-a34320.netlify.app/", accent: "#2EE59D" },
  { title: "Gleaming Pixie", url: "https://gleaming-pixie-af985f.netlify.app/", accent: "#7C4DFF" },
];

/** Spelled out up to ten, the way you'd write it in a sentence. */
const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
const inWords = (n: number) => WORDS[n] ?? String(n);

const STEPS = [
  {
    img: '/home/step-pick.jpg',
    alt: 'The game picker on the big screen',
    title: 'Pick a game on the big screen',
    body: 'Open this site on the TV, projector or laptop everyone can see, and choose a game. A room opens with its own QR code.',
  },
  {
    img: '/home/step-scan.jpg',
    alt: 'The room code on the TV and the join page on a phone',
    title: 'Scan the code',
    body: "Point a phone camera at the code and type your name. If a camera won't scan, open the link under the code and type the six-letter room code instead.",
  },
  {
    img: '/home/step-play.jpg',
    alt: 'Arrow Puzzle on the TV with its controls on a phone',
    title: 'Play from your phone',
    body: 'Your phone turns into that game’s controller. The host starts the round, and anyone can drop in while the room is open.',
  },
];

const FACTS = [
  'Any phone with a browser works, iPhone or Android. There is no app.',
  'Up to eight phones can join one room.',
  'On your own? Tic Tac Toe, Penalty Shootout, Ludo, Carrom and Last Card have PI-BOT to play against.',
];

/** Controller tabs: each swaps the phone to that game's real pad. */
const SHOWCASE: { label: string; id: string; state?: StatePatch }[] = [
  { label: 'Tic Tac Toe', id: 'tic-tac-toe', state: { l0: 'X', l4: 'O', l8: 'X', l2: 'O', mark: 'X', turn: 'YOU' } },
  { label: 'Penalty Shootout', id: 'penalty-shootout', state: { score: '3 – 2', team: 'STRIKER', role: 'shoot:1' } },
  { label: 'Ludo', id: 'ludo', state: { dice: '6', home: '1/2 · RED', l0: '1 · HOME', l1: '2 · 34', l2: '3 · BASE', l3: '4 · 12' } },
  { label: 'Carrom', id: 'carrom', state: { score: '2 – 1', team: 'WHITE', role: 'strike:1', su: 0 } },
];

export function Landing({ onPick, event, onEvent, remote, tonight, hall, onClearHall, kiosk = false }: LandingProps) {
  const showcaseTabs = SHOWCASE.filter((t) => GAMES.some((g) => g.id === t.id));
  const [tab, setTab] = useState(0);
  const active = showcaseTabs[tab];
  const showcaseGame = (active && GAMES.find((g) => g.id === active.id)) ?? GAMES[0]!;
  const [picking, setPicking] = useState(false);
  const [genre, setGenre] = useState<string | null>(null);
  const startPlaying = () => setPicking(true);
  const count = GAMES.length + EXTERNAL_GAMES.length;
  const genres = [...new Set(GAMES.map((g) => g.genre))];
  const shown = genre && genre !== 'NEW' ? GAMES.filter((g) => g.genre === genre) : genre === 'NEW' ? [] : GAMES;
  const root = useReveal();

  return (
    <div className="pg hp" ref={root}>
      <Nav onStart={startPlaying} />

      {/* ------------------------------------------------------------ hero */}
      <header className="hp-hero" id="top">
        <div className="hp-hero-glow" aria-hidden="true" />
        <div className="pg-wrap hp-hero-copy">
          <span className="hp-eyebrow" data-reveal>Party games for one big screen</span>
          <h1 className="hp-h1" data-reveal>
            Every phone in the room is a <em>controller.</em>
          </h1>
          <p className="hp-lede" data-reveal>
            Put PI-GAMING on the office TV, a projector or a laptop. Everyone scans the code
            and plays from their own phone. No app, no console, no sign‑up.
          </p>

          <div className="hp-actions hp-only-screen" data-reveal>
            <button className="hp-btn hp-btn--red" onClick={startPlaying} data-nav-default>
              Start playing <Arrow />
            </button>
            <a className="hp-btn hp-btn--ghost" href="#library">See the games</a>
          </div>
          <div className="hp-only-phone" data-reveal>
            <JoinPhone />
          </div>
        </div>

        <div className="pg-wrap hp-stage" data-reveal>
          <figure className="hp-screen">
            <HeroClip />
          </figure>
          <div className="hp-only-screen hp-stage-card">
            <JoinCard remote={remote} />
          </div>
        </div>
      </header>

      {/* ----------------------------------------------------------- proof */}
      <section className="pg-wrap hp-proof" aria-label="At a glance">
        {[
          [String(count), 'games to play'],
          [String(MAX_PLAYERS), 'phones per room'],
          ['0', 'apps to install'],
          ['1', 'screen everyone shares'],
        ].map(([n, label]) => (
          <div key={label} data-reveal>
            <b>{n}</b>
            <span>{label}</span>
          </div>
        ))}
      </section>

      {/* ----------------------------------------------------- how it works */}
      <section className="hp-section pg-wrap" id="how">
        <div className="hp-head" data-reveal>
          <span className="hp-eyebrow">How it works</span>
          <h2 className="hp-h2">From screen to game in <em>under a minute.</em></h2>
        </div>
        <ol className="hp-steps">
          {STEPS.map((s, i) => (
            <li key={s.title} data-reveal style={{ '--d': `${i * 90}ms` } as React.CSSProperties}>
              <div className="hp-step-shot"><img src={s.img} alt={s.alt} loading="lazy" width={1280} height={720} /></div>
              <span className="hp-step-n">0{i + 1}</span>
              <h3>{s.title}</h3>
              <p>{s.body}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* ---------------------------------------------------------- library */}
      <section className="hp-section pg-wrap" id="library">
        <div className="hp-head hp-head--split" data-reveal>
          <div>
            <span className="hp-eyebrow">The games</span>
            <h2 className="hp-h2">{inWords(count)} games. <em>One library.</em></h2>
          </div>
          <p>Pick a Sidekick game to open a room, or open one of the new web games in another tab.</p>
        </div>

        <div className="hp-filters" role="toolbar" aria-label="Filter games" data-reveal>
          <button aria-pressed={genre === null} onClick={() => setGenre(null)}>All</button>
          {genres.map((g) => (
            <button key={g} aria-pressed={genre === g} onClick={() => setGenre(g)}>{genreName(g)}</button>
          ))}
          <button aria-pressed={genre === 'NEW'} onClick={() => setGenre('NEW')}>New</button>
        </div>

        <div className="pg-library">
          {shown.map((game) => (
            <Tile
              key={game.id}
              title={game.title}
              genre={game.genre}
              players={playerRange(game)}
              blurb={DESCRIPTIONS[game.id] ?? game.blurb}
              thumbnail={game.thumbnail}
              onClick={() => onPick(game)}
            />
          ))}
          {(genre === null || genre === 'NEW') && EXTERNAL_GAMES.map((game) => (
            <a
              key={game.url}
              className="pg-tile pg-tile--web"
              href={game.url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Open ${game.title} in a new tab`}
              style={{ '--accent-game': game.accent } as React.CSSProperties}
            >
              <span className="pg-tile-in">
                <span className="pg-tile-art pg-tile-art--web" aria-hidden="true">
                  <img
                    src={`https://image.thum.io/get/width/600/noanimate/${game.url}`}
                    alt=""
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    onError={(event) => { event.currentTarget.style.display = 'none'; }}
                  />
                  <span className="pg-web-art-title">{game.title}</span>
                  <span className="pg-new-badge">New</span>
                </span>
                <span className="pg-tile-body">
                  <span className="pg-tile-title">{game.title}</span>
                  <span className="pg-tile-meta">Web game · Opens in a new tab</span>
                  <span className="pg-tile-blurb">Play on its hosted game page.</span>
                </span>
              </span>
            </a>
          ))}
        </div>
      </section>

      {/* ------------------------------------------------------- controller */}
      <section className="hp-section pg-wrap hp-show" id="controller">
        <div className="hp-show-phone" data-reveal>
          <PhoneMock
            key={showcaseGame.id}
            game={showcaseGame}
            seat={1}
            scale={0.72}
            state={active?.state}
            accent="#ED1C24"
          />
        </div>

        <div className="hp-show-copy" data-reveal>
          <span className="hp-eyebrow">Controllers</span>
          <h2 className="hp-h2">A controller made for <em>every game.</em></h2>
          <p>
            Not a generic remote. Tic Tac Toe gets a grid that lights up in your colour, Penalty
            Shootout gets a swipe, Ludo gets a dice and four tokens. Pick one to see it.
          </p>

          <div className="hp-tabs" role="tablist" aria-label="Controllers">
            {showcaseTabs.map((t, i) => (
              <button
                key={t.id}
                role="tab"
                aria-selected={i === tab}
                className={i === tab ? 'is-on' : undefined}
                onClick={() => setTab(i)}
              >
                {t.label}
              </button>
            ))}
          </div>

          <ul className="hp-facts">
            {FACTS.map((f) => <li key={f}>{f}</li>)}
          </ul>
        </div>
      </section>

      <EventSetup event={event} onEvent={onEvent} kiosk={kiosk} />

      <Leaderboard tonight={tonight} hall={hall} onClear={onClearHall} />

      <Faq />

      {/* ----------------------------------------------------------- closer */}
      <section className="pg-wrap">
        <div className="hp-closer" data-reveal>
          <div className="hp-hero-glow" aria-hidden="true" />
          <span className="hp-eyebrow">Ready when you are</span>
          <h2 className="hp-h2">Got a screen and a few people? <em>You're set.</em></h2>
          <button className="hp-btn hp-btn--red hp-only-screen" onClick={startPlaying}>
            Start playing <Arrow />
          </button>
          <p className="hp-only-phone">Open this site on the TV or laptop everyone can see, then scan its code.</p>
        </div>
      </section>

      <footer className="hp-foot pg-wrap">
        <Brand />
        <nav className="hp-foot-links" aria-label="Footer">
          <a href="#library">Games</a>
          <a href="#how">How it works</a>
          <a href="#controller">Controllers</a>
          <a href="#event">For events</a>
          <a href="#leaderboard">Leaderboard</a>
          <a href="#faq">FAQ</a>
          <a href="/quiz.html">Make a quiz</a>
          <button type="button" onClick={replayIntro}>Watch the intro</button>
        </nav>
        <span className="hp-foot-copy">© {new Date().getFullYear()} Pi Square Technologies</span>
      </footer>

      {picking && (
        <GamePicker
          onClose={() => setPicking(false)}
          onPick={(game) => { setPicking(false); onPick(game); }}
        />
      )}
    </div>
  );
}

/* -------------------------------------------------------------- pieces ---- */

function Brand() {
  return (
    <a className="pg-brand" href="#top" aria-label="PI-GAMING by Pi Square Technologies">
      <span className="pg-logo-chip"><img src="/brand/pi-square-knockout.png" alt="Pi Square Technologies" /></span>
      <span className="pg-wordmark">PI-<b>GAMING</b></span>
    </a>
  );
}

function Nav({ onStart }: { onStart: () => void }) {
  // Glass appears once the page has scrolled past the top.
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  return (
    <nav className={scrolled ? 'pg-nav is-scrolled' : 'pg-nav'}>
      <div className="pg-wrap pg-nav-row">
        <Brand />
        <div className="hp-nav-links">
          <a href="#library">Games</a>
          <a href="#how">How it works</a>
          <a href="#event">For events</a>
          <a href="#faq">FAQ</a>
        </div>
        <button className="hp-nav-start hp-only-screen" onClick={onStart}>Start playing</button>
        <a className="hp-nav-start hp-only-phone" href="#top">Join a room</a>
      </div>
    </nav>
  );
}

/** Tonight's party, and the all-time hall of fame for this screen. Both are
 *  kept on this screen; nothing is stored online. */
function Leaderboard({ tonight, hall, onClear }: { tonight: PartyRow[]; hall: HallRow[]; onClear: () => void }) {
  const live = tonight.filter((r) => r.points > 0);
  const best = hall.filter((r) => r.wins > 0 || r.points > 0).slice(0, 10);
  return (
    <section className="hp-section pg-wrap" id="leaderboard">
      <div className="hp-head hp-head--split" data-reveal>
        <div>
          <span className="hp-eyebrow">Leaderboard</span>
          <h2 className="hp-h2">The <em>hall of fame.</em></h2>
        </div>
        <p>Wins add up on this screen across game nights, by player name. They're kept on this screen only.</p>
      </div>
      {!live.length && !best.length && (
        <p className="hp-empty">No results yet. Play a few rounds and the names will show up here.</p>
      )}
      {(live.length > 0 || best.length > 0) && (
        <div className="hp-boards">
          <BoardList title="Tonight" rows={live.map((r) => ({ ...r, value: r.points, unit: r.points === 1 ? 'point' : 'points', played: 0 }))} empty="No games finished tonight yet." />
          <BoardList title="On this screen" rows={best.map((r) => ({ ...r, value: r.wins, unit: r.wins === 1 ? 'win' : 'wins' }))} empty="Nobody yet." />
        </div>
      )}
      {best.length > 0 && (
        <button className="hp-link hp-clear" onClick={() => { if (confirm('Clear the hall of fame on this screen?')) onClear(); }}>
          Clear this screen's hall of fame
        </button>
      )}
    </section>
  );
}

function BoardList({ title, rows, empty }: { title: string; rows: { name: string; color: string; value: number; unit: string; played: number }[]; empty: string }) {
  return (
    <div className="hp-board">
      <h3>{title}</h3>
      {rows.length === 0 ? <p className="hp-empty">{empty}</p> : (
        <ol>
          {rows.map((r, i) => (
            <li key={`${r.name}-${i}`}>
              <span className="hp-board-rank">{i + 1}</span>
              <i style={{ background: r.color }} />
              <span className="hp-board-name">{r.name}</span>
              <span className="hp-board-value">{r.value} {r.unit}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** The always-on room, beside the hero screen: scan to join. The first phone in
 *  becomes the host and the screen's remote; after that the card says who has it. */
function JoinCard({ remote }: { remote: RemoteRoom }) {
  const { code, joinUrl, host, players } = remote;
  const site = joinUrl ? `${new URL(joinUrl).host}/join` : null;
  const others = players.filter((p) => p.playerId !== host?.playerId);
  return (
    <div className={host ? 'hp-join is-live' : 'hp-join'} aria-live="polite">
      <div className="hp-join-qr">
        {joinUrl
          ? <img src={`/qr?data=${encodeURIComponent(joinUrl)}`} alt={`QR code to join room ${code}`} />
          : <span className="hp-join-qr-empty" />}
      </div>
      <div className="hp-join-text">
        {host ? (
          <>
            <span className="hp-join-kicker"><i style={{ background: host.color }} />{host.name} has the remote</span>
            <p>
              {others.length ? `With ${others.map((p) => p.name).join(', ')}. ` : ''}
              Pick games from the phone, or click one here.
            </p>
          </>
        ) : (
          <>
            <span className="hp-join-kicker">Scan to join</span>
            <b className="hp-join-code">{code ?? '······'}</b>
            <p>The first phone in becomes this screen's remote.</p>
          </>
        )}
        {site && <span className="hp-join-alt">No camera? {site}</span>}
      </div>
    </div>
  );
}

/** On a phone the page leads with joining: a phone can't scan its own screen. */
function JoinPhone() {
  const [code, setCode] = useState('');
  const ready = code.length === CODE_LENGTH;
  return (
    <form
      className="hp-joinphone"
      onSubmit={(e) => { e.preventDefault(); if (ready) location.href = `/controller.html?room=${code}`; }}
    >
      <label htmlFor="hp-code">Join a room</label>
      <p>Type the six-character code showing on the big screen.</p>
      <div className="hp-joinphone-row">
        <input
          id="hp-code"
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, CODE_LENGTH))}
          placeholder="ABC123"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          inputMode="text"
          aria-label="Room code"
        />
        <button className="hp-btn hp-btn--red" type="submit" disabled={!ready}>Join <Arrow /></button>
      </div>
      <span className="hp-joinphone-note">Hosting? Open this site on the TV or laptop everyone can see.</span>
    </form>
  );
}

const FAQ: { q: string; a: string }[] = [
  { q: 'Do players need to download an app?', a: 'No. Everyone plays in their phone\'s browser, iPhone or Android. They scan the code on the big screen, type a name and they\'re in.' },
  { q: 'What do we need for the big screen?', a: 'Any screen with a modern web browser: a smart TV, a laptop plugged into a TV or projector, or just a laptop. Open this site on it and pick a game.' },
  { q: 'Do phones have to be on the same Wi-Fi?', a: 'No. Phones only need an internet connection. They talk to the screen through PI-GAMING, not directly.' },
  { q: 'How many people can play?', a: `Up to ${MAX_PLAYERS} phones per room. Some games are for one player, and Tic Tac Toe, Penalty Shootout, Ludo, Carrom and Last Card have PI-BOT if you're on your own.` },
  { q: 'Can we put our company name on it?', a: 'Yes. Add your event or company name and logo under For events. They show on the room screen, and the name shows on every phone. You can also write your own quiz for Trivia Rush.' },
  { q: 'What is stored about players?', a: 'Nothing on our server. Scores and the hall of fame are kept on the screen\'s browser, and each phone keeps its own stats.' },
];

function Faq() {
  return (
    <section className="hp-section pg-wrap hp-faq" id="faq">
      <div className="hp-head" data-reveal>
        <span className="hp-eyebrow">Questions</span>
        <h2 className="hp-h2">Good to <em>know.</em></h2>
      </div>
      <div className="hp-faq-list">
        {FAQ.map((f) => (
          <details key={f.q} data-reveal>
            <summary>{f.q}<span aria-hidden="true" /></summary>
            <p>{f.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

/** Fade sections in as they scroll into view. Off for reduced motion. */
function useReveal() {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const items = [...el.querySelectorAll<HTMLElement>('[data-reveal]')];
    if (!('IntersectionObserver' in window) || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      items.forEach((i) => i.classList.add('is-in'));
      return;
    }
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); }
    }, { rootMargin: '0px 0px -8% 0px' });
    items.forEach((i) => io.observe(i));
    return () => io.disconnect();
  });
  return root;
}

/** Show the opener again, on purpose. */
function replayIntro(): void {
  forgetIntro();
  location.hash = '';
  location.reload();
}

/** A company's name and logo for the room screen, kept on this screen only. */
function EventSetup({ event, onEvent, kiosk }: { event: EventBrand | null; onEvent: (e: EventBrand | null) => void; kiosk: boolean }) {
  const [name, setName] = useState(event?.name ?? '');
  const [logo, setLogo] = useState<string | null>(event?.logo ?? null);
  const [note, setNote] = useState('');

  const save = (next: EventBrand | null) => {
    saveEvent(next);
    onEvent(next);
    setNote(next ? 'Saved. The next room you open will show it.' : 'Removed.');
  };

  return (
    <section className="hp-section pg-wrap hp-event" id="event">
      <div data-reveal>
        <span className="hp-eyebrow">For offices and events</span>
        <h2 className="hp-h2">Make it <em>your</em> game night.</h2>
        <ul className="hp-perks">
          <li><b>Your brand on screen.</b> Your company or event name and logo on the room screen, and the name on every phone.</li>
          <li><b>Your own questions.</b> Write a quiz for onboarding, training or a team celebration.</li>
          <li><b>Sets with a finale.</b> Line up several games, then crown a winner with awards and a recap image.</li>
          <li><b>Teams and kiosk mode.</b> Split the room into teams, or leave a screen running in a lobby.</li>
        </ul>
        <p>
          Add your name and logo here. It's saved on this screen only.
        </p>
        <p>
          Want your own questions? <a className="hp-link" href="/quiz.html">Make a quiz</a> for
          onboarding, training or a team celebration, then play it on this screen.
        </p>
        {kiosk ? (
          <p>
            This screen is in kiosk mode. <a className="hp-link" href={exitKioskHref()}>Exit kiosk mode</a>
          </p>
        ) : (
          <p>
            Leaving a screen running in a lobby or break room?{' '}
            <a className="hp-link" href="/?kiosk=1">Start kiosk mode</a>. It goes fullscreen, shows
            a "scan to play" loop when nobody's playing, and resets itself when everyone leaves.
          </p>
        )}
      </div>
      <form
        data-reveal
        className="hp-form"
        onSubmit={(e) => { e.preventDefault(); save({ name: name.trim().slice(0, 60), logo }); }}
      >
        <label>
          <span>Event or company name</span>
          <input value={name} maxLength={60} placeholder="Acme Friday game night" onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          <span>Logo (optional)</span>
          <input
            type="file"
            accept="image/png,image/jpeg,image/svg+xml,image/webp"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              shrinkLogo(file).then(setLogo, (err: Error) => setNote(err.message));
            }}
          />
        </label>
        {logo && (
          <div className="hp-logo-preview">
            <img src={logo} alt="Logo preview" />
            <button type="button" className="hp-link" onClick={() => setLogo(null)}>Remove logo</button>
          </div>
        )}
        <div className="hp-form-actions">
          <button className="pg-btn pg-btn--red" type="submit" disabled={!name.trim() && !logo}>Save</button>
          {event && (
            <button type="button" className="hp-link" onClick={() => { setName(''); setLogo(null); save(null); }}>
              Clear event
            </button>
          )}
        </div>
        {note && <p className="hp-form-note" role="status">{note}</p>}
      </form>
    </section>
  );
}

/** A four-player game night, muted and looping. Holds on the poster for reduced motion. */
function HeroClip() {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) ref.current?.pause();
  }, []);
  return (
    <video
      ref={ref}
      className="hp-clip"
      src="/home/party.mp4"
      poster="/home/party-poster.jpg"
      width={1920}
      height={1080}
      autoPlay
      muted
      loop
      playsInline
      preload="auto"
      aria-label="A four-player game night: phones scan a code on the TV, then play Bowling, Mini Golf, Last Card and Most Likely To, and a winner is crowned"
    />
  );
}

function Tile(props: {
  title: string;
  genre: string;
  players: string;
  blurb: string;
  thumbnail: string;
  onClick?: () => void;
  soon?: boolean;
}) {
  return (
    <button
      className={props.soon ? 'pg-tile is-soon' : 'pg-tile'}
      onClick={props.onClick}
      disabled={props.soon}
      aria-label={props.soon ? `${props.title}, coming soon` : undefined}
      style={{ '--accent-game': accentFor(props.genre) } as React.CSSProperties}
    >
      <span className="pg-tile-in">
        <span className="pg-tile-art">
          <img src={props.thumbnail} alt="" />
          {props.soon && <span className="pg-soon mono">Coming soon</span>}
        </span>
        <span className="pg-tile-body">
          <span className="pg-tile-title">{props.title}</span>
          <span className="pg-tile-meta">{genreName(props.genre)} · {props.players}</span>
          <span className="pg-tile-blurb">{props.blurb}</span>
        </span>
      </span>
    </button>
  );
}

/** "BOARD" -> "Board game", the way a person would label it. */
function genreName(genre: string): string {
  switch (genre) {
    case 'NEW': return 'New';
    case 'CLASSIC': return 'Classic';
    case 'BOARD': return 'Board game';
    case 'SPORTS': return 'Sports';
    case 'PUZZLE': return 'Puzzle';
    case 'ARCADE': return 'Arcade';
    default: return genre.charAt(0) + genre.slice(1).toLowerCase();
  }
}

/** "Start playing" opens this: every title in the library, one click to open its room. */
function GamePicker({ onClose, onPick }: {
  onClose: () => void;
  onPick: (game: GameDefinition) => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    // The page behind should not scroll while the dialog is open.
    const unlock = lockScroll();
    return () => {
      window.removeEventListener('keydown', onKey);
      unlock();
    };
  }, [onClose]);

  const options = [
    ...GAMES.map((game) => ({
      key: game.id,
      title: game.title,
      genre: game.genre,
      players: playerRange(game),
      thumbnail: game.thumbnail,
      pick: () => onPick(game),
    })),
  ];

  return (
    <div className="pg-picker" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="pg-picker-panel pg-cut" role="dialog" aria-modal="true" aria-labelledby="pg-picker-title">
        <div className="pg-picker-head">
          <div>
            <span className="pg-eyebrow">Start playing</span>
            <h2 className="pg-h2" id="pg-picker-title">Choose a game</h2>
          </div>
          <button ref={closeRef} className="pg-picker-close pg-cut-sm" onClick={onClose} aria-label="Close">
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M3 3l10 10M13 3L3 13" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        <div className="pg-picker-grid">
          {options.map((o, i) => (
            <button
              key={o.key}
              data-nav-default={i === 0 || undefined}
              className={'soon' in o ? 'pg-pick pg-cut is-soon' : 'pg-pick pg-cut'}
              style={{ '--accent-game': accentFor(o.genre) } as React.CSSProperties}
              onClick={'pick' in o ? o.pick : undefined}
              disabled={'soon' in o}
            >
              <span className="pg-pick-art">
                <img src={o.thumbnail} alt="" />
                {'soon' in o && <span className="pg-soon mono">Coming soon</span>}
              </span>
              <span className="pg-pick-body">
                <span className="pg-pick-title">{o.title}</span>
                <span className="pg-pick-meta mono">{o.genre} · {o.players}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/** "1 player", "2 players", "1–4 players". */
function playerRange({ minPlayers: min, maxPlayers: max }: GameDefinition): string {
  if (min === max) return `${min} player${min === 1 ? '' : 's'}`;
  return `${min}–${max} players`;
}

function Arrow() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M3 8h9M8.5 4l4 4-4 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
