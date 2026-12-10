import React, { useEffect, useState } from 'react';

const MOOD_COLORS = {
  curious: '#22d3ee',
  focused: '#6366f1',
  cheerful: '#10b981',
  excited: '#f59e0b',
  tired: '#94a3b8',
  sleepy: '#64748b',
  frustrated: '#ef4444',
  bored: '#a78bfa',
  calm: '#38bdf8',
};

export default function Avatar({
  mood = 'calm',
  activity = 'awake_idle',
  cursor = { x: 480, y: 280 },
  speaking = false,
  voiceGender = 'female',
}) {
  const [blinking, setBlinking] = useState(false);

  // Natural irregular human blinking every 2.5 - 5.5 seconds
  useEffect(() => {
    let timer;
    const scheduleBlink = () => {
      const delay = 2200 + Math.random() * 3400;
      timer = setTimeout(() => {
        setBlinking(true);
        setTimeout(() => {
          setBlinking(false);
          scheduleBlink();
        }, 140);
      }, delay);
    };
    scheduleBlink();
    return () => clearTimeout(timer);
  }, []);

  const ringColor = MOOD_COLORS[mood] || '#6366f1';
  const isSleeping = activity === 'sleeping' || mood === 'sleepy';

  // Eye gaze follows cursor in the browser viewport
  const gazeX = ((cursor.x - 480) / 480) * 4.2;
  const gazeY = ((cursor.y - 280) / 280) * 3.0;

  // Mouth path by mood
  let mouthPath = 'M 38 64 Q 50 70 62 64'; // calm slight smile
  if (speaking) {
    mouthPath = 'M 40 62 Q 50 73 60 62 Q 50 58 40 62';
  } else if (mood === 'cheerful' || mood === 'excited') {
    mouthPath = 'M 36 62 Q 50 75 64 62';
  } else if (mood === 'frustrated') {
    mouthPath = 'M 38 68 Q 50 61 62 68';
  } else if (mood === 'bored' || mood === 'tired') {
    mouthPath = 'M 40 65 L 60 65';
  } else if (mood === 'focused' || activity === 'thinking') {
    mouthPath = 'M 42 65 Q 50 64 58 66';
  } else if (isSleeping) {
    mouthPath = 'M 44 65 Q 50 68 56 65';
  }

  // Eyebrow tilt by mood
  const leftBrowY = mood === 'curious' ? 35 : mood === 'frustrated' ? 40 : 38;
  const rightBrowY = mood === 'curious' ? 37 : mood === 'frustrated' ? 40 : 38;

  return (
    <div style={{ position: 'relative', width: 78, height: 78, flexShrink: 0 }}>
      <svg viewBox="0 0 100 100" width="78" height="78">
        <defs>
          <radialGradient id="faceGlow" cx="50%" cy="40%" r="60%">
            <stop offset="0%" stopColor="#fde6c4" />
            <stop offset="100%" stopColor="#f3c593" />
          </radialGradient>
        </defs>

        {/* Ambient mood halo */}
        <circle cx="50" cy="50" r="46" fill="#0d1322" stroke={ringColor} strokeWidth="3" />

        {/* Hair back */}
        {voiceGender === 'male' ? (
          <path d="M 24 44 C 24 21, 76 21, 76 44 L 75 48 C 68 35, 32 35, 25 48 Z" fill="#2c2440" />
        ) : (
          <path d="M 20 48 C 18 20, 82 20, 80 48 L 82 62 C 75 50, 25 50, 18 62 Z" fill="#2c2440" />
        )}

        {/* Face */}
        <ellipse cx="50" cy="52" rx="25" ry="27" fill="url(#faceGlow)" />

        {/* Hair bangs */}
        {voiceGender === 'male' ? (
          <path d="M 26 39 C 32 24, 68 24, 74 39 C 65 30, 48 29, 36 33 C 31 35, 28 37, 26 39 Z" fill="#2c2440" />
        ) : (
          <path d="M 25 42 C 30 24, 70 24, 75 42 C 66 32, 48 31, 35 37 C 30 39, 27 41, 25 42 Z" fill="#2c2440" />
        )}

        {/* Eyebrows */}
        <path
          d={`M 33 ${leftBrowY} Q 39 ${mood === 'frustrated' ? 42 : 34} 44 ${mood === 'frustrated' ? 42 : 38}`}
          stroke="#2c2440"
          strokeWidth="2.4"
          fill="none"
          strokeLinecap="round"
        />
        <path
          d={`M 56 ${mood === 'frustrated' ? 42 : 38} Q 61 ${mood === 'frustrated' ? 42 : 34} 67 ${rightBrowY}`}
          stroke="#2c2440"
          strokeWidth="2.4"
          fill="none"
          strokeLinecap="round"
        />

        {/* Eyes */}
        {blinking || isSleeping ? (
          <>
            <path d="M 34 48 Q 39 51 44 48" stroke="#1e293b" strokeWidth="2.3" fill="none" strokeLinecap="round" />
            <path d="M 56 48 Q 61 51 66 48" stroke="#1e293b" strokeWidth="2.3" fill="none" strokeLinecap="round" />
          </>
        ) : (
          <>
            <ellipse cx="39" cy="48" rx="5.2" ry="4.8" fill="#ffffff" />
            <ellipse cx="61" cy="48" rx="5.2" ry="4.8" fill="#ffffff" />
            <circle cx={39 + gazeX} cy={48 + gazeY} r="2.7" fill="#1e293b" />
            <circle cx={61 + gazeX} cy={48 + gazeY} r="2.7" fill="#1e293b" />
            <circle cx={40 + gazeX} cy={46.8 + gazeY} r="0.9" fill="#ffffff" />
            <circle cx={62 + gazeX} cy={46.8 + gazeY} r="0.9" fill="#ffffff" />
          </>
        )}

        {/* Cheeks when cheerful/excited */}
        {(mood === 'cheerful' || mood === 'excited') && (
          <>
            <ellipse cx="32" cy="57" rx="4" ry="2.2" fill="#fb7185" opacity="0.35" />
            <ellipse cx="68" cy="57" rx="4" ry="2.2" fill="#fb7185" opacity="0.35" />
          </>
        )}

        {/* Mouth */}
        <path
          d={mouthPath}
          stroke="#7c2d12"
          strokeWidth="2.4"
          fill={speaking ? '#991b1b' : 'none'}
          strokeLinecap="round"
        />
      </svg>
    </div>
  );
}
