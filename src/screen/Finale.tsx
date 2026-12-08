// The end of a set: the podium, the awards, and a recap image to share.

import { useEffect, useMemo, useState } from 'react';
import type { Award, PartyRow } from '@shared/protocol';
import { downloadBlob, drawRecap } from './recap';

interface FinaleProps {
  event: string | null;
  standings: PartyRow[];
  awards: Award[];
  games: string[];
  onRoom: () => void;
  onHome: () => void;
}

export function Finale({ event, standings, awards, games, onRoom, onHome }: FinaleProps) {
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onRoom(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onRoom]);

  // Confetti: a fixed scatter so it doesn't reshuffle on every render.
  const confetti = useMemo(() => Array.from({ length: 46 }, (_, i) => ({
    left: (i * 37) % 100,
    delay: (i * 0.27) % 3.2,
    dur: 3.2 + ((i * 13) % 20) / 10,
    color: ['#ED1C24', '#ffffff', '#F5A623', '#35E0E8', '#7C4DFF'][i % 5],
    tilt: (i * 47) % 360,
  })), []);

  const podium = [standings[1], standings[0], standings[2]];

  const save = async () => {
    setSaving(true);
    const blob = await drawRecap({ event, standings, awards, games });
    setSaving(false);
    if (!blob) { setNote("Couldn't make the image on this browser."); return; }
    downloadBlob(blob, `pi-gaming-recap-${new Date().toISOString().slice(0, 10)}.png`);
    setNote('Saved. Share it in your team chat.');
  };

  return (
    <div className="fin" role="dialog" aria-modal="true" aria-label="Game night results">
      <div className="fin-confetti" aria-hidden="true">
        {confetti.map((c, i) => (
          <i key={i} style={{ left: `${c.left}%`, animationDelay: `${c.delay}s`, animationDuration: `${c.dur}s`, background: c.color, transform: `rotate(${c.tilt}deg)` }} />
        ))}
      </div>

      <div className="fin-card">
        <span className="fin-kicker">{event || 'Game night'} · results</span>
        <h2>{standings[0] ? `${standings[0].name} wins the night` : 'The set is over'}</h2>

        <div className="fin-podium">
          {podium.map((p, i) => {
            const place = [2, 1, 3][i]!;
            return (
              <div key={place} className={`fin-step fin-step--${place}`}>
                {p ? (
                  <>
                    <span className="fin-name"><i style={{ background: p.color }} />{p.name}</span>
                    <div className="fin-block">
                      <b>{place}</b>
                      <span>{p.points} pts</span>
                    </div>
                  </>
                ) : <div className="fin-block is-empty" />}
              </div>
            );
          })}
        </div>

        {awards.length > 0 && (
          <ul className="fin-awards">
            {awards.map((a) => (
              <li key={a.title}>
                <span className="fin-award-title">{a.title}</span>
                <span className="fin-award-name"><i style={{ background: a.color }} />{a.name}</span>
                <span className="fin-award-detail">{a.detail}</span>
              </li>
            ))}
          </ul>
        )}

        <div className="fin-actions">
          <button className="fin-primary" onClick={save} disabled={saving} data-nav-default>
            {saving ? 'Making the image…' : 'Download recap'}
          </button>
          <button className="fin-secondary" onClick={onRoom}>Back to the room</button>
          <button className="fin-secondary" onClick={onHome}>Back to games</button>
        </div>
        {note && <p className="fin-note" role="status">{note}</p>}
      </div>
    </div>
  );
}
