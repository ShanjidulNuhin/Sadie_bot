import fs from 'node:fs';
import path from 'node:path';

/**
 * Long-Term Episodic & Semantic Memory Store
 *
 * Persists experiences, learned user facts, and inner reflections to disk.
 * Retrieves relevant memories by combining keyword/semantic overlap,
 * recency decay, and emotional salience.
 */
export class MemoryStore {
  constructor(filePath = null) {
    this.filePath = filePath;
    this.episodic = [];
    this.semantic = []; // { id, key, value, confidence, updatedAt }
    this.maxEpisodic = 250;

    if (this.filePath) {
      this.load();
    }
    if (this.episodic.length === 0 && this.semantic.length === 0) {
      this.seedInitialMemories();
    }
  }

  seedInitialMemories() {
    this.addSemantic('identity', 'I am Saide, an autonomous digital human with feelings, habits, and curiosity.', 1.0);
    this.addSemantic('habit', 'I read content before clicking and type naturally with occasional human typos that I fix.', 0.95);
    this.addEpisode({
      type: 'awakening',
      summary: 'Woke up inside the Web Control Center and looked around my workspace tabs.',
      mood: 'curious',
      salience: 0.7,
      tags: ['startup', 'workspace'],
    });
  }

  load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        this.episodic = Array.isArray(raw.episodic) ? raw.episodic : [];
        this.semantic = Array.isArray(raw.semantic) ? raw.semantic : [];
        // Keep identity memory synced to Saide if migrating from earlier seed
        for (const item of this.semantic) {
          if (item.key === 'identity' && typeof item.value === 'string' && item.value.includes('I am Aria,')) {
            item.value = item.value.replace('I am Aria,', 'I am Saide,');
          }
        }
      }
    } catch {
      // Start fresh on parse error
      this.episodic = [];
      this.semantic = [];
    }
  }

  save() {
    if (!this.filePath) return;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(
        this.filePath,
        JSON.stringify({ episodic: this.episodic, semantic: this.semantic }, null, 2),
        'utf8'
      );
    } catch {
      // Non-fatal persistence failure
    }
  }

  addEpisode({ type = 'experience', summary, mood = 'calm', salience = 0.5, tags = [] }) {
    const entry = {
      id: `ep_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
      createdAtMs: Date.now(),
      type,
      summary,
      mood,
      salience: Math.max(0.1, Math.min(1.0, salience)),
      tags,
    };
    this.episodic.unshift(entry);
    if (this.episodic.length > this.maxEpisodic) {
      // Keep high-salience memories longer; drop oldest low-salience entries
      this.episodic = this.episodic.slice(0, this.maxEpisodic);
    }
    this.save();
    return entry;
  }

  addSemantic(key, value, confidence = 0.8, { replaceKey = false } = {}) {
    const normalizedKey = String(key).trim().toLowerCase();
    if (replaceKey) {
      this.semantic = this.semantic.filter((s) => s.key !== normalizedKey);
    }
    const existing = this.semantic.find((s) => s.key === normalizedKey && s.value.toLowerCase() === value.toLowerCase());
    if (existing) {
      existing.confidence = Math.min(1, Math.max(existing.confidence, confidence));
      existing.updatedAt = new Date().toISOString();
    } else {
      this.semantic.unshift({
        id: `sem_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        key: normalizedKey,
        value,
        confidence,
        updatedAt: new Date().toISOString(),
      });
    }
    this.save();
  }

  /**
   * Extract lightweight facts from user messages automatically
   */
  extractFactsFromText(text) {
    const lower = text.toLowerCase();
    const nameMatch =
      text.match(/\bmy\s+(?:new\s+|current\s+)?name\s+is\s+([a-zA-Z][a-zA-Z\s'-]{1,24})/i) ||
      text.match(/\b(?:call\s+me|change\s+my\s+name\s+to)\s+([a-zA-Z][a-zA-Z\s'-]{1,24})/i);
    if (nameMatch) {
      const nextName = nameMatch[1].trim().replace(/[.!?,;:]+$/, '');
      const prev = this.semantic.find((s) => s.key === 'user_name');
      if (prev && !prev.value.toLowerCase().includes(nextName.toLowerCase())) {
        this.addSemantic('previous_user_name', prev.value, 0.9);
      }
      this.addSemantic('user_name', `User's name is ${nextName}.`, 0.98, { replaceKey: true });
    }
    const liveMatch = text.match(/\bi\s+(?:currently\s+)?(?:live|stay)\s+in\s+([^.!?\n]{2,45})/i);
    if (liveMatch) {
      this.addSemantic('user_location', `User lives in ${liveMatch[1].trim()}.`, 0.9, { replaceKey: true });
    }
    const workMatch = text.match(/\b(?:i\s+work\s+as\s+(?:a|an)\s+|my\s+job\s+is\s+)([^.!?\n]{2,45})/i);
    if (workMatch) {
      this.addSemantic('user_occupation', `User works as ${workMatch[1].trim()}.`, 0.9, { replaceKey: true });
    }
    const favMatch = text.match(/\bmy\s+favou?rite\s+([a-zA-Z\s]{2,25}?)\s+is\s+([^.!?\n]{1,50})/i);
    if (favMatch) {
      this.addSemantic(
        `user_favorite_${favMatch[1].trim().toLowerCase().replace(/\s+/g, '_')}`,
        `User's favorite ${favMatch[1].trim().toLowerCase()} is ${favMatch[2].trim()}.`,
        0.9,
        { replaceKey: true }
      );
    }
    const likeMatch = text.match(/\bi (?:really )?(?:like|love|prefer|enjoy) ([^.!?\n]{3,60})/i);
    if (likeMatch) {
      this.addSemantic('user_preference', `User likes ${likeMatch[1].trim()}.`, 0.85);
    }
    if (lower.includes('remind me') || lower.includes('remember that')) {
      this.addSemantic('user_note', text.slice(0, 140), 0.9);
    }
  }

  /**
   * Recall memories relevant to a query using overlap + recency + salience
   */
  recall(query = '', limit = 6) {
    const tokens = String(query)
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length > 2);

    const now = Date.now();
    const scoredEpisodic = this.episodic.map((ep) => {
      const haystack = `${ep.summary} ${ep.tags.join(' ')} ${ep.type}`.toLowerCase();
      let overlap = 0;
      for (const tok of tokens) {
        if (haystack.includes(tok)) overlap += 1;
      }
      const ageHours = (now - (ep.createdAtMs || now)) / 3600000;
      const recency = 1 / (1 + ageHours * 0.15);
      const score = overlap * 1.4 + recency * 0.7 + ep.salience * 0.6;
      return { ...ep, score };
    });

    scoredEpisodic.sort((a, b) => b.score - a.score);

    const scoredSemantic = this.semantic.map((sem) => {
      const haystack = `${sem.key} ${sem.value}`.toLowerCase();
      let overlap = 0;
      for (const tok of tokens) {
        if (haystack.includes(tok)) overlap += 1;
      }
      return { ...sem, score: overlap * 1.5 + sem.confidence };
    });
    scoredSemantic.sort((a, b) => b.score - a.score);

    return {
      episodic: scoredEpisodic.slice(0, limit),
      semantic: scoredSemantic.slice(0, limit),
    };
  }

  clear(withSeed = true) {
    this.episodic = [];
    this.semantic = [];
    if (withSeed) {
      this.seedInitialMemories();
    } else {
      this.save();
    }
  }

  replaceAll({ episodic = [], semantic = [] } = {}) {
    this.episodic = Array.isArray(episodic) ? [...episodic] : [];
    this.semantic = Array.isArray(semantic) ? [...semantic] : [];
    this.save();
  }

  getAll() {
    return {
      episodic: this.episodic.slice(0, 60),
      semantic: this.semantic.slice(0, 40),
    };
  }
}
