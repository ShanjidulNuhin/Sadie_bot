import fs from 'node:fs';
import path from 'node:path';
import {
  buildResearchPortalLinks,
  extractStructuredResearchFields,
  normalizePaperTitle,
  normalizePaperUrl,
} from './researchService.js';

/**
 * Interactive Virtual Browser Environment (960 x 560 viewport)
 *
 * Provides realistic multi-tab web pages (Search, Article Reader, Notes, Task Board, Journal)
 * with deterministic interactive element coordinates so the human motor engine can move the
 * cursor, hover, click, type with realistic cadence/typos, and scroll naturally.
 */

const KNOWLEDGE_ARTICLES = [
  {
    id: 'solar-energy',
    title: 'How Modern Solar Panels Work & Efficiency Trends',
    domain: 'science-daily.local',
    summary: 'Photovoltaic cells convert sunlight into electricity using silicon junctions, with modern perovskite-silicon tandems pushing lab efficiency past 33%.',
    paragraphs: [
      'Solar photovoltaic (PV) panels generate direct current when photons knock electrons free inside doped silicon layers. An inverter then converts DC into household AC power.',
      'Over the past decade, utility-scale solar costs fell by more than 80%, making solar paired with lithium-iron-phosphate (LFP) batteries one of the cheapest forms of new electricity.',
      'Emerging perovskite-silicon tandem cells capture both blue and red wavelengths more efficiently, pointing toward commercial panels exceeding 28-30% efficiency within a few years.',
    ],
  },
  {
    id: 'human-cognition',
    title: 'Why Humans Pause, Hesitate, and Make Micro-Corrections',
    domain: 'neuro-notes.local',
    summary: 'Human motor control blends predictive feedforward arcs with sensory feedback loops, creating characteristic Bezier curvature and Fitts-law timing.',
    paragraphs: [
      'Unlike robotic straight-line interpolation, human hand and mouse movements follow curved minimum-jerk trajectories shaped by joint mechanics and visual feedback.',
      'When aiming at small targets, humans often overshoot slightly at high velocity and execute a rapid sub-movement correction once the eye confirms cursor position.',
      'Fatigue and cognitive load lengthen reaction times, widen movement variance, and increase keyboard slip rates on adjacent QWERTY keys.',
    ],
  },
  {
    id: 'space-habitats',
    title: 'Designing Closed-Loop Habitats for Mars Missions',
    domain: 'orbit-review.local',
    summary: 'Long-duration space habitats rely on water recycling, hydroponic crops, and circadian lighting to keep crews healthy millions of miles from Earth.',
    paragraphs: [
      'Closed-loop environmental control systems already recover over 98% of cabin water aboard orbital stations, a critical threshold for multi-year planetary missions.',
      'Crew psychology depends heavily on tunable LED circadian lighting that mimics Earth sunrise and sunset, preventing sleep drift and mood fatigue.',
      'Autonomous software assistants help astronauts manage maintenance checklists, monitor anomalies, and reduce cognitive overload during high-stress operations.',
    ],
  },
  {
    id: 'deep-work',
    title: 'Ultradian Rhythms & Sustainable Daily Focus',
    domain: 'focus-lab.local',
    summary: 'Human attention naturally cycles in 90-minute ultradian waves followed by brief restorative breaks.',
    paragraphs: [
      'Forcing continuous focus without pauses leads to rising stress and diminishing returns. Most people hit peak analytical clarity mid-morning and experience a natural dip after lunch.',
      'Taking a short 5-to-10 minute break—stepping away from dense text, stretching, or resting—restores working memory and lowers error rates.',
      'Well-structured task boards reduce mental clutter by externalizing pending commitments into clear next actions.',
    ],
  },
];

