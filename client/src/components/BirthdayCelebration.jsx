import React, { useEffect, useMemo, useRef } from 'react';
import { Cake, PartyPopper, Sparkles } from 'lucide-react';

function getOrdinalSuffix(num) {
  if (!Number.isFinite(num) || num <= 0) return '';
  const mod100 = num % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${num}th`;
  switch (num % 10) {
    case 1:
      return `${num}st`;
    case 2:
      return `${num}nd`;
    case 3:
      return `${num}rd`;
    default:
      return `${num}th`;
  }
}

export default function BirthdayCelebration({ userName, age, birthDateFormatted, onDismiss }) {
  const armedRef = useRef(false);

  const confettiPieces = useMemo(
    () =>
      Array.from({ length: 28 }, (_, i) => ({
        id: i,
        left: `${(i * 3.7 + (i % 5) * 2) % 98}%`,
        delay: `${(i % 7) * 0.32}s`,
        duration: `${3.6 + (i % 5) * 0.55}s`,
        color: ['#f472b6', '#22d3ee', '#facc15', '#818cf8', '#34d399', '#fb7185'][i % 6],
        size: 8 + (i % 4) * 3,
      })),
    []
  );

  // Brief 180ms arming delay so the click/Enter that submitted Login does not instantly close the wish
  useEffect(() => {
    armedRef.current = false;
    const timer = setTimeout(() => {
      armedRef.current = true;
    }, 180);

    const handleKeyDown = (e) => {
      if (!armedRef.current) return;
      e.preventDefault();
      onDismiss?.();
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [onDismiss]);

  const handleMouseAction = () => {
    if (!armedRef.current) return;
    onDismiss?.();
  };

  const ageHeadline =
    typeof age === 'number' && age > 0
      ? `Happy ${getOrdinalSuffix(age)} Birthday, ${userName || 'Friend'}!`
      : `Happy Birthday, ${userName || 'Friend'}!`;

  return (
    <div
      className="birthday-cover-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Birthday Celebration"
      onMouseDown={handleMouseAction}
    >
      <div className="birthday-confetti-layer" aria-hidden="true">
        {confettiPieces.map((p) => (
          <span
            key={p.id}
            className="birthday-confetti-piece"
            style={{
              left: p.left,
              animationDelay: p.delay,
              animationDuration: p.duration,
              backgroundColor: p.color,
              width: p.size,
              height: p.size * 1.45,
            }}
          />
        ))}
      </div>

      <div className="birthday-wish-card">
        <div className="birthday-icon-ring">
          <Cake size={40} />
        </div>

        <div className="birthday-pill">
          <PartyPopper size={14} /> SPECIAL BIRTHDAY CELEBRATION <Sparkles size={14} />
        </div>

        <h1 className="birthday-title">{ageHeadline}</h1>

        {birthDateFormatted && (
          <div className="birthday-date-tag">Born on {birthDateFormatted}</div>
        )}

        <p className="birthday-message">
          Warmest birthday wishes from Saide! Wishing you endless happiness, good health,
          wonderful discoveries, and a bright year ahead. Today is all about celebrating you —
          Party Mode is ready for your whole day!
        </p>

        <div className="birthday-continue-hint">
          Click anywhere with your mouse or press any key to enter Party Mode
        </div>
      </div>
    </div>
  );
}
