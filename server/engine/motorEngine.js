/**
 * Human Motor & Kinematic Simulator
 *
 * Generates realistic:
 *  - Mouse trajectories using cubic Bezier arcs, ease-in-out bell-curve velocity,
 *    Fitts's law movement duration, physiological tremor, and occasional target overshoot + correction.
 *  - Keystroke streams with bigram rhythm, punctuation hesitation, and realistic QWERTY-adjacent
 *    typos followed by natural reaction pause + Backspace correction.
 */

const ADJACENT_KEYS = {
  a: 'qwsz', b: 'vghn', c: 'xdfv', d: 'erfcxs', e: 'wsdr', f: 'rtgvcd',
  g: 'tyhbvf', h: 'yujnbg', i: 'ujko', j: 'uikmnh', k: 'iolmj', l: 'opk',
  m: 'njk', n: 'bhjm', o: 'iklp', p: 'ol', q: 'wa', r: 'edft', s: 'wedxza',
  t: 'rfgy', u: 'yhji', v: 'cfgb', w: 'qase', x: 'zsdc', y: 'tghu', z: 'asx',
};

const FAST_BIGRAMS = new Set(['th', 'he', 'in', 'er', 'an', 're', 'on', 'at', 'en', 'nd', 'ti', 'es', 'or', 'te', 'of', 'ed', 'is', 'it', 'al', 'ar', 'st', 'to', 'nt', 'ng', 'se', 'ha', 'as', 'ou', 'io', 'le']);

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function cubicBezier(p0, p1, p2, p3, t) {
  const u = 1 - t;
  const tt = t * t;
  const uu = u * u;
  const uuu = uu * u;
  const ttt = tt * t;
  return {
    x: uuu * p0.x + 3 * uu * t * p1.x + 3 * u * tt * p2.x + ttt * p3.x,
    y: uuu * p0.y + 3 * uu * t * p1.y + 3 * u * tt * p2.y + ttt * p3.y,
  };
}

/**
 * Generate a human-like mouse path from (startX, startY) to (targetX, targetY)
 */
export function generateHumanMousePath(startX, startY, targetX, targetY, modifiers = {}) {
  const dx = targetX - startX;
  const dy = targetY - startY;
  const distance = Math.hypot(dx, dy);

  if (distance < 3) {
    return [{ x: Math.round(targetX), y: Math.round(targetY), dt: 20 }];
  }

  // Fitts's law inspired duration (ms)
  const scale = modifiers.mouseDurationScale ?? 1.0;
  const baseDuration = (180 + 115 * Math.log2(distance / 28 + 1)) * scale;
  const durationMs = Math.max(180, Math.min(1450, baseDuration + (Math.random() - 0.5) * 90));

  const steps = Math.max(12, Math.min(48, Math.round(durationMs / 24)));
  const overshootProb = modifiers.overshootProb ?? 0.22;
  const doOvershoot = distance > 80 && Math.random() < overshootProb;

  const endTarget = doOvershoot
    ? {
        x: targetX + (dx / distance) * (10 + Math.random() * 18) + (Math.random() - 0.5) * 8,
        y: targetY + (dy / distance) * (10 + Math.random() * 18) + (Math.random() - 0.5) * 8,
      }
    : { x: targetX, y: targetY };

  // Perpendicular normal for organic arc
  const nx = -dy / distance;
  const ny = dx / distance;
  const arcSign = Math.random() < 0.5 ? 1 : -1;
  const arcAmp = Math.min(95, distance * (0.08 + Math.random() * 0.16)) * arcSign;

  const p0 = { x: startX, y: startY };
  const p1 = {
    x: startX + dx * (0.25 + Math.random() * 0.1) + nx * arcAmp * 0.9,
    y: startY + dy * (0.25 + Math.random() * 0.1) + ny * arcAmp * 0.9,
  };
  const p2 = {
    x: startX + dx * (0.7 + Math.random() * 0.1) + nx * arcAmp * 0.4,
    y: startY + dy * (0.7 + Math.random() * 0.1) + ny * arcAmp * 0.4,
  };

  const points = [];
  const stepDt = durationMs / steps;
  for (let i = 1; i <= steps; i++) {
    const rawT = i / steps;
    const easedT = easeInOutCubic(rawT);
    const pt = cubicBezier(p0, p1, p2, endTarget, easedT);

    // Subtle physiological hand tremor (fades out at target)
    const jitterAmp = (1 - rawT) * 1.4;
    points.push({
      x: Math.round(pt.x + (Math.random() - 0.5) * jitterAmp),
      y: Math.round(pt.y + (Math.random() - 0.5) * jitterAmp),
      dt: Math.round(stepDt * (0.85 + Math.random() * 0.3)),
    });
  }

  // Micro-correction back to exact target after overshoot
  if (doOvershoot) {
    const corrSteps = 6;
    for (let i = 1; i <= corrSteps; i++) {
      const t = easeInOutCubic(i / corrSteps);
      points.push({
        x: Math.round(endTarget.x + (targetX - endTarget.x) * t),
        y: Math.round(endTarget.y + (targetY - endTarget.y) * t),
        dt: i === 1 ? 65 : 22,
      });
    }
  }

  return points;
}

