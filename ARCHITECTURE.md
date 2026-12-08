# Sidekick — Architecture

A local-multiplayer harness. The **screen** (laptop / TV / projector browser) hosts a
game on a canvas. Each **phone** scans a QR code and becomes a live controller.
Input travels phone → server → screen; per-player state travels back the other way.

```
   ┌──────────────┐       WebSocket       ┌──────────────┐      WebSocket      ┌──────────────┐
   │    PHONE     │ ─── input frames ───► │    SERVER    │ ── relayed input ─► │    SCREEN    │
   │  <Pad> from  │                       │  Node + ws   │                     │  game canvas │
   │   the game's │ ◄── state patches ─── │  pure relay  │ ◄── state patches ── │    (host)    │
   │    layout    │                       └──────────────┘                     └──────────────┘
   └──────────────┘
        scan QR ◄─────────── http://<LAN-IP>:<PORT>/controller.html?room=CODE ◄──── QR shown
```

## Stack

| Layer     | Choice                          | Why |
|-----------|---------------------------------|-----|
| Build     | Vite, two entries               | `index.html` (screen) and `controller.html` (phone) ship as separate bundles. |
| UI        | React + TypeScript              | Both clients are real state machines; the phone's pad is built from data. |
| Games     | Plain TS + Canvas2D             | A render loop has no business re-rendering React 60 times a second. |
| Server    | Node + `ws` + Express, via `tsx`| No build step; the protocol types are shared with the browser. |

## The two ideas worth knowing

**1. A game declares its own controller.** `ControllerLayout` (`shared/layout.ts`)
describes the gamepad a game wants — a wheel, a stick, a full-bleed tap target,
rows of buttons, and the readouts to show. The phone renders it generically, so
adding a game needs no change to the controller app. `src/ui/pad/Pad.tsx` renders
that layout, and the landing page mounts the *same component* in `preview` mode
inside its handset mockups — the marketing shots cannot drift from the product.

**2. The server is a pure relay.** It owns rooms, seats and routing, and never
looks inside an `input` or `state` payload. Game rules live entirely on the
screen, which means a new game is one file plus one line in the registry.

## Message protocol (`shared/protocol.ts`)

Both directions are discriminated unions, so handlers get narrowed payloads.

| From → To          | `type`              | payload |
|--------------------|---------------------|---------|
| screen → server    | `create-room`       | `{ gameId }` |
| screen → server    | `switch-game`       | `{ gameId }` — keeps the room and its phones |
| screen → server    | `reclaim-room`      | `{ code, token, resume }` — back after a drop or reload; the room waits 60 s |
| screen → server    | `start-game` / `end-game` | — |
| screen → phones    | `state`             | `{ to: playerId \| null, patch }` |
| phone → server     | `join`              | `{ code, name }` |
| phone → screen     | `input`             | `{ state }` — keyed by the layout's control ids |
| server → screen    | `room-created`      | `{ code, lanIp, gameId }` |
| server → screen    | `player-joined` / `player-left` | `{ player }` / `{ playerId }` |
| server → phone     | `joined`            | `{ player, gameId, started }` |
| server → phone     | `game-started` / `game-ended` / `room-game-changed` | |
| server → either    | `error`             | `{ code, message }` |

**Input is not uniformly sampled.** Axes are continuous, so the phone coalesces
them to 30 Hz. Buttons are discrete and flush immediately — sampling them would
swallow any press and release landing inside the same interval, which is most of
them in a game built on fast tapping.

## Secure contexts

`DeviceOrientationEvent` is only exposed in a secure context, so over plain HTTP
on the LAN it is simply absent. `Wheel.tsx` reads it off `window` rather than as
a bare global — touching the bare identifier throws a `ReferenceError`, which
React turns into an unmounted tree and a black screen. When it is missing the
wheel stays on drag-to-steer and hides its tilt toggle. Both clients are wrapped
in an `ErrorBoundary` so a component fault shows a message instead of nothing.

## Why the LAN IP

The phone must reach this machine directly, so the pairing link carries the
server's LAN address rather than `localhost`. The port comes from the browser's
own `location.port`, which is the Vite port in dev and the Node port in prod —
the same code path either way (`buildJoinUrl` in `src/lib/net.ts`).

## Adding a game

