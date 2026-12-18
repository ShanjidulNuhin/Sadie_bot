/**
 * HD Direct Image Search Service
 *
 * Fetches high-definition (HD: >= 1200px / Full Original) embeddable image URLs
 * from Wikimedia Commons (including Category & exact-phrase search), Wikipedia page images,
 * and Openverse. Strictly filters out unrelated/off-topic images so follow-ups like
 * "give me 10 more" stay 100% locked onto the requested subject.
 */

import fs from 'node:fs';
import path from 'node:path';
import { damerauLevenshtein, normalizeUserIntentText } from './languageService.js';

const MIN_PREFERRED_HD_WIDTH = 1200;
const MIN_ACCEPTABLE_WIDTH = 640;

let configFilePath = null;
let runtimeImageConfig = {
  provider: 'auto', // 'auto' | 'serper' | 'google_cse' | 'serpapi'
  serperApiKey: '',
  googleCseKey: '',
  googleCseCx: '',
  serpApiKey: '',
};

export function setImageSearchConfigFile(filePath) {
  configFilePath = filePath || null;
  if (configFilePath && fs.existsSync(configFilePath)) {
    try {
      const saved = JSON.parse(fs.readFileSync(configFilePath, 'utf8'));
      if (saved && typeof saved === 'object') {
        runtimeImageConfig = { ...runtimeImageConfig, ...saved };
      }
    } catch {
      // Ignore malformed config file
    }
  }
}

export function getEffectiveImageSearchConfig() {
  return {
    provider: runtimeImageConfig.provider || 'auto',
    serperApiKey: process.env.SERPER_API_KEY || runtimeImageConfig.serperApiKey || '',
    googleCseKey: process.env.GOOGLE_CSE_KEY || runtimeImageConfig.googleCseKey || '',
    googleCseCx: process.env.GOOGLE_CSE_CX || runtimeImageConfig.googleCseCx || '',
    serpApiKey: process.env.SERPAPI_KEY || runtimeImageConfig.serpApiKey || '',
  };
}

export function getImageSearchPublicConfig() {
  const cfg = getEffectiveImageSearchConfig();
  const activeGoogle = Boolean(
    cfg.serperApiKey || (cfg.googleCseKey && cfg.googleCseCx) || cfg.serpApiKey
  );
  return {
    provider: cfg.provider,
    hasSerperKey: Boolean(cfg.serperApiKey),
    hasGoogleCse: Boolean(cfg.googleCseKey && cfg.googleCseCx),
    hasSerpApiKey: Boolean(cfg.serpApiKey),
    googleCseCx: cfg.googleCseCx || '',
    liveGoogleActive: activeGoogle,
  };
}

export function configureImageSearch(patch = {}) {
  const next = { ...runtimeImageConfig };
  if (patch.provider) next.provider = String(patch.provider);
  if (patch.serperApiKey !== undefined && patch.serperApiKey !== '__KEEP__') {
    next.serperApiKey = String(patch.serperApiKey).trim();
  }
  if (patch.googleCseKey !== undefined && patch.googleCseKey !== '__KEEP__') {
    next.googleCseKey = String(patch.googleCseKey).trim();
  }
  if (patch.googleCseCx !== undefined) {
    next.googleCseCx = String(patch.googleCseCx).trim();
  }
  if (patch.serpApiKey !== undefined && patch.serpApiKey !== '__KEEP__') {
    next.serpApiKey = String(patch.serpApiKey).trim();
  }
  runtimeImageConfig = next;
  if (configFilePath) {
    try {
      fs.mkdirSync(path.dirname(configFilePath), { recursive: true });
      fs.writeFileSync(configFilePath, JSON.stringify(runtimeImageConfig, null, 2), 'utf8');
    } catch {
      // Non-fatal persistence error
    }
  }
  return getImageSearchPublicConfig();
}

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
  return /\b(icon|logo|flag|diagram|chart|map|signature|coat of arms|emblem|commons-logo|wikidata|ambox|edit-clear|question_book)\b/i.test(
    String(title || '')
  );
}