export class VirtualBrowser {
  constructor({ notesFilePath = null, reviewedFilePath = null } = {}) {
    this.notesFilePath = notesFilePath;
    this.reviewedFilePath =
      reviewedFilePath || (notesFilePath ? path.join(path.dirname(notesFilePath), 'reviewed_papers.json') : null);
    this.viewport = { width: 960, height: 560 };
    this.cursor = { x: 480, y: 280, clicking: false, hoveringId: null };
    this.cursorTrail = [];
    this.tabs = [
      { id: 'tab-1', title: 'Nova Search', url: 'browser://search', icon: 'search' },
      { id: 'tab-2', title: 'Notes', url: 'browser://notes', icon: 'file-text' },
      { id: 'tab-3', title: 'Task Board', url: 'browser://tasks', icon: 'check-square' },
      { id: 'tab-4', title: 'Journal', url: 'browser://journal', icon: 'book-open' },
    ];
    this.activeTabId = 'tab-1';

    // Page-specific state
    this.searchQuery = '';
    this.searchResults = KNOWLEDGE_ARTICLES;
    this.portalLinks = buildResearchPortalLinks('machine learning');
    this.researchStatus = 'Ready — type a research topic to search OpenAlex, Semantic Scholar & arXiv';
    this.activeArticle = KNOWLEDGE_ARTICLES[0];
    this.scrollY = 0;

    this.notes = [
      {
        id: 'note-1',
        title: 'Welcome Workspace',
        body: 'This is my shared Notes tab. Ask me to research something and summarize it here!',
        author: 'Saide',
        updatedAt: new Date().toISOString(),
      },
    ];
    this.loadNotes();
    this.reviewedPapers = [];
    this.loadReviewedPapers();
    this.noteDraft = { title: '', body: '' };

    this.tasks = [
      { id: 't-1', text: 'Review morning priorities', done: true },
      { id: 't-2', text: 'Explore an interesting topic when curious', done: false },
      { id: 't-3', text: 'Keep workspace notes organized', done: false },
    ];
    this.taskDraft = '';

    this.journal = [
      {
        id: 'j-1',
        mood: 'curious',
        text: 'Started the session feeling alert and ready to explore.',
        createdAt: new Date().toISOString(),
      },
    ];
    this.journalDraft = '';

    this.focusedField = null; // 'searchInput' | 'noteTitle' | 'noteBody' | 'taskInput' | 'journalInput'
  }

  getActiveTab() {
    return this.tabs.find((t) => t.id === this.activeTabId) || this.tabs[0];
  }

  setCursor(x, y, clicking = false) {
    this.cursor.x = Math.max(8, Math.min(this.viewport.width - 8, x));
    this.cursor.y = Math.max(8, Math.min(this.viewport.height - 8, y));
    this.cursor.clicking = clicking;
    this.cursorTrail.push({ x: this.cursor.x, y: this.cursor.y, t: Date.now() });
    if (this.cursorTrail.length > 18) this.cursorTrail.shift();

    // Update hover target
    const el = this.getInteractiveElements().find(
      (e) =>
        this.cursor.x >= e.x &&
        this.cursor.x <= e.x + e.w &&
        this.cursor.y >= e.y &&
        this.cursor.y <= e.y + e.h
    );
    this.cursor.hoveringId = el ? el.id : null;
  }

  /**
   * Returns clickable/typeable UI elements on the current page with coordinates
   */
  getInteractiveElements() {
    const tab = this.getActiveTab();
    const elements = [];

    // Top browser tab bar targets (y: 10..42)
    this.tabs.forEach((t, idx) => {
      elements.push({
        id: `tab:${t.id}`,
        kind: 'tab',
        label: t.title,
        x: 24 + idx * 165,
        y: 12,
        w: 155,
        h: 32,
      });
    });

    const url = tab.url;

    if (url === 'browser://search') {
      elements.push({ id: 'searchInput', kind: 'input', label: 'Search bar', x: 160, y: 146, w: 510, h: 42 });
      elements.push({ id: 'searchBtn', kind: 'button', label: 'Search', x: 682, y: 146, w: 118, h: 42 });
      this.searchResults.slice(0, 10).forEach((res, idx) => {
        elements.push({
          id: `result:${res.id}`,
          kind: 'link',
          label: res.title,
          x: 160,
          y: 222 + Math.min(idx, 3) * 78,
          w: 640,
          h: 64,
        });
      });
    } else if (url.startsWith('browser://article/')) {
      elements.push({ id: 'backToSearch', kind: 'button', label: 'Back to Search', x: 72, y: 102, w: 145, h: 34 });
      elements.push({ id: 'saveToNotesBtn', kind: 'button', label: 'Copy Summary to Notes', x: 680, y: 102, w: 205, h: 34 });
    } else if (url === 'browser://notes') {
      elements.push({ id: 'noteTitle', kind: 'input', label: 'Note title', x: 320, y: 120, w: 560, h: 40 });
      elements.push({ id: 'noteBody', kind: 'textarea', label: 'Note content', x: 320, y: 176, w: 560, h: 240 });
      elements.push({ id: 'saveNoteBtn', kind: 'button', label: 'Save Note', x: 740, y: 432, w: 140, h: 40 });
    } else if (url === 'browser://tasks') {
      elements.push({ id: 'taskInput', kind: 'input', label: 'New task input', x: 140, y: 132, w: 530, h: 42 });
      elements.push({ id: 'addTaskBtn', kind: 'button', label: 'Add Task', x: 684, y: 132, w: 136, h: 42 });
      this.tasks.slice(0, 6).forEach((t, idx) => {
        elements.push({
          id: `toggleTask:${t.id}`,
          kind: 'checkbox',
          label: t.text,
          x: 140,
          y: 204 + idx * 52,
          w: 680,
          h: 42,
        });
      });
    } else if (url === 'browser://journal') {
      elements.push({ id: 'journalInput', kind: 'textarea', label: 'Journal entry', x: 140, y: 130, w: 680, h: 120 });
      elements.push({ id: 'saveJournalBtn', kind: 'button', label: 'Post Reflection', x: 660, y: 266, w: 160, h: 38 });
    }

    return elements;
  }

