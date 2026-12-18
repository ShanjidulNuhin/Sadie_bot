import { formatBirthDateWithMonth, parseDateOfBirth } from './birthdayUtils.js';

const MONTH_INDEX = {
  january: 1, jan: 1,
  february: 2, feb: 2,
  march: 3, mar: 3,
  april: 4, apr: 4,
  may: 5,
  june: 6, jun: 6,
  july: 7, jul: 7,
  august: 8, aug: 8,
  september: 9, sep: 9, sept: 9,
  october: 10, oct: 10,
  november: 11, nov: 11,
  december: 12, dec: 12,
};

const NON_NAME_WORDS = new Set([
  'sad', 'happy', 'tired', 'stressed', 'angry', 'bored', 'excited', 'fine', 'good', 'great',
  'okay', 'ok', 'well', 'sick', 'sleepy', 'hungry', 'busy', 'sorry', 'sure', 'ready',
  'here', 'there', 'home', 'back', 'away', 'late', 'early', 'lost', 'confused', 'worried',
  'anxious', 'depressed', 'lonely', 'upset', 'male', 'female', 'other', 'man', 'woman',
  'boy', 'girl', 'student', 'teacher', 'engineer', 'developer', 'doctor', 'human', 'real',
  'from', 'in', 'at', 'on', 'a', 'an', 'the', 'not', 'just', 'very', 'so', 'really',
  'asking', 'telling', 'trying', 'looking', 'going', 'working', 'studying', 'living',
  'feeling', 'doing', 'different', 'new', 'old', 'back', 'calling',
]);