function getQueryTokens(query) {
  return String(query || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1 && !/^(hd|latest|new|recent|beautiful|best|nice|photo|image|picture)$/.test(t));
}

function computeRelevanceScore(textToCheck, query) {
  const tokens = getQueryTokens(query);
  if (tokens.length === 0) return 1;
  const hay = String(textToCheck || '').toLowerCase();
  const hayWords = hay.split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
  let matched = 0;
  for (const tok of tokens) {
    if (hay.includes(tok)) {
      matched += 1;
    } else if (tok.length >= 4 && hayWords.some((hw) => Math.abs(hw.length - tok.length) <= 1 && damerauLevenshtein(tok, hw) <= 1)) {
      matched += 0.9;
    }
  }
  return matched / tokens.length;
}

async function fetchSpellingSuggestion(query) {
  try {
    const url =
      `https://en.wikipedia.org/w/api.php?action=query&list=search` +
      `&srsearch=${encodeURIComponent(query)}&srinfo=suggestion&srlimit=1&format=json&origin=*`;
    const data = await fetchJsonWithTimeout(url, 3500);
    return data?.query?.searchinfo?.suggestion || data?.query?.search?.[0]?.title || null;
  } catch {
    return null;
  }
}

function toTitleCaseUnderscore(query) {
  return String(query || '')
    .trim()
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join('_');
}

function toTitleCaseSpaces(query) {
  return String(query || '')
    .trim()
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

async function searchWikimediaBatch(gsrsearch, sortMode, limit, offset = 0) {
  const url =
    `https://commons.wikimedia.org/w/api.php?action=query&generator=search` +
    `&gsrnamespace=6&gsrsearch=${encodeURIComponent(gsrsearch)}&gsrlimit=${limit}&gsroffset=${offset}` +
    `&gsrsort=${sortMode}&prop=imageinfo&iiprop=url|mime|size|timestamp&iiurlwidth=1920&format=json&origin=*`;
  const data = await fetchJsonWithTimeout(url);
  return parseCommonsPages(data?.query?.pages, gsrsearch);
}

async function searchWikimediaCategory(query, limit = 20) {
  const catTitle = `Category:${toTitleCaseUnderscore(query)}`;
  const url =
    `https://commons.wikimedia.org/w/api.php?action=query&generator=categorymembers` +
    `&gcmtitle=${encodeURIComponent(catTitle)}&gcmnamespace=6&gcmlimit=${limit}` +
    `&prop=imageinfo&iiprop=url|mime|size|timestamp&iiurlwidth=1920&format=json&origin=*`;
  const data = await fetchJsonWithTimeout(url);
  return parseCommonsPages(data?.query?.pages, query, 1.0);
}

function parseCommonsPages(pagesObj, fallbackQuery, forcedRelevance = null) {
  const pages = Object.values(pagesObj || {});
  const images = [];
  for (const page of pages) {
    const info = page?.imageinfo?.[0];
    if (!info) continue;
    const mime = String(info.mime || '');
    if (!/^image\/(jpeg|jpg|png|webp)/i.test(mime)) continue;

    const title = String(page.title || fallbackQuery).replace(/^File:/i, '').replace(/\.[^.]+$/, '');
    if (isBadImageTitle(title)) continue;

    const width = Number(info.width || info.thumbwidth || 0);
    const height = Number(info.height || info.thumbheight || 0);
    if (width && width < MIN_ACCEPTABLE_WIDTH && height < 480) continue;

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
      forcedRelevance,
      source: 'Wikimedia Commons HD',
    });
  }
  return images;
}

