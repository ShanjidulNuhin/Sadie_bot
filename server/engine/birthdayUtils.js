const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export function parseDateOfBirth(dobStr) {
  const clean = String(dobStr || '').trim();
  const match = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const day = parseInt(match[3], 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const check = new Date(year, month - 1, day);
  if (
    check.getFullYear() !== year ||
    check.getMonth() !== month - 1 ||
    check.getDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

export function formatBirthDateWithMonth(dobStr) {
  const parsed = parseDateOfBirth(dobStr);
  if (!parsed) return '';
  const monthName = MONTH_NAMES[parsed.month - 1];
  return `${monthName} ${parsed.day}, ${parsed.year}`;
}

export function calculateAge(dobStr, now = new Date()) {
  const parsed = parseDateOfBirth(dobStr);
  if (!parsed) return null;
  let age = now.getFullYear() - parsed.year;
  const currentMonth = now.getMonth() + 1;
  const currentDay = now.getDate();
  if (currentMonth < parsed.month || (currentMonth === parsed.month && currentDay < parsed.day)) {
    age -= 1;
  }
  return Math.max(0, age);
}

export function isBirthdayToday(dobStr, now = new Date()) {
  const parsed = parseDateOfBirth(dobStr);
  if (!parsed) return false;
  if (parsed.year > now.getFullYear()) return false;
  return now.getMonth() + 1 === parsed.month && now.getDate() === parsed.day;
}

export function getLocalDateKey(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getOrdinalNumber(n) {
  const num = Number(n);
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

export function detectBirthdayOrAgeQuery(text) {
  const clean = String(text || '').trim().toLowerCase();
  if (!clean) return null;

  // Age queries (strictly referring to the user's own age)
  if (
    /\b(?:what(?:'s|s| is)?\s+my\s+age|how\s+old\s+(?:am\s*i|i\s*am)|tell(?:\s+me)?\s+my\s+age|calculate\s+my\s+age|my\s+current\s+age)\b/i.test(
      clean
    ) ||
    /^(?:my\s+age|age)\??$/i.test(clean)
  ) {
    return 'age';
  }

  // Birth date / birthday queries (strictly referring to the user's own birth date)
  if (
    /\b(?:what(?:'s|s| is)?|tell(?:\s+me)?|when(?:'s|s| is)?|say|know|remember|show(?:\s+me)?)\b.*\b(?:my\s+(?:birth\s*date|bith\s*date|brith\s*date|birthdate|date\s+of\s+(?:birth|brith)|dob|birthday|birtday|brithday|bday)|when\s+i\s+was\s+born|i\s+was\s+born)\b/i.test(
      clean
    ) ||
    /^(?:my\s+)?(?:birth\s*date|bith\s*date|birthdate|date\s+of\s+birth|dob|birthday)\??$/i.test(
      clean
    )
  ) {
    return 'birthdate';
  }

  return null;
}