1. Write `games/<id>.ts` exporting a `GameDefinition`: metadata, a
   `ControllerLayout`, and `create(canvas, api, players) -> GameInstance`.
2. Add it to `GAMES` in `games/registry.ts`.

That is the whole checklist. The library tile, the pairing card, the phone's
gamepad and the HUD all derive from the definition. `games/engine.ts` has the
shared canvas helpers (DPR-correct surface, clamped render loop, drawing
primitives) so a game is mostly rules.

The `api` handed to a game is its only route out of the canvas: `hud()` fills the
readout strip, `push()` sends state to one phone or all of them, `rumble()` buzzes
a handset, and `finish()` ends the round and shows the results card.

## Hosting a Unity build

Every game in the library is a Unity WebGL export under `public/<id>/`, but they
are ordinary `GameDefinition`s: same lobby, same phone pad, same registry line.
`games/unity-frame.ts` swaps the stage canvas for an iframe of the build's
`index.html` and gives the game three ways in:

- **`post()`**, for builds whose page bridges `postMessage` to
  `SendMessage("RemoteControlHost", ...)` (`ttt:`, `ps:`, `ludo:`, `cr:` messages).
  Messages sent before the build posts its ready event are queued.
- **`cursor()` / `clickAt()`**, synthetic mouse and pointer events on the Unity
  canvas. Unity takes them like a real mouse, so a build with no bridge for an
  action can still be played.
- **`hasObject()`**, which tells whether a scene object exists yet, so a game can
  wait for it instead of guessing a delay.

The builds ship pre-gzipped (`.gz`, `.unityweb`). `server/unityStatic.ts` serves
them with `Content-Encoding: gzip` and the right Content-Type, in front of Vite
in dev and `express.static` in prod. Unity loaders refuse to start without
that header.

To add another build: drop the export in `public/<id>/` (the page must fill its
viewport, like `public/carrom/index.html`), then write a
`games/<id>.ts` that calls `mountUnityFrame` and register it.

## File map

```
sidekick/
├── index.html / controller.html / quiz.html   # the three Vite entries
├── server/
│   ├── index.ts        # express + ws bootstrap, message checks, /qr, /j short links, API, heartbeat
│   ├── rooms.ts        # RoomManager: seats, host, held seats + rejoin, lock, teams, routing
│   ├── store.ts        # profiles, leaderboard and quizzes in one JSON file under DATA_DIR
│   ├── unityStatic.ts  # pre-gzipped Unity files with Content-Encoding
│   └── config.ts       # ports, TTLs
├── shared/             # imported by the server AND the browser bundles
│   ├── protocol.ts     # wire types, room state, host actions, colours, party points
│   └── layout.ts       # ControllerLayout: what gamepad a game wants
├── games/
│   ├── types.ts        # GameDefinition / GameInstance / GameContext / GameOptions
│   ├── engine.ts       # canvas surface, render loop, drawing helpers
│   ├── registry.ts     # the one place a game is registered
│   ├── unity-frame.ts  # hosts a Unity WebGL build on the stage (iframe, bridge, cursors)
│   ├── tic-tac-toe.ts · penalty-shootout.ts · ludo.ts · carrom.ts · black-hole.ts · water-sort.ts
│   │   · arrow-puzzle.ts · gravity-switch.ts · jump.ts   # Unity builds, from public/<id>
│   └── trivia-rush.ts  # canvas quiz; plays custom quizzes from quiz.html
├── docs/
│   ├── versions/V3.md · V4.md   # what each version contains
│   ├── ADD_A_GAME.md            # how to add a game
│   └── add-a-game/              # templates: adapter, Unity host script, bridge
└── src/
    ├── lib/net.ts              # typed socket + reconnect + buildJoinUrl (short /j/ link)
    ├── ui/tokens.css           # design tokens, shared by all pages
    ├── ui/seat.css             # the "P1 · CONNECTED" line
    ├── ui/pad/                 # Pad, Wheel, Stick, TapZone, PadButton, SwipePad, StrikePad
    ├── screen/                 # App (rooms, host commands, party scores), Landing + home.css,
    │                           # Intro, PairingModal, Stage, PhoneMock, event.ts (branding)
    ├── controller/             # App (join, rejoin, lobby, pad, round over), Lobby (host panel,
    │                           # players, tonight, stats), profile.ts (saved profile + seat)
    └── quiz/                   # the quiz maker page
```
