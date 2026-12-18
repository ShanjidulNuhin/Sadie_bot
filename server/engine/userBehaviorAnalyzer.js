/**
 * User Behavior, Mentality & Interest Analytics Engine
 *
 * Continuously learns from the user's chatting style, emotional trajectory,
 * orders vs questions vs casual talk, and recurring topics/media views
 * to infer mentality, communication behavior, and what the user shows most interest in.
 */

const CATEGORY_LABELS = {
  visual_images: 'Images & Visuals',
  research: 'Academic Research',
  entertainment: 'Movies, Celebrities & Entertainment',
  tech_science: 'Tech, AI & Science',
  places_daily: 'Places, Weather & Daily Info',
  personal_chat: 'Personal & Casual Chat',
};

export function createEmptyBehaviorProfile() {
  return {
    totalMessages: 0,
    totalWords: 0,
    speechActs: { order: 0, question: 0, talk: 0 },
    emotions: {
      neutral: 0,
      happy: 0,
      excited: 0,
      sad: 0,
      stressed: 0,
      angry: 0,
      tired: 0,
      bored: 0,
      grateful: 0,
    },
    recentEmotions: [],
    politenessCount: 0,
    punctuationOmittedCount: 0,
    categories: {
      visual_images: 0,
      research: 0,
      entertainment: 0,
      tech_science: 0,
      places_daily: 0,
      personal_chat: 0,
    },
    topics: [], // [{ key, topic, category, count, views, lastSeenAt }]
    updatedAt: null,
  };
}

export function normalizeBehaviorProfile(raw) {
  const base = createEmptyBehaviorProfile();
  if (!raw || typeof raw !== 'object') return base;
  return {
    ...base,
    ...raw,
    speechActs: { ...base.speechActs, ...(raw.speechActs || {}) },
    emotions: { ...base.emotions, ...(raw.emotions || {}) },
    categories: { ...base.categories, ...(raw.categories || {}) },
    recentEmotions: Array.isArray(raw.recentEmotions) ? raw.recentEmotions.slice(0, 12) : [],
    topics: Array.isArray(raw.topics) ? raw.topics.slice(0, 40) : [],
  };
}

function inferDomainCategory(text, actionType = null) {
  const low = String(text || '').toLowerCase();
  if (actionType === 'search_and_read' || /\b(research|paper|papers|scholar|arxiv|dataset|accuracy|methodology)\b/i.test(low)) {
    return 'research';
  }
  if (actionType === 'fetch_image' || /\b(image|images|photo|photos|picture|pictures|pic|pics|wallpaper)\b/i.test(low)) {
    return 'visual_images';
  }
  if (/\b(movie|movies|film|films|actress|actor|song|songs|music|album|netflix|celebrity|cinema|horror|comedy)\b/i.test(low)) {
    return 'entertainment';
  }
  if (/\b(ai|artificial intelligence|machine learning|deep learning|neural|coding|programming|software|python|javascript|react|space|quantum|physics|science|computer|robot)\b/i.test(low)) {
    return 'tech_science';
  }
  if (/\b(weather|temperature|forecast|rain|location|locations|places|city|country|bangladesh|dhaka|travel|news|population|capital)\b/i.test(low)) {
    return 'places_daily';
  }
  return 'personal_chat';
}

function upsertTopicInterest(profile, rawTopic, category, weight = 1, isView = false) {
  const cleanTopic = String(rawTopic || '').trim();
  if (!cleanTopic || cleanTopic.length < 2) return;
  if (/^(?:more|another|that|this|it|yes|no|ok|okay|hi|hello|hey)$/i.test(cleanTopic)) return;

  const key = cleanTopic.toLowerCase();
  const nowIso = new Date().toISOString();
  const existing = profile.topics.find((t) => t.key === key);
  if (existing) {
    existing.count = Number(existing.count || 0) + weight;
    if (isView) existing.views = Number(existing.views || 0) + 1;
    if (cleanTopic.length >= existing.topic.length && /[A-Z]/.test(cleanTopic)) {
      existing.topic = cleanTopic;
    }
    if (category && category !== 'personal_chat') {
      existing.category = category;
    }
    existing.lastSeenAt = nowIso;
  } else {
    profile.topics.unshift({
      key,
      topic: cleanTopic,
      category: category || 'personal_chat',
      count: weight,
      views: isView ? 1 : 0,
      lastSeenAt: nowIso,
    });
  }

  profile.topics.sort((a, b) => (b.count + (b.views || 0) * 1.2) - (a.count + (a.views || 0) * 1.2));
  if (profile.topics.length > 40) {
    profile.topics = profile.topics.slice(0, 40);
  }
}

