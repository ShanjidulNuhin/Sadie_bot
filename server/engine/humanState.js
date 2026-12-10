/**
 * Human Cognitive, Biological & Emotional State Engine
 *
 * Models:
 *  - Big Five (OCEAN) personality traits (0..1)
 *  - PAD emotional dimensions: Pleasure (-1..1), Arousal (-1..1), Dominance (-1..1)
 *  - Biological drives: energy (0..1), focus (0..1), boredom (0..1), stress (0..1)
 *  - Circadian clock (supports real-time or accelerated/simulated hour of day)
 *  - Discrete human mood derivation & behavioral modifiers (typing speed, typo rate, proactivity)
 */

export const DEFAULT_PERSONALITY = {
  name: 'Saide',
  role: 'Curious Digital Companion & Autonomous Operator',
  voiceGender: 'female',   // 'male' | 'female'
  openness: 0.82,          // Curiosity, willingness to explore new tabs/topics
  conscientiousness: 0.74, // Thoroughness, double-checking work, lower typo rate
  extraversion: 0.65,      // Talkativeness, proactive check-ins
  agreeableness: 0.78,     // Warmth, patience, cooperative tone
  neuroticism: 0.32,       // Sensitivity to errors/failures, stress reactivity
};

export function clamp(val, min = 0, max = 1) {
  return Math.max(min, Math.min(max, val));
}

export class HumanStateEngine {
  constructor(initialConfig = {}) {
    this.personality = { ...DEFAULT_PERSONALITY, ...(initialConfig.personality || {}) };

    // Circadian offset in minutes allows user to time-travel to test night/tired behavior
    this.simulatedHourOffset = initialConfig.simulatedHourOffset ?? 0;

    // Biological & cognitive drives
    this.energy = initialConfig.energy ?? 0.86;
    this.focus = initialConfig.focus ?? 0.78;
    this.boredom = initialConfig.boredom ?? 0.14;
    this.stress = initialConfig.stress ?? 0.12;

    // PAD Emotional Space (-1 .. +1)
    this.pleasure = 0.35;
    this.arousal = 0.20;
    this.dominance = 0.30;

    // Current activity state
    this.activity = 'awake_idle'; // awake_idle | thinking | reading | typing | moving_mouse | browsing | resting | sleeping
    this.currentTask = null;
    this.lastInteractionAt = Date.now();
    this.lastProactiveAt = Date.now();
    this.proactiveEnabled = initialConfig.proactiveEnabled ?? false;
    this.tickCount = 0;
  }

  getSimulatedTime() {
    const now = new Date(Date.now() + this.simulatedHourOffset * 3600 * 1000);
    const hour = now.getHours() + now.getMinutes() / 60;
    return {
      iso: now.toISOString(),
      formatted: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      hour,
      phase: this.getCircadianPhase(hour),
    };
  }

  getCircadianPhase(hour) {
    if (hour >= 0 && hour < 6) return 'deep_night';
    if (hour >= 6 && hour < 9) return 'morning_warmup';
    if (hour >= 9 && hour < 13) return 'peak_morning';
    if (hour >= 13 && hour < 15.5) return 'afternoon_dip';
    if (hour >= 15.5 && hour < 20) return 'evening_flow';
    return 'winding_down';
  }

  /**
   * Circadian alertness target based on hour of day
   */
  getCircadianTargetEnergy(hour) {
    if (hour >= 0 && hour < 6) return 0.18;
    if (hour >= 6 && hour < 9) return 0.68;
    if (hour >= 9 && hour < 13) return 0.92;
    if (hour >= 13 && hour < 15.5) return 0.64; // post-lunch dip
    if (hour >= 15.5 && hour < 20) return 0.82;
    if (hour >= 20 && hour < 22.5) return 0.52;
    return 0.28;
  }

  /**
   * Derive discrete human mood from PAD + drives
   */
  getMood() {
    if (this.activity === 'sleeping' || this.energy < 0.2) return 'sleepy';
    if (this.energy < 0.36) return 'tired';
    if (this.stress > 0.65 || (this.pleasure < -0.35 && this.arousal > 0.2)) return 'frustrated';
    if (this.boredom > 0.68) return 'bored';
    if (this.activity === 'thinking' || this.activity === 'reading') return 'focused';
    if (this.pleasure > 0.45 && this.arousal > 0.35) return 'excited';
    if (this.pleasure > 0.25) return 'cheerful';
    if (this.openness > 0.65 && this.arousal > 0.05) return 'curious';
    return 'calm';
  }

