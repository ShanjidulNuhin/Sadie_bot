import fs from 'node:fs';
import path from 'node:path';

/**
 * Multi-Chat Session Store
 *
 * Isolates each conversation's messages, notes, memories, reviewed papers,
 * and topic context so deleting one chat permanently wipes only that chat's
 * data while keeping all other chats intact.
 */
export class ChatStore {
  constructor(filePath = null) {
    this.filePath = filePath;
    this.sessions = [];
    this.activeChatId = null;

    if (this.filePath) {
      this.load();
    }
    if (this.sessions.length === 0) {
      const initial = this.createEmptySession('New Chat');
      this.sessions.push(initial);
      this.activeChatId = initial.id;
      this.save();
    } else if (!this.sessions.some((s) => s.id === this.activeChatId)) {
      this.activeChatId = this.sessions[0].id;
    }
  }

  createEmptySession(title = 'New Chat') {
    const now = new Date().toISOString();
    return {
      id: `chat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      title,
      createdAt: now,
      updatedAt: now,
      messages: [],
      memories: { episodic: [], semantic: [] },
      notes: [],
      reviewedPapers: [],
      frontImages: [],
      dockedImages: [],
      topicContext: { topic: null, kind: null, shownImageUrls: [], imagePage: 0 },
      pendingResearch: null,
      researchDialog: null,
      researchMode: false,
    };
  }

  load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        if (Array.isArray(raw.sessions)) {
          this.sessions = raw.sessions;
        }
        if (raw.activeChatId) {
          this.activeChatId = raw.activeChatId;
        }
      }
    } catch {
      this.sessions = [];
      this.activeChatId = null;
    }
  }

  save() {
    if (!this.filePath) return;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(
        this.filePath,
        JSON.stringify({ activeChatId: this.activeChatId, sessions: this.sessions }, null, 2),
        'utf8'
      );
    } catch {
      // Non-fatal persistence failure
    }
  }

  getActiveSession() {
    return this.sessions.find((s) => s.id === this.activeChatId) || this.sessions[0];
  }

  getSession(id) {
    return this.sessions.find((s) => s.id === id) || null;
  }

  updateActiveSession(payload) {
    const active = this.getActiveSession();
    if (!active) return null;

    if (Array.isArray(payload.messages)) {
      active.messages = payload.messages.slice(-100);
      const firstUser = active.messages.find((m) => m.sender === 'user');
      if (firstUser && (!active.title || active.title === 'New Chat')) {
        active.title = String(firstUser.text || 'New Chat').trim().slice(0, 34) || 'New Chat';
      }
    }
    if (payload.memories) {
      active.memories = {
        episodic: Array.isArray(payload.memories.episodic) ? payload.memories.episodic : [],
        semantic: Array.isArray(payload.memories.semantic) ? payload.memories.semantic : [],
      };
    }
    if (Array.isArray(payload.notes)) {
      active.notes = payload.notes;
    }
    if (Array.isArray(payload.reviewedPapers)) {
      active.reviewedPapers = payload.reviewedPapers;
    }
    if (Array.isArray(payload.frontImages)) {
      active.frontImages = payload.frontImages;
    }
    if (Array.isArray(payload.dockedImages)) {
      active.dockedImages = payload.dockedImages;
    }
    if (payload.topicContext) {
      active.topicContext = { ...payload.topicContext };
    }
    if (payload.pendingResearch !== undefined) {
      active.pendingResearch = payload.pendingResearch;
    }
    if (payload.researchDialog !== undefined) {
      active.researchDialog = payload.researchDialog;
    }
    if (payload.researchMode !== undefined) {
      active.researchMode = Boolean(payload.researchMode);
    }
    active.updatedAt = new Date().toISOString();
    this.save();
    return active;
  }

  createNewSession(title = 'New Chat') {
    const session = this.createEmptySession(title);
    this.sessions.unshift(session);
    this.activeChatId = session.id;
    this.save();
    return session;
  }

  selectSession(id) {
    const found = this.getSession(id);
    if (!found) return null;
    this.activeChatId = found.id;
    this.save();
    return found;
  }

  deleteSession(id) {
    const targetId = id || this.activeChatId;
    const beforeLen = this.sessions.length;
    const wasActive = targetId === this.activeChatId;
    this.sessions = this.sessions.filter((s) => s.id !== targetId);
    if (this.sessions.length === beforeLen) return { deleted: false, activeSession: this.getActiveSession() };

    if (this.sessions.length === 0) {
      const fresh = this.createEmptySession('New Chat');
      this.sessions.push(fresh);
      this.activeChatId = fresh.id;
    } else if (wasActive) {
      this.activeChatId = this.sessions[0].id;
    }

    this.save();
    return { deleted: true, activeSession: this.getActiveSession() };
  }

  getSummaryList() {
    return this.sessions.map((s) => ({
      id: s.id,
      title: s.title || 'New Chat',
      messageCount: (s.messages || []).length,
      noteCount: (s.notes || []).length,
      memoryCount: ((s.memories?.episodic || []).length + (s.memories?.semantic || []).length),
      researchMode: Boolean(s.researchMode),
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
    }));
  }
}