async function searchWikimediaImages(query, limit = 10, offset = 0) {
  const batchLimit = Math.max(18, limit * 3);
  const titleQuery = toTitleCaseSpaces(query);
  const tokens = getQueryTokens(titleQuery);
  const exactPhrase = tokens.length >= 2 ? `"${titleQuery}"` : titleQuery;

  const [catRes, recentExactRes, relExactRes, broadRes] = await Promise.allSettled([
    searchWikimediaCategory(titleQuery, 35),
    searchWikimediaBatch(exactPhrase, 'create_timestamp_desc', batchLimit, offset),
    searchWikimediaBatch(exactPhrase, 'relevance', batchLimit, offset),
    tokens.length >= 2 ? searchWikimediaBatch(titleQuery, 'relevance', batchLimit, offset) : Promise.resolve([]),
  ]);

  const combined = [];
  if (catRes.status === 'fulfilled') combined.push(...catRes.value);
  if (recentExactRes.status === 'fulfilled') combined.push(...recentExactRes.value);
  if (relExactRes.status === 'fulfilled') combined.push(...relExactRes.value);
  if (broadRes.status === 'fulfilled') combined.push(...broadRes.value);
  return combined;
}

async function searchWikipediaPageImages(query, limit = 10) {
  // First find the exact Wikipedia page matching the query (NOT unrelated pages)
  const searchUrl =
    `https://en.wikipedia.org/w/api.php?action=query&list=search` +
    `&srsearch=${encodeURIComponent(query)}&srlimit=3&format=json&origin=*`;
  const searchData = await fetchJsonWithTimeout(searchUrl);
  const hits = searchData?.query?.search || [];
  const bestHit = hits.find((h) => computeRelevanceScore(h.title, query) >= 0.5) || hits[0];
  if (!bestHit?.title) return [];

  const pageTitle = bestHit.title;
  // Fetch main pageimage + all non-icon images attached to that page
  const pageUrl =
    `https://en.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(pageTitle)}` +
    `&prop=pageimages|images&piprop=thumbnail|original&pithumbsize=1920&imlimit=20&format=json&origin=*`;
  const pageData = await fetchJsonWithTimeout(pageUrl);
  const page = Object.values(pageData?.query?.pages || {})[0];
  if (!page) return [];

  const results = [];
  const orig = page?.original?.source;
  const thumb = page?.thumbnail?.source;
  if (orig || thumb) {
    const width = Number(page?.original?.width || page?.thumbnail?.width || 0);
    const height = Number(page?.original?.height || page?.thumbnail?.height || 0);
    if (!width || width >= MIN_ACCEPTABLE_WIDTH || height >= 480) {
      results.push({
        title: pageTitle,
        url: orig || thumb,
        thumbUrl: thumb || orig,
        width,
        height,
        timestampMs: Date.now(),
        hd: width >= MIN_PREFERRED_HD_WIDTH || height >= 720,
        forcedRelevance: computeRelevanceScore(pageTitle, query),
        source: 'Wikipedia HD',
      });
    }
  }

  // Also resolve image files embedded in that Wikipedia page (if relevant to query)
  const fileTitles = (page.images || [])
    .map((im) => im.title)
    .filter((t) => t && !isBadImageTitle(t) && /\.(jpe?g|png|webp)$/i.test(t))
    .slice(0, Math.max(8, limit));

  if (fileTitles.length > 0) {
    const infoUrl =
      `https://commons.wikimedia.org/w/api.php?action=query&titles=${encodeURIComponent(fileTitles.join('|'))}` +
      `&prop=imageinfo&iiprop=url|mime|size|timestamp&iiurlwidth=1920&format=json&origin=*`;
    const infoData = await fetchJsonWithTimeout(infoUrl);
    const pageImgs = parseCommonsPages(infoData?.query?.pages, pageTitle);
    for (const img of pageImgs) {
      // Only keep page images whose filename relates to the page/query
      if (computeRelevanceScore(img.title, query) >= 0.5) {
        results.push(img);
      }
    }
  }

  return results;
}

