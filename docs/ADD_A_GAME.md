# Adding a game to PI-GAMING

Every game on the site has two parts:

1. **The game itself** — a Unity WebGL build in `public/<id>/` (or, for small games, a TypeScript canvas game).
2. **An adapter** — `games/<id>.ts`. It tells the phone which controls to show, passes phone presses to the game, and reports the result when a round ends.

The room, QR code, joining, host, party scores, rejoining and leaderboards all come for free. Copy-ready templates are in [`docs/add-a-game/`](add-a-game/). Working examples are the four Unity projects on the Desktop (`pi-tictactoe-unity`, `pi-penalty-unity`, `pi-ludo-unity`, `pi-carrom-unity`).

---

## 1. Pick an id and a prefix

- **id**: lowercase with dashes, e.g. `mini-golf`. It's the folder name, the file name and the game's key everywhere.
- **prefix**: two or three letters for the game's messages, e.g. `mg`. Every message is `mg:something`. Check that `games/*.ts` doesn't already use it.

## 2. The Unity side

1. Copy into the Unity project:
   - [`Bridge.cs`](add-a-game/Bridge.cs) → `Assets/Scripts/` (unchanged)
   - [`PiBridge.jslib`](add-a-game/PiBridge.jslib) → `Assets/Plugins/WebGL/` (unchanged)
   - [`GameHost.cs`](add-a-game/GameHost.cs) → `Assets/Scripts/`, then replace `xx` with your prefix.
2. Copy the `PiGaming` WebGL template from `~/Desktop/pi-tictactoe-unity/Assets/WebGLTemplates/` into `Assets/WebGLTemplates/`. In its `index.html`, change the object name, the prefix and the loading text; the bridge part is the same as [`index-bridge.html`](add-a-game/index-bridge.html).
3. In `GameHost.cs`:
   - Post `<prefix>:ready` once the game can take commands.
   - Handle `<prefix>:...` commands in `OnCommand`.
   - Post `<prefix>:over` (with the winner or scores) when a round ends.
4. Player Settings → WebGL:
   - Compression **Gzip**, **Decompression Fallback off**, **Name Files As Hashes on** (so an old cached build is never mixed with a new one).
   - Resolution: the template fills whatever frame it's in.
5. Build to `public/<id>/` in this repo. The server already sends `.gz` and `.unityweb` files with the headers Unity needs.

Text in Unity: the built-in LegacyRuntime font only has plain ASCII. Use `-` and `...`, not `–` or `…`.

## 3. The adapter

Copy [`my-game.ts`](add-a-game/my-game.ts) to `games/<id>.ts` and fill in the TODOs. The important parts:

| Part | What it does |
|---|---|
| `mountUnityFrame(canvas, '/<id>/index.html', '<prefix>:ready')` | Shows the build on the stage. `frame.post(msg)` sends a command; anything sent before `ready` is queued. |
| `input(playerId, state)` | Called with each phone's control state. React to the **press** (button goes from up to down), not every frame. |
| `api.hud([...])` | The readouts in the stage's top bar. |
| `api.push(playerId or null, {...})` | Text and readouts for one phone or all of them. Keys match the layout's `stats`, `promptKey`, `labelKey`. |
| `api.rumble(playerId, pattern)` | Vibrate a phone. |
| `api.finish(results)` | The round is over. Order `results` best first; equal scores side by side share a place. Give PI-BOT rows an id like `bot-1`, so the bot can win but scores no party points. |
| `addPlayer` / `removePlayer` | Someone joined mid-game, or left (or was gone more than two minutes). |

### Phone controls (`layout`)

| Field | Options |
|---|---|
| `main` | `tap` (one big button), `stick` (sends `<id>X` and `<id>Y`, -1 to 1), `swipe` (flick, as in Penalty Shootout), `strike` (slide and pull back, as in Carrom), `wheel` (steering) or `none` |
| `rows` | Rows of buttons. Each has an `id`, a `label`, an optional `tone` (`primary`, `ghost`, `a`–`d`), and optionally `labelKey` (text pushed from the game) or `markKey` (an `X`/`O` mark, as in Tic Tac Toe) |
| `stats` | Up to two readouts at the top of the phone, filled by `api.push` |
| `promptKey` | A line of instructions under the readouts |

## 4. Put it on the site

1. Register it in `games/registry.ts` (import it and add it to `GAMES`).
2. Add a 640×360 SVG to `public/thumbnails/<id>.svg` in the same style as the others: dark background, one simple picture of the game.
3. Add a plain one- or two-sentence description to `DESCRIPTIONS` in `src/screen/sections/Landing.tsx`.

## 5. Test it

Run `npm run dev`, open http://localhost:3000, and with a phone (or a phone-sized browser window):

- [ ] The tile opens a room and the QR code joins it.
- [ ] Start works, the build loads, and the phone shows the right controls.
- [ ] Every phone control does what it says on the TV.
- [ ] A finished round shows the results card on the TV and "Round over" on the phones, and the host can choose Play again or Pick another game.
- [ ] Party points appear under "Tonight".
- [ ] Reloading a phone mid-game puts it back in its seat.
- [ ] Someone pressing Leave mid-game doesn't break the round.
- [ ] Back to games on the TV returns to the home page.

Then `npm run build` (it type-checks first).