  getElementCenter(elementId) {
    const el = this.getInteractiveElements().find((e) => e.id === elementId);
    if (!el) return null;
    // Slight organic off-center click jitter (+/- 15% inside box)
    const jx = (Math.random() - 0.5) * Math.min(24, el.w * 0.25);
    const jy = (Math.random() - 0.5) * Math.min(10, el.h * 0.25);
    return {
      element: el,
      x: Math.round(el.x + el.w / 2 + jx),
      y: Math.round(el.y + el.h / 2 + jy),
    };
  }

  navigateTab(tabId) {
    const found = this.tabs.find((t) => t.id === tabId);
    if (found) {
      this.activeTabId = found.id;
      this.scrollY = 0;
      this.focusedField = null;
      return true;
    }
    return false;
  }

  clickElement(elementId) {
    if (elementId.startsWith('tab:')) {
      return this.navigateTab(elementId.slice(4));
    }

    const tab = this.getActiveTab();

    if (elementId === 'searchInput') {
      this.focusedField = 'searchInput';
      return true;
    }
    if (elementId === 'searchBtn') {
      this.runSearch(this.searchQuery);
      return true;
    }
    if (elementId.startsWith('result:')) {
      const id = elementId.slice(7);
      const art = this.searchResults.find((r) => r.id === id) || KNOWLEDGE_ARTICLES[0];
      this.activeArticle = art;
      tab.url = `browser://article/${art.id}`;
      tab.title = art.title.slice(0, 22);
      this.scrollY = 0;
      this.focusedField = null;
      return true;
    }
    if (elementId === 'backToSearch') {
      tab.url = 'browser://search';
      tab.title = 'Nova Search';
      this.scrollY = 0;
      return true;
    }
    if (elementId === 'saveToNotesBtn' && this.activeArticle) {
      this.saveArticleAsResearchNote(this.activeArticle);
      return true;
    }
    if (elementId === 'noteTitle') {
      this.focusedField = 'noteTitle';
      return true;
    }
    if (elementId === 'noteBody') {
      this.focusedField = 'noteBody';
      return true;
    }
    if (elementId === 'saveNoteBtn') {
      this.saveDraftNote();
      return true;
    }
    if (elementId === 'taskInput') {
      this.focusedField = 'taskInput';
      return true;
    }
    if (elementId === 'addTaskBtn') {
      if (this.taskDraft.trim()) {
        this.tasks.unshift({
          id: `t-${Date.now().toString(36)}`,
          text: this.taskDraft.trim(),
          done: false,
        });
        this.taskDraft = '';
      }
      return true;
    }
    if (elementId.startsWith('toggleTask:')) {
      const tid = elementId.slice(11);
      const task = this.tasks.find((t) => t.id === tid);
      if (task) task.done = !task.done;
      return true;
    }
    if (elementId === 'journalInput') {
      this.focusedField = 'journalInput';
      return true;
    }
    if (elementId === 'saveJournalBtn') {
      if (this.journalDraft.trim()) {
        this.journal.unshift({
          id: `j-${Date.now().toString(36)}`,
          mood: 'reflective',
          text: this.journalDraft.trim(),
          createdAt: new Date().toISOString(),
        });
        this.journalDraft = '';
      }
      return true;
    }
    return false;
  }

