/**
 * Direct Image Search Service
 *
 * Fetches real, directly-embeddable image URLs (Wikimedia Commons, Wikipedia, Openverse)
 * for natural user requests like "a beautiful tree image", with an offline SVG
 * fallback so inline images always render cleanly without raw link-only responses.
 */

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

async function searchWikimediaImages(query, limit = 4) {
  const url =
    `https://commons.wikimedia.org/w/api.php?action=query&generator=search` +
    `&gsrnamespace=6&gsrsearch=${encodeURIComponent(query)}&gsrlimit=${limit * 2}` +
    `&prop=imageinfo&iiprop=url|mime&iiurlwidth=1000&format=json&origin=*`;
  const data = await fetchJsonWithTimeout(url);
  const pages = Object.values(data?.query?.pages || {});
  const images = [];
  for (const page of pages) {
    const info = page?.imageinfo?.[0];
    if (!info) continue;
    const mime = String(info.mime || '');
    if (!/^image\/(jpeg|jpg|png|webp)/i.test(mime)) continue;
    const imgUrl = info.thumburl || info.url;
    if (!imgUrl) continue;
    images.push({
      title: String(page.title || query).replace(/^File:/i, '').replace(/\.[^.]+$/, ''),
      url: info.url || imgUrl,
      thumbUrl: imgUrl,
      source: 'Wikimedia Commons',
    });
    if (images.length >= limit) break;
  }
  return images;
}

async function searchWikipediaImages(query, limit = 4) {
  const url =
    `https://en.wikipedia.org/w/api.php?action=query&generator=search` +
    `&gsrsearch=${encodeURIComponent(query)}&gsrlimit=${limit * 2}` +
    `&prop=pageimages&piprop=thumbnail|original&pithumbsize=900&format=json&origin=*`;
  const data = await fetchJsonWithTimeout(url);
  const pages = Object.values(data?.query?.pages || {});
  const images = [];
  for (const page of pages) {
    const thumb = page?.thumbnail?.source;
    const orig = page?.original?.source || thumb;
    if (!thumb && !orig) continue;
    images.push({
      title: page.title || query,
      url: orig,
      thumbUrl: thumb || orig,
      source: 'Wikipedia / Google Image Index',
    });
    if (images.length >= limit) break;
  }
  return images;
}

async function searchOpenverseImages(query, limit = 4) {
  const url = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&page_size=${limit}`;
  const data = await fetchJsonWithTimeout(url);
  const results = Array.isArray(data?.results) ? data.results : [];
  return results
    .filter((r) => r.url)
    .slice(0, limit)
    .map((r) => ({
      title: r.title || query,
      url: r.url,
      thumbUrl: r.thumbnail || r.url,
      source: r.source || 'Openverse',
    }));
}

function buildFallbackSvgImage(query) {
  const clean = String(query || 'Scene').trim();
  const isTree = /\b(tree|forest|nature|leaf|oak|pine|park|garden)\b/i.test(clean);
  const sceneSvg = isTree
    ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500">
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
    : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500">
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
      source: 'Offline Visual Render',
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

  // Deduplicate by URL
  const seen = new Set();
  const unique = [];
  for (const img of collected) {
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
