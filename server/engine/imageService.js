/**
 * HD Direct Image Search Service
 *
 * Fetches high-definition (HD: >= 1280px / Full Original) embeddable image URLs
 * from Wikimedia Commons, Wikipedia, and Openverse, sorts by resolution so the
 * sharpest HD images appear first, and falls back to a 1920x1080 vector render offline.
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

async function searchWikimediaImages(query, limit = 6) {
  const url =
    `https://commons.wikimedia.org/w/api.php?action=query&generator=search` +
    `&gsrnamespace=6&gsrsearch=${encodeURIComponent(query)}&gsrlimit=${Math.max(12, limit * 4)}` +
    `&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=1920&format=json&origin=*`;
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

    images.push({
      title,
      url: fullUrl,
      thumbUrl: hdThumb,
      width,
      height,
      hd: width >= MIN_PREFERRED_HD_WIDTH || height >= 720,
      source: 'Wikimedia Commons HD',
    });
  }
  return images;
}

async function searchWikipediaImages(query, limit = 6) {
  const url =
    `https://en.wikipedia.org/w/api.php?action=query&generator=search` +
    `&gsrsearch=${encodeURIComponent(query)}&gsrlimit=${Math.max(10, limit * 3)}` +
    `&prop=pageimages&piprop=thumbnail|original&pithumbsize=1920&format=json&origin=*`;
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

    images.push({
      title: page.title || query,
      url: fullUrl,
      thumbUrl: thumb || fullUrl,
      width,
      height,
      hd: width >= MIN_PREFERRED_HD_WIDTH || height >= 720,
      source: 'Wikipedia HD',
    });
  }
  return images;
}

async function searchOpenverseImages(query, limit = 6) {
  const url = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&page_size=${Math.max(12, limit * 4)}`;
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
      return {
        title: r.title || query,
        url: r.url,
        thumbUrl: r.url, // use full-res image URL directly for sharp HD preview
        width,
        height,
        hd: width >= MIN_PREFERRED_HD_WIDTH || height >= 720,
        source: `${r.source || 'Openverse'} HD`,
      };
    });
}

function buildFallbackSvgImage(query) {
  const clean = String(query || 'Scene').trim();
  const isTree = /\b(tree|forest|nature|leaf|oak|pine|park|garden)\b/i.test(clean);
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
        <circle cx="630" cy="110" r="85" fill="url(#sun)"/>
        <circle cx="630" cy="110" r="36" fill="#fef08a"/>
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
        <text x="24" y="476" font-family="sans-serif" font-size="18" fill="#dcfce7" opacity="0.9">${clean.replace(/[<>&"]/g, '')}</text>
      </svg>`
    : `<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080" viewBox="0 0 800 500">
        <defs>
          <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#1e1b4b"/>
            <stop offset="50%" stop-color="#312e81"/>
            <stop offset="100%" stop-color="#0f766e"/>
          </linearGradient>
        </defs>
        <rect width="800" height="500" fill="url(#bg)"/>
        <circle cx="580" cy="140" r="75" fill="#fde68a" opacity="0.85"/>
        <path d="M0 360 L190 220 L360 330 L530 190 L800 370 L800 500 L0 500 Z" fill="#0f172a" opacity="0.65"/>
        <text x="400" y="455" text-anchor="middle" font-family="sans-serif" font-size="22" fill="#e0e7ff">${clean.replace(/[<>&"]/g, '')}</text>
      </svg>`;

  const dataUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sceneSvg)}`;
  return [
    {
      title: clean,
      url: dataUri,
      thumbUrl: dataUri,
      width: 1920,
      height: 1080,
      hd: true,
      source: 'Offline HD Render',
    },
  ];
}

export async function searchImages(query, { limit = 3, useNetwork = true } = {}) {
  const cleanQuery = String(query || 'beautiful nature').trim();
  const collected = [];

  if (useNetwork) {
    const settled = await Promise.allSettled([
      searchWikipediaImages(cleanQuery, limit),
      searchWikimediaImages(cleanQuery, limit),
      searchOpenverseImages(cleanQuery, limit),
    ]);
    for (const res of settled) {
      if (res.status === 'fulfilled' && Array.isArray(res.value)) {
        collected.push(...res.value);
      }
    }
  }

  // Sort HD / higher-resolution images to the top
  collected.sort((a, b) => {
    const hdDiff = Number(Boolean(b.hd)) - Number(Boolean(a.hd));
    if (hdDiff !== 0) return hdDiff;
    const areaA = (a.width || 0) * (a.height || 0);
    const areaB = (b.width || 0) * (b.height || 0);
    return areaB - areaA;
  });

  // Prefer true HD (>= 1200px) when available; otherwise fall back to >= 720px candidates
  const hdOnly = collected.filter((img) => img.hd);
  const pool = hdOnly.length >= limit ? hdOnly : collected;

  const seen = new Set();
  const unique = [];
  for (const img of pool) {
    if (!img.url || seen.has(img.url)) continue;
    seen.add(img.url);
    unique.push(img);
    if (unique.length >= limit) break;
  }

  if (unique.length === 0) {
    return {
      query: cleanQuery,
      usedFallback: true,
      images: buildFallbackSvgImage(cleanQuery),
    };
  }

  return {
    query: cleanQuery,
    usedFallback: false,
    images: unique,
  };
}
