// Kiosk mode's resting screen: gameplay on a loop behind a big QR code. It
// goes away when someone scans in, touches the screen or presses a key.

import { useEffect } from 'react';
import { GAMES } from '@games/registry';
import { exitKioskHref } from './kiosk';

interface AttractProps {
  code: string | null;
  joinUrl: string | null;
  event: { name: string; logo: string | null } | null;
  onDismiss: () => void;
}

export function Attract({ code, joinUrl, event, onDismiss }: AttractProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { e.preventDefault(); onDismiss(); };
    // Capture, so the key that wakes the screen doesn't also do something behind it.
    window.addEventListener('keydown', onKey, { capture: true });
    return () => window.removeEventListener('keydown', onKey, { capture: true });
  }, [onDismiss]);

  return (
    <div className="kio" onPointerDown={(e) => { if (!(e.target as Element).closest('a')) onDismiss(); }}>
      <video className="kio-clip" src="/home/play.mp4" poster="/home/play-poster.jpg" autoPlay muted loop playsInline aria-hidden="true" />
      <div className="kio-shade" aria-hidden="true" />

      <div className="kio-body">
        <div className="kio-copy">
          <span className="kio-kicker">{event?.name || 'PI-GAMING'}</span>
          <h1>Scan to play</h1>
          <p>Your phone is the controller. No app, no sign-up.</p>
          <p className="kio-small">{GAMES.length} games, from penalty shootouts to office trivia.</p>
        </div>
        <div className="kio-qr">
          {joinUrl
            ? <img src={`/qr?data=${encodeURIComponent(joinUrl)}`} alt={`QR code for room ${code}`} />
            : <span className="kio-qr-empty" />}
          <span className="kio-code">{code ? <>Room <b>{code}</b></> : 'Opening a room…'}</span>
        </div>
      </div>

      <div className="kio-foot">
        {event?.logo
          ? <img className="kio-logo" src={event.logo} alt="" />
          : <img className="kio-logo" src="/brand/pi-square-knockout.png" alt="Pi Square Technologies" />}
        <span>Touch the screen or press any key to browse</span>
        <a className="kio-exit" href={exitKioskHref()}>Exit kiosk</a>
      </div>
    </div>
  );
}
