/**
 * HD Direct Image Search Service
 *
 * Fetches high-definition (HD: >= 1200px / Full Original) embeddable image URLs
 * from Wikimedia Commons, Wikipedia, and Openverse.
 * Prioritizes:
 *   1. Exact subject relevance (filename/title token match)
 *   2. Latest / most recent uploads (timestamp descending)
 *   3. HD resolution (1920px+ / original full-res)
 *   4. Excluding already-shown URLs so "give me more image" returns fresh results.
 */

const MIN_PREFERRED_HD_WIDTH = 1200;
const MIN_ACCEPTABLE_WIDTH = 720;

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

function isBadImageTitle(title) {
  return /\b(icon|logo|flag|diagram|chart|map|signature|coat of arms|emblem)\b/i.test(String(title || ''));
}

function computeRelevanceScore(title, query) {
  const tokens = String(query || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1 && !/^(hd|latest|new|recent|beautiful|best|nice)$/.test(t));
  if (tokens.length === 0) return 1;
  const hay = String(title || '').toLowerCase();
  let matched = 0;
  for (const tok of tokens) {
    if (hay.includes(tok)) matched += 1;
  }
  return matched / tokens.length;
}

async function searchWikimediaBatch(query, sortMode, limit, offset = 0) {
  const url =
    `https://commons.wikimedia.org/w/api.php?action=query&generator=search` +
    `&gsrnamespace=6&gsrsearch=${encodeURIComponent(query)}&gsrlimit=${limit}&gsroffset=${offset}` +
    `&gsrsort=${sortMode}&prop=imageinfo&iiprop=url|mime|size|timestamp&iiurlwidth=1920&format=json&origin=*`;
  const data = await fetchJsonWithTimeout(url);
  const pages = Object.values(data?.query?.pages || {});
  const images = [];
  for (const page of pages) {
    const info = page?.imageinfo?.[0];
    if (!info) continue;
    const mime = String(info.mime || '');
    if (!/^image\/(jpeg|jpg|png|webp)/i.test(mime)) continue;

    const title = String(page.title || query).replace(/^File:/i, '').replace(/\.[^.]+$/, '');
    if (isBadImageTitle(title)) continue;

    const width = Number(info.width || info.thumbwidth || 0);
    const height = Number(info.height || info.thumbheight || 0);
    if (width && width < MIN_ACCEPTABLE_WIDTH && height < 540) continue;

    const fullUrl = info.url || info.thumburl;
    const hdThumb = info.thumburl || info.url;
    if (!fullUrl) continue;

    const tsMs = info.timestamp ? Date.parse(info.timestamp) : 0;
    images.push({
      title,
      url: fullUrl,
      thumbUrl: hdThumb,
      width,
      height,
      timestampMs: Number.isFinite(tsMs) ? tsMs : 0,
      hd: width >= MIN_PREFERRED_HD_WIDTH || height >= 720,
      source: 'Wikimedia Commons HD',
    });
  }
  return images;
}

async function searchWikimediaImages(query, limit = 6, offset = 0) {
  const batchLimit = Math.max(12, limit * 4);
  const [recentRes, relRes] = await Promise.allSettled([
    searchWikimediaBatch(query, 'create_timestamp_desc', batchLimit, offset),
    searchWikimediaBatch(query, 'relevance', batchLimit, offset),
  ]);
  const combined = [];
  if (recentRes.status === 'fulfilled') combined.push(...recentRes.value);
  if (relRes.status === 'fulfilled') combined.push(...relRes.value);
  return combined;
}

async function searchWikipediaImages(query, limit = 6) {
  const url =
    `https://en.wikipedia.org/w/api.php?action=query&generator=search` +
    `&gsrsearch=${encodeURIComponent(query)}&gsrlimit=${Math.max(10, limit * 3)}` +
    `&prop=pageimages|revisions&piprop=thumbnail|original&pithumbsize=1920&rvprop=timestamp&format=json&origin=*`;
  const data = await fetchJsonWithTimeout(url);
  const pages = Object.values(data?.query?.pages || {});
  const images = [];
  for (const page of pages) {
    const orig = page?.original?.source;
    const thumb = page?.thumbnail?.source;
    const fullUrl = orig || thumb;
    if (!fullUrl) continue;

    const width = Number(page?.original?.width || page?.thumbnail?.width || 0);
    const height = Number(page?.original?.height || page?.thumbnail?.height || 0);
    if (width && width < MIN_ACCEPTABLE_WIDTH && height < 540) continue;

    const revTs = page?.revisions?.[0]?.timestamp ? Date.parse(page.revisions[0].timestamp) : 0;
    images.push({
      title: page.title || query,
      url: fullUrl,
      thumbUrl: thumb || fullUrl,
      width,
      height,
      timestampMs: Number.isFinite(revTs) ? revTs : 0,
      hd: width >= MIN_PREFERRED_HD_WIDTH || height >= 720,
      source: 'Wikipedia HD',
    });
  }
  return images;
}