  loadNotes() {
    if (!this.notesFilePath) return;
    try {
      if (fs.existsSync(this.notesFilePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.notesFilePath, 'utf8'));
        if (Array.isArray(parsed) && parsed.length > 0) {
          this.notes = parsed;
        }
      }
    } catch {
      // Keep default notes if file unreadable
    }
  }

  saveNotes() {
    if (!this.notesFilePath) return;
    try {
      fs.mkdirSync(path.dirname(this.notesFilePath), { recursive: true });
      fs.writeFileSync(this.notesFilePath, JSON.stringify(this.notes, null, 2), 'utf8');
    } catch {
      // Non-fatal persistence failure
    }
  }

  addNote({ title, body, author = 'Saide', paperMeta = null }) {
    const cleanTitle = String(title || '').trim() || 'Untitled Note';
    const cleanBody = String(body || '').trim();
    if (!cleanBody && cleanTitle === 'Untitled Note') return null;
    const note = {
      id: `note-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      title: cleanTitle,
      body: cleanBody,
      author,
      paperMeta,
      updatedAt: new Date().toISOString(),
    };
    this.notes.unshift(note);
    this.saveNotes();
    return note;
  }

  loadReviewedPapers() {
    if (!this.reviewedFilePath) return;
    try {
      if (fs.existsSync(this.reviewedFilePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.reviewedFilePath, 'utf8'));
        if (Array.isArray(parsed)) {
          this.reviewedPapers = parsed;
        }
      }
    } catch {
      this.reviewedPapers = [];
    }
  }

  saveReviewedPapers() {
    if (!this.reviewedFilePath) return;
    try {
      fs.mkdirSync(path.dirname(this.reviewedFilePath), { recursive: true });
      fs.writeFileSync(this.reviewedFilePath, JSON.stringify(this.reviewedPapers, null, 2), 'utf8');
    } catch {
      // Non-fatal persistence failure
    }
  }

  getReviewedSets() {
    const urls = new Set();
    const titles = new Set();

    for (const r of this.reviewedPapers) {
      if (r.url) urls.add(normalizePaperUrl(r.url));
      if (r.pdfUrl) urls.add(normalizePaperUrl(r.pdfUrl));
      if (r.title) titles.add(normalizePaperTitle(r.title));
    }
    for (const n of this.notes) {
      if (n.paperMeta?.url) urls.add(normalizePaperUrl(n.paperMeta.url));
      if (n.paperMeta?.pdfUrl) urls.add(normalizePaperUrl(n.paperMeta.pdfUrl));
      if (n.paperMeta && n.title) titles.add(normalizePaperTitle(n.title));
    }

    return { excludeUrls: Array.from(urls), excludeTitles: Array.from(titles) };
  }

  markPaperReviewed(paper) {
    if (!paper) return;
    const normTitle = normalizePaperTitle(paper.title);
    const normUrl = normalizePaperUrl(paper.url);
    const exists = this.reviewedPapers.some(
      (r) =>
        (normTitle && normalizePaperTitle(r.title) === normTitle) ||
        (normUrl && normalizePaperUrl(r.url) === normUrl)
    );
    if (!exists) {
      this.reviewedPapers.unshift({
        title: paper.title,
        url: paper.url || '',
        pdfUrl: paper.pdfUrl || '',
        reviewedAt: new Date().toISOString(),
      });
      this.saveReviewedPapers();
    }
  }

  saveArticleAsResearchNote(article) {
    if (!article) return null;
    const isPaper = Boolean(article.datasetUsed || article.researchGap || article.accuracy || article.url);
    if (!isPaper) {
      return this.addNote({
        title: article.title,
        body: `${article.summary || ''}\n\nKey takeaway: ${(article.paragraphs && article.paragraphs[0]) || ''}`.trim(),
        author: 'Saide',
      });
    }

    const extracted = article.datasetUsed
      ? article
      : { ...article, ...extractStructuredResearchFields(article) };

    const bodyLines = [
      `Paper Title: ${article.title}`,
      article.authors?.length ? `Authors: ${article.authors.join(', ')}${article.year ? ` (${article.year})` : ''}` : null,
      `Source: ${article.venue || article.source || 'Academic Search'}`,
      `Dataset Used: ${extracted.datasetUsed}`,
      `Accuracy / Metrics: ${extracted.accuracy}`,
      `Methodology: ${extracted.methodology}`,
      `Key Findings: ${extracted.keyFindings}`,
      `Research Gap: ${extracted.researchGap}`,
      article.url ? `Paper Link: ${article.url}` : null,
    ].filter(Boolean);

    const saved = this.addNote({
      title: article.title,
      body: bodyLines.join('\n'),
      author: 'Saide',
      paperMeta: {
        url: article.url || '',
        scholarUrl: article.scholarUrl || `https://scholar.google.com/scholar?q=${encodeURIComponent(article.title)}`,
        pdfUrl: article.pdfUrl || '',
        source: article.source || article.venue || '',
        year: article.year || null,
        authors: article.authors || [],
        citations: article.citations ?? null,
        datasetUsed: extracted.datasetUsed,
        accuracy: extracted.accuracy,
        methodology: extracted.methodology,
        keyFindings: extracted.keyFindings,
        researchGap: extracted.researchGap,
      },
    });
    this.markPaperReviewed(article);
    return saved;
  }

  setResearchResults(topic, researchData) {
    this.searchQuery = topic;
    this.portalLinks = researchData.portalLinks || buildResearchPortalLinks(topic);
    const liveNote =
      researchData.liveSources?.length > 0
        ? `Live results from ${researchData.liveSources.join(', ')}`
        : 'Offline synthesis + direct Google Scholar / arXiv links';
    this.researchStatus = `${researchData.papers.length} papers for "${topic}" (${liveNote})`;

    this.searchResults = (researchData.papers || []).map((p) => ({
      ...p,
      summary: p.abstract || p.keyFindings || p.title,
      paragraphs: [
        p.abstract || p.keyFindings,
        `Methodology: ${p.methodology}`,
        `Dataset Used: ${p.datasetUsed} | Accuracy / Metrics: ${p.accuracy}`,
        `Research Gap: ${p.researchGap}`,
      ].filter(Boolean),
    }));
  }

  setGoogleSearchResults(query, result = null) {
    const q = String(query || '').trim();
    const encoded = encodeURIComponent(q);
    const googleUrl = result?.googleUrl || `https://www.google.com/search?q=${encoded}`;
    this.searchQuery = q;
    const extraSources = Array.isArray(result?.sources)
      ? result.sources.filter((s) => s?.url && s.url !== googleUrl)
      : [];
    this.portalLinks = [
      { name: 'Google Web Search', url: googleUrl },
      ...extraSources,
      ...buildResearchPortalLinks(q),
    ];
    this.researchStatus = result?.found
      ? `Google & Multi-Site Answer (${result.source || 'Web'}) for "${q}"`
      : `Google Search for "${q}"`;

    const primaryParagraphs = [];
    if (result?.summary) primaryParagraphs.push(result.summary);
    if (result?.items?.length > 0) {
      primaryParagraphs.push(
        result.items.map((it, idx) => `${idx + 1}. ${it}`).join('\n')
      );
    }
    if (primaryParagraphs.length === 0) {
      primaryParagraphs.push(
        `Query searched on Google: "${q}".`,
        `Direct Google link: ${googleUrl}`
      );
    }

    const websiteCards = Array.isArray(result?.websites)
      ? result.websites.map((site, idx) => ({
          id: `site-${idx + 1}-${Date.now().toString(36)}`,
          title: site.title || site.domain || q,
          domain: site.domain || 'web',
          source: site.domain || 'Website',
          year: new Date().getFullYear(),
          url: site.url,
          scholarUrl: googleUrl,
          summary: site.summary || `Extracted information from ${site.domain} for "${q}".`,
          paragraphs:
            Array.isArray(site.paragraphs) && site.paragraphs.length > 0
              ? site.paragraphs
              : [site.summary || `Direct source link: ${site.url}`],
        }))
      : [];

    this.searchResults = [
      {
        id: `google-${Date.now().toString(36)}`,
        title: `Google Search: "${q}"`,
        domain: 'google.com',
        source: result?.found ? `Google · ${result.source || 'Web'}` : 'Google Search',
        year: new Date().getFullYear(),
        url: googleUrl,
        scholarUrl: `https://scholar.google.com/scholar?q=${encoded}`,
        summary:
          result?.summary ||
          `Direct Google web search results for "${q}". Click "Open Paper ↗" or any source website below to view more.`,
        paragraphs: primaryParagraphs,
      },
      ...websiteCards,
      ...(websiteCards.length === 0
        ? [
            {
              id: `wiki-${Date.now().toString(36)}`,
              title: `Wikipedia / Encyclopedia Overview: ${q}`,
              domain: 'en.wikipedia.org',
              source: 'Wikipedia Search',
              url: `https://en.wikipedia.org/w/index.php?search=${encoded}`,
              scholarUrl: `https://scholar.google.com/scholar?q=${encoded}`,
              summary: `General reference overview and background articles related to "${q}".`,
              paragraphs: [`Reference search for "${q}" on Wikipedia and Google.`],
            },
          ]
        : []),
    ];
  }

  setImageSearchResults(query, imgData) {
    const q = String(query || '').trim();
    const encoded = encodeURIComponent(q);
    this.searchQuery = q;
    this.portalLinks = [
      { name: 'Google Images', url: `https://www.google.com/search?tbm=isch&q=${encoded}` },
      { name: 'Wikimedia Commons', url: `https://commons.wikimedia.org/w/index.php?search=${encoded}` },
    ];
    this.researchStatus = `Direct images found for "${q}"`;
    this.searchResults = (imgData.images || []).map((img, idx) => ({
      id: `img-${idx + 1}-${Date.now().toString(36)}`,
      title: img.title || q,
      domain: img.source || 'Image Search',
      source: img.source || 'Image Search',
      imageUrl: img.thumbUrl || img.url,
      fullImageUrl: img.url || img.thumbUrl,
      url: img.url,
      summary: `Direct image result for "${q}" (${img.source}). Click to view in big screen.`,
      paragraphs: [`Direct image for "${q}" from ${img.source}.`],
    }));
  }

  setKnowledgeResult(result) {
    const q = result.subject || result.query;
    this.searchQuery = q;
    this.portalLinks = [
      { name: 'Google Search', url: result.googleUrl },
      ...(Array.isArray(result.sources) ? result.sources : [{ name: result.source || 'Reference', url: result.url }]),
    ];
    this.researchStatus = result.found
      ? `Collected from ${result.source} for "${q}"`
      : `Google Search fallback for "${q}"`;

    const paragraphs = [];
    if (result.summary) paragraphs.push(result.summary);
    if (result.items?.length > 0) {
      paragraphs.push(
        `${result.sectionTitle ? result.sectionTitle + ': ' : ''}\n` +
          result.items.map((it, idx) => `${idx + 1}. ${it}`).join('\n')
      );
    }

    const websiteCards = Array.isArray(result.websites)
      ? result.websites.map((site, idx) => ({
          id: `kwsite-${idx + 1}-${Date.now().toString(36)}`,
          title: site.title || site.domain || q,
          domain: site.domain || 'Website',
          source: site.domain || 'Website',
          url: site.url,
          scholarUrl: result.googleUrl,
          summary: site.summary || `Information from ${site.domain}`,
          paragraphs:
            Array.isArray(site.paragraphs) && site.paragraphs.length > 0
              ? site.paragraphs
              : [site.summary || `Source URL: ${site.url}`],
        }))
      : [];

    this.searchResults = [
      {
        id: `know-${Date.now().toString(36)}`,
        title: result.subject || q,
        domain: result.source || 'Knowledge Lookup',
        source: result.source || 'Knowledge Lookup',
        url: result.url,
        scholarUrl: result.googleUrl,
        summary: result.summary || `Information for "${q}"`,
        paragraphs: paragraphs.length > 0 ? paragraphs : [`Lookup for "${q}"`],
      },
      ...websiteCards,
    ];
  }

  deleteNote(id) {
    const before = this.notes.length;
    this.notes = this.notes.filter((n) => n.id !== id);
    if (this.notes.length !== before) {
      this.saveNotes();
      return true;
    }
    return false;
  }

  replaceNotes(notes) {
    this.notes = Array.isArray(notes) ? [...notes] : [];
    this.saveNotes();
  }

  replaceReviewedPapers(reviewed) {
    this.reviewedPapers = Array.isArray(reviewed) ? [...reviewed] : [];
    this.saveReviewedPapers();
  }

  saveDraftNote() {
    if (!this.noteDraft.title.trim() && !this.noteDraft.body.trim()) return;
    this.addNote({
      title: this.noteDraft.title,
      body: this.noteDraft.body,
      author: 'Saide',
    });
    this.noteDraft = { title: '', body: '' };
  }

  runSearch(query) {
    const q = (query || '').trim();
    this.searchQuery = q;
    this.portalLinks = buildResearchPortalLinks(q || 'machine learning');
    if (!q) {
      this.searchResults = KNOWLEDGE_ARTICLES;
      return;
    }
    const lower = q.toLowerCase();
    const matches = KNOWLEDGE_ARTICLES.filter(
      (a) =>
        a.title.toLowerCase().includes(lower) ||
        a.summary.toLowerCase().includes(lower) ||
        lower.split(/\s+/).some((w) => w.length > 2 && (a.title + ' ' + a.summary).toLowerCase().includes(w))
    );

    if (matches.length > 0) {
      this.searchResults = matches;
    } else {
      // Synthesize a realistic topic result so any user query works cleanly
      this.searchResults = [
        {
          id: `topic-${Date.now().toString(36)}`,
          title: `${q}: Overview, Key Principles & Practical Notes`,
          domain: 'encyclopedia.local',
          summary: `Comprehensive summary on "${q}", covering foundational concepts, real-world applications, and current best practices.`,
          paragraphs: [
            `"${q}" spans multiple practical workflows where clarity, pacing, and iterative verification lead to reliable outcomes.`,
            `When exploring "${q}", breaking complex goals into smaller concrete steps helps reduce cognitive strain and improves accuracy.`,
            `Documenting key findings in structured notes ensures important context is preserved for future sessions.`,
          ],
        },
        ...KNOWLEDGE_ARTICLES.slice(0, 2),
      ];
    }
  }

  clearFocusedField() {
    switch (this.focusedField) {
      case 'searchInput':
        this.searchQuery = '';
        break;
      case 'noteTitle':
        this.noteDraft.title = '';
        break;
      case 'noteBody':
        this.noteDraft.body = '';
        break;
      case 'taskInput':
        this.taskDraft = '';
        break;
      case 'journalInput':
        this.journalDraft = '';
        break;
    }
  }

  applyKeystroke(event) {
    const applyTo = (current) => {
      if (event.type === 'backspace') return current.slice(0, -1);
      if (event.type === 'char') return current + event.char;
      return current;
    };

    switch (this.focusedField) {
      case 'searchInput':
        this.searchQuery = applyTo(this.searchQuery);
        break;
      case 'noteTitle':
        this.noteDraft.title = applyTo(this.noteDraft.title);
        break;
      case 'noteBody':
        this.noteDraft.body = applyTo(this.noteDraft.body);
        break;
      case 'taskInput':
        this.taskDraft = applyTo(this.taskDraft);
        break;
      case 'journalInput':
        this.journalDraft = applyTo(this.journalDraft);
        break;
    }
  }

  getVisibleWordCount() {
    const tab = this.getActiveTab();
    if (tab.url.startsWith('browser://article/') && this.activeArticle) {
      const text = (this.activeArticle.paragraphs || [this.activeArticle.abstract || '']).join(' ');
      return Math.max(15, text.split(/\s+/).length);
    }
    if (tab.url === 'browser://search') {
      return this.searchResults.map((r) => `${r.title} ${r.summary || ''}`).join(' ').split(/\s+/).length;
    }
    return 35;
  }

  getSnapshot() {
    return {
      viewport: this.viewport,
      cursor: { ...this.cursor },
      cursorTrail: this.cursorTrail.slice(-12),
      tabs: this.tabs,
      activeTabId: this.activeTabId,
      activeTab: this.getActiveTab(),
      focusedField: this.focusedField,
      scrollY: this.scrollY,
      pageData: {
        searchQuery: this.searchQuery,
        searchResults: this.searchResults.slice(0, 10),
        portalLinks: this.portalLinks,
        researchStatus: this.researchStatus,
        activeArticle: this.activeArticle,
        notes: this.notes.slice(0, 50),
        noteDraft: this.noteDraft,
        tasks: this.tasks.slice(0, 8),
        taskDraft: this.taskDraft,
        journal: this.journal.slice(0, 6),
        journalDraft: this.journalDraft,
      },
      elements: this.getInteractiveElements(),
    };
  }
}