export function recordChatInteraction(
  rawProfile,
  {
    rawText = '',
    normalizedText = '',
    speechAct = 'talk',
    userEmotion = 'neutral',
    actionType = null,
    topic = null,
    weight = 1,
  } = {}
) {
  const profile = normalizeBehaviorProfile(rawProfile);
  const text = String(normalizedText || rawText || '').trim();
  const raw = String(rawText || normalizedText || '').trim();
  if (!text) return profile;

  const words = text.split(/\s+/).filter(Boolean);
  profile.totalMessages += 1;
  profile.totalWords += words.length;

  const actKey = speechAct === 'order' || speechAct === 'question' ? speechAct : 'talk';
  profile.speechActs[actKey] = (profile.speechActs[actKey] || 0) + 1;

  const emoKey = profile.emotions[userEmotion] !== undefined ? userEmotion : 'neutral';
  profile.emotions[emoKey] = (profile.emotions[emoKey] || 0) + 1;
  if (emoKey !== 'neutral') {
    profile.recentEmotions.unshift({
      emotion: emoKey,
      sample: raw.slice(0, 60),
      timestamp: new Date().toISOString(),
    });
    profile.recentEmotions = profile.recentEmotions.slice(0, 12);
  }

  if (/\b(?:please|thank|thanks|thank you|thx|appreciate|kindly)\b/i.test(text)) {
    profile.politenessCount += 1;
  }
  if (words.length >= 4 && !/[.,?!।؟]$/.test(raw)) {
    profile.punctuationOmittedCount += 1;
  }

  const category = inferDomainCategory(text, actionType);
  profile.categories[category] = (profile.categories[category] || 0) + weight;

  // Secondary domain boost (e.g. searching celebrity/movie images also builds entertainment interest)
  if (category === 'visual_images' && /\b(sadie sink|actor|actress|movie|film|singer|stranger things)\b/i.test(`${text} ${topic || ''}`)) {
    profile.categories.entertainment = (profile.categories.entertainment || 0) + 0.6;
  }
  if (category === 'research' && /\b(ai|llm|neural|cnn|rag|deep learning|machine learning|computer)\b/i.test(`${text} ${topic || ''}`)) {
    profile.categories.tech_science = (profile.categories.tech_science || 0) + 0.7;
  }

  if (topic) {
    upsertTopicInterest(profile, topic, category, Math.max(1, Math.min(3, weight)), false);
  }

  profile.updatedAt = new Date().toISOString();
  return profile;
}

export function recordMediaView(rawProfile, { topic, kind = 'image', count = 1 } = {}) {
  const profile = normalizeBehaviorProfile(rawProfile);
  const category = kind === 'research' ? 'research' : 'visual_images';
  profile.categories[category] = (profile.categories[category] || 0) + Math.max(1, count * 0.8);
  if (topic) {
    upsertTopicInterest(profile, topic, category, Math.max(1, count), true);
  }
  profile.updatedAt = new Date().toISOString();
  return profile;
}