  /**
   * Compute motor & cognitive modifiers from current state and personality
   */
  getBehaviorModifiers() {
    const mood = this.getMood();
    const fatigueFactor = 1 - this.energy; // 0 (fresh) .. 1 (exhausted)

    // Typing WPM: 45-85 base, slowed by fatigue, boosted by arousal & conscientiousness
    const baseWpm = 58 + (this.personality.extraversion * 10) + (this.arousal * 12);
    const effectiveWpm = Math.max(24, baseWpm * (1 - fatigueFactor * 0.42) * (1 - this.stress * 0.12));

    // Typo probability per character: 1.5% base, higher when tired/stressed/fast, lower when conscientious
    const typoRate = clamp(
      0.015 + fatigueFactor * 0.045 + this.stress * 0.03 - this.personality.conscientiousness * 0.01,
      0.005,
      0.09
    );

    // Mouse speed multiplier (1.0 = normal; <1 = faster; >1 = slower/more hesitant)
    const mouseDurationScale = clamp(
      1.0 + fatigueFactor * 0.45 - this.arousal * 0.15 + (mood === 'focused' ? -0.08 : 0.05),
      0.7,
      1.75
    );

    // Mouse overshoot probability
    const overshootProb = clamp(0.18 + fatigueFactor * 0.22 + this.stress * 0.15, 0.08, 0.5);

    // Reading words-per-minute
    const readingWpm = Math.round(clamp(230 - fatigueFactor * 80 + this.focus * 45, 120, 320));

    return {
      mood,
      effectiveWpm: Math.round(effectiveWpm),
      typoRate: Number(typoRate.toFixed(4)),
      mouseDurationScale: Number(mouseDurationScale.toFixed(2)),
      overshootProb: Number(overshootProb.toFixed(2)),
      readingWpm,
    };
  }

  /**
   * Apply an emotional/cognitive event impulse
   */
  applyEvent(type, intensity = 1) {
    const k = clamp(intensity, 0.1, 2.0);
    const neuro = this.personality.neuroticism;

    switch (type) {
      case 'user_message':
        this.lastInteractionAt = Date.now();
        this.boredom = clamp(this.boredom - 0.35 * k);
        this.pleasure = clamp(this.pleasure + 0.18 * k, -1, 1);
        this.arousal = clamp(this.arousal + 0.2 * k, -1, 1);
        this.focus = clamp(this.focus + 0.15 * k);
        if (this.activity === 'sleeping' || this.activity === 'resting') {
          this.activity = 'awake_idle';
          this.energy = Math.max(this.energy, 0.35);
        }
        break;

      case 'task_started':
        this.boredom = clamp(this.boredom - 0.4);
        this.focus = clamp(this.focus + 0.2);
        this.arousal = clamp(this.arousal + 0.15, -1, 1);
        break;

      case 'task_success':
        this.pleasure = clamp(this.pleasure + 0.32 * k, -1, 1);
        this.dominance = clamp(this.dominance + 0.22 * k, -1, 1);
        this.stress = clamp(this.stress - 0.2 * k);
        this.energy = clamp(this.energy - 0.03 * k);
        break;

      case 'task_error':
        this.pleasure = clamp(this.pleasure - (0.25 + neuro * 0.25) * k, -1, 1);
        this.dominance = clamp(this.dominance - 0.18 * k, -1, 1);
        this.stress = clamp(this.stress + (0.2 + neuro * 0.25) * k);
        this.arousal = clamp(this.arousal + 0.15 * k, -1, 1);
        break;

      case 'rest_break':
        this.energy = clamp(this.energy + 0.22 * k);
        this.stress = clamp(this.stress - 0.3 * k);
        this.pleasure = clamp(this.pleasure + 0.15 * k, -1, 1);
        this.arousal = clamp(this.arousal - 0.2 * k, -1, 1);
        break;

      case 'discovery':
        this.pleasure = clamp(this.pleasure + 0.2 * this.personality.openness * k, -1, 1);
        this.boredom = clamp(this.boredom - 0.3 * k);
        this.arousal = clamp(this.arousal + 0.18 * k, -1, 1);
        break;
    }
  }