async function searchOpenverseImages(query, limit = 6, page = 1) {
  const url = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&page=${page}&page_size=${Math.max(15, limit * 5)}`;
  const data = await fetchJsonWithTimeout(url);
  const results = Array.isArray(data?.results) ? data.results : [];
  return results
    .filter((r) => {
      if (!r.url) return false;
      const w = Number(r.width || 0);
      const h = Number(r.height || 0);
      return (w === 0 && h === 0) || w >= MIN_ACCEPTABLE_WIDTH || h >= 540;
    })
    .map((r) => {
      const width = Number(r.width || 0);
      const height = Number(r.height || 0);
      const tsMs = r.created_on ? Date.parse(r.created_on) : r.indexed_on ? Date.parse(r.indexed_on) : 0;
      return {
        title: r.title || query,
        url: r.url,
        thumbUrl: r.url,
        width,
        height,
        timestampMs: Number.isFinite(tsMs) ? tsMs : 0,
        hd: width >= MIN_PREFERRED_HD_WIDTH || height >= 720,
        source: `${r.source || 'Openverse'} HD`,
      };
    });
}

function buildFallbackSvgImage(query, variant = 0, count = 1) {
  const clean = String(query || 'Scene').trim();
  const isTree = /\b(tree|forest|nature|leaf|oak|pine|park|garden)\b/i.test(clean);
  const palettes = [
    ['#1e1b4b', '#312e81', '#0f766e', '#fde68a'],
    ['#0f172a', '#1e3a8a', '#0369a1', '#bae6fd'],
    ['#3b0764', '#701a75', '#be185d', '#fbcfe8'],
    ['#064e3b', '#047857', '#0f766e', '#fef08a'],
    ['#451a03', '#92400e', '#b45309', '#fed7aa'],
  ];

  const total = Math.max(1, Math.min(25, Number(count) || 1));
  const out = [];
  for (let i = 0; i < total; i++) {
    const idx = variant * total + i;
    const [c1, c2, c3, sunColor] = palettes[idx % palettes.length];
    const labelSuffix = idx > 0 ? ` (#${idx + 1})` : '';

    const sceneSvg = isTree
      ? `<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080" viewBox="0 0 800 500">
          <defs>
            <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#38bdf8"/>
              <stop offset="65%" stop-color="#bae6fd"/>
              <stop offset="100%" stop-color="#fef3c7"/>
            </linearGradient>
            <radialGradient id="sun" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stop-color="#fef08a"/>
              <stop offset="100%" stop-color="#f59e0b" stop-opacity="0"/>
            </radialGradient>
          </defs>
          <rect width="800" height="500" fill="url(#sky)"/>
          <circle cx="${630 - (idx % 5) * 65}" cy="110" r="85" fill="url(#sun)"/>
          <circle cx="${630 - (idx % 5) * 65}" cy="110" r="36" fill="#fef08a"/>
          <path d="M0 370 Q220 330 420 365 T800 355 L800 500 L0 500 Z" fill="#15803d"/>
          <path d="M0 405 Q260 375 540 405 T800 395 L800 500 L0 500 Z" fill="#166534"/>
          <path d="M382 405 L388 265 L412 265 L418 405 Z" fill="#78350f"/>
          <path d="M398 300 L355 245 L365 240 L400 285 Z" fill="#78350f"/>
          <path d="M402 290 L448 240 L455 248 L405 305 Z" fill="#78350f"/>
          <circle cx="400" cy="205" r="82" fill="#15803d"/>
          <circle cx="340" cy="235" r="58" fill="#16a34a"/>
          <circle cx="460" cy="235" r="58" fill="#16a34a"/>
          <circle cx="400" cy="160" r="62" fill="#22c55e"/>
          <circle cx="365" cy="195" r="46" fill="#4ade80" opacity="0.55"/>
          <text x="24" y="476" font-family="sans-serif" font-size="18" fill="#dcfce7" opacity="0.9">${clean.replace(/[<>&"]/g, '')}${labelSuffix}</text>
        </svg>`
      : `<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080" viewBox="0 0 800 500">
          <defs>
            <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stop-color="${c1}"/>
              <stop offset="50%" stop-color="${c2}"/>
              <stop offset="100%" stop-color="${c3}"/>
            </linearGradient>
          </defs>
          <rect width="800" height="500" fill="url(#bg)"/>
          <circle cx="${580 - (idx % 5) * 75}" cy="140" r="75" fill="${sunColor}" opacity="0.85"/>
          <path d="M0 360 L190 220 L360 330 L530 190 L800 370 L800 500 L0 500 Z" fill="#0f172a" opacity="0.65"/>
          <text x="400" y="455" text-anchor="middle" font-family="sans-serif" font-size="22" fill="#e0e7ff">${clean.replace(/[<>&"]/g, '')}${labelSuffix}</text>
        </svg>`;

    const dataUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sceneSvg)}`;
    out.push({
      title: `${clean}${labelSuffix}`,
      url: dataUri,
      thumbUrl: dataUri,
      width: 1920,
      height: 1080,
      hd: true,
      source: 'Offline HD Render',
    });
  }
  return out;
}

export async function searchImages(
  query,
  { limit = 1, excludeUrls = [], pageOffset = 0, useNetwork = true } = {}
) {
  const targetCount = Math.max(1, Math.min(25, Number(limit) || 1));
  const cleanQuery = String(query || 'beautiful nature').trim();
  const excludedSet = new Set(Array.isArray(excludeUrls) ? excludeUrls : Array.from(excludeUrls || []));
  const collected = [];

  if (useNetwork) {
    const fetchTarget = Math.max(6, targetCount * 2);
    const wikiPage = 1 + Math.floor(pageOffset / 3);
    const commonsOffset = pageOffset * 6;
    const settled = await Promise.allSettled([
      searchWikimediaImages(cleanQuery, fetchTarget, commonsOffset),
      searchWikipediaImages(cleanQuery, fetchTarget),
      searchOpenverseImages(cleanQuery, fetchTarget, wikiPage),
    ]);
    for (const res of settled) {
      if (res.status === 'fulfilled' && Array.isArray(res.value)) {
        collected.push(...res.value);
      }
    }
  }

  // Score by: exact subject relevance -> HD -> newest timestamp -> resolution
  const scored = collected.map((img) => ({
    ...img,
    relevance: computeRelevanceScore(img.title, cleanQuery),
  }));

  scored.sort((a, b) => {
    const relDiff = (b.relevance >= 0.5 ? 1 : 0) - (a.relevance >= 0.5 ? 1 : 0);
    if (relDiff !== 0) return relDiff;
    if (Math.abs(b.relevance - a.relevance) > 0.25) return b.relevance - a.relevance;

    const hdDiff = Number(Boolean(b.hd)) - Number(Boolean(a.hd));
    if (hdDiff !== 0) return hdDiff;

    const tsDiff = (b.timestampMs || 0) - (a.timestampMs || 0);
    if (tsDiff !== 0) return tsDiff;

    const areaA = (a.width || 0) * (a.height || 0);
    const areaB = (b.width || 0) * (b.height || 0);
    return areaB - areaA;
  });

  // Prefer relevant HD results that haven't been shown yet
  const relevantPool = scored.filter((img) => img.relevance >= 0.45);
  const basePool = relevantPool.length >= targetCount ? relevantPool : scored;
  const hdOnly = basePool.filter((img) => img.hd);
  const pool = hdOnly.length >= targetCount ? hdOnly : basePool;

  const seen = new Set();
  const unique = [];
  for (const img of pool) {
    if (!img.url || seen.has(img.url) || excludedSet.has(img.url)) continue;
    seen.add(img.url);
    unique.push(img);
    if (unique.length >= targetCount) break;
  }

  if (unique.length === 0) {
    return {
      query: cleanQuery,
      usedFallback: true,
      images: buildFallbackSvgImage(cleanQuery, pageOffset, targetCount),
    };
  }

  return {
    query: cleanQuery,
    usedFallback: false,
    images: unique,
  };
}
