/**
 * Multi-Website Information & Knowledge Collector Service
 *
 * Collects answers across multiple open public websites:
 *   - Weather: Open-Meteo + wttr.in
 *   - Facts, Recommendations & Lists: Wikipedia + DuckDuckGo Instant Answer + DuckDuckGo Web Snippets
 *   - Respects requested item count (e.g. "give me 10 bangladesh location", "suggest me 10 best horror movies");
 *     defaults to 1 when no number is mentioned.
 */

import { normalizeUserIntentText } from './languageService.js';

const WMO_WEATHER_CODES = {
  0: 'Clear sky',
  1: 'Mainly clear',
  2: 'Partly cloudy',
  3: 'Overcast',
  45: 'Foggy',
  48: 'Depositing rime fog',
  51: 'Light drizzle',
  53: 'Moderate drizzle',
  55: 'Dense drizzle',
  61: 'Slight rain',
  63: 'Moderate rain',
  65: 'Heavy rain',
  71: 'Slight snow',
  73: 'Moderate snow',
  75: 'Heavy snow',
  80: 'Rain showers',
  81: 'Moderate rain showers',
  82: 'Violent rain showers',
  95: 'Thunderstorm',
};

async function fetchJsonWithTimeout(url, timeoutMs = 4500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'ViewLikeHumanAssistant/1.0' },
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return await resp.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchTextWithTimeout(url, timeoutMs = 4500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ViewLikeHumanAssistant/1.0)' },
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return await resp.text();
  } finally {
    clearTimeout(timer);
  }
}

export function extractRequestedCount(text, defaultCount = 1) {
  const str = normalizeUserIntentText(text);
  const leadMatch = str.match(
    /\b(?:give\s+me|show\s+me|send\s+me|suggest\s+(?:me\s+)?|recommend\s+(?:me\s+)?|tell\s+me|find\s+(?:me\s+)?|get\s+(?:me\s+)?|list|top|best)\s+(\d{1,2})\b/i
  );
  if (leadMatch) {
    return {
      count: Math.max(1, Math.min(25, parseInt(leadMatch[1], 10))),
      explicit: true,
    };
  }

  const nounMatch = str.match(
    /\b(\d{1,2})\s+(?:[a-z]+\s+){0,3}(?:more|another|next|images?|photos?|pictures?|pics?|wallpapers?|locations?|places?|spots?|destinations?|cities|countries|movies?|films?|shows?|series|songs?|albums?|books?|novels?|things?|items?|ideas?|facts?|examples?|tips?|reasons?|restaurants?|hotels?|attractions?|foods?|recipes?)\b/i
  );
  if (nounMatch) {
    return {
      count: Math.max(1, Math.min(25, parseInt(nounMatch[1], 10))),
      explicit: true,
    };
  }

  return { count: defaultCount, explicit: false };
}

function normalizeCommonTypos(text) {
  return normalizeUserIntentText(text);
}

export function formatToTwoLines(text, maxSentences = 2) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const sentences = clean.split(/(?<=[.!?])\s+/).filter(Boolean);
  const picked = sentences.slice(0, maxSentences).join(' ');
  return picked.length > 260 ? `${picked.slice(0, 257).trim()}...` : picked;
}