async function searchOpenverseImages(query, limit = 10, page = 1) {
  const url = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&page=${page}&page_size=${Math.max(20, limit * 3)}`;
  const data = await fetchJsonWithTimeout(url);
  const results = Array.isArray(data?.results) ? data.results : [];
  return results
    .filter((r) => {
      if (!r.url) return false;
      const w = Number(r.width || 0);
      const h = Number(r.height || 0);
      if (w > 0 && w < MIN_ACCEPTABLE_WIDTH && h < 480) return false;
      const tagText = (r.tags || []).map((t) => t.name || '').join(' ');
      return computeRelevanceScore(`${r.title || ''} ${tagText}`, query) >= 0.5;
    })
    .map((r) => {
      const width = Number(r.width || 0);
      const height = Number(r.height || 0);
      const tsMs = r.created_on ? Date.parse(r.created_on) : r.indexed_on ? Date.parse(r.indexed_on) : 0;
      const tagText = (r.tags || []).map((t) => t.name || '').join(' ');
      return {
        title: r.title || query,
        url: r.url,
        thumbUrl: r.url,
        width,
        height,
        timestampMs: Number.isFinite(tsMs) ? tsMs : 0,
        hd: width >= MIN_PREFERRED_HD_WIDTH || height >= 720,
        forcedRelevance: computeRelevanceScore(`${r.title || ''} ${tagText}`, query),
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

async function searchSerperGoogleImages(query, limit = 10, pageOffset = 0, apiKey) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);
  try {
    const resp = await fetch('https://google.serper.dev/images', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'X-API-KEY': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        q: query,
        num: Math.max(10, Math.min(30, limit * 2)),
        page: pageOffset + 1,
      }),
    });
    if (!resp.ok) throw new Error(`Serper HTTP ${resp.status}`);
    const data = await resp.json();
    const list = Array.isArray(data?.images) ? data.images : [];
    const now = Date.now();
    return list
      .filter((it) => it?.imageUrl && !isBadImageTitle(it.title))
      .map((it, idx) => {
        const width = Number(it.imageWidth || 0);
        const height = Number(it.imageHeight || 0);
        return {
          title: it.title || query,
          url: it.imageUrl,
          thumbUrl: it.thumbnailUrl || it.imageUrl,
          width,
          height,
          timestampMs: now - idx * 1000,
          hd: width >= MIN_PREFERRED_HD_WIDTH || height >= 720 || !width,
          forcedRelevance: 1.0,
          googleRank: idx + 1,
          source: 'Google Images (Live)',
        };
      });
  } finally {
    clearTimeout(timer);
  }
}

async function searchGoogleCustomSearchImages(query, limit = 10, pageOffset = 0, apiKey, cx) {
  const start = 1 + pageOffset * 10;
  const num = Math.max(1, Math.min(10, limit));
  const url =
    `https://www.googleapis.com/customsearch/v1?key=${encodeURIComponent(apiKey)}` +
    `&cx=${encodeURIComponent(cx)}&q=${encodeURIComponent(query)}` +
    `&searchType=image&num=${num}&start=${start}&safe=active`;
  const data = await fetchJsonWithTimeout(url, 6500);
  const items = Array.isArray(data?.items) ? data.items : [];
  const now = Date.now();
  return items
    .filter((it) => it?.link && !isBadImageTitle(it.title))
    .map((it, idx) => {
      const width = Number(it.image?.width || 0);
      const height = Number(it.image?.height || 0);
      return {
        title: it.title || query,
        url: it.link,
        thumbUrl: it.image?.thumbnailLink || it.link,
        width,
        height,
        timestampMs: now - idx * 1000,
        hd: width >= MIN_PREFERRED_HD_WIDTH || height >= 720 || !width,
        forcedRelevance: 1.0,
        googleRank: idx + 1,
        source: 'Google Custom Search API',
      };
    });
}

