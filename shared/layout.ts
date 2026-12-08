// A ControllerLayout is a game's description of the gamepad it wants. The game
// declares it once; the phone renders it. Adding a game with a wheel, a d-pad or
// four fat quiz buttons needs no change to the controller app.
//
// Control `id`s are the keys that come back in InputState, so a game reads
// `input.steer` / `input.boost` using the same names it declared here.

export type ButtonTone =
  | 'primary'   // the loud one (BOOST / BUZZ)
  | 'ghost'     // outlined, secondary
  | 'a' | 'b' | 'c' | 'd'; // quiz answer colors

/** The big control in the middle of the pad. */
export type MainControl =
  /** Rotary wheel: drag around it, or tilt the handset. Emits one axis. */
  | { kind: 'wheel'; id: string; label?: string; tilt?: boolean }
  /** Analog stick. Emits `${id}X` and `${id}Y`. */
  | { kind: 'stick'; id: string; label?: string }
  /** Full-bleed tap target that fills the pad. Emits a button. */
  | { kind: 'tap'; id: string; label: string; hint?: string }
  /** Swipe surface for flick games (penalties). The screen picks what it shows
   *  through the StatePatch value at `modeKey`, formatted `mode:token` --
   *  `shoot`, `keep` or `wait`, and a token that changes every turn so the
   *  pad re-arms. A released swipe emits axes `${id}X`, `${id}Y`, `${id}P`
   *  (power) and `${id}C` (curl), then presses button `${id}Go`. */
  | { kind: 'swipe'; id: string; modeKey: string }
  /** Carrom striker: slide along the baseline, pull back to aim and shoot.
   *  Streams `${id}X` (position), `${id}Y` (angle) and `${id}P` (power) while
   *  dragging, then presses `${id}Go`. `modeKey` holds `strike:<token>` on the
   *  player's turn. `posKey` holds the striker's real position (-1..1) as the
   *  screen has it, which the pad follows whenever it is not being dragged. */
  | { kind: 'strike'; id: string; modeKey: string; posKey?: string }
  /** Putter: press anywhere, pull back like a slingshot and let go. Aims in any
   *  direction. Streams `${id}X` / `${id}Y` (the shot's direction, screen axes,
   *  y down) and `${id}P` (power 0..1) while pulling, then presses `${id}Go`.
   *  A pull too short to count sends power 0 instead. `modeKey` holds
   *  `putt:<token>` when the ball can be hit; a new token re-arms the pad. */
  | { kind: 'putt'; id: string; modeKey: string }
  /** A hand of cards (Last Card). The screen pushes the hand as a comma list of
   *  card codes at `handKey` (colour r/y/g/b/w + value: 0-9, S skip, R reverse,
   *  D draw two, W wild, F wild draw four), which of them can be played as a
   *  string of 1s and 0s at `playableKey`, the card on the table at `topKey` and
   *  the colour in play at `colorKey`. `modeKey` holds `play:<token>` on your
   *  turn. Tapping a playable card selects it; tapping it again (or Play) sends
   *  `${id}I` (its index), `${id}C` (the colour chosen for a wild, 0-3) and
   *  presses `${id}Go`. */
  | { kind: 'hand'; id: string; modeKey: string; handKey: string; playableKey: string; topKey: string; colorKey: string }
  /** Bowling: swipe up the lane. Where the swipe starts is where the ball is
   *  released (`${id}X`, -1..1 across the lane), its angle is the aim
   *  (`${id}A`, -1..1), its speed the power (`${id}P`, 0..1) and the way it
   *  curves at the end the hook (`${id}C`, -1..1, + = to the right); then it
   *  presses `${id}Go`. `pinsKey` holds which of the ten pins are standing
   *  ('1'/'0', pin 1 first) so the pad can show them. `modeKey` holds
   *  `bowl:<token>` when the ball is ready. */
  | { kind: 'bowl'; id: string; modeKey: string; pinsKey: string }
  /** Nothing -- the grid is the whole controller (quiz games). */
  | { kind: 'none' };

export interface ButtonControl {
  kind: 'button';
  id: string;
  label: string;
  tone?: ButtonTone;
  /** Round instead of a rounded rectangle. */
  round?: boolean;
  /** StatePatch key whose value replaces `label` once the screen sends it --
   *  how a quiz puts the actual answer text on the A/B/C/D buttons. */
  labelKey?: string;
  /** StatePatch key holding 'X' or 'O' once the square is taken, so the pad
   *  can colour it -- Tic Tac Toe's red X, black O. */
  markKey?: string;
  /** StatePatch key that must be truthy for the button to show at all -- for
   *  buttons that only exist for some players (a vote for each other person). */
  showKey?: string;
}

/** A readout the screen keeps up to date via `state` patches. `from` is the key
 *  in the StatePatch; `label` is the caption above it. */
export interface StatSpec {
  id: string;
  label: string;
  /** Render in the tabular mono face (times, scores). Default: true. */
  mono?: boolean;
}

export interface ControllerLayout {
  /** Up to two readouts in the card under the title. */
  stats?: StatSpec[];
  main: MainControl;
  /** Rows of buttons below the main control. */
  rows?: ButtonControl[][];
  /** StatePatch key holding a line of prompt text (the trivia question). */
  promptKey?: string;
  haptics?: boolean;
}
