/**
 * Punctuation-Free Utterance Classifier (Order / Question / Normal Talk)
 * and User Emotion Analyzer.
 *
 * Designed so that even if the user omits ".", ",", "?", "!" or mixes capitalization,
 * Saide still understands the user's emotion and whether the input is an order,
 * a question, or casual human-to-human talk.
 */

const EMOTION_RULES = [
  {
    emotion: 'sad',
    pattern:
      /\b(?:sad|down|upset|depressed|heartbroken|unhappy|miserable|lonely|hurt|crying|cry|terrible|horrible|awful|bad\s+day|rough\s+day|not\s+okay|not\s+ok|(?:feel|feeling)\s+(?:(?:really|very|so|pretty|super|a\s+bit)\s+)?(?:low|bad)|broken|miss(?:ing)?\s+(?:you|her|him|them))\b|😢|😭|😔|😞|💔/i,
  },
  {
    emotion: 'stressed',
    pattern:
      /\b(?:stressed|anxious|worried|nervous|overwhelmed|panic|panicking|freaking\s+out|pressure|scared|afraid|tense|can'?t\s+handle|cant\s+handle)\b|😰|😨|😟|😫/i,
  },
  {
    emotion: 'angry',
    pattern:
      /\b(?:angry|mad|furious|annoyed|annoying|frustrated|irritated|pissed|hate\s+this|fed\s+up|sick\s+of|ugh)\b|😡|🤬|😠/i,
  },
  {
    emotion: 'tired',
    pattern:
      /\b(?:tired|exhausted|sleepy|drained|worn\s+out|burnt\s+out|need\s+sleep|so\s+weak)\b|😴|🥱|😪/i,
  },
  {
    emotion: 'bored',
    pattern: /\b(?:bored|boring|nothing\s+to\s+do|dull)\b|😑|😒/i,
  },
  {
    emotion: 'excited',
    pattern:
      /\b(?:excited|pumped|hyped|thrilled|can'?t\s+wait|cant\s+wait|omg|yay|woohoo|best\s+day|passed\s+my|got\s+the\s+job|won\s+the)\b|🎉|🥳|🤩|🔥/i,
  },
  {
    emotion: 'happy',
    pattern:
      /\b(?:happy|good|great|awesome|amazing|wonderful|fantastic|blessed|glad|cheerful|joyful|loving\s+it|feeling\s+nice|proud\s+of|feeling\s+good)\b|😊|😄|😁|❤️/i,
  },
  {
    emotion: 'grateful',
    pattern:
      /\b(?:thank|thanks|thank\s+you|thx|grateful|appreciate|you'?re\s+the\s+best|youre\s+the\s+best)\b|🙏/i,
  },
];

const ORDER_START_RE =
  /^(?:please\s+)?(?:give|show|send|fetch|get|find|search|google|look\s+up|add|create|write|save|make|open|close|stop|rest|sleep|take\s+a\s+break|nap|download|review|suggest|recommend|list|explain|define|calculate|bring|grab)\b/i;

const ORDER_POLITE_RE =
  /^(?:can\s+you|could\s+you|would\s+you|will\s+you)\s+(?:please\s+)?(?:give|show|send|fetch|get|find|search|google|look\s+up|add|create|write|save|make|open|download|review|suggest|recommend|list|explain|tell\s+me)\b/i;

const QUESTION_START_RE =
  /^(?:what|whats|what's|who|whos|who's|where|wheres|where's|when|whens|when's|why|how|which|whose|whom|is|are|am|was|were|do|does|did|can|could|will|would|should|have|has|may|might)\b/i;

export function detectUserEmotion(normalizedText = '', rawText = '') {
  const combined = `${normalizedText || ''} ${rawText || ''}`.trim();
  if (!combined) return { emotion: 'neutral', confidence: 0 };

  // Avoid false match when user merely asks factual things like "why is the sky blue" or "sadie sink"
  for (const rule of EMOTION_RULES) {
    const match = combined.match(rule.pattern);
    if (match) {
      return {
        emotion: rule.emotion,
        cue: match[0],
        confidence: 0.85,
      };
    }
  }
  return { emotion: 'neutral', confidence: 0.4 };
}

export function classifyUtterance(normalizedText = '', rawText = '') {
  const text = String(normalizedText || rawText || '').trim();
  const raw = String(rawText || normalizedText || '').trim();
  const noPunct = text.replace(/[.!?,;:।؟]+$/g, '').trim();
  const lower = noPunct.toLowerCase();
  const userEmotion = detectUserEmotion(text, raw);

  let speechAct = 'talk';

  // 1. Order / Command detection (works cleanly without punctuation)
  if (
    ORDER_START_RE.test(lower) ||
    ORDER_POLITE_RE.test(lower) ||
    /\b(?:give\s+me|show\s+me|send\s+me|find\s+me|get\s+me|tell\s+me\s+(?:the\s+)?(?:movie|film|list|weather|news|top|best))\b/i.test(
      lower
    ) ||
    /^(?:i\s+(?:want|need)\s+(?:\d{1,2}\s+|some\s+|more\s+|a\s+|an\s+|the\s+)?(?:images?|photos?|pictures?|pics?|wallpapers?|movies?|locations?|places?|papers?|research))\b/i.test(
      lower
    ) ||
    /^(?:\d{1,2}\s+(?:more|another|next|images?|photos?|pictures?|pics?|wallpapers?|movies?|locations?|papers?))\b/i.test(
      lower
    )
  ) {
    speechAct = 'order';
  }
  // 2. Question detection (even if user omitted the '?' mark!)
  else if (
    /\?\s*$/.test(raw) ||
    /\?\s*$/.test(text) ||
    QUESTION_START_RE.test(lower) ||
    /^(?:tell\s+me\s+(?:what|who|where|when|why|how|which|if|whether|about))\b/i.test(lower)
  ) {
    speechAct = 'question';
  }

  return {
    speechAct,
    userEmotion,
  };
}