async function searchSerpApiGoogleImages(query, pageOffset = 0, apiKey) {
  const url =
    `https://serpapi.com/search.json?engine=google_images` +
    `&q=${encodeURIComponent(query)}&ijn=${pageOffset}&api_key=${encodeURIComponent(apiKey)}`;
  const data = await fetchJsonWithTimeout(url, 7000);
  const items = Array.isArray(data?.images_results) ? data.images_results : [];
  const now = Date.now();
  return items
    .filter((it) => (it?.original || it?.thumbnail) && !isBadImageTitle(it.title))
    .map((it, idx) => {
      const width = Number(it.original_width || 0);
      const height = Number(it.original_height || 0);
      return {
        title: it.title || query,
        url: it.original || it.thumbnail,
        thumbUrl: it.thumbnail || it.original,
        width,
        height,
        timestampMs: now - idx * 1000,
        hd: width >= MIN_PREFERRED_HD_WIDTH || height >= 720 || !width,
        forcedRelevance: 1.0,
        googleRank: idx + 1,
        source: 'Google Images (SerpAPI)',
      };
    });
}

export async function searchGoogleApiImages(query, limit = 10, pageOffset = 0, cfgOverride = null) {
  const cfg = cfgOverride || getEffectiveImageSearchConfig();
  const pref = cfg.provider || 'auto';

  if ((pref === 'serper' || pref === 'auto') && cfg.serperApiKey) {
    try {
      const res = await searchSerperGoogleImages(query, limit, pageOffset, cfg.serperApiKey);
      if (res.length > 0) return res;
    } catch {
      // fall through
    }
  }
  if ((pref === 'google_cse' || pref === 'auto') && cfg.googleCseKey && cfg.googleCseCx) {
    try {
      const res = await searchGoogleCustomSearchImages(query, limit, pageOffset, cfg.googleCseKey, cfg.googleCseCx);
      if (res.length > 0) return res;
    } catch {
      // fall through
    }
  }
  if ((pref === 'serpapi' || pref === 'auto') && cfg.serpApiKey) {
    try {
      const res = await searchSerpApiGoogleImages(query, pageOffset, cfg.serpApiKey);
      if (res.length > 0) return res;
    } catch {
      // fall through
    }
  }
  return [];
}

