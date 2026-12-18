import React, { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';

export default function WelcomeOverlay({ userName, onStartBrandType, onComplete }) {
  const [phase, setPhase] = useState('center'); // 'center' -> 'docking'

  useEffect(() => {
    const holdTimer = setTimeout(() => {
      setPhase('docking');
      onStartBrandType?.();
    }, 2000);

    const doneTimer = setTimeout(() => {
      onComplete?.();
    }, 2700);

    return () => {
      clearTimeout(holdTimer);
      clearTimeout(doneTimer);
    };
  }, [onStartBrandType, onComplete]);

  return (
    <div
      className={`welcome-cover-overlay ${phase === 'docking' ? 'is-docking' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label="Welcome"
    >
      <div className={`welcome-wish-card ${phase === 'docking' ? 'is-docking' : ''}`}>
        <div className="welcome-badge">
          <Sparkles size={13} /> WELCOME
        </div>
        <h1 className="welcome-title">
          Welcome <span className="welcome-user-highlight">{userName || 'User'}</span>
        </h1>
        <p className="welcome-subtitle">
          Preparing your personal ViewLike Human workspace...
        </p>
      </div>
    </div>
  );
}
