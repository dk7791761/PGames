# Archived games

On 26 Sep 2026 the library was cut down to **Tic Tac Toe, Penalty Shootout, Ludo
and Carrom**, with **Mini Golf Party** shown as Coming Soon. Everything that was
removed is kept, complete and working, in this repo. Black Hole and Water Sort
were brought back to the library the same day; the rest are still archived:

- tag **`games-archive-2026-09-26`** (the repo keeps a single branch, `main`, so
  the archive lives on as this tag)

It points at the last commit with every game still wired in, so checking it
out runs the full old site (`npm install && npm run dev`).

| Game | Kind | Files at the archive tag |
|------|------|-----------------------------|
| Neon Drift | canvas | `games/neon-drift.ts`, `public/thumbnails/neon-drift.svg` |
| Tap Royale | canvas | `games/tap-royale.ts`, `public/thumbnails/tap-royale.svg` |
| Trivia Rush | canvas | `games/trivia-rush.ts`, `public/thumbnails/trivia-rush.svg` |
| Arena Ball | canvas | `games/arena-ball.ts`, `public/thumbnails/arena-ball.svg` |
| Breakout | canvas | `games/breakout.ts`, `public/thumbnails/breakout.svg` |
| Pong | canvas | `games/pong.ts`, `public/thumbnails/pong.svg` |
| Snake | canvas | `games/snake.ts`, `public/thumbnails/snake.svg` |
| Neon Racer 3D | Unity, own relay | `public/racing/`, `public/racing-controller/`, `server/racingRelay.ts`, `src/screen/RacingPairingModal.tsx`, `public/thumbnails/racing-3d.svg` |

## Bringing one back

A normal game (everything except Neon Racer 3D):

```bash
git checkout games-archive-2026-09-26 -- games/pong.ts public/thumbnails/pong.svg
```

For a Unity game, also restore its build folder, for example `public/water-sort`.
Then add the import and the entry to `GAMES` in `games/registry.ts`.

Neon Racer 3D has its own WebSocket relay. Restore the files in its row, add
`createRacingRelay()` and the `/racing-relay` route back into `server/index.ts`,
and add the `/racing-relay` proxy back into `vite.config.ts`. Then add its tile
and picker entry back in `src/screen/sections/Landing.tsx`: the diff of the
commit that removed it shows the exact lines.