export function computeBehaviorSummary(rawProfile) {
  const profile = normalizeBehaviorProfile(rawProfile);
  const total = Math.max(1, profile.totalMessages);
  const avgWords = Number((profile.totalWords / total).toFixed(1));

  const orderShare = profile.speechActs.order / total;
  const questionShare = profile.speechActs.question / total;
  const talkShare = profile.speechActs.talk / total;

  // Dominant emotional pattern
  const nonNeutralEmotions = Object.entries(profile.emotions)
    .filter(([k, v]) => k !== 'neutral' && v > 0)
    .sort((a, b) => b[1] - a[1]);
  const dominantEmotion = nonNeutralEmotions[0]?.[0] || 'calm';

  const positiveCount = (profile.emotions.happy || 0) + (profile.emotions.excited || 0) + (profile.emotions.grateful || 0);
  const strainCount = (profile.emotions.sad || 0) + (profile.emotions.stressed || 0) + (profile.emotions.angry || 0) + (profile.emotions.tired || 0);
  const recentStrain = profile.recentEmotions
    .slice(0, 4)
    .filter((e) => ['sad', 'stressed', 'angry', 'tired'].includes(e.emotion)).length;

  // Compute trait scores 0..100
  const curiosity = Math.min(
    100,
    Math.round((questionShare * 70 + ((profile.categories.research + profile.categories.tech_science) / Math.max(1, total * 1.5)) * 45) * 100) / 100 + 25
  );
  const directness = Math.min(
    100,
    Math.round(orderShare * 75 + (avgWords <= 6 ? 25 : avgWords <= 10 ? 14 : 5))
  );
  const positivity = Math.max(
    15,
    Math.min(100, Math.round(58 + ((positiveCount - strainCount) / Math.max(1, positiveCount + strainCount + 1)) * 42))
  );
  const calmness = Math.max(
    20,
    Math.min(100, Math.round(84 - recentStrain * 14 - (strainCount / total) * 35))
  );
  const socialWarmth = Math.min(
    100,
    Math.round(35 + talkShare * 45 + (profile.politenessCount / total) * 35)
  );

  // Determine communication style
  let communicationStyle = 'Balanced & Natural';
  if (profile.totalMessages === 0) {
    communicationStyle = 'Observing (New Session)';
  } else if (orderShare >= 0.48 && avgWords <= 8) {
    communicationStyle = 'Direct & Action-Driven';
  } else if (questionShare >= 0.42) {
    communicationStyle = 'Curious & Question-Led';
  } else if (profile.politenessCount / total >= 0.35) {
    communicationStyle = 'Polite & Collaborative';
  } else if (talkShare >= 0.45) {
    communicationStyle = 'Expressive & Conversational';
  }

  // Determine mentality / psychological tone
  let mentality = 'Calm & Balanced';
  if (profile.totalMessages === 0) {
    mentality = 'Ready to Explore';
  } else if (recentStrain >= 2 || strainCount > positiveCount + 1) {
    mentality = 'Mentally Tired / Under Pressure';
  } else if (positiveCount >= 2 && positiveCount >= strainCount * 2) {
    mentality = 'Upbeat & Enthusiastic';
  } else if (curiosity >= 65 && (profile.categories.research > 0 || questionShare >= 0.35)) {
    mentality = 'Analytical & Curious';
  } else if (directness >= 65) {
    mentality = 'Goal-Oriented & Practical';
  } else if (talkShare >= 0.5) {
    mentality = 'Reflective & Social';
  }

  // Category interest breakdown
  const catEntries = Object.entries(profile.categories).map(([key, score]) => ({
    key,
    label: CATEGORY_LABELS[key] || key,
    score: Number(score || 0),
  }));
  const totalCatScore = catEntries.reduce((sum, c) => sum + c.score, 0) || 1;
  const categoryBreakdown = catEntries
    .map((c) => ({
      ...c,
      percentage: Math.round((c.score / totalCatScore) * 100),
    }))
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score);

  const topCategory = categoryBreakdown[0] || {
    key: 'personal_chat',
    label: CATEGORY_LABELS.personal_chat,
    score: 0,
    percentage: 0,
  };

  const totalTopicScore = profile.topics.reduce((sum, t) => sum + (t.count || 1), 0) || 1;
  const topInterests = profile.topics.slice(0, 6).map((t) => ({
    topic: t.topic,
    category: CATEGORY_LABELS[t.category] || t.category,
    count: Math.round(t.count),
    views: t.views || 0,
    percentage: Math.max(1, Math.round((t.count / totalTopicScore) * 100)),
  }));

  let narrativeSummary = 'Start chatting, searching images, or exploring topics and I will map your mentality, behavior style, and top interests here.';
  if (profile.totalMessages > 0) {
    const topInterestStr =
      topInterests.length > 0
        ? `You look at and show the most interest in ${topInterests
            .slice(0, 3)
            .map((t) => `"${t.topic}" (${t.count}x)`)
            .join(', ')}.`
        : `Your primary focus area right now is ${topCategory.label}.`;
    narrativeSummary = `Your communication behavior looks ${communicationStyle.toLowerCase()} with a ${mentality.toLowerCase()} mentality (dominant mood: ${dominantEmotion}, avg ${avgWords} words/message). ${topInterestStr}`;
  }

  return {
    totalMessages: profile.totalMessages,
    avgWords,
    communicationStyle,
    mentality,
    dominantEmotion,
    mentalityTraits: {
      curiosity,
      directness,
      positivity,
      calmness,
      socialWarmth,
    },
    speechActs: profile.speechActs,
    topCategory,
    categoryBreakdown,
    topInterests,
    recentEmotions: profile.recentEmotions.slice(0, 5),
    narrativeSummary,
  };
}

export function detectBehaviorAnalysisQuery(rawText) {
  const clean = String(rawText || '').replace(/[?.!]+$/g, '').trim().toLowerCase();
  if (!clean) return null;

  if (
    /\b(?:analy[sz]e\s+me|analy[sz]e\s+my\s+(?:behavior|behaviour|mentality|mindset|chat)|my\s+(?:behavior|behaviour)\s+(?:and|&)\s+(?:mentality|interests?)|what\s+kind\s+of\s+person\s+am\s+i|full\s+behavior\s+analysis)\b/i.test(
      clean
    )
  ) {
    return 'full_analysis';
  }

  if (
    /\b(?:what(?:'s|s| is)?\s+my\s+(?:behavior|behaviour|mentality|mindset)|how\s+is\s+my\s+(?:behavior|behaviour|mentality|mindset)|check\s+my\s+(?:behavior|behaviour|mentality)|do\s+you\s+understand\s+my\s+(?:behavior|behaviour|mentality))\b/i.test(
      clean
    )
  ) {
    return 'behavior_mentality';
  }

  if (
    /\b(?:what\s+do\s+i\s+(?:look\s+(?:at\s+)?(?:more|most)|search\s+(?:more|most)|like\s+looking\s+at|show\s+(?:most\s+)?interest\s+in)|what\s+am\s+i\s+(?:most\s+)?interested\s+in|what\s+are\s+my\s+(?:top\s+)?interests|my\s+interests)\b/i.test(
      clean
    )
  ) {
    return 'interests';
  }

  return null;
}
