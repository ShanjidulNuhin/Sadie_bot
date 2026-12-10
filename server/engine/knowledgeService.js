/**
 * Factual Knowledge & List Lookup Service
 *
 * Answers real-world factual queries, biographies, and lists (e.g., "movie list of sadie sink",
 * "who is ...", "books by ...") using Wikipedia's open API + DuckDuckGo Instant Answer API,
 * with a clean Google Search link fallback when offline.
 */

async function fetchJsonWithTimeout(url, timeoutMs = 5000) {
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

export function parseKnowledgeQuery(rawText) {
  const text = String(rawText || '').trim();
  const lower = text.toLowerCase();

  let aspect = 'summary';
  if (/\b(movies?|films?|filmography|tv shows?|series|acted in)\b/i.test(lower)) {
    aspect = 'movies';
  } else if (/\b(songs?|albums?|music|discography)\b/i.test(lower)) {
    aspect = 'music';
  } else if (/\b(books?|novels?|bibliography|wrote)\b/i.test(lower)) {
    aspect = 'books';
  } else if (/\b(awards?|nominations?)\b/i.test(lower)) {
    aspect = 'awards';
  }

  // Strip conversational lead-ins and aspect words to isolate the subject/entity
  let subject = text
    .replace(/^(?:please\s+|can\s+you\s+|could\s+you\s+|would\s+you\s+)?/i, '')
    .replace(
      /^(?:give\s*\/\s*tell\s+me|give\s+me|tell\s+me|show\s+me|what\s+are|what\s+is|who\s+is|who\s+was|list\s+of|find\s+me|get\s+me)\s+/i,
      ''
    )
    .replace(/^(?:the|a|an|some|all)\s+/i, '')
    .replace(/\b(?:movie\s+list|film\s+list|movies?|films?|filmography|tv\s+shows?|songs?|albums?|discography|books?|novels?|awards?|list|biography|history|details|info|information)\s+(?:of|for|about|by)\s+/i, '')
    .replace(/\b(?:of|for|about|by)\s+(?:movie\s+list|movies?|films?|filmography)\b/i, '')
    .replace(/\b(?:movie\s+list|movies?|films?|filmography|songs?|books?|list)\b$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!?]+$/, '');

  if (!subject) subject = text.replace(/[.!?]+$/, '').trim();

  return { raw: text, subject, aspect };
}

function stripHtmlTags(html) {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<sup[\s\S]*?<\/sup>/gi, '') // remove citation brackets like [1]
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&ndash;|&mdash;/g, '–')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractItemsFromSectionHtml(html, maxItems = 15) {
  const items = [];

  // 1. Try table rows (common for Wikipedia Filmography tables)
  const rowRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let rowMatch;
  while ((rowMatch = rowRegex.exec(html)) !== null) {
    const rowHtml = rowMatch[1];
    if (/<th\b/i.test(rowHtml) && !/<td\b/i.test(rowHtml)) continue; // header row
    const cells = [];
    const cellRegex = /<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi;
    let cellMatch;
    while ((cellMatch = cellRegex.exec(rowHtml)) !== null) {
      const cleaned = stripHtmlTags(cellMatch[1]);
      if (cleaned) cells.push(cleaned);
    }
    if (cells.length >= 2) {
      // Format cleanly: e.g. "2017–present — Stranger Things (Max Mayfield)"
      items.push(cells.slice(0, 3).join(' — '));
    }
    if (items.length >= maxItems) break;
  }

  // 2. Also check bullet list items <li> if few table rows
  if (items.length < 3) {
    const liRegex = /<li[^>]*>([\s\S]*?)<\/li>/gi;
    let liMatch;
    while ((liMatch = liRegex.exec(html)) !== null) {
      const cleaned = stripHtmlTags(liMatch[1]);
      if (cleaned && cleaned.length > 3 && !/^edit$/i.test(cleaned)) {
        items.push(cleaned);
      }
      if (items.length >= maxItems) break;
    }
  }

  return [...new Set(items)].slice(0, maxItems);
}

