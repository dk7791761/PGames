// Pad renders a game's ControllerLayout. The phone mounts it live; the landing
// page mounts it in `preview` mode inside a handset mockup, which is why the
// marketing shots can never show a gamepad the product does not actually ship.

import type { ButtonControl, ControllerLayout } from '@shared/layout';
import type { StatePatch } from '@shared/protocol';
import { BowlPad } from './BowlPad';
import { HandPad } from './HandPad';
import { PadButton } from './PadButton';
import { PuttPad } from './PuttPad';
import { Stick } from './Stick';
import { StrikePad } from './StrikePad';
import { SwipePad } from './SwipePad';
import { TapZone } from './TapZone';
import { Wheel } from './Wheel';
import './pad.css';

export interface PadProps {
  layout: ControllerLayout;
  /** Latest state the screen pushed down. Drives stats, prompt and button text. */
  state: StatePatch;
  /** This seat's color, used for the live accents. */
  accent: string;
  onAxis?: (id: string, value: number) => void;
  onButton?: (id: string, down: boolean) => void;
  /** Render non-interactive, for the marketing mockups. */
  preview?: boolean;
}

const str = (state: StatePatch, key: string | undefined, fallback = ''): string =>
  key && typeof state[key] === 'string' ? (state[key] as string) : fallback;

export function Pad({ layout, state, accent, onAxis, onButton, preview }: PadProps) {
  const axis = preview ? undefined : onAxis;
  const button = preview ? undefined : onButton;
  const prompt = str(state, layout.promptKey);

  return (
    <div
      className={layout.main.kind === 'none' ? 'pad is-grid' : 'pad'}
      style={{ '--seat': accent } as React.CSSProperties}
    >
      {layout.stats && layout.stats.length > 0 && (
        <div className="pad-stats">
          {layout.stats.map((stat) => (
            <div key={stat.id} className="pad-stat">
              <span className="pad-stat-label">{stat.label}</span>
              <span className={stat.mono === false ? 'pad-stat-value' : 'pad-stat-value mono'}>
                {str(state, stat.id, '--')}
              </span>
            </div>
          ))}
        </div>
      )}

      {prompt && <p className="pad-prompt">{prompt}</p>}

      {layout.main.kind !== 'none' && (
        <div className={layout.main.kind === 'swipe' || layout.main.kind === 'strike' || layout.main.kind === 'putt' || layout.main.kind === 'bowl' ? 'pad-main is-swipe' : layout.main.kind === 'hand' ? 'pad-main is-hand' : 'pad-main'}>
          {layout.main.kind === 'wheel' && (
            <Wheel
              id={layout.main.id}
              label={layout.main.label}
              tilt={layout.main.tilt === true}
              accent={accent}
              onAxis={axis}
              preview={preview}
            />
          )}
          {layout.main.kind === 'swipe' && (
            <SwipePad
              id={layout.main.id}
              mode={str(state, layout.main.modeKey, 'wait')}
              accent={accent}
              haptics={layout.haptics !== false}
              onAxis={axis}
              onButton={button}
              preview={preview}
            />
          )}
          {layout.main.kind === 'strike' && (
            <StrikePad
              id={layout.main.id}
              mode={str(state, layout.main.modeKey, 'wait')}
              pos={layout.main.posKey && typeof state[layout.main.posKey] === 'number' ? (state[layout.main.posKey] as number) : undefined}
              accent={accent}
              haptics={layout.haptics !== false}
              onAxis={axis}
              onButton={button}
              preview={preview}
            />
          )}
          {layout.main.kind === 'putt' && (
            <PuttPad
              id={layout.main.id}
              mode={str(state, layout.main.modeKey, 'wait')}
              accent={accent}
              haptics={layout.haptics !== false}
              onAxis={axis}
              onButton={button}
              preview={preview}
            />
          )}
          {layout.main.kind === 'bowl' && (
            <BowlPad
              id={layout.main.id}
              mode={str(state, layout.main.modeKey, 'wait')}
              pins={str(state, layout.main.pinsKey)}
              accent={accent}
              haptics={layout.haptics !== false}
              onAxis={axis}
              onButton={button}
              preview={preview}
            />
          )}
          {layout.main.kind === 'hand' && (
            <HandPad
              id={layout.main.id}
              mode={str(state, layout.main.modeKey, 'wait')}
              hand={str(state, layout.main.handKey)}
              playable={str(state, layout.main.playableKey)}
              top={str(state, layout.main.topKey)}
              color={str(state, layout.main.colorKey)}
              haptics={layout.haptics !== false}
              onAxis={axis}
              onButton={button}
              preview={preview}
            />
          )}
          {layout.main.kind === 'stick' && (
            <Stick
              id={layout.main.id}
              label={layout.main.label}
              accent={accent}
              onAxis={axis}
              preview={preview}
            />
          )}
          {layout.main.kind === 'tap' && (
            <TapZone
              id={layout.main.id}
              label={layout.main.label}
              hint={layout.main.hint}
              accent={accent}
              onButton={button}
              preview={preview}
            />
          )}
        </div>
      )}

      {layout.rows && layout.rows.length > 0 && (
        <div className="pad-rows">
          {layout.rows
            .map((row) => row.filter((control) => !control.showKey || !!state[control.showKey]))
            .filter((row) => row.length > 0)
            .map((row, i) => (
            <div className="pad-row" key={i}>
              {row.map((control) => (
                <PadButton
                  key={control.id}
                  control={control}
                  label={buttonLabel(control, state)}
                  locked={str(state, 'locked') === control.id}
                  mark={control.markKey ? str(state, control.markKey) : undefined}
                  haptics={layout.haptics !== false}
                  onButton={button}
                  preview={preview}
                />
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** A button shows the game's pushed text when it has one (the quiz answers),
 *  and falls back to its declared label otherwise. */
function buttonLabel(control: ButtonControl, state: StatePatch): string {
  return str(state, control.labelKey, control.label) || control.label;
}