function unescapeGoogleUrl(raw) {
  return String(raw || '')
    .replace(/\\u003d/gi, '=')
    .replace(/\\u0026/gi, '&')
    .replace(/\\u002f/gi, '/')
    .replace(/\\x3d/gi, '=')
    .replace(/\\x26/gi, '&')
    .replace(/\\x2f/gi, '/')
    .replace(/\\\//g, '/')
    .replace(/&amp;/gi, '&')
    .trim();
}

function isGoogleBlockedOrGatedHtml(html) {
  const low = String(html || '').toLowerCase();
  return (
    low.includes('/sorry/index') ||
    low.includes('unusual traffic') ||
    low.includes('g-recaptcha') ||
    low.includes('detected unusual traffic')
  );
}

function isDisallowedGoogleImageUrl(url) {
  const low = String(url || '').toLowerCase();
  if (!/^https?:\/\//i.test(low)) return true;
  if (
    /(?:^|\/\/|\.)(?:google\.com|gstatic\.com|googleapis\.com|ggpht\.com|googleusercontent\.com\/|youtube\.com\/s\/|w3\.org|schema\.org|wikimedia\.org\/static)\b/i.test(
      low
    )
  ) {
    return true;
  }
  if (/\.(?:svg|ico|gif)(?:$|\?)/i.test(low)) return true;
  if (/(?:favicon|sprite|logo|pixel|spacer|1x1)/i.test(low)) return true;
  return false;
}

export function parseGoogleImagesHtml(html, query = '') {
  const raw = String(html || '');
  if (!raw || isGoogleBlockedOrGatedHtml(raw)) {
    return { gated: isGoogleBlockedOrGatedHtml(raw), images: [] };
  }

  const now = Date.now();
  const results = [];
  const seen = new Set();

  // 1. Parse /imgres?imgurl=... links (Google Images full-res anchor URLs)
  const imgresRe = /\/imgres\?([^"'<>\s]+)/gi;
  let m;
  while ((m = imgresRe.exec(raw)) !== null) {
    try {
      const qs = m[1].replace(/&amp;/g, '&');
      const params = new URLSearchParams(qs);
      const imgurl = unescapeGoogleUrl(params.get('imgurl') || '');
      if (!imgurl || isDisallowedGoogleImageUrl(imgurl) || seen.has(imgurl)) continue;
      seen.add(imgurl);
      const w = parseInt(params.get('w') || '0', 10) || 0;
      const h = parseInt(params.get('h') || '0', 10) || 0;
      results.push({
        title: `${query} (Google Image #${results.length + 1})`,
        url: imgurl,
        thumbUrl: imgurl,
        width: w,
        height: h,
        timestampMs: now - results.length * 1000,
        hd: w >= MIN_PREFERRED_HD_WIDTH || h >= 720 || !w,
        forcedRelevance: 1.0,
        googleRank: results.length + 1,
        source: 'Google Images',
      });
    } catch {
      // ignore malformed URL params
    }
  }

  // 2. Parse embedded AF_initDataCallback full-res image tuples ["https://...", h, w] paired with nearby encrypted-tbn thumbnails
  const tupleRe = /\[\s*"(https?:\/\/(?:[^"\\]|\\.)+)"\s*,\s*(\d{2,4})\s*,\s*(\d{2,4})\s*\]/g;
  let lastTbn = '';
  let tm;
  while ((tm = tupleRe.exec(raw)) !== null) {
    const candidateUrl = unescapeGoogleUrl(tm[1]);
    const dimA = parseInt(tm[2], 10);
    const dimB = parseInt(tm[3], 10);
    if (/encrypted-tbn\d*\.gstatic\.com\/images\?/i.test(candidateUrl)) {
      lastTbn = candidateUrl;
      continue;
    }
    if (isDisallowedGoogleImageUrl(candidateUrl) || seen.has(candidateUrl)) continue;
    if (Math.max(dimA, dimB) < 320) continue;

    seen.add(candidateUrl);
    results.push({
      title: `${query} (Google Image #${results.length + 1})`,
      url: candidateUrl,
      thumbUrl: lastTbn || candidateUrl,
      width: Math.max(dimA, dimB),
      height: Math.min(dimA, dimB),
      timestampMs: now - results.length * 1000,
      hd: Math.max(dimA, dimB) >= MIN_PREFERRED_HD_WIDTH || Math.min(dimA, dimB) >= 720,
      forcedRelevance: 1.0,
      googleRank: results.length + 1,
      source: 'Google Images',
    });
    lastTbn = '';
    if (results.length >= 40) break;
  }

  // 3. Parse classic "ou":"https://..." format if present
  const ouRe = /"ou"\s*:\s*"(https?:\/\/(?:[^"\\]|\\.)+)"/gi;
  let om;
  while ((om = ouRe.exec(raw)) !== null && results.length < 40) {
    const imgUrl = unescapeGoogleUrl(om[1]);
    if (!imgUrl || isDisallowedGoogleImageUrl(imgUrl) || seen.has(imgUrl)) continue;
    seen.add(imgUrl);
    results.push({
      title: `${query} (Google Image #${results.length + 1})`,
      url: imgUrl,
      thumbUrl: imgUrl,
      width: 0,
      height: 0,
      timestampMs: now - results.length * 1000,
      hd: true,
      forcedRelevance: 1.0,
      googleRank: results.length + 1,
      source: 'Google Images',
    });
  }

  // 4. Fallback to Google encrypted-tbn thumbnails embedded in basic HTML (gbv=1&sout=1)
  if (results.length === 0) {
    const tbnRe = /<img[^>]+src=["'](https?:\/\/encrypted-tbn\d*\.gstatic\.com\/images\?q=tbn:[^"']+)["'][^>]*>/gi;
    let gm;
    while ((gm = tbnRe.exec(raw)) !== null && results.length < 30) {
      const tbnUrl = unescapeGoogleUrl(gm[1]);
      if (!tbnUrl || seen.has(tbnUrl)) continue;
      seen.add(tbnUrl);
      const altMatch = gm[0].match(/alt=["']([^"']*)["']/i);
      const title = (altMatch?.[1] || '').trim() || `${query} (Google Image #${results.length + 1})`;
      results.push({
        title,
        url: tbnUrl,
        thumbUrl: tbnUrl,
        width: 0,
        height: 0,
        timestampMs: now - results.length * 1000,
        hd: true,
        forcedRelevance: 1.0,
        googleRank: results.length + 1,
        source: 'Google Images',
      });
    }
  }

  return { gated: false, images: results };
}