/**
 * Generate a realistic sequence of keystroke events (including typos & corrections)
 * Each event: { type: 'char' | 'backspace', char?: string, delayMs: number, isTypo?: boolean }
 */
export function generateHumanTypingPlan(text, modifiers = {}) {
  const wpm = modifiers.effectiveWpm ?? 58;
  const typoRate = modifiers.typoRate ?? 0.02;
  const baseCharMs = 60000 / (wpm * 5); // avg 5 chars per word

  const events = [];
  const chars = Array.from(text);

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const prev = i > 0 ? chars[i - 1] : '';
    const bigram = (prev + ch).toLowerCase();

    let delay = baseCharMs * (0.72 + Math.random() * 0.65);

    if (FAST_BIGRAMS.has(bigram)) {
      delay *= 0.78;
    } else if (ch === ' ') {
      delay *= 1.12;
    } else if (/[.,!?;:]/.test(ch)) {
      delay *= 1.55;
    } else if (/[A-Z0-9@#$%&*]/.test(ch)) {
      delay *= 1.35;
    }

    // Occasional cognitive micro-pause between words
    if (prev === ' ' && Math.random() < 0.14) {
      delay += 140 + Math.random() * 240;
    }

    // Occasional realistic typo on lowercase letters
    const lower = ch.toLowerCase();
    if (ADJACENT_KEYS[lower] && Math.random() < typoRate) {
      const neighbors = ADJACENT_KEYS[lower];
      const wrongChar = neighbors[Math.floor(Math.random() * neighbors.length)];
      events.push({
        type: 'char',
        char: ch === ch.toUpperCase() ? wrongChar.toUpperCase() : wrongChar,
        delayMs: Math.round(delay),
        isTypo: true,
      });
      // Human notices typo after 140-320ms, hits backspace, pauses briefly, then types right char
      events.push({
        type: 'backspace',
        delayMs: Math.round(160 + Math.random() * 170),
      });
      events.push({
        type: 'char',
        char: ch,
        delayMs: Math.round(baseCharMs * 1.1),
      });
    } else {
      events.push({
        type: 'char',
        char: ch,
        delayMs: Math.round(delay),
      });
    }
  }

  return events;
}

/**
 * Estimate human reading time for a block of text (capped for good interactive UX)
 */
export function calculateReadingDelayMs(wordCount, modifiers = {}) {
  const readingWpm = modifiers.readingWpm ?? 220;
  const rawMs = (wordCount / readingWpm) * 60000;
  // Skim/read realistically between 450ms and 3200ms per step
  return Math.round(Math.max(450, Math.min(3200, rawMs * 0.65)));
}
