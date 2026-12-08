# Sidekick

Your phone is the controller. Host a game in any browser, scan the QR with your
phone, and play — no app, no console, no pairing menus. Runs on your own Wi-Fi.

## Quick start

```bash
npm install
npm run dev      # Vite on :3000, relay on :3001
```

Open the printed `http://<LAN-IP>:3000` on the big screen, pick a game, and scan
the code with a phone on the same Wi-Fi.

For a production build:

```bash
npm run build && npm start    # one Node process serving dist/ on :3000
```

| Script            | What it does |
|-------------------|--------------|
| `npm run dev`     | Vite dev server + relay, both with hot reload |
| `npm run build`   | Typecheck, then build both bundles into `dist/` |
| `npm start`       | Serve the built app and the relay from one port |
| `npm run typecheck` | `tsc --noEmit` |

## The games

| Game | Players | The phone sends | The idea |
|------|---------|-----------------|----------|
| **Tic Tac Toe** | 1–8 | 3×3 grid | A Unity build. Best of three; X squares turn red on your phone, O black. Solo plays PI-BOT. |
| **Penalty Shootout** | 1–8 | swipe to shoot / dive | A Unity build. Take turns as striker and keeper. Solo plays PI-BOT. |
| **Ludo** | 1–4 | ROLL + four token buttons | A Unity build. Quick Ludo: first to bring two tokens home. Solo plays PI-BOT. |
| **Carrom** | 1–4 | slide, pull back, flick | A Unity build. First to five points; four players play partners. Solo plays PI-BOT. |
| **Black Hole** | 1 | stick + PLAY | A Unity build. Roll a hole around the city and swallow everything smaller than you. |
| **Water Sort** | 1–4 | stick + TAP + PLAY | A Unity build. Each phone steers a cursor on the big screen; TAP picks up and pours a tube. |
| **Arrow Puzzle** | 1–4 | 3×3 pad: arrows, FIRE, zoom, replay | A Unity build (from pi_console). Fire each arrow off the board without hitting another. Everyone steers together. |
| **Gravity Switch** | 1 | stick + gravity arrows + OK / RESTART / PAUSE | A Unity build (from pi_console). Flip gravity to roll the block home; the stick slides moving blocks. |
| **Jump** | 1 | JUMP + DOUBLE JUMP + START / RESTART / PAUSE | A Unity build (from pi_console). Hop across the river before the wolf catches up. |
| **Trivia Rush** | 1–8 | four answer buttons | Twelve general-knowledge questions, or a quiz you write at `/quiz.html`. Faster right answers score more. |
| **Most Likely To** | 3–8 | a button for each other player | Eight "Who's most likely to…" prompts. Vote for anyone but yourself; you score when your pick matches the room's. |
| **Last Card** | 1–8 | your hand of cards, Draw / Pass, Last card! / Catch | Match the colour or the symbol; first to empty their hand wins. Hands stay hidden on each phone. Solo plays PI-BOT. |
| **Bowling** | 1–8 | swipe up the lane; curve it to hook | Ten frames with real scoring, everyone on their own lane at once. |
| **Mini Golf Party** | 1–8 | putter: pull back from the ball and let go | Six holes (sand, water, a windmill, a sliding gate). Everyone putts at once; the fewest strokes wins. |

Games taken off the shelf are archived in git -- see [ARCHIVED_GAMES.md](ARCHIVED_GAMES.md).

## Versions

- [V3](docs/versions/V3.md): the site as it was on 6 Oct 2026 (git tag `v3`).
- [V4](docs/versions/V4.md): a phone (or a TV remote or keyboard) as the TV's remote, party rooms run from the host's phone, sets of games with a finale, awards and a recap image, Most Likely To and Mini Golf Party, tonight's scores, reconnecting, stats kept on each phone, event branding, teams, a quiz maker, and kiosk mode (`/?kiosk=1`). Nothing is stored on the server.
- [V4.1](docs/versions/V4.1.md): one always-open room shown on the home page, no start wizard or party-room button, the intro once per browser, and two new games, Last Card and Bowling.
- Adding a game: [docs/ADD_A_GAME.md](docs/ADD_A_GAME.md).

## How to play

1. `npm run dev`, then open the LAN URL on the screen.
2. Click a tile — a QR and a six-character room code appear.
3. Scan with your phone (same Wi-Fi), pick a name, tap **Join**. Or open
   `/controller.html` and type the code.
4. The host starts the round. Your phone renders whatever gamepad that game asked
   for: a 3×3 grid for Tic Tac Toe, a striker for Carrom.

Up to 8 phones per room. Change the game from the lobby and everyone already
seated follows along.

### Kiosk mode

For a screen left running in a lobby or break room, open `/?kiosk=1` (or
**Start kiosk mode** under "Hosting an event?" on the home page). It skips the
opener, goes fullscreen on the first touch or key press, shows a "Scan to play"
loop when nobody is playing, and closes the room and starts over 30 seconds
after the last phone leaves. **Exit kiosk** is in the corner of the loop.

### Saved data

The server keeps nothing: rooms live in memory and end with it. Stats are
kept on each phone, the "On this screen" hall of fame, event branding and
quizzes in the TV's browser. Quizzes can be saved as `.quiz.json` files to
move between computers.

### A note on tilt steering

Browsers only expose the gyro (`DeviceOrientationEvent`) in a **secure context**.
Over plain `http://<LAN-IP>:3000` it does not exist, so the wheel falls back to
drag-to-steer and the tilt toggle hides itself. Tilt works on `localhost`, or
behind HTTPS — a tunnel such as `cloudflared tunnel --url http://localhost:3000`
is the quickest way to get it. Everything else works fine over plain HTTP.

## Adding a game

Write one file under `games/`, add it to `GAMES` in `games/registry.ts`. The
library tile, the pairing card, the phone's gamepad and the HUD all fall out of
the definition — see [ARCHITECTURE.md](ARCHITECTURE.md).