export function parseWeatherLocation(rawText) {
  const text = String(rawText || '').trim();
  const inMatch = text.match(
    /\b(?:in|at|for|of)\s+([a-zA-Z\s,'-]{2,40}?)(?:\s+(?:today|tomorrow|now|tonight|this week|currently|right now))?[?.!]*$/i
  );
  if (inMatch) {
    return inMatch[1].replace(/\b(?:today|now|weather|forecast)\b/gi, '').trim();
  }
  const leadMatch = text.match(/^([a-zA-Z\s,'-]{2,35}?)\s+(?:weather|temperature|forecast)\b/i);
  if (leadMatch) {
    return leadMatch[1].trim();
  }
  return text
    .replace(/\b(what|is|the|weather|temperature|forecast|climate|today|now|rain|raining|in|at|for)\b/gi, ' ')
    .replace(/[?.!]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseKnowledgeQuery(rawText) {
  const text = normalizeCommonTypos(String(rawText || '').trim());
  const lower = text.toLowerCase();
  const { count, explicit } = extractRequestedCount(text, 1);

  let aspect = 'summary';
  if (/\b(weather|temperature|forecast|humidity|raining)\b/i.test(lower)) {
    aspect = 'weather';
  } else if (/\b(locations?|places?|spots?|destinations?|attractions?|cities|tourist)\b/i.test(lower)) {
    aspect = 'places';
  } else if (/\b(movies?|films?|filmography|tv shows?|series|acted in)\b/i.test(lower)) {
    aspect = 'movies';
  } else if (/\b(songs?|albums?|music|discography)\b/i.test(lower)) {
    aspect = 'music';
  } else if (/\b(books?|novels?|bibliography|wrote)\b/i.test(lower)) {
    aspect = 'books';
  } else if (/\b(awards?|nominations?)\b/i.test(lower)) {
    aspect = 'awards';
  } else if (explicit || /\b(suggest|recommend|list|top|best)\b/i.test(lower)) {
    aspect = 'list';
  }

  if (aspect === 'weather') {
    const city = parseWeatherLocation(text) || 'Dhaka';
    return { raw: text, subject: city, aspect: 'weather', count: 1 };
  }

  // Strip conversational lead-ins, counts, and filler words to isolate the core topic
  let subject = text
    .replace(/^(?:please\s+|can\s+you\s+|could\s+you\s+|would\s+you\s+)?/i, '')
    .replace(
      /^(?:give\s*\/\s*tell\s+me|give\s+me|tell\s+me|show\s+me|suggest\s+(?:me\s+)?|recommend\s+(?:me\s+)?|what\s+are|what\s+is|who\s+is|who\s+was|where\s+is|when\s+was|when\s+did|how\s+many|how\s+much|list\s+of|find\s+(?:me\s+)?|get\s+(?:me\s+)?)\s+/i,
      ''
    )
    .replace(/\b\d{1,2}\b/g, ' ')
    .replace(/^(?:the|a|an|some|all|best|top|good|great|famous|popular)\s+/i, '')
    .replace(
      /\b(?:movie\s+list|film\s+list|movies?|films?|filmography|tv\s+shows?|songs?|albums?|discography|books?|novels?|awards?|locations?|places?|list|biography|history|details|info|information)\s+(?:of|for|about|by|in)\s+/i,
      ''
    )
    .replace(/\b(?:of|for|about|by)\s+(?:movie\s+list|movies?|films?|filmography)\b/i, '')
    .replace(/\b(?:movie\s+list|filmography|locations?|places?|list)\b$/i, '')
    .replace(/\b(?:give\s+me|show\s+me|tell\s+me|suggest\s+me|recommend\s+me)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!?]+$/, '');

  if (!subject) subject = text.replace(/[.!?]+$/, '').trim();

  return { raw: text, subject, aspect, count };
}

function stripHtmlTags(html) {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<sup[\s\S]*?<\/sup>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;|&x27;/g, "'")
    .replace(/&ndash;|&mdash;/g, '–')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractItemsFromSectionHtml(html, maxItems = 25) {
  const items = [];

  const rowRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let rowMatch;
  while ((rowMatch = rowRegex.exec(html)) !== null) {
    const rowHtml = rowMatch[1];
    if (/<th\b/i.test(rowHtml) && !/<td\b/i.test(rowHtml)) continue;
    const cells = [];
    const cellRegex = /<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi;
    let cellMatch;
    while ((cellMatch = cellRegex.exec(rowHtml)) !== null) {
      const cleaned = stripHtmlTags(cellMatch[1]);
      if (cleaned) cells.push(cleaned);
    }
    if (cells.length >= 2) {
      items.push(cells.slice(0, 3).join(' — '));
    }
    if (items.length >= maxItems) break;
  }

  if (items.length < maxItems) {
    const liRegex = /<li[^>]*>([\s\S]*?)<\/li>/gi;
    let liMatch;
    while ((liMatch = liRegex.exec(html)) !== null) {
      const cleaned = stripHtmlTags(liMatch[1]);
      if (cleaned && cleaned.length > 3 && !/^(edit|v|t|e|\^)$/i.test(cleaned)) {
        items.push(cleaned);
      }
      if (items.length >= maxItems) break;
    }
  }

  return [...new Set(items)].slice(0, maxItems);
}

async function queryOpenMeteoWeather(city) {
  const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=en&format=json`;
  const geo = await fetchJsonWithTimeout(geoUrl);
  const place = geo?.results?.[0];
  if (!place) return null;

  const forecastUrl =
    `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}` +
    `&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m` +
    `&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1`;
  const wx = await fetchJsonWithTimeout(forecastUrl);
  const cur = wx?.current;
  if (!cur) return null;

  const condition = WMO_WEATHER_CODES[cur.weather_code] || 'Clear';
  const high = wx?.daily?.temperature_2m_max?.[0];
  const low = wx?.daily?.temperature_2m_min?.[0];
  return {
    source: 'Open-Meteo',
    url: `https://open-meteo.com/`,
    location: `${place.name}${place.country ? `, ${place.country}` : ''}`,
    tempC: Math.round(cur.temperature_2m),
    feelsLikeC: cur.apparent_temperature !== undefined ? Math.round(cur.apparent_temperature) : null,
    humidity: cur.relative_humidity_2m,
    windKmh: Math.round(cur.wind_speed_10m),
    condition,
    highC: high !== undefined ? Math.round(high) : null,
    lowC: low !== undefined ? Math.round(low) : null,
  };
}

async function queryWttrWeather(city) {
  const url = `https://wttr.in/${encodeURIComponent(city)}?format=j1`;
  const data = await fetchJsonWithTimeout(url);
  const cur = data?.current_condition?.[0];
  const today = data?.weather?.[0];
  if (!cur) return null;
  return {
    source: 'wttr.in',
    url: `https://wttr.in/${encodeURIComponent(city)}`,
    location: data?.nearest_area?.[0]?.areaName?.[0]?.value || city,
    tempC: Number(cur.temp_C),
    feelsLikeC: Number(cur.FeelsLikeC),
    humidity: Number(cur.humidity),
    windKmh: Number(cur.windspeedKmph),
    condition: cur.weatherDesc?.[0]?.value || 'Clear',
    highC: today?.maxtempC !== undefined ? Number(today.maxtempC) : null,
    lowC: today?.mintempC !== undefined ? Number(today.mintempC) : null,
  };
}

async function lookupWeather(city, rawQuery) {
  const googleUrl = `https://www.google.com/search?q=${encodeURIComponent(rawQuery)}`;
  const settled = await Promise.allSettled([
    queryOpenMeteoWeather(city),
    queryWttrWeather(city),
  ]);

  const sources = [];
  const results = [];
  for (const res of settled) {
    if (res.status === 'fulfilled' && res.value) {
      results.push(res.value);
      sources.push({ name: res.value.source, url: res.value.url });
    }
  }

  if (results.length > 0) {
    const primary = results[0];
    const line1 = `Today in ${primary.location}, it's ${primary.tempC}°C (${primary.condition}) with ${primary.humidity}% humidity and ${primary.windKmh} km/h wind.`;
    const rangeStr =
      primary.highC !== null && primary.lowC !== null
        ? `High ${primary.highC}°C / Low ${primary.lowC}°C`
        : primary.feelsLikeC !== null
        ? `Feels like ${primary.feelsLikeC}°C`
        : '';
    const sourceNames = sources.map((s) => s.name).join(' & ');
    const line2 = [rangeStr, `Checked from ${sourceNames}.`].filter(Boolean).join(' — ');

    return {
      found: true,
      query: rawQuery,
      subject: `${primary.location} Weather`,
      aspect: 'weather',
      source: sourceNames,
      url: sources[0].url,
      googleUrl,
      sources,
      summary: `${line1}\n${line2}`,
      sectionTitle: '',
      items: [],
    };
  }

  return {
    found: false,
    query: rawQuery,
    subject: `${city} Weather`,
    aspect: 'weather',
    source: 'Google Search',
    url: googleUrl,
    googleUrl,
    sources: [{ name: 'Google Weather', url: googleUrl }],
    summary: `I couldn't reach live weather sites right now — click Google Weather in the browser to view today's forecast for ${city}.`,
    sectionTitle: '',
    items: [],
  };
}

async function queryWikipedia(subject, aspect, count = 1) {
  // Build tailored search terms for place lists or genre lists
  let searchTerm = subject;
  if (aspect === 'places') {
    searchTerm = `List of tourist attractions in ${subject}`;
  } else if (aspect === 'movies' && /\b(horror|action|comedy|sci-fi|thriller|drama|romance|animated)\b/i.test(subject)) {
    searchTerm = `List of ${subject}`;
  }

  const searchUrl =
    `https://en.wikipedia.org/w/api.php?action=query&list=search` +
    `&srsearch=${encodeURIComponent(searchTerm)}&srinfo=suggestion&srlimit=3&format=json&origin=*`;
  let searchData = await fetchJsonWithTimeout(searchUrl);
  let topHit = searchData?.query?.search?.[0];

  // If Wikipedia gives a spelling suggestion (e.g. "sadie sinnk" -> "sadie sink"), retry with it
  const suggestion = searchData?.query?.searchinfo?.suggestion;
  if (!topHit?.title && suggestion) {
    const sugUrl =
      `https://en.wikipedia.org/w/api.php?action=query&list=search` +
      `&srsearch=${encodeURIComponent(suggestion)}&srlimit=3&format=json&origin=*`;
    searchData = await fetchJsonWithTimeout(sugUrl);
    topHit = searchData?.query?.search?.[0];
  }

  // Fallback to base subject if list-prefixed search had no hits
  if (!topHit?.title && searchTerm !== subject) {
    const fallbackUrl =
      `https://en.wikipedia.org/w/api.php?action=query&list=search` +
      `&srsearch=${encodeURIComponent(subject)}&srinfo=suggestion&srlimit=3&format=json&origin=*`;
    searchData = await fetchJsonWithTimeout(fallbackUrl);
    topHit = searchData?.query?.search?.[0];
    if (!topHit?.title && searchData?.query?.searchinfo?.suggestion) {
      const sugFallbackUrl =
        `https://en.wikipedia.org/w/api.php?action=query&list=search` +
        `&srsearch=${encodeURIComponent(searchData.query.searchinfo.suggestion)}&srlimit=3&format=json&origin=*`;
      searchData = await fetchJsonWithTimeout(sugFallbackUrl);
      topHit = searchData?.query?.search?.[0];
    }
  }
  if (!topHit?.title) return null;

  const pageTitle = topHit.title;
  const pageUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(pageTitle.replace(/ /g, '_'))}`;

  const extractUrl =
    `https://en.wikipedia.org/w/api.php?action=query&prop=extracts&exintro=1&explaintext=1` +
    `&titles=${encodeURIComponent(pageTitle)}&format=json&origin=*`;
  const extractData = await fetchJsonWithTimeout(extractUrl);
  const pages = Object.values(extractData?.query?.pages || {});
  const summaryText = pages[0]?.extract || '';

  let listItems = [];
  let matchedSectionTitle = '';
  if (aspect !== 'summary' || count > 1) {
    const secUrl =
      `https://en.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent(pageTitle)}` +
      `&prop=sections&format=json&origin=*`;
    const secData = await fetchJsonWithTimeout(secUrl);
    const sections = secData?.parse?.sections || [];

    const aspectMatchers = {
      movies: /\b(filmography|film|television|movies|selected works|notable|examples|history)\b/i,
      places: /\b(attractions|landmarks|places|locations|destinations|cities|divisions|districts|sites|unesco|nature|beaches)\b/i,
      music: /\b(discography|albums|singles|songs)\b/i,
      books: /\b(bibliography|books|works|publications)\b/i,
      awards: /\b(awards|nominations|accolades)\b/i,
      list: /\b(list|examples|notable|types|divisions|cities)\b/i,
    };
    const re = aspectMatchers[aspect];
    let targetSections = re ? sections.filter((s) => re.test(s.line)).slice(0, 4) : [];
    if (targetSections.length === 0 && count > 1) {
      targetSections = sections.filter((s) => !/\b(see also|references|external links|notes|bibliography)\b/i.test(s.line)).slice(0, 3);
    }

    for (const sec of targetSections) {
      const secHtmlUrl =
        `https://en.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent(pageTitle)}` +
        `&section=${encodeURIComponent(sec.index)}&prop=text&format=json&origin=*`;
      const secHtmlData = await fetchJsonWithTimeout(secHtmlUrl);
      const html = secHtmlData?.parse?.text?.['*'] || '';
      const extracted = extractItemsFromSectionHtml(html, Math.max(count + 5, 15));
      if (extracted.length > 0) {
        if (!matchedSectionTitle) matchedSectionTitle = sec.line;
        listItems.push(...extracted);
      }
      if (listItems.length >= count) break;
    }
    listItems = [...new Set(listItems)].slice(0, count);
  }

  return {
    title: pageTitle,
    url: pageUrl,
    source: 'Wikipedia',
    summary: formatToTwoLines(summaryText, 2),
    sectionTitle: matchedSectionTitle,
    items: listItems,
  };
}

async function queryDuckDuckGo(query, count = 1) {
  const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
  const data = await fetchJsonWithTimeout(url);
  const abstract = data?.AbstractText || '';
  const related = (data?.RelatedTopics || [])
    .map((r) => r.Text)
    .filter(Boolean)
    .slice(0, count);
  if (!abstract && related.length === 0) return null;
  return {
    title: data?.Heading || query,
    url: data?.AbstractURL || `https://duckduckgo.com/?q=${encodeURIComponent(query)}`,
    source: data?.AbstractSource || 'DuckDuckGo Instant Answer',
    summary: formatToTwoLines(abstract, 2),
    items: related,
  };
}

function isSkippedSearchDomain(urlStr) {
  try {
    const host = new URL(urlStr).hostname.toLowerCase();
    return (
      host.includes('google.') ||
      host.includes('gstatic.') ||
      host.includes('googleapis.') ||
      host.includes('youtube.com/accounts') ||
      host.includes('duckduckgo.com') ||
      host.includes('doubleclick.net')
    );
  } catch {
    return true;
  }
}

function getDomainName(urlStr) {
  try {
    return new URL(urlStr).hostname.replace(/^www\./i, '');
  } catch {
    return 'web';
  }
}

export function parseGoogleSearchHtml(html) {
  const raw = String(html || '');
  // Respect anti-bot / CAPTCHA gates without bypassing
  if (/sorry\/index|g-recaptcha|captcha|unusual traffic/i.test(raw)) {
    return { gated: true, results: [] };
  }

  const results = [];
  const seenUrls = new Set();

  // Extract /url?q=... or direct external href links (supporting both encoded and raw ://)
  const linkRegex = /<a[^>]+href=["'](?:\/url\?q=|)(https?(?::\/\/|%3A%2F%2F)[^"'&]+)[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = linkRegex.exec(raw)) !== null) {
    let targetUrl = match[1];
    try {
      targetUrl = decodeURIComponent(targetUrl);
    } catch {
      // keep raw
    }
    if (!/^https?:\/\//i.test(targetUrl) || isSkippedSearchDomain(targetUrl) || seenUrls.has(targetUrl)) {
      continue;
    }

    const anchorInner = stripHtmlTags(match[2]);
    if (!anchorInner || anchorInner.length < 4 || /^(cached|similar|translate this page)$/i.test(anchorInner)) {
      continue;
    }

    // Grab surrounding snippet window after the closing anchor tag
    const afterWindow = raw.slice(match.index + match[0].length, match.index + match[0].length + 700);
    const snippetText = stripHtmlTags(
      afterWindow
        .replace(/<a[\s\S]*$/i, '')
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    );

    seenUrls.add(targetUrl);
    results.push({
      title: anchorInner.replace(/\s+https?:\/\/\S+$/i, '').trim(),
      url: targetUrl,
      domain: getDomainName(targetUrl),
      snippet: formatToTwoLines(snippetText, 2),
      source: 'Google Search',
    });

    if (results.length >= 6) break;
  }

  return { gated: false, results };
}

export function extractRelevantAnswerFromHtml(html, query = '', maxParagraphs = 4) {
  const raw = String(html || '');
  const titleMatch = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? stripHtmlTags(titleMatch[1]) : '';

  const metaDescMatch =
    raw.match(/<meta[^>]+name=["']description["'][^>]+content=["']([\s\S]*?)["'][^>]*>/i) ||
    raw.match(/<meta[^>]+content=["']([\s\S]*?)["'][^>]+name=["']description["'][^>]*>/i) ||
    raw.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([\s\S]*?)["'][^>]*>/i);
  const metaDesc = metaDescMatch ? stripHtmlTags(metaDescMatch[1]) : '';

  // Strip navigation, headers, footers, scripts, and styles before extracting body text
  const bodyOnly = raw
    .replace(/<(script|style|noscript|svg|nav|header|footer|aside|form)[\s\S]*?<\/\1>/gi, ' ');

  const candidates = [];
  const pRegex = /<(?:p|article|section)[^>]*>([\s\S]*?)<\/(?:p|article|section)>/gi;
  let pm;
  while ((pm = pRegex.exec(bodyOnly)) !== null) {
    const clean = stripHtmlTags(pm[1]);
    if (
      clean.length >= 45 &&
      clean.length <= 1000 &&
      !/^(cookie|privacy|terms|copyright|subscribe|sign in|log in|all rights reserved)/i.test(clean)
    ) {
      candidates.push(clean);
    }
    if (candidates.length >= 25) break;
  }

  const listItems = [];
  const liRegex = /<li[^>]*>([\s\S]*?)<\/li>/gi;
  let lm;
  while ((lm = liRegex.exec(bodyOnly)) !== null) {
    const clean = stripHtmlTags(lm[1]);
    if (clean.length >= 10 && clean.length <= 220 && !/^(home|about|contact|menu|login|privacy|terms)$/i.test(clean)) {
      listItems.push(clean);
    }
    if (listItems.length >= 20) break;
  }

  const queryTokens = String(query || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(
      (t) =>
        t.length > 2 &&
        !/^(the|and|for|with|what|who|where|when|why|how|tell|give|show|search|google|find|about|from|into|today|are|was|were|does|did|can)$/.test(t)
    );

  const scoredParagraphs = candidates.map((p, idx) => {
    const low = p.toLowerCase();
    let score = idx < 4 ? 0.5 : 0;
    for (const tok of queryTokens) {
      if (low.includes(tok)) score += 2;
    }
    if (queryTokens.length >= 2 && low.includes(queryTokens.join(' '))) score += 3;
    if (/\b(why|because|cause|means|defined as|used for|consists of|is a|are a|\d{4}|\d+%|\$\d+)\b/i.test(low)) {
      score += 1;
    }
    return { text: p, score };
  });

  scoredParagraphs.sort((a, b) => b.score - a.score);
  const topParagraphs = scoredParagraphs.slice(0, maxParagraphs).map((s) => s.text);
  const bestAnswer = formatToTwoLines(
    topParagraphs[0] || metaDesc || '',
    2
  );

  return {
    title,
    metaDesc,
    bestAnswer,
    paragraphs: topParagraphs.length > 0 ? topParagraphs : metaDesc ? [metaDesc] : [],
    listItems: [...new Set(listItems)],
  };
}

async function fetchWebsiteContent(url, query, timeoutMs = 4200) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; ViewLikeHumanAssistant/1.0)',
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
      },
    });
    if (!resp.ok) return null;
    const contentType = String(resp.headers.get('content-type') || '').toLowerCase();
    if (contentType && !contentType.includes('text/html') && !contentType.includes('xhtml')) {
      return null;
    }
    const html = await resp.text();
    const extracted = extractRelevantAnswerFromHtml(html, query);
    if (!extracted.bestAnswer && extracted.paragraphs.length === 0) return null;
    return {
      url,
      domain: getDomainName(url),
      title: extracted.title || getDomainName(url),
      summary: extracted.bestAnswer,
      paragraphs: extracted.paragraphs,
      listItems: extracted.listItems,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function queryGoogleWeb(query, maxResults = 6) {
  const url = `https://www.google.com/search?q=${encodeURIComponent(query)}&hl=en&gbv=1&num=${maxResults}`;
  const html = await fetchTextWithTimeout(url, 4500);
  const parsed = parseGoogleSearchHtml(html);
  if (parsed.gated || parsed.results.length === 0) return [];
  return parsed.results;
}

async function queryWebSnippets(query, count = 1) {
  const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  const html = await fetchTextWithTimeout(url);
  const titles = [];
  const snippets = [];
  const websites = [];
  const seenUrls = new Set();

  const anchorRegex = /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let am;
  while ((am = anchorRegex.exec(html)) !== null) {
    let href = am[1];
    const uddgMatch = href.match(/[?&]uddg=([^&]+)/);
    if (uddgMatch) {
      try {
        href = decodeURIComponent(uddgMatch[1]);
      } catch {
        // keep href
      }
    } else if (href.startsWith('//')) {
      href = `https:${href}`;
    }
    const cleanTitle = stripHtmlTags(am[2]);
    if (cleanTitle && cleanTitle.length > 3) titles.push(cleanTitle);

    const after = html.slice(am.index + am[0].length, am.index + am[0].length + 500);
    const snipMatch = after.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/a>/i);
    const cleanSnip = snipMatch ? stripHtmlTags(snipMatch[1]) : '';
    if (cleanSnip && cleanSnip.length > 20) snippets.push(cleanSnip);

    if (/^https?:\/\//i.test(href) && !isSkippedSearchDomain(href) && !seenUrls.has(href)) {
      seenUrls.add(href);
      websites.push({
        title: cleanTitle || getDomainName(href),
        url: href,
        domain: getDomainName(href),
        snippet: formatToTwoLines(cleanSnip, 2),
        source: getDomainName(href),
      });
    }
    if (websites.length >= Math.max(count, 6)) break;
  }

  if (snippets.length === 0 && titles.length === 0 && websites.length === 0) return null;
  return {
    source: 'Web Search Snippets',
    url,
    summary: formatToTwoLines(snippets.slice(0, 2).join(' '), 2),
    items: titles.slice(0, count),
    websites,
  };
}

export async function lookupKnowledge(rawQuery, { count: countOverride, useNetwork = true } = {}) {
  const parsed = parseKnowledgeQuery(rawQuery);
  const count = countOverride ? Math.max(1, Math.min(25, Number(countOverride))) : parsed.count;
  const { raw, subject, aspect } = parsed;
  const normalizedQuery = normalizeCommonTypos(raw);
  const googleUrl = `https://www.google.com/search?q=${encodeURIComponent(normalizedQuery)}`;

  if (aspect === 'weather') {
    if (!useNetwork) {
      return {
        found: false,
        query: raw,
        subject: `${subject} Weather`,
        aspect: 'weather',
        count: 1,
        source: 'Google Search',
        url: googleUrl,
        googleUrl,
        sources: [{ name: 'Google Weather', url: googleUrl }],
        websites: [],
        summary: `Offline mode — open Google Weather for ${subject} in the browser.`,
        sectionTitle: '',
        items: [],
      };
    }
    return lookupWeather(subject, normalizedQuery);
  }

  if (useNetwork) {
    const settled = await Promise.allSettled([
      queryGoogleWeb(normalizedQuery, 6),
      queryWikipedia(subject, aspect, count),
      queryDuckDuckGo(normalizedQuery, count),
      queryWebSnippets(normalizedQuery, count),
    ]);

    const googleSites = settled[0].status === 'fulfilled' ? settled[0].value : [];
    const wiki = settled[1].status === 'fulfilled' ? settled[1].value : null;
    const ddg = settled[2].status === 'fulfilled' ? settled[2].value : null;
    const web = settled[3].status === 'fulfilled' ? settled[3].value : null;

    // Combine candidate websites discovered from Google.com first, then Web snippets
    const candidateSites = [];
    const seenUrls = new Set();
    for (const site of [...googleSites, ...(web?.websites || [])]) {
      if (!site?.url || seenUrls.has(site.url)) continue;
      seenUrls.add(site.url);
      candidateSites.push(site);
    }

    // Directly fetch & read top 3 discovered websites for exact passages matching the user's question
    const visitedResults = await Promise.allSettled(
      candidateSites.slice(0, 3).map((site) => fetchWebsiteContent(site.url, normalizedQuery))
    );
    const visitedPages = [];
    for (let i = 0; i < visitedResults.length; i += 1) {
      const vr = visitedResults[i];
      if (vr.status === 'fulfilled' && vr.value) {
        visitedPages.push(vr.value);
      }
    }

    const enrichedWebsites = candidateSites.slice(0, 6).map((site) => {
      const visited = visitedPages.find((p) => p.url === site.url);
      return {
        title: visited?.title || site.title,
        url: site.url,
        domain: site.domain,
        summary: visited?.summary || site.snippet || '',
        paragraphs: visited?.paragraphs || (site.snippet ? [site.snippet] : []),
      };
    });

    const sources = [];
    if (googleSites.length > 0) sources.push({ name: 'Google Search', url: googleUrl });
    for (const vp of visitedPages) {
      sources.push({ name: vp.domain, url: vp.url });
    }
    if (wiki) sources.push({ name: wiki.source, url: wiki.url });
    if (ddg) sources.push({ name: ddg.source, url: ddg.url });
    if (web && sources.length === 0) sources.push({ name: web.source, url: web.url });

    // Merge list items if user requested multiple items or a specific list aspect
    const visitedListItems = visitedPages.flatMap((p) => p.listItems || []);
    const mergedItems = [
      ...(wiki?.items || []),
      ...(ddg?.items || []),
      ...(visitedListItems.length > 0 ? visitedListItems : web?.items || []),
    ];
    const uniqueItems = [...new Set(mergedItems)].slice(0, count);

    if ((aspect !== 'summary' || count > 1) && uniqueItems.length > 0) {
      const bestContextSummary =
        visitedPages.find((p) => p.summary)?.summary || wiki?.summary || ddg?.summary || '';
      return {
        found: true,
        query: raw,
        subject: wiki?.title || visitedPages[0]?.title || subject,
        aspect,
        count,
        source: sources.map((s) => s.name).slice(0, 4).join(' & ') || 'Google & Web',
        url: visitedPages[0]?.url || wiki?.url || sources[0]?.url || googleUrl,
        googleUrl,
        sources,
        websites: enrichedWebsites,
        summary: bestContextSummary,
        sectionTitle: wiki?.sectionTitle || (count > 1 ? `Top ${uniqueItems.length}` : ''),
        items: uniqueItems,
      };
    }

    const visitedAnswer = visitedPages.find((p) => p.summary)?.summary || '';
    const bestSummary =
      ddg?.summary ||
      visitedAnswer ||
      wiki?.summary ||
      web?.summary ||
      (ddg?.items?.[0] ? formatToTwoLines(ddg.items[0], 2) : '');

    if (bestSummary) {
      const sourceNames = sources.map((s) => s.name).slice(0, 4).join(' & ') || 'Google & Web';
      return {
        found: true,
        query: raw,
        subject: visitedPages[0]?.title || wiki?.title || ddg?.title || subject,
        aspect,
        count,
        source: sourceNames,
        url: visitedPages[0]?.url || sources[0]?.url || googleUrl,
        googleUrl,
        sources,
        websites: enrichedWebsites,
        summary: `${bestSummary}\n(Collected from ${sourceNames})`,
        sectionTitle: '',
        items: [],
      };
    }
  }

  return {
    found: false,
    query: raw,
    subject,
    aspect,
    count,
    source: 'Google Search',
    url: googleUrl,
    googleUrl,
    sources: [{ name: 'Google Search', url: googleUrl }],
    websites: [],
    summary: `I couldn't reach live websites right now, so I opened a Google Search for "${normalizedQuery}" in the browser.`,
    sectionTitle: '',
    items: [],
  };
}