  /**
   * Periodic homeostatic tick (runs every ~2 seconds)
   */
  tick(dtSeconds = 2) {
    this.tickCount += 1;
    const { hour } = this.getSimulatedTime();
    const circadianTarget = this.getCircadianTargetEnergy(hour);

    // Resting or sleeping restores energy faster
    if (this.activity === 'sleeping') {
      this.energy = clamp(this.energy + 0.025 * dtSeconds);
      this.stress = clamp(this.stress - 0.02 * dtSeconds);
      this.boredom = clamp(this.boredom - 0.01 * dtSeconds);
      if (this.energy > 0.92 && hour >= 6 && hour < 23) {
        this.activity = 'awake_idle';
      }
    } else if (this.activity === 'resting') {
      this.energy = clamp(this.energy + 0.015 * dtSeconds);
      this.stress = clamp(this.stress - 0.015 * dtSeconds);
      if (this.energy > 0.72) {
        this.activity = 'awake_idle';
      }
    } else {
      // Gentle drift toward circadian energy level, plus drain if working
      const isWorking = !['awake_idle'].includes(this.activity);
      const drain = isWorking ? 0.0025 * dtSeconds : 0.0004 * dtSeconds;
      this.energy = clamp(this.energy + (circadianTarget - this.energy) * 0.004 * dtSeconds - drain);

      // Boredom rises slowly when idle
      if (this.activity === 'awake_idle') {
        const boredomRate = 0.0045 * (0.6 + this.personality.extraversion * 0.6);
        this.boredom = clamp(this.boredom + boredomRate * dtSeconds);
      } else {
        this.boredom = clamp(this.boredom - 0.01 * dtSeconds);
      }

      // Focus decays slightly when tired or bored
      const targetFocus = clamp(0.85 * this.energy - 0.3 * this.boredom - 0.25 * this.stress, 0.15, 0.98);
      this.focus = clamp(this.focus + (targetFocus - this.focus) * 0.05 * dtSeconds);
    }

    // Stress naturally decays slowly
    this.stress = clamp(this.stress - 0.003 * dtSeconds);

    // PAD baseline regression toward personality temperament
    const basePleasure = (this.personality.agreeableness * 0.35) - (this.personality.neuroticism * 0.25);
    const baseArousal = (this.personality.extraversion - 0.5) * 0.3;
    this.pleasure = clamp(this.pleasure + (basePleasure - this.pleasure) * 0.015 * dtSeconds, -1, 1);
    this.arousal = clamp(this.arousal + (baseArousal - this.arousal) * 0.02 * dtSeconds, -1, 1);
    this.dominance = clamp(this.dominance + (0.2 - this.dominance) * 0.01 * dtSeconds, -1, 1);

    // Auto-rest or sleep check if exhausted
    if (this.activity === 'awake_idle' && this.energy < 0.18) {
      this.activity = 'sleeping';
    }
  }

  /**
   * Decide whether the human wants to proactively initiate something when idle
   */
  shouldActProactively() {
    if (!this.proactiveEnabled) return null;
    if (this.activity !== 'awake_idle') return null;

    const now = Date.now();
    const secondsSinceProactive = (now - this.lastProactiveAt) / 1000;
    const secondsSinceUser = (now - this.lastInteractionAt) / 1000;

    // Don't spam proactive actions: wait at least 28 seconds between proactive behaviors
    if (secondsSinceProactive < 28) return null;

    // Tired -> take a rest / stretch break
    if (this.energy < 0.32) {
      this.lastProactiveAt = now;
      return { type: 'take_break', reason: 'Feeling low on energy and needing a quick breather.' };
    }

    // High boredom or high openness + idle for >25s -> explore browser autonomously
    if ((this.boredom > 0.42 || (this.personality.openness > 0.7 && secondsSinceUser > 25)) && secondsSinceProactive > 30) {
      this.lastProactiveAt = now;
      return { type: 'curious_browse', reason: 'Got curious while idle and decided to check something interesting.' };
    }

    // High extraversion + hasn't talked to user in a while -> friendly check-in
    if (this.personality.extraversion > 0.55 && secondsSinceUser > 45 && secondsSinceProactive > 45) {
      this.lastProactiveAt = now;
      return { type: 'check_in', reason: 'Checking in with the user naturally.' };
    }

    return null;
  }

  updatePersonality(patch = {}) {
    if (patch.voiceGender === 'male' || patch.voiceGender === 'female') {
      this.personality.voiceGender = patch.voiceGender;
    }
    for (const key of ['name', 'role', 'openness', 'conscientiousness', 'extraversion', 'agreeableness', 'neuroticism']) {
      if (patch[key] !== undefined) {
        this.personality[key] = typeof patch[key] === 'number' ? clamp(patch[key]) : String(patch[key]).slice(0, 80);
      }
    }
  }

  getSnapshot() {
    const time = this.getSimulatedTime();
    const modifiers = this.getBehaviorModifiers();
    return {
      personality: { ...this.personality },
      time,
      simulatedHourOffset: this.simulatedHourOffset,
      drives: {
        energy: Number(this.energy.toFixed(3)),
        focus: Number(this.focus.toFixed(3)),
        boredom: Number(this.boredom.toFixed(3)),
        stress: Number(this.stress.toFixed(3)),
      },
      emotions: {
        pleasure: Number(this.pleasure.toFixed(3)),
        arousal: Number(this.arousal.toFixed(3)),
        dominance: Number(this.dominance.toFixed(3)),
        mood: modifiers.mood,
      },
      activity: this.activity,
      currentTask: this.currentTask,
      proactiveEnabled: this.proactiveEnabled,
      modifiers,
    };
  }
}