async function queryWikipedia(subject, aspect) {
  // 1. Search Wikipedia for exact page title
  const searchUrl =
    `https://en.wikipedia.org/w/api.php?action=query&list=search` +
    `&srsearch=${encodeURIComponent(subject)}&srlimit=3&format=json&origin=*`;
  const searchData = await fetchJsonWithTimeout(searchUrl);
  const topHit = searchData?.query?.search?.[0];
  if (!topHit?.title) return null;

  const pageTitle = topHit.title;
  const pageUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(pageTitle.replace(/ /g, '_'))}`;

  // 2. Fetch summary intro extract
  const extractUrl =
    `https://en.wikipedia.org/w/api.php?action=query&prop=extracts&exintro=1&explaintext=1` +
    `&titles=${encodeURIComponent(pageTitle)}&format=json&origin=*`;
  const extractData = await fetchJsonWithTimeout(extractUrl);
  const pages = Object.values(extractData?.query?.pages || {});
  const summaryText = pages[0]?.extract || '';

  // 3. If user asked for a specific list/aspect (movies, music, books, awards), parse matching sections
  let listItems = [];
  let matchedSectionTitle = '';
  if (aspect !== 'summary') {
    const secUrl =
      `https://en.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent(pageTitle)}` +
      `&prop=sections&format=json&origin=*`;
    const secData = await fetchJsonWithTimeout(secUrl);
    const sections = secData?.parse?.sections || [];

    const aspectMatchers = {
      movies: /\b(filmography|film|television|movies|selected works)\b/i,
      music: /\b(discography|albums|singles|songs)\b/i,
      books: /\b(bibliography|books|works|publications)\b/i,
      awards: /\b(awards|nominations|accolades)\b/i,
    };
    const re = aspectMatchers[aspect];
    const targetSections = sections.filter((s) => re && re.test(s.line)).slice(0, 3);

    for (const sec of targetSections) {
      const secHtmlUrl =
        `https://en.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent(pageTitle)}` +
        `&section=${encodeURIComponent(sec.index)}&prop=text&format=json&origin=*`;
      const secHtmlData = await fetchJsonWithTimeout(secHtmlUrl);
      const html = secHtmlData?.parse?.text?.['*'] || '';
      const extracted = extractItemsFromSectionHtml(html, 14);
      if (extracted.length > 0) {
        if (!matchedSectionTitle) matchedSectionTitle = sec.line;
        listItems.push(...extracted);
      }
      if (listItems.length >= 15) break;
    }
    listItems = [...new Set(listItems)].slice(0, 15);
  }

  return {
    title: pageTitle,
    url: pageUrl,
    source: 'Wikipedia',
    summary: summaryText.split('\n')[0] || '',
    sectionTitle: matchedSectionTitle,
    items: listItems,
  };
}

async function queryDuckDuckGo(query) {
  const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
  const data = await fetchJsonWithTimeout(url);
  const abstract = data?.AbstractText || '';
  const related = (data?.RelatedTopics || [])
    .map((r) => r.Text)
    .filter(Boolean)
    .slice(0, 6);
  if (!abstract && related.length === 0) return null;
  return {
    title: data?.Heading || query,
    url: data?.AbstractURL || `https://www.google.com/search?q=${encodeURIComponent(query)}`,
    source: data?.AbstractSource || 'DuckDuckGo Instant Answer',
    summary: abstract,
    items: related,
  };
}

export async function lookupKnowledge(rawQuery, { useNetwork = true } = {}) {
  const { raw, subject, aspect } = parseKnowledgeQuery(rawQuery);
  const googleUrl = `https://www.google.com/search?q=${encodeURIComponent(raw)}`;

  if (useNetwork) {
    try {
      const wiki = await queryWikipedia(subject, aspect);
      if (wiki && (wiki.items.length > 0 || wiki.summary)) {
        return {
          found: true,
          query: raw,
          subject: wiki.title,
          aspect,
          source: wiki.source,
          url: wiki.url,
          googleUrl,
          summary: wiki.summary,
          sectionTitle: wiki.sectionTitle,
          items: wiki.items,
        };
      }
    } catch {
      // Try secondary source
    }

    try {
      const ddg = await queryDuckDuckGo(raw);
      if (ddg) {
        return {
          found: true,
          query: raw,
          subject: ddg.title,
          aspect,
          source: ddg.source,
          url: ddg.url,
          googleUrl,
          summary: ddg.summary,
          sectionTitle: '',
          items: ddg.items,
        };
      }
    } catch {
      // Fall through to offline link
    }
  }

  return {
    found: false,
    query: raw,
    subject,
    aspect,
    source: 'Google Search',
    url: googleUrl,
    googleUrl,
    summary: `I couldn't reach the live knowledge index right now, so I opened a Google Search for "${raw}" in the browser.`,
    sectionTitle: '',
    items: [],
  };
}