async function fetchGoogleHtmlWithHeaders(url, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return await resp.text();
  } finally {
    clearTimeout(timer);
  }
}

export async function searchGoogleDirectImages(query, pageOffset = 0) {
  const encoded = encodeURIComponent(String(query || '').trim());
  const urls = [
    `https://www.google.com/search?q=${encoded}&udm=2&tbm=isch&hl=en&safe=active&ijn=${pageOffset}`,
    `https://www.google.com/search?q=${encoded}&tbm=isch&hl=en&gbv=1&sout=1&start=${pageOffset * 20}`,
  ];

  for (const url of urls) {
    try {
      const html = await fetchGoogleHtmlWithHeaders(url, 6000);
      const parsed = parseGoogleImagesHtml(html, query);
      if (parsed.gated) return [];
      if (parsed.images.length > 0) return parsed.images;
    } catch {
      // try next Google Images endpoint format
    }
  }
  return [];
}

export async function searchImages(
  query,
  { limit = 1, excludeUrls = [], pageOffset = 0, useNetwork = true } = {}
) {
  const targetCount = Math.max(1, Math.min(25, Number(limit) || 1));
  let cleanQuery = normalizeUserIntentText(query || 'beautiful nature') || 'beautiful nature';
  let canonicalQuery = toTitleCaseSpaces(cleanQuery);
  const excludedSet = new Set(Array.isArray(excludeUrls) ? excludeUrls : Array.from(excludeUrls || []));
  const collected = [];

  if (useNetwork) {
    // 1. Try configured live Google Images API first (Serper / Google CSE / SerpAPI)
    const googleApiResults = await searchGoogleApiImages(canonicalQuery, targetCount, pageOffset);
    if (googleApiResults.length > 0) {
      collected.push(...googleApiResults);
    }

    // 2. Search Google Images directly from google.com when no API key is configured or more are needed
    const apiRemainingNeeded = googleApiResults.filter((g) => !excludedSet.has(g.url)).length < targetCount;
    if (apiRemainingNeeded) {
      const googleDirectResults = await searchGoogleDirectImages(canonicalQuery, pageOffset);
      if (googleDirectResults.length > 0) {
        collected.push(...googleDirectResults);
      }
    }

    // 3. Supplement or fall back to Wikimedia Commons, Wikipedia, and Openverse if needed
    const remainingNeeded = collected.filter((g) => !excludedSet.has(g.url)).length < targetCount;
    if (remainingNeeded) {
      const fetchTarget = Math.max(10, targetCount * 2);
      const wikiPage = 1 + Math.floor(pageOffset / 3);
      const commonsOffset = pageOffset * 8;
      const settled = await Promise.allSettled([
        searchWikimediaImages(canonicalQuery, fetchTarget, commonsOffset),
        searchWikipediaPageImages(canonicalQuery, fetchTarget),
        searchOpenverseImages(canonicalQuery, fetchTarget, wikiPage),
      ]);
      for (const res of settled) {
        if (res.status === 'fulfilled' && Array.isArray(res.value)) {
          collected.push(...res.value);
        }
      }

      // Check whether any collected image actually passes relevance before deciding spelling retry
      const preTokens = getQueryTokens(canonicalQuery);
      const preMinRel = preTokens.length >= 2 ? 0.5 : 0.4;
      const hasRelevantMatch = collected.some((img) => {
        const rel =
          typeof img.forcedRelevance === 'number'
            ? img.forcedRelevance
            : computeRelevanceScore(`${img.title} ${img.url}`, canonicalQuery);
        return rel >= preMinRel;
      });

      // If user misspelled entity name (e.g. "albrt einstin", "sadie sinnk", "sadei snik"), auto-correct via Wikipedia suggestion
      if (!hasRelevantMatch) {
        const suggestion = await fetchSpellingSuggestion(canonicalQuery);
        if (suggestion && suggestion.toLowerCase() !== canonicalQuery.toLowerCase()) {
          cleanQuery = suggestion;
          canonicalQuery = toTitleCaseSpaces(suggestion);
          const retrySettled = await Promise.allSettled([
            searchGoogleDirectImages(canonicalQuery, pageOffset),
            searchWikimediaImages(canonicalQuery, fetchTarget, commonsOffset),
            searchWikipediaPageImages(canonicalQuery, fetchTarget),
            searchOpenverseImages(canonicalQuery, fetchTarget, wikiPage),
          ]);
          for (const res of retrySettled) {
            if (res.status === 'fulfilled' && Array.isArray(res.value)) {
              collected.push(...res.value);
            }
          }
        }
      }
    }
  }

  // Strictly score subject relevance -> never mix in unrelated random images
  const scored = collected.map((img) => ({
    ...img,
    relevance:
      typeof img.forcedRelevance === 'number'
        ? img.forcedRelevance
        : computeRelevanceScore(`${img.title} ${img.url}`, cleanQuery),
  }));

  const tokens = getQueryTokens(cleanQuery);
  const minRelevance = tokens.length >= 2 ? 0.5 : 0.4;
  const relevantOnly = scored.filter((img) => img.relevance >= minRelevance);

  relevantOnly.sort((a, b) => {
    const gDiff = Number(Boolean(b.googleRank)) - Number(Boolean(a.googleRank));
    if (gDiff !== 0) return gDiff;
    if (a.googleRank && b.googleRank) return a.googleRank - b.googleRank;

    if (Math.abs(b.relevance - a.relevance) > 0.2) return b.relevance - a.relevance;

    const hdDiff = Number(Boolean(b.hd)) - Number(Boolean(a.hd));
    if (hdDiff !== 0) return hdDiff;

    const tsDiff = (b.timestampMs || 0) - (a.timestampMs || 0);
    if (tsDiff !== 0) return tsDiff;

    const areaA = (a.width || 0) * (a.height || 0);
    const areaB = (b.width || 0) * (b.height || 0);
    return areaB - areaA;
  });

  const hdOnly = relevantOnly.filter((img) => img.hd);
  const pool = hdOnly.length >= targetCount ? hdOnly : relevantOnly;

  const seen = new Set();
  const unique = [];
  for (const img of pool) {
    if (!img.url || seen.has(img.url) || excludedSet.has(img.url)) continue;
    seen.add(img.url);
    unique.push(img);
    if (unique.length >= targetCount) break;
  }

  // If online real photos were found for this query but all were previously shown across prior turns,
  // return real HD photos from the fetched pool instead of falling back to an offline SVG illustration.
  if (unique.length === 0 && useNetwork && relevantOnly.length > 0) {
    for (const img of pool) {
      if (!img.url || seen.has(img.url)) continue;
      seen.add(img.url);
      unique.push(img);
      if (unique.length >= targetCount) break;
    }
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