export function parseFlexibleBirthDate(raw) {
  const str = String(raw || '').trim();
  if (!str) return null;

  // 1. ISO YYYY-MM-DD
  const isoMatch = str.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  if (isoMatch) {
    const candidate = `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
    if (parseDateOfBirth(candidate)) return candidate;
  }

  // 2. "May 14, 2001" or "May 14 2001"
  const mdyMatch = str.match(
    /\b(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sep|sept|october|oct|november|nov|december|dec)\s+(\d{1,2})(?:st|nd|rd|th)?[\s,]+(\d{4})\b/i
  );
  if (mdyMatch) {
    const m = MONTH_INDEX[mdyMatch[1].toLowerCase()];
    const d = String(parseInt(mdyMatch[2], 10)).padStart(2, '0');
    const y = mdyMatch[3];
    const candidate = `${y}-${String(m).padStart(2, '0')}-${d}`;
    if (parseDateOfBirth(candidate)) return candidate;
  }

  // 3. "14 May 2001" or "14th of May, 2001"
  const dmyWordMatch = str.match(
    /\b(\d{1,2})(?:st|nd|rd|th)?(?:\s+of)?\s+(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sep|sept|october|oct|november|nov|december|dec)[\s,]+(\d{4})\b/i
  );
  if (dmyWordMatch) {
    const d = String(parseInt(dmyWordMatch[1], 10)).padStart(2, '0');
    const m = MONTH_INDEX[dmyWordMatch[2].toLowerCase()];
    const y = dmyWordMatch[3];
    const candidate = `${y}-${String(m).padStart(2, '0')}-${d}`;
    if (parseDateOfBirth(candidate)) return candidate;
  }

  // 4. DD/MM/YYYY or MM/DD/YYYY (prefer YYYY at end)
  const slashMatch = str.match(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})\b/);
  if (slashMatch) {
    const a = parseInt(slashMatch[1], 10);
    const b = parseInt(slashMatch[2], 10);
    const y = slashMatch[3];
    let m = a;
    let d = b;
    if (a > 12 && b <= 12) {
      d = a;
      m = b;
    }
    const candidate = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (parseDateOfBirth(candidate)) return candidate;
  }

  return null;
}

export function normalizeGenderLabel(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  if (!clean) return '';
  if (/^(?:male|m|man|boy|guy|he\/him)$/i.test(clean)) return 'Male';
  if (/^(?:female|f|woman|girl|lady|she\/her)$/i.test(clean)) return 'Female';
  if (/^(?:other|non-binary|nonbinary|nb|they\/them)$/i.test(clean)) return 'Other';
  if (/^(?:prefer\s+not\s+to\s+say|prefer_not_to_say)$/i.test(clean)) return 'Prefer not to say';
  return '';
}

function cleanExtractedName(raw) {
  const trimmed = String(raw || '')
    .replace(/[.!?,;:]+$/g, '')
    .replace(/\b(?:now|instead|actually|please|not\s+\w+)\b.*$/i, '')
    .trim();
  if (!trimmed) return '';
  const words = trimmed.split(/\s+/).filter(Boolean).slice(0, 3);
  if (words.length === 0) return '';
  if (words.length === 1 && NON_NAME_WORDS.has(words[0].toLowerCase())) return '';
  if (words.some((w) => !/^[a-zA-Z][a-zA-Z'-]{0,24}$/.test(w))) return '';
  return words
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export function extractUserProfileUpdates(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return { name: null, dateOfBirth: null, gender: null, facts: [] };

  let name = null;
  let dateOfBirth = null;
  let gender = null;
  const facts = [];

  // Do NOT treat questions about name/birthday/gender as updates
  const isQuestionPhrase =
    /\?$/.test(text) ||
    /^(?:what|whats|what's|when|who|where|why|how|tell\s+me\s+what|do\s+you\s+(?:know|remember))\b/i.test(
      text
    );

  if (!isQuestionPhrase) {
    // 1. Name extraction
    const namePatterns = [
      /\b(?:actually\s+)?my\s+(?:new\s+|current\s+)?name\s+is\s+([a-zA-Z][a-zA-Z\s'-]{1,30})/i,
      /\b(?:please\s+)?(?:call\s+me|you\s+can\s+call\s+me|just\s+call\s+me|nick\s*name\s+is)\s+([a-zA-Z][a-zA-Z\s'-]{1,25})/i,
      /\bchange\s+my\s+name\s+(?:to|into)\s+([a-zA-Z][a-zA-Z\s'-]{1,30})/i,
      /\bi(?:'m|\s+am)\s+called\s+([a-zA-Z][a-zA-Z\s'-]{1,25})/i,
    ];
    for (const re of namePatterns) {
      const m = text.match(re);
      if (m) {
        const candidate = cleanExtractedName(m[1]);
        if (candidate) {
          name = candidate;
          break;
        }
      }
    }

    // 2. Date of birth update extraction
    if (
      /\b(?:birth\s*date|birthdate|date\s+of\s+birth|dob|birthday|born\s+on)\b/i.test(text)
    ) {
      const parsedDob = parseFlexibleBirthDate(text);
      if (parsedDob) {
        dateOfBirth = parsedDob;
      }
    }

    // 3. Gender update extraction
    const genderPatterns = [
      /\b(?:my\s+gender\s+is|change\s+my\s+gender\s+to|i\s+identify\s+as)\s+(male|female|other|non-?binary|prefer\s+not\s+to\s+say|man|woman|boy|girl)\b/i,
      /\b(?:actually\s+)?i(?:'m|\s+am)\s+(?:a\s+)?(male|female|man|woman|boy|girl|non-?binary)\b/i,
    ];
    for (const re of genderPatterns) {
      const gm = text.match(re);
      if (gm) {
        const norm = normalizeGenderLabel(gm[1]);
        if (norm) {
          gender = norm;
          break;
        }
      }
    }

    // 4. Other personal facts users tell the software about themselves
    const liveMatch = text.match(
      /\bi\s+(?:currently\s+)?(?:live|stay|reside)\s+in\s+([^.!?\n]{2,45})/i
    );
    if (liveMatch) {
      const place = liveMatch[1].trim().replace(/[.!?]+$/, '');
      facts.push({ key: 'location', label: 'Location', value: place });
    }

    const fromMatch = text.match(/\bi(?:'m|\s+am)\s+from\s+([^.!?\n]{2,45})/i);
    if (fromMatch) {
      const origin = fromMatch[1].trim().replace(/[.!?]+$/, '');
      facts.push({ key: 'hometown', label: 'From', value: origin });
    }

    const workMatch = text.match(
      /\b(?:i\s+work\s+as\s+(?:a|an)\s+|my\s+(?:job|profession|occupation)\s+is\s+|i(?:'m|\s+am)\s+(?:a|an)\s+(?!(?:human|guest|user|man|woman|boy|girl|male|female|sad|happy)\b))([^.!?\n]{2,45})/i
    );
    if (workMatch) {
      const role = workMatch[1].trim().replace(/[.!?]+$/, '');
      facts.push({ key: 'occupation', label: 'Work / Role', value: role });
    }

    const studyMatch = text.match(
      /\bi\s+study(?:\s+at)?\s+([^.!?\n]{2,50})/i
    );
    if (studyMatch) {
      const study = studyMatch[1].trim().replace(/[.!?]+$/, '');
      facts.push({ key: 'study', label: 'Studies', value: study });
    }

    const favMatch = text.match(
      /\bmy\s+favou?rite\s+([a-zA-Z\s]{2,25}?)\s+is\s+([^.!?\n]{1,50})/i
    );
    if (favMatch) {
      const category = favMatch[1].trim().toLowerCase();
      const val = favMatch[2].trim().replace(/[.!?]+$/, '');
      facts.push({
        key: `favorite_${category.replace(/\s+/g, '_')}`,
        label: `Favorite ${category}`,
        value: val,
      });
    }

    const hobbyMatch = text.match(
      /\bmy\s+hobb(?:y|ies)\s+(?:is|are)\s+([^.!?\n]{2,60})/i
    );
    if (hobbyMatch) {
      const hobby = hobbyMatch[1].trim().replace(/[.!?]+$/, '');
      facts.push({ key: 'hobby', label: 'Hobby', value: hobby });
    }

    const likeMatch = text.match(
      /\bi\s+(?:really\s+)?(?:like|love|enjoy|prefer)\s+([^.!?\n]{3,60})/i
    );
    if (likeMatch) {
      const pref = likeMatch[1].trim().replace(/[.!?]+$/, '');
      if (
        !/^(?:talking|chatting|asking|to\s+know|you)\b/i.test(pref) &&
        !/\b(?:images?|photos?|pictures?|pics?|wallpapers?|research|papers?)\b/i.test(pref)
      ) {
        facts.push({ key: 'preference', label: 'Likes', value: pref });
      }
    }

    const petMatch = text.match(
      /\bi\s+have\s+(?:a|an)\s+(dog|cat|pet|bird|rabbit)(?:\s+named\s+([a-zA-Z\s]{1,25}))?/i
    );
    if (petMatch) {
      const petVal = petMatch[2]
        ? `${petMatch[1].toLowerCase()} named ${petMatch[2].trim()}`
        : `a ${petMatch[1].toLowerCase()}`;
      facts.push({ key: 'pet', label: 'Pet', value: petVal });
    }

    const rememberMatch = text.match(/\b(?:remember\s+that|note\s+that)\s+([^.!?\n]{4,120})/i);
    if (rememberMatch) {
      facts.push({
        key: 'personal_note',
        label: 'Personal Note',
        value: rememberMatch[1].trim().replace(/[.!?]+$/, ''),
      });
    }
  }

  return { name, dateOfBirth, gender, facts };
}

export function detectUserProfileQuery(rawText) {
  const text = String(rawText || '').trim();
  const clean = text.replace(/[?.!]+$/g, '').trim().toLowerCase();
  if (!clean) return null;

  // 0. Multi-field combined profile asks in a single chat (e.g. "what is my name, age and gender?")
  const hasMyPossessive =
    /\b(?:my|who\s+am\s+i|how\s+old\s+(?:am\s*i|i\s*am))\b/i.test(clean) &&
    !/\byour\b/i.test(clean) &&
    !/\bpet(?:'s)?\s+name\b/i.test(clean);
  const asksWhoAmI = /\bwho\s+am\s+i\b/i.test(clean);
  const asksPreviousName = /\b(?:previous|old|former|first|original|account)\s+name\b|\bwhat\s+was\s+my\s+name\b/i.test(clean);
  const asksCurrentName =
    !asksPreviousName &&
    (/\bmy\s+name\b/i.test(clean) || (hasMyPossessive && /\bname\b/i.test(clean)));
  const asksAge =
    /\b(?:my\s+age|how\s+old\s+(?:am\s*i|i\s*am))\b/i.test(clean) ||
    (hasMyPossessive && /\bage\b/i.test(clean));
  const asksPrevBirth = /\b(?:previous|old|former|original|account)\s+(?:birth\s*date|birthdate|date\s+of\s+birth|dob|birthday)\b|\bwhat\s+was\s+my\s+(?:birth\s*date|birthdate|date\s+of\s+birth|dob|birthday)\b/i.test(clean);
  const asksBirth =
    !asksPrevBirth &&
    (/\bmy\s+(?:birth\s*date|birthdate|date\s+of\s+birth|dob|birthday)\b/i.test(clean) ||
      (hasMyPossessive && /\b(?:birth\s*date|birthdate|date\s+of\s+birth|dob|birthday)\b/i.test(clean)));
  const asksPrevGender = /\b(?:previous|old|former|original|account)\s+gender\b|\bwhat\s+was\s+my\s+gender\b/i.test(clean);
  const asksGender =
    !asksPrevGender &&
    (/\bmy\s+gender\b/i.test(clean) || (hasMyPossessive && /\bgender\b/i.test(clean)));

  const combinedFields = [];
  if (asksWhoAmI) combinedFields.push('who_am_i');
  if (asksCurrentName) combinedFields.push('name');
  if (asksPreviousName) combinedFields.push('previous_name');
  if (asksAge) combinedFields.push('age');
  if (asksBirth) combinedFields.push('birthdate');
  if (asksPrevBirth) combinedFields.push('previous_birthdate');
  if (asksGender) combinedFields.push('gender');
  if (asksPrevGender) combinedFields.push('previous_gender');

  if (combinedFields.length >= 2) {
    return { type: 'multi_profile_fields', fields: combinedFields };
  }

  // 1. Previous / original / account creation Name
  if (
    /\b(?:what(?:'s|s| is| was)?|tell(?:\s+me)?|remember|show)\b.*\b(?:previous|old|former|first|original|real|initial|account|created)\s+name\b/i.test(
      clean
    ) ||
    /\bwhat\s+was\s+my\s+name(?:\s+before|\s+earlier|\s+previously|\s+first)?\b/i.test(clean) ||
    /\bmy\s+(?:previous|old|original|account)\s+name\b/i.test(clean)
  ) {
    return { type: 'previous_name' };
  }

  // 2a. "who am I?" -> "You are <Name>."
  if (/^who\s+am\s+i$/i.test(clean)) {
    return { type: 'who_am_i' };
  }

  // 2b. "what is my name?" -> "Your name is <Name>."
  if (
    /\b(?:what(?:'s|s| is)?|tell(?:\s+me)?|do\s+you\s+(?:know|remember)|remember)\b.*\bmy\s+name\b/i.test(
      clean
    ) ||
    /^my\s+name$/i.test(clean)
  ) {
    return { type: 'current_name' };
  }

  // 3. Previous / original Birthday
  if (
    /\b(?:what(?:'s|s| is| was)?|tell(?:\s+me)?|remember|when\s+was)\b.*\b(?:previous|old|former|first|original|initial|account)\s+(?:birth\s*date|birthdate|date\s+of\s+birth|dob|birthday)\b/i.test(
      clean
    ) ||
    /\bwhat\s+was\s+my\s+(?:birth\s*date|birthdate|date\s+of\s+birth|dob|birthday)(?:\s+before|\s+earlier|\s+previously)?\b/i.test(
      clean
    )
  ) {
    return { type: 'previous_birthdate' };
  }

  // 4. Previous / original Gender
  if (
    /\b(?:what(?:'s|s| is| was)?|tell(?:\s+me)?|remember)\b.*\b(?:previous|old|former|first|original|initial|account)\s+gender\b/i.test(
      clean
    ) ||
    /\bwhat\s+was\s+my\s+gender(?:\s+before|\s+earlier|\s+previously)?\b/i.test(clean)
  ) {
    return { type: 'previous_gender' };
  }

  // 5. Current Gender
  if (
    /\b(?:what(?:'s|s| is)?|tell(?:\s+me)?|do\s+you\s+(?:know|remember)|remember)\b.*\bmy\s+gender\b/i.test(
      clean
    ) ||
    /^my\s+gender$/i.test(clean)
  ) {
    return { type: 'current_gender' };
  }

  // 6. Broad "what do you know / remember about me"
  if (
    /\b(?:what\s+(?:do\s+you\s+)?(?:know|remember)\s+about\s+me|tell\s+me\s+(?:all\s+|everything\s+)?(?:you\s+(?:know|remember)\s+)?about\s+me|what\s+is\s+my\s+(?:info|information|profile|details)|about\s+myself|my\s+profile\s+info)\b/i.test(
      clean
    )
  ) {
    return { type: 'all_about_me' };
  }

  // 7. Specific personal fact questions
  const favAsk = clean.match(/\bwhat(?:'s|s| is)?\s+my\s+favou?rite\s+([a-zA-Z\s]{2,25})\b/i);
  if (favAsk) {
    return { type: 'specific_fact', topicHint: `favorite_${favAsk[1].trim().replace(/\s+/g, '_')}`, rawHint: favAsk[1].trim() };
  }

  if (/\b(?:where\s+do\s+i\s+(?:live|stay)|what\s+city\s+do\s+i\s+live|where\s+am\s+i\s+from|my\s+(?:city|location|hometown))\b/i.test(clean)) {
    return { type: 'specific_fact', topicHint: 'location', rawHint: 'location' };
  }

  if (/\b(?:what\s+(?:is\s+my\s+(?:job|work|profession|occupation)|do\s+i\s+do|do\s+i\s+work)|where\s+do\s+i\s+work)\b/i.test(clean)) {
    return { type: 'specific_fact', topicHint: 'occupation', rawHint: 'work' };
  }

  if (/\b(?:what\s+do\s+i\s+study|what\s+am\s+i\s+studying)\b/i.test(clean)) {
    return { type: 'specific_fact', topicHint: 'study', rawHint: 'studies' };
  }

  if (/\b(?:what(?:'s|s| is| are)?\s+my\s+hobb(?:y|ies)|what\s+do\s+i\s+(?:like|love|enjoy))\b/i.test(clean)) {
    return { type: 'specific_fact', topicHint: 'hobby', rawHint: 'hobby' };
  }

  if (/\b(?:do\s+i\s+have\s+(?:a\s+)?pet|what\s+is\s+my\s+pet(?:'s)?\s+name)\b/i.test(clean)) {
    return { type: 'specific_fact', topicHint: 'pet', rawHint: 'pet' };
  }

  return null;
}

export function formatPersonalFactsSummary(userProfile, facts = [], age = null) {
  const parts = [];
  if (userProfile?.name) {
    const prevPart =
      userProfile.originalName && userProfile.originalName !== userProfile.name
        ? ` (account name: ${userProfile.originalName})`
        : '';
    parts.push(`Name: ${userProfile.name}${prevPart}`);
  }
  if (age !== null && age !== undefined) {
    parts.push(`Age: ${age} years old`);
  }
  if (userProfile?.dateOfBirth) {
    const formattedDob = formatBirthDateWithMonth(userProfile.dateOfBirth);
    if (formattedDob) {
      const prevDobPart =
        userProfile.originalDateOfBirth &&
        userProfile.originalDateOfBirth !== userProfile.dateOfBirth
          ? ` (previous: ${formatBirthDateWithMonth(userProfile.originalDateOfBirth)})`
          : '';
      parts.push(`Birth Date: ${formattedDob}${prevDobPart}`);
    }
  }
  if (userProfile?.gender) {
    const prevGenderPart =
      userProfile.originalGender && userProfile.originalGender !== userProfile.gender
        ? ` (previous: ${userProfile.originalGender})`
        : '';
    parts.push(`Gender: ${userProfile.gender}${prevGenderPart}`);
  }

  const seenLabels = new Set();
  for (const f of facts || []) {
    if (!f?.value) continue;
    const label = f.label || f.key || 'Info';
    const sig = `${label.toLowerCase()}:${f.value.toLowerCase()}`;
    if (seenLabels.has(sig)) continue;
    seenLabels.add(sig);
    parts.push(`${label}: ${f.value}`);
  }

  return parts;
}
