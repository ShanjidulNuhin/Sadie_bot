import EventEmitter from 'node:events';
import path from 'node:path';
import { HumanStateEngine } from './humanState.js';
import { MemoryStore } from './memoryStore.js';
import { VirtualBrowser } from './virtualBrowser.js';
import { BrainAdapter } from './brainAdapter.js';
import { ChatStore } from './chatStore.js';
import { searchAcademicPapers } from './researchService.js';
import { getImageSearchPublicConfig, searchImages } from './imageService.js';
import { lookupKnowledge, parseKnowledgeQuery } from './knowledgeService.js';
import {
  calculateAge,
  detectBirthdayOrAgeQuery,
  formatBirthDateWithMonth,
} from './birthdayUtils.js';
import {
  detectUserProfileQuery,
  extractUserProfileUpdates,
  formatPersonalFactsSummary,
} from './userProfileMemory.js';
import {
  computeBehaviorSummary,
  createEmptyBehaviorProfile,
  detectBehaviorAnalysisQuery,
  normalizeBehaviorProfile,
  recordChatInteraction,
  recordMediaView,
} from './userBehaviorAnalyzer.js';
import { classifyUtterance } from './intentClassifier.js';
import {
  extractNumberValue,
  localizeReplyText,
  understandUserInput,
} from './languageService.js';
import {
  calculateReadingDelayMs,
  generateHumanMousePath,
  generateHumanTypingPlan,
  sleep,
} from './motorEngine.js';

const CURIOUS_TOPICS = [
  'human cognition',
  'solar panels',
  'space habitats',
  'ultradian rhythms',
];

/**
 * Central Autonomous Human Agent Orchestrator
 */
export class HumanAgent extends EventEmitter {
  constructor({ dataDir } = {}) {
    super();
    this.state = new HumanStateEngine();
    this.memory = new MemoryStore(dataDir ? path.join(dataDir, 'memory.json') : null);
    this.browser = new VirtualBrowser({
      notesFilePath: dataDir ? path.join(dataDir, 'notes.json') : null,
    });
    this.brain = new BrainAdapter();

    this.thoughts = [];
    this.chatStore = new ChatStore(dataDir ? path.join(dataDir, 'chats.json') : null);
    this.chatHistory = [];
    this.pendingResearch = null; // { topic } when awaiting paper count (1-10)
    this.researchDialog = null;  // null | { step: 'confirm_help' | 'awaiting_topic' | 'awaiting_count', topic? }
    this.topicContext = { topic: null, kind: null, shownImageUrls: [], imagePage: 0 };
    this.frontImages = [];
    this.dockedImages = [];
    this.researchMode = false;
    this.lastUserLanguage = 'en';
    this.behaviorProfile = createEmptyBehaviorProfile();

    this.hydrateFromSession(this.chatStore.getActiveSession());

    this.actionQueue = Promise.resolve();
    this.isExecuting = false;
    this.abortFlag = false;
    this.tickTimer = null;
  }

  startLoop() {
    if (this.tickTimer) return;
    this.tickTimer = setInterval(() => {
      this.state.tick(2);
      this.broadcastState();

      if (!this.isExecuting) {
        const proactive = this.state.shouldActProactively();
        if (proactive) {
          this.handleProactiveTrigger(proactive);
        }
      }
    }, 2000);
  }

  stopLoop() {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  addThought(text, category = 'inner') {
    const entry = {
      id: `th_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      text,
      category,
      mood: this.state.getMood(),
      timestamp: new Date().toISOString(),
    };
    this.thoughts.unshift(entry);
    if (this.thoughts.length > 50) this.thoughts.pop();
    this.emit('thought', entry);
    return entry;
  }

  addChatMessage(sender, text, extra = {}) {
    const entry = {
      id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sender, // 'user' | 'human'
      text,
      mood: this.state.getMood(),
      timestamp: new Date().toISOString(),
      ...extra,
    };
    this.chatHistory.push(entry);
    if (this.chatHistory.length > 100) this.chatHistory.shift();
    this.syncActiveSession();
    this.emit('chat', entry);
    return entry;
  }

  hydrateFromSession(session) {
    if (!session) return;
    this.chatHistory = Array.isArray(session.messages) ? [...session.messages] : [];
    this.memory.replaceAll(session.memories || { episodic: [], semantic: [] });
    this.browser.replaceNotes(session.notes || []);
    this.browser.replaceReviewedPapers(session.reviewedPapers || []);
    this.topicContext = session.topicContext
      ? { ...session.topicContext }
      : { topic: null, kind: null, shownImageUrls: [], imagePage: 0 };
    this.frontImages = Array.isArray(session.frontImages) ? [...session.frontImages] : [];
    this.dockedImages = Array.isArray(session.dockedImages) ? [...session.dockedImages] : [];
    this.pendingResearch = session.pendingResearch || null;
    this.researchDialog = session.researchDialog || null;
    this.researchMode = Boolean(session.researchMode);
  }

  dockFrontImagesToLeft() {
    if (!Array.isArray(this.frontImages) || this.frontImages.length === 0) return false;
    const seen = new Set(this.dockedImages.map((i) => i.url));
    const additions = this.frontImages.filter((i) => i.url && !seen.has(i.url));
    this.dockedImages = [...additions, ...this.dockedImages].slice(0, 30);
    this.frontImages = [];
    this.broadcastState();
    return true;
  }

  syncActiveSession() {
    if (!this.chatStore) return;
    this.chatStore.updateActiveSession({
      messages: this.chatHistory,
      memories: {
        episodic: this.memory.episodic,
        semantic: this.memory.semantic,
      },
      notes: this.browser.notes,
      reviewedPapers: this.browser.reviewedPapers,
      frontImages: this.frontImages,
      dockedImages: this.dockedImages,
      topicContext: this.topicContext,
      pendingResearch: this.pendingResearch,
      researchDialog: this.researchDialog,
      researchMode: this.researchMode,
    });
  }

  async setResearchMode(enabled) {
    const next = Boolean(enabled);
    this.researchMode = next;
    this.pendingResearch = null;
    this.researchDialog = null;
    let welcomeMessage = null;

    if (next) {
      this.dockFrontImagesToLeft();
      this.state.activity = 'awake_idle';
      this.addThought(
        'Switched chat into Research Mode. Waiting for any research topic to search Google Scholar & academic databases.',
        'reasoning'
      );
      const welcomeText = await localizeReplyText('How can I help you?', this.lastUserLanguage || 'en');
      welcomeMessage = this.addChatMessage('human', welcomeText);
    } else {
      this.state.activity = 'awake_idle';
      this.addThought('Exited Research Mode and returned to normal chat mode.', 'system');
    }

    this.broadcastState();
    return { researchMode: this.researchMode, welcomeMessage };
  }

  createNewChat() {
    this.syncActiveSession();
    this.abortFlag = true;
    this.state.currentTask = null;
    this.state.activity = 'awake_idle';
    const session = this.chatStore.createNewSession('New Chat');
    this.hydrateFromSession(session);
    this.addThought('Started a fresh chat session.', 'system');
    this.broadcastState();
    return session;
  }

  selectChat(chatId) {
    this.syncActiveSession();
    this.abortFlag = true;
    this.state.currentTask = null;
    this.state.activity = 'awake_idle';
    const session = this.chatStore.selectSession(chatId);
    if (!session) return null;
    this.hydrateFromSession(session);
    this.broadcastState();
    return session;
  }

  deleteChat(chatId) {
    this.syncActiveSession();
    const targetId = chatId || this.chatStore.activeChatId;
    const isDeletingActive = targetId === this.chatStore.activeChatId;
    if (isDeletingActive) {
      this.abortFlag = true;
      this.state.currentTask = null;
      this.state.activity = 'awake_idle';
    }
    const result = this.chatStore.deleteSession(targetId);
    if (result.deleted && isDeletingActive) {
      this.hydrateFromSession(result.activeSession);
    }
    this.addThought('Deleted conversation along with its notes and memories.', 'system');
    this.broadcastState();
    return result;
  }

  resetBehaviorProfile() {
    this.behaviorProfile = createEmptyBehaviorProfile();
    return computeBehaviorSummary(this.behaviorProfile);
  }

  recordUiView({ topic, kind = 'image', count = 1, baseProfile = null, onUpdateUserProfile = null } = {}) {
    const base = baseProfile
      ? normalizeBehaviorProfile(baseProfile)
      : this.behaviorProfile;
    this.behaviorProfile = recordMediaView(base, { topic, kind, count });
    if (typeof onUpdateUserProfile === 'function') {
      onUpdateUserProfile({ behaviorProfile: this.behaviorProfile });
    }
    this.broadcastState();
    return computeBehaviorSummary(this.behaviorProfile);
  }

  deleteAllData() {
    this.abortFlag = true;
    this.state.currentTask = null;
    this.state.activity = 'awake_idle';
    const fresh = this.chatStore.createEmptySession('New Chat');
    this.chatStore.sessions = [fresh];
    this.chatStore.activeChatId = fresh.id;
    this.chatStore.save();
    this.hydrateFromSession(fresh);
    this.memory.episodic = [];
    this.memory.semantic = [];
    this.memory.seedInitialMemories();
    this.memory.save();
    this.behaviorProfile = createEmptyBehaviorProfile();
    this.addThought('Cleared all chats, notes, memories, and account profile data.', 'system');
    this.broadcastState();
    return { ok: true };
  }

  broadcastState() {
    this.syncActiveSession();
    this.emit('snapshot', this.getFullSnapshot());
  }

  getFullSnapshot() {
    return {
      human: this.state.getSnapshot(),
      browser: this.browser.getSnapshot(),
      brain: this.brain.getPublicConfig(),
      imageSearch: getImageSearchPublicConfig(),
      memories: this.memory.getAll(),
      thoughts: this.thoughts.slice(0, 25),
      chat: this.chatHistory.slice(-40),
      chats: this.chatStore.getSummaryList(),
      activeChatId: this.chatStore.activeChatId,
      frontImages: this.frontImages,
      dockedImages: this.dockedImages,
      pendingResearch: this.pendingResearch,
      researchDialog: this.researchDialog,
      researchMode: this.researchMode,
      behaviorAnalysis: computeBehaviorSummary(this.behaviorProfile),
    };
  }

  /**
   * Handle a message or task request from the user
   */
  async receiveUserMessage(
    text,
    { userRole = 'user', userProfile = undefined, onUpdateUserProfile = null } = {}
  ) {
    const clean = String(text || '').trim();
    if (!clean) return null;

    let activeProfile = userProfile ? { ...userProfile } : null;

    this.addChatMessage('user', clean);
    this.state.applyEvent('user_message', 1);
    this.memory.extractFactsFromText(clean);
    this.state.activity = 'thinking';
    this.broadcastState();

    // Detect user-provided updates to Name, Birth Date, Gender, or personal info
    const profileUpdates = extractUserProfileUpdates(clean);
    const hasProfileMutation = Boolean(
      profileUpdates.name ||
        profileUpdates.dateOfBirth ||
        profileUpdates.gender ||
        profileUpdates.facts.length > 0
    );
    if (hasProfileMutation) {
      if (typeof onUpdateUserProfile === 'function') {
        const persisted = onUpdateUserProfile(profileUpdates);
        if (persisted) activeProfile = persisted;
      } else if (userProfile === undefined) {
        if (profileUpdates.dateOfBirth) {
          this.memory.addSemantic('user_dob', profileUpdates.dateOfBirth, 0.98, { replaceKey: true });
        }
        if (profileUpdates.gender) {
          this.memory.addSemantic('user_gender', profileUpdates.gender, 0.98, { replaceKey: true });
        }
      }
      if (profileUpdates.dateOfBirth) {
        this.memory.addSemantic('user_dob', profileUpdates.dateOfBirth, 0.98, { replaceKey: true });
      }
      if (profileUpdates.gender) {
        this.memory.addSemantic('user_gender', profileUpdates.gender, 0.98, { replaceKey: true });
      }
    }

    const understood = await understandUserInput(clean);
    const normalizedClean = understood.normalizedText || clean;
    this.lastUserLanguage = understood.detectedLang || 'en';
    const userLang = this.lastUserLanguage;

    if (activeProfile?.behaviorProfile) {
      this.behaviorProfile = normalizeBehaviorProfile(activeProfile.behaviorProfile);
    }

    const utteranceInfo = classifyUtterance(normalizedClean, clean);
    const persistBehavior = ({ actionType = null, topic = null, weight = 1 } = {}) => {
      this.behaviorProfile = recordChatInteraction(this.behaviorProfile, {
        rawText: clean,
        normalizedText: normalizedClean,
        speechAct: utteranceInfo.speechAct,
        userEmotion: utteranceInfo.userEmotion?.emotion || 'neutral',
        actionType,
        topic,
        weight,
      });
      if (typeof onUpdateUserProfile === 'function') {
        const persisted = onUpdateUserProfile({ behaviorProfile: this.behaviorProfile });
        if (persisted) activeProfile = persisted;
      }
      return computeBehaviorSummary(this.behaviorProfile);
    };

    // If awaiting paper count (1-10) for a pending research topic (both Research Mode & normal research flow)
    if (this.pendingResearch || this.researchDialog?.step === 'awaiting_count') {
      if (/^(cancel|stop|nevermind|no)$/i.test(normalizedClean)) {
        this.pendingResearch = null;
        this.researchDialog = null;
        this.state.activity = 'awake_idle';
        const replyText = await localizeReplyText(
          this.researchMode ? 'Okay, no problem. How can I help you?' : 'Okay, no problem. Tell me how can I help you?',
          userLang
        );
        const replyMsg = this.addChatMessage('human', replyText);
        this.broadcastState();
        return { reply: replyMsg, cancelled: true };
      }

      const count = extractNumberValue(normalizedClean);
      if (count === null) {
        this.state.activity = 'awake_idle';
        const replyText = await localizeReplyText(
          'Please enter a number between 1 and 10 (minimum 1, maximum 10). How many papers you want me to review?',
          userLang
        );
        const replyMsg = this.addChatMessage('human', replyText);
        this.broadcastState();
        return { reply: replyMsg, awaitingCount: true };
      }

      if (Number.isNaN(count) || count < 1 || count > 10) {
        this.state.activity = 'awake_idle';
        const replyText = await localizeReplyText(
          'Minimum is 1 and maximum is 10 papers. Please enter a number from 1 to 10.',
          userLang
        );
        const replyMsg = this.addChatMessage('human', replyText);
        this.broadcastState();
        return { reply: replyMsg, awaitingCount: true };
      }

      // Guest account limitation: maximum 2 research papers per review request
      if (userRole === 'guest' && count > 2) {
        this.state.activity = 'awake_idle';
        const replyText = await localizeReplyText(
          'Guest accounts can review up to 2 research papers. Please Login or Continue With Google to review 3 to 10 papers.',
          userLang
        );
        const replyMsg = this.addChatMessage('human', replyText);
        this.broadcastState();
        return {
          reply: replyMsg,
          awaitingCount: true,
          requiresLogin: true,
          reason: 'guest_paper_limit',
          maxGuestPapers: 2,
          requestedCount: count,
        };
      }

      const topic = this.pendingResearch?.topic || this.researchDialog?.topic;
      this.pendingResearch = null;
      this.researchDialog = null;
      this.topicContext = {
        topic,
        kind: 'research',
        shownImageUrls: [],
        imagePage: 0,
      };
      persistBehavior({ actionType: 'search_and_read', topic, weight: Math.min(3, count) });
      this.addThought(`Starting search on "${topic}" to review ${count} unreviewed paper(s).`, 'reasoning');
      const replyText = await localizeReplyText(
        `Searching Google Scholar & research sites for "${topic}" and reviewing ${count} new paper${count > 1 ? 's' : ''} (skipping any already-reviewed papers), saving everything important + paper links to Notes.`,
        userLang
      );
      const replyMsg = this.addChatMessage('human', replyText);
      this.enqueueActions(
        [
          { type: 'search_and_read', query: topic, paperCount: count, saveStructuredNotes: true },
          { type: 'save_article_to_notes' },
        ],
        `Research (${count} papers): ${topic}`
      );
      this.broadcastState();
      return { reply: replyMsg, startedResearch: { topic, count }, researchMode: this.researchMode };
    }

    // Dedicated Research Mode: chat focuses 100% on searching Google Scholar / academic databases and saving notes with paper links
    if (this.researchMode) {
      if (/^(?:exit|turn off|disable|close|leave)\s+research(?:\s+mode)?$/i.test(normalizedClean)) {
        await this.setResearchMode(false);
        const exitReply = await localizeReplyText(
          'Exited Research Mode. Tell me how I can help you!',
          userLang
        );
        const replyMsg = this.addChatMessage('human', exitReply);
        this.broadcastState();
        return { reply: replyMsg, researchMode: false };
      }

      if (/^(?:hi|hello|hey|good\s+(?:morning|afternoon|evening)|thanks|thank you|thx|ok|okay)[.!?]*$/i.test(normalizedClean)) {
        this.state.activity = 'awake_idle';
        const greetText = await localizeReplyText(
          'How can I help you? Share any research topic and I will search Google Scholar & research sites and save the key details and paper link to Notes.',
          userLang
        );
        const replyMsg = this.addChatMessage('human', greetText);
        this.broadcastState();
        return { reply: replyMsg, researchMode: true };
      }

      const numMatch = normalizedClean.match(/\b(\d{1,2})\b/);
      const wordCount = extractNumberValue(normalizedClean);
      const explicitCount = numMatch
        ? Math.max(1, Math.min(10, parseInt(numMatch[1], 10)))
        : wordCount
        ? Math.max(1, Math.min(10, wordCount))
        : null;

      const isFollowUpMore =
        this.topicContext?.kind === 'research' &&
        Boolean(this.topicContext?.topic) &&
        /^(?:(?:give\s+me\s+)?(?:\d{1,2}\s+)?(?:more|another|next)|more\s+(?:papers?|results?))$/i.test(
          normalizedClean.replace(/[.!?]+$/, '')
        );

      let topic = isFollowUpMore
        ? this.topicContext.topic
        : normalizedClean
            .replace(/^(?:please\s+|can\s+you\s+)?(?:search(?:\s+for)?|google\s+scholar(?:\s+for)?|look\s+up|find|give\s+me|show\s+me|review|research(?:\s+on|\s+about)?)\s+/i, '')
            .replace(/\b\d{1,2}\s+(?:papers?|articles?|studies?)\s*(?:on|about|for)?\b/gi, ' ')
            .replace(/\b(?:research\s+papers?|papers?|studies?|articles?)\s+(?:on|about|for)\b/gi, ' ')
            .replace(/\b(?:on|in)\s+google\s+scholar\b/gi, ' ')
            .replace(/\b(?:topic[:\s]+)\b/gi, ' ')
            .replace(/\bplease\b/gi, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .replace(/[.!?]+$/, '');

      if (!topic) topic = clean.replace(/[.!?]+$/, '');

      this.topicContext = {
        topic,
        kind: 'research',
        shownImageUrls: [],
        imagePage: 0,
      };

      // If no explicit count was given yet, ask "How many papers you want me to review?" (1-10)
      if (!explicitCount) {
        this.pendingResearch = { topic };
        this.researchDialog = { step: 'awaiting_count', topic };
        this.state.activity = 'awake_idle';
        this.addThought(
          `Research Mode topic "${topic}" received. Asking user how many papers (1-10) to review.`,
          'reasoning'
        );
        const askText = await localizeReplyText(
          'How many papers you want me to review? (1-10)',
          userLang
        );
        const replyMsg = this.addChatMessage('human', askText);
        this.broadcastState();
        return { reply: replyMsg, awaitingCount: true, topic, researchMode: true };
      }

      if (userRole === 'guest' && explicitCount > 2) {
        this.pendingResearch = { topic };
        this.researchDialog = { step: 'awaiting_count', topic };
        this.state.activity = 'awake_idle';
        const replyText = await localizeReplyText(
          'Guest accounts can review up to 2 research papers. Please Login or Continue With Google to review 3 to 10 papers.',
          userLang
        );
        const replyMsg = this.addChatMessage('human', replyText);
        this.broadcastState();
        return {
          reply: replyMsg,
          awaitingCount: true,
          requiresLogin: true,
          reason: 'guest_paper_limit',
          maxGuestPapers: 2,
          requestedCount: explicitCount,
        };
      }

      this.addThought(
        `Research Mode: directly searching Google Scholar & research sites for "${topic}" (${explicitCount} unreviewed paper(s)).`,
        'reasoning'
      );
      persistBehavior({ actionType: 'search_and_read', topic, weight: Math.min(3, explicitCount) });
      const startText = await localizeReplyText(
        `Searching Google Scholar & popular research sites for "${topic}" (${explicitCount} unreviewed paper${
          explicitCount > 1 ? 's' : ''
        }) and saving important findings + paper link to Notes.`,
        userLang
      );
      const replyMsg = this.addChatMessage('human', startText);
      this.enqueueActions(
        [
          { type: 'search_and_read', query: topic, paperCount: explicitCount, saveStructuredNotes: true },
          { type: 'save_article_to_notes' },
        ],
        `Research Mode (${explicitCount} paper${explicitCount > 1 ? 's' : ''}): ${topic}`
      );
      this.broadcastState();
      return { reply: replyMsg, startedResearch: { topic, count: explicitCount }, researchMode: true };
    }

    // Multi-turn conversational research flow
    if (this.researchDialog?.step === 'confirm_help') {
      if (/^(yes|confirm|confirmed|yeah|yep|yup|sure|ok|okay|please|y|of course|definitely)\b/i.test(normalizedClean)) {
        this.researchDialog = { step: 'awaiting_topic' };
        this.state.activity = 'awake_idle';
        const replyText = await localizeReplyText(
          'Awesome! What research topic would you like me to look into?',
          userLang
        );
        const replyMsg = this.addChatMessage('human', replyText);
        this.broadcastState();
        return { reply: replyMsg, researchDialog: this.researchDialog };
      }

      if (/^(no|nope|nah|not now|n|cancel|nevermind)\b/i.test(normalizedClean)) {
        this.researchDialog = null;
        this.pendingResearch = null;
        this.state.activity = 'awake_idle';
        const replyText = await localizeReplyText('Tell me how can I help you?', userLang);
        const replyMsg = this.addChatMessage('human', replyText);
        this.broadcastState();
        return { reply: replyMsg, researchDialog: null };
      }

      // If they answered with something else, gently ask yes/confirm or no
      this.state.activity = 'awake_idle';
      const replyText = await localizeReplyText(
        'Just say yes or confirm if you want me to help you for research, or no if you need something else!',
        userLang
      );
      const replyMsg = this.addChatMessage('human', replyText);
      this.broadcastState();
      return { reply: replyMsg, researchDialog: this.researchDialog };
    }

    if (this.researchDialog?.step === 'awaiting_topic') {
      if (/^(cancel|stop|nevermind|no)$/i.test(normalizedClean)) {
        this.researchDialog = null;
        this.pendingResearch = null;
        this.state.activity = 'awake_idle';
        const replyText = await localizeReplyText('Tell me how can I help you?', userLang);
        const replyMsg = this.addChatMessage('human', replyText);
        this.broadcastState();
        return { reply: replyMsg, cancelled: true };
      }

      const topic = normalizedClean.replace(/[.!?]+$/, '');
      this.pendingResearch = { topic };
      this.researchDialog = { step: 'awaiting_count', topic };
      this.state.activity = 'awake_idle';
      this.addThought(`Got research topic "${topic}". Asking how many papers (1-10) to review.`, 'reasoning');
      const replyText = await localizeReplyText(
        `Got it — "${topic}" sounds interesting. How many papers you want me to review? (Minimum 1, maximum 10)`,
        userLang
      );
      const replyMsg = this.addChatMessage('human', replyText);
      this.broadcastState();
      return { reply: replyMsg, awaitingCount: true, topic };
    }

    // 1. User profile queries: previous/current name, previous birthday, previous/current gender, or personal info recall
    const profileQuery = detectUserProfileQuery(normalizedClean) || detectUserProfileQuery(clean);
    if (profileQuery) {
      this.state.activity = 'awake_idle';
      const fallbackName =
        this.memory.semantic.find((s) => s.key === 'user_name')?.value?.match(/User's name is ([^.]+)/i)?.[1] || '';
      const fallbackPrevName =
        this.memory.semantic.find((s) => s.key === 'previous_user_name')?.value?.match(/User's name is ([^.]+)/i)?.[1] || '';
      const currentName =
        (activeProfile && activeProfile.role !== 'guest' ? activeProfile.name : '') || fallbackName;
      const originalName = activeProfile?.originalName || fallbackPrevName || currentName;
      const previousNames = activeProfile?.previousNames || (fallbackPrevName ? [fallbackPrevName] : []);

      const currentDob =
        activeProfile?.dateOfBirth ||
        (userProfile === undefined ? this.memory.semantic.find((s) => s.key === 'user_dob')?.value : null) ||
        null;
      const originalDob = activeProfile?.originalDateOfBirth || currentDob;
      const prevDobs = activeProfile?.previousDateOfBirths || [];

      const currentGender =
        activeProfile?.gender ||
        (userProfile === undefined ? this.memory.semantic.find((s) => s.key === 'user_gender')?.value : '') ||
        '';
      const originalGender = activeProfile?.originalGender || currentGender;
      const prevGenders = activeProfile?.previousGenders || [];

      let replyText = '';

      if (profileQuery.type === 'multi_profile_fields') {
        const parts = [];
        for (const f of profileQuery.fields) {
          if (f === 'who_am_i') {
            parts.push(currentName ? `You are ${currentName}` : `You are chatting as a guest`);
          } else if (f === 'name') {
            parts.push(currentName ? `your name is ${currentName}` : `no name is saved yet`);
          } else if (f === 'previous_name') {
            parts.push(
              originalName && originalName !== currentName
                ? `your previous name was ${originalName}`
                : currentName
                  ? `your name hasn't changed (${currentName})`
                  : `no previous name is saved`
            );
          } else if (f === 'age') {
            const age = currentDob ? calculateAge(currentDob) : null;
            parts.push(age !== null ? `you are ${age} years old` : `your age is not saved yet`);
          } else if (f === 'birthdate') {
            parts.push(
              currentDob
                ? `your birth date is ${formatBirthDateWithMonth(currentDob)}`
                : `your birth date is not saved yet`
            );
          } else if (f === 'previous_birthdate') {
            parts.push(
              originalDob && originalDob !== currentDob
                ? `your previous birth date was ${formatBirthDateWithMonth(originalDob)}`
                : `your birth date hasn't changed`
            );
          } else if (f === 'gender') {
            parts.push(currentGender ? `your gender is ${currentGender}` : `your gender is not saved yet`);
          } else if (f === 'previous_gender') {
            parts.push(
              originalGender && originalGender !== currentGender
                ? `your previous gender was ${originalGender}`
                : `your gender hasn't changed`
            );
          }
        }
        const joined = parts.join(', ');
        replyText = joined ? `${joined.charAt(0).toUpperCase()}${joined.slice(1)}.` : `I don't have that info saved yet.`;
      } else if (profileQuery.type === 'previous_name') {
        if (originalName && currentName && originalName !== currentName) {
          const otherPrev = previousNames.filter((n) => n !== originalName && n !== currentName);
          const extraStr = otherPrev.length > 0 ? ` (and before now: ${otherPrev.join(', ')})` : '';
          replyText = `Your previous name from when you created your account was ${originalName}${extraStr}, and right now I call you ${currentName}.`;
        } else if (previousNames.length > 0) {
          replyText = `Your previous name was ${previousNames[0]}, and right now I call you ${currentName}.`;
        } else if (currentName) {
          replyText = `Your name hasn't changed — it's ${currentName}.`;
        } else {
          replyText = `I don't have a previous name saved on this account yet.`;
        }
      } else if (profileQuery.type === 'who_am_i') {
        replyText = currentName
          ? `You are ${currentName}.`
          : `You are chatting with me as a guest — tell me your name anytime!`;
      } else if (profileQuery.type === 'current_name') {
        replyText = currentName
          ? `Your name is ${currentName}.`
          : `I don't have your name saved yet — you can tell me anytime by saying "My name is ...".`;
      } else if (profileQuery.type === 'previous_birthdate') {
        if (originalDob && currentDob && originalDob !== currentDob) {
          replyText = `Your previous birth date from your account creation was ${formatBirthDateWithMonth(originalDob)}, and your updated birth date is ${formatBirthDateWithMonth(currentDob)}.`;
        } else if (prevDobs.length > 0) {
          replyText = `Your previous birth date was ${formatBirthDateWithMonth(prevDobs[0])}, and your current birth date is ${formatBirthDateWithMonth(currentDob)}.`;
        } else if (currentDob) {
          replyText = `Your birth date hasn't been changed — it's ${formatBirthDateWithMonth(currentDob)}.`;
        } else {
          replyText = `I don't have a previous birth date saved right now.`;
        }
      } else if (profileQuery.type === 'previous_gender') {
        if (originalGender && currentGender && originalGender !== currentGender) {
          replyText = `Your previous gender from when you created your account was ${originalGender}, and your current gender is ${currentGender}.`;
        } else if (prevGenders.length > 0) {
          replyText = `Your previous gender was ${prevGenders[0]}, and your current gender is ${currentGender}.`;
        } else if (currentGender) {
          replyText = `Your gender hasn't been changed — it's ${currentGender}.`;
        } else {
          replyText = `I don't have a previous gender saved right now.`;
        }
      } else if (profileQuery.type === 'current_gender') {
        replyText = currentGender
          ? `Your gender is ${currentGender}.`
          : `I don't have your gender saved right now.`;
      } else if (profileQuery.type === 'all_about_me') {
        const age = currentDob ? calculateAge(currentDob) : null;
        const storedFacts = activeProfile?.personalFacts || [];
        const memFacts = this.memory.semantic
          .filter((s) => s.key.startsWith('user_') && s.key !== 'user_name' && s.key !== 'user_dob' && s.key !== 'user_gender')
          .map((s) => ({ key: s.key, label: 'Remembered', value: s.value }));
        const summaryItems = formatPersonalFactsSummary(activeProfile, [...storedFacts, ...memFacts], age);
        replyText =
          summaryItems.length > 0
            ? `Here is what I remember about you: ${summaryItems.join(' | ')}.`
            : `I don't have much personal info saved for you yet — feel free to tell me about yourself!`;
      } else if (profileQuery.type === 'specific_fact') {
        const storedFacts = activeProfile?.personalFacts || [];
        const hint = (profileQuery.topicHint || '').toLowerCase();
        const rawHint = (profileQuery.rawHint || '').toLowerCase();
        const matched =
          storedFacts.find((f) => f.key === hint) ||
          storedFacts.find((f) => f.key.includes(rawHint) || f.label.toLowerCase().includes(rawHint));
        const memMatched = !matched
          ? this.memory.semantic.find(
              (s) =>
                s.key.includes(hint) ||
                s.key.includes(rawHint) ||
                s.value.toLowerCase().includes(rawHint)
            )
          : null;
        if (matched) {
          replyText = `You told me your ${matched.label.toLowerCase()} is ${matched.value}.`;
        } else if (memMatched) {
          replyText = memMatched.value;
        } else {
          replyText = `I don't think you've told me about your ${profileQuery.rawHint || 'info'} yet — tell me and I'll remember it!`;
        }
      }

      const finalProfileReply =
        userLang && userLang !== 'en' ? await localizeReplyText(replyText, userLang) : replyText;
      this.addThought(`Answered user profile memory query (${profileQuery.type}).`, 'reasoning');
      const replyMsg = this.addChatMessage('human', finalProfileReply);
      this.broadcastState();
      return { reply: replyMsg, profileQuery: profileQuery.type };
    }

    // 2. Acknowledge explicit Name / Birth Date / Gender updates right away when the user shared a change
    if (profileUpdates.name || profileUpdates.dateOfBirth || profileUpdates.gender) {
      this.state.activity = 'awake_idle';
      const ackParts = [];
      if (profileUpdates.name) {
        const activeNameNow = activeProfile?.name || profileUpdates.name;
        const orig = activeProfile?.originalName;
        ackParts.push(
          `I'll remember your name is ${activeNameNow} and call you ${activeNameNow} from now on${
            orig && orig.toLowerCase() !== activeNameNow.toLowerCase()
              ? ` (and I'll still remember your account name ${orig})`
              : ''
          }`
        );
      }
      if (profileUpdates.dateOfBirth) {
        ackParts.push(
          `I've updated your birth date to ${formatBirthDateWithMonth(profileUpdates.dateOfBirth)} while keeping your previous record`
        );
      }
      if (profileUpdates.gender) {
        ackParts.push(
          `I've updated your gender to ${profileUpdates.gender} while keeping your previous record`
        );
      }
      const greetingPrefix = activeProfile?.name ? `Got it, ${activeProfile.name}! ` : 'Got it! ';
      const ackText = await localizeReplyText(`${greetingPrefix}${ackParts.join(', and ')}.`, userLang);
      this.addThought(`Saved user profile update while preserving previous history.`, 'reasoning');
      const replyMsg = this.addChatMessage('human', ackText);
      this.broadcastState();
      return { reply: replyMsg, profileUpdated: true };
    }

    if (
      profileUpdates.facts.length > 0 &&
      !/\b(?:image|images|photo|photos|picture|pictures|research|paper|papers|search|google|weather|movie|list)\b/i.test(
        normalizedClean
      )
    ) {
      this.state.activity = 'awake_idle';
      const summaryFact = profileUpdates.facts
        .map((f) => `${f.label}: ${f.value}`)
        .join(', ');
      const greetingPrefix = activeProfile?.name ? `Got it, ${activeProfile.name}! ` : 'Got it! ';
      const factAck = await localizeReplyText(
        `${greetingPrefix}I'll remember that about you (${summaryFact}).`,
        userLang
      );
      this.addThought(`Remembered user personal info: ${summaryFact}.`, 'reasoning');
      const replyMsg = this.addChatMessage('human', factAck);
      this.broadcastState();
      return { reply: replyMsg, rememberedFacts: profileUpdates.facts };
    }

    // 3. Birth date & Age recall from user's remembered profile
    const birthdayIntent = detectBirthdayOrAgeQuery(normalizedClean);
    if (birthdayIntent) {
      const rememberedDob =
        activeProfile?.dateOfBirth ||
        (userProfile === undefined
          ? this.memory.semantic.find((s) => s.key === 'user_dob')?.value
          : null) ||
        null;

      this.state.activity = 'awake_idle';

      if (birthdayIntent === 'age') {
        if (rememberedDob) {
          const age = calculateAge(rememberedDob);
          if (age !== null) {
            const replyText =
              userLang && userLang !== 'en'
                ? await localizeReplyText(`You are ${age} years old.`, userLang)
                : `You are ${age} years old.`;
            this.addThought(`Calculated user's age (${age} years) from saved birth date.`, 'reasoning');
            const replyMsg = this.addChatMessage('human', replyText);
            this.broadcastState();
            return { reply: replyMsg, age, birthDate: rememberedDob };
          }
        }
        const noDobAge = await localizeReplyText(
          "I don't have your birth date saved right now, so I can't calculate your age. Please register or sign in with an account that has your date of birth.",
          userLang
        );
        const replyMsg = this.addChatMessage('human', noDobAge);
        this.broadcastState();
        return { reply: replyMsg, age: null };
      }

      if (birthdayIntent === 'birthdate') {
        if (rememberedDob) {
          const formatted = formatBirthDateWithMonth(rememberedDob);
          if (formatted) {
            const replyText =
              userLang && userLang !== 'en'
                ? await localizeReplyText(`Your birth date is ${formatted}.`, userLang)
                : `Your birth date is ${formatted}.`;
            this.addThought(`Recalled user's saved birth date (${formatted}).`, 'reasoning');
            const replyMsg = this.addChatMessage('human', replyText);
            this.broadcastState();
            return { reply: replyMsg, birthDate: rememberedDob, formattedBirthDate: formatted };
          }
        }
        const noDobReply = await localizeReplyText(
          "I don't have your birth date saved right now. Please sign in with a registered account.",
          userLang
        );
        const replyMsg = this.addChatMessage('human', noDobReply);
        this.broadcastState();
        return { reply: replyMsg, birthDate: null };
      }
    }

    // 4. Behavior, Mentality & Interest Analytics queries
    const behaviorQueryType =
      detectBehaviorAnalysisQuery(normalizedClean) || detectBehaviorAnalysisQuery(clean);
    if (behaviorQueryType) {
      this.state.activity = 'awake_idle';
      const summary = computeBehaviorSummary(this.behaviorProfile);
      let replyText = summary.narrativeSummary;

      if (summary.totalMessages === 0) {
        replyText =
          "I'm still getting to know you! Chat with me, ask questions, look at images, or search topics and I'll analyze your behavior, mentality, and top interests.";
      } else if (behaviorQueryType === 'behavior_mentality') {
        replyText =
          `Based on ${summary.totalMessages} interactions, your communication behavior is ${summary.communicationStyle} (avg ${summary.avgWords} words/message) and your mentality feels ${summary.mentality} (dominant mood: ${summary.dominantEmotion}). Traits — Curiosity: ${summary.mentalityTraits.curiosity}%, Directness: ${summary.mentalityTraits.directness}%, Positivity: ${summary.mentalityTraits.positivity}%, Calmness: ${summary.mentalityTraits.calmness}%.`;
      } else if (behaviorQueryType === 'interests') {
        const topTopicsText =
          summary.topInterests.length > 0
            ? summary.topInterests
                .slice(0, 4)
                .map((t) => `${t.topic} (${t.count}x, ${t.category})`)
                .join(', ')
            : summary.topCategory.label;
        replyText = `You look at and show the most interest in ${summary.topCategory.label} (${summary.topCategory.percentage}% of your focus). Top specific interests: ${topTopicsText}.`;
      } else {
        const topTopicsText =
          summary.topInterests.length > 0
            ? summary.topInterests
                .slice(0, 3)
                .map((t) => `"${t.topic}" (${t.count}x)`)
                .join(', ')
            : summary.topCategory.label;
        replyText = `${summary.narrativeSummary} Traits — Curiosity: ${summary.mentalityTraits.curiosity}%, Directness: ${summary.mentalityTraits.directness}%, Positivity: ${summary.mentalityTraits.positivity}%, Calmness: ${summary.mentalityTraits.calmness}%. Top focus: ${summary.topCategory.label} (${summary.topCategory.percentage}%) — ${topTopicsText}.`;
      }

      const finalBehaviorReply =
        userLang && userLang !== 'en' ? await localizeReplyText(replyText, userLang) : replyText;
      this.addThought(`Generated user behavior & interest analysis (${behaviorQueryType}).`, 'reasoning');
      const replyMsg = this.addChatMessage('human', finalBehaviorReply);
      this.broadcastState();
      return { reply: replyMsg, behaviorAnalysis: summary };
    }

    const currentBehaviorSummary = computeBehaviorSummary(this.behaviorProfile);
    const memories = this.memory.recall(normalizedClean, 6);
    const plan = await this.brain.thinkAndPlan({
      userMessage: this.brain.provider === 'heuristic' ? normalizedClean : clean,
      stateSnapshot: this.state.getSnapshot(),
      memories,
      browserSnapshot: this.browser.getSnapshot(),
      recentChat: this.chatHistory.slice(-8),
      topicContext: this.topicContext,
      userProfile: activeProfile,
      behaviorSummary: currentBehaviorSummary,
    });

    const firstAction = plan.actions?.[0] || null;
    persistBehavior({
      actionType: firstAction?.type || null,
      topic: plan.nextTopic?.topic || firstAction?.query || null,
      weight:
        firstAction?.type === 'fetch_image'
          ? Math.min(3, Math.max(1, Math.ceil((Number(firstAction.count) || 1) / 3)))
          : 1,
    });

    this.addThought(plan.thought, 'reasoning');

    if (plan.nextTopic?.topic) {
      const sameTopic =
        this.topicContext.topic &&
        this.topicContext.topic.toLowerCase() === plan.nextTopic.topic.toLowerCase();
      this.topicContext = {
        topic: plan.nextTopic.topic,
        kind: plan.nextTopic.kind || this.topicContext.kind,
        shownImageUrls: sameTopic ? this.topicContext.shownImageUrls : [],
        imagePage: sameTopic ? this.topicContext.imagePage : 0,
      };
    }

    if (plan.confirmResearchHelp) {
      this.researchDialog = { step: 'confirm_help' };
    } else if (plan.askResearchTopic) {
      this.pendingResearch = { topic: plan.askResearchTopic };
      this.researchDialog = { step: 'awaiting_count', topic: plan.askResearchTopic };
    }

    // Simulate natural human reading/formulation pause before replying
    await sleep(320 + Math.random() * 420);
    const localizedPlanReply =
      this.brain.provider === 'heuristic'
        ? await localizeReplyText(plan.reply, userLang)
        : plan.reply;
    const replyMsg = this.addChatMessage('human', localizedPlanReply);

    if (plan.actions && plan.actions.length > 0) {
      this.enqueueActions(plan.actions, normalizedClean);
    } else {
      this.state.activity = 'awake_idle';
      this.memory.addEpisode({
        type: 'conversation',
        summary: `Chatted with user about "${clean.slice(0, 60)}".`,
        mood: this.state.getMood(),
        salience: 0.45,
        tags: ['chat'],
      });
      this.broadcastState();
    }

    return { reply: replyMsg, plan };
  }

  enqueueActions(actions, goalDescription = 'Autonomous task') {
    this.actionQueue = this.actionQueue
      .then(() => this.runActionSequence(actions, goalDescription))
      .catch((err) => {
        this.state.applyEvent('task_error', 1);
        this.addThought(`Ran into a snag: ${err.message}`, 'error');
        this.state.activity = 'awake_idle';
        this.state.currentTask = null;
        this.isExecuting = false;
        this.broadcastState();
      });
  }

  async runActionSequence(actions, goalDescription) {
    this.isExecuting = true;
    this.abortFlag = false;
    this.state.currentTask = goalDescription;
    this.state.applyEvent('task_started', 1);
    this.broadcastState();

    try {
      for (const action of actions) {
        if (this.abortFlag) break;
        await this.executeSingleAction(action);
      }
      if (!this.abortFlag) {
        this.state.applyEvent('task_success', 1);
        this.memory.addEpisode({
          type: 'task_completed',
          summary: `Completed: ${goalDescription.slice(0, 80)}`,
          mood: this.state.getMood(),
          salience: 0.72,
          tags: ['task', 'browser'],
        });
      }
    } finally {
      if (this.state.activity !== 'resting' && this.state.activity !== 'sleeping') {
        this.state.activity = 'awake_idle';
      }
      this.state.currentTask = null;
      this.isExecuting = false;
      this.broadcastState();
    }
  }

  async executeSingleAction(action) {
    switch (action.type) {
      case 'fetch_image':
        await this.actFetchImage(action.query || this.topicContext.topic || 'beautiful tree', {
          count: action.count || 1,
          isMore: Boolean(action.isMore),
        });
        break;
      case 'lookup_knowledge':
        await this.actLookupKnowledge(action.query || '', {
          count: action.count || 1,
        });
        break;
      case 'google_search':
        await this.actGoogleSearch(action.query || 'weather today');
        break;
      case 'search_and_read':
        await this.actSearchAndRead(action.query || 'solar panels', {
          paperCount: action.paperCount || 1,
          saveStructuredNotes: Boolean(action.saveStructuredNotes),
        });
        break;
      case 'save_article_to_notes':
        await this.actSaveArticleToNotes();
        break;
      case 'write_note':
        await this.actWriteNote(action.title || 'Quick Note', action.body || '');
        break;
      case 'add_task':
        await this.actAddTask(action.text || 'Follow up item');
        break;
      case 'write_journal':
        await this.actWriteJournal(action.text || 'Reflecting on my day.');
        break;
      case 'take_rest':
        await this.actTakeRest();
        break;
    }
  }

  /**
   * Move mouse smoothly along a human Bezier trajectory and optionally click
   */
  async humanMoveAndClick(elementId) {
    const target = this.browser.getElementCenter(elementId);
    if (!target) return false;

    this.state.activity = 'moving_mouse';
    const modifiers = this.state.getBehaviorModifiers();
    const path = generateHumanMousePath(
      this.browser.cursor.x,
      this.browser.cursor.y,
      target.x,
      target.y,
      modifiers
    );

    for (const pt of path) {
      if (this.abortFlag) return false;
      this.browser.setCursor(pt.x, pt.y, false);
      this.emit('browser', this.browser.getSnapshot());
      await sleep(pt.dt);
    }

    // Hover hesitation before clicking
    await sleep(90 + Math.random() * 140);
    this.browser.setCursor(target.x, target.y, true);
    this.browser.clickElement(elementId);
    this.emit('browser', this.browser.getSnapshot());
    await sleep(110);
    this.browser.setCursor(target.x, target.y, false);
    this.emit('browser', this.browser.getSnapshot());
    return true;
  }

  /**
   * Type text character-by-character with realistic human rhythm and self-corrected typos
   */
  async humanType(elementId, text) {
    await this.humanMoveAndClick(elementId);
    this.browser.clearFocusedField();
    this.state.activity = 'typing';
    this.broadcastState();

    const modifiers = this.state.getBehaviorModifiers();
    const plan = generateHumanTypingPlan(text, modifiers);

    for (const step of plan) {
      if (this.abortFlag) return;
      await sleep(step.delayMs);
      this.browser.applyKeystroke(step);
      this.emit('browser', this.browser.getSnapshot());
    }
  }

  async actFetchImage(query, { count = 1, isMore = false } = {}) {
    const requestedCount = Math.max(1, Math.min(25, Number(count) || 1));
    const rawQuery = String(query || this.topicContext.topic || 'beautiful nature').trim();
    const cleanQuery = rawQuery
      .split(/\s+/)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
      .join(' ');
    const sameTopic =
      this.topicContext.topic &&
      this.topicContext.topic.toLowerCase() === cleanQuery.toLowerCase();

    if (!sameTopic) {
      this.topicContext = {
        topic: cleanQuery,
        kind: 'image',
        shownImageUrls: [],
        imagePage: 0,
      };
    } else if (isMore) {
      this.topicContext.topic = cleanQuery;
      this.topicContext.imagePage += 1;
      this.topicContext.kind = 'image';
    } else {
      this.topicContext.topic = cleanQuery;
      this.topicContext.kind = 'image';
    }

    // Move any previous front images down under the screen on the left so user watches typing/mouse/search
    this.dockFrontImagesToLeft();

    this.addThought(`Searching for ${requestedCount} latest HD "${cleanQuery}" image(s) to display at the front screen.`, 'action');
    await this.humanMoveAndClick('tab:tab-1');
    if (this.browser.getActiveTab().url.startsWith('browser://article/')) {
      await this.humanMoveAndClick('backToSearch');
    }

    await this.humanType('searchInput', cleanQuery);
    await sleep(160 + Math.random() * 120);
    await this.humanMoveAndClick('searchBtn');

    const imgData = await searchImages(cleanQuery, {
      limit: requestedCount,
      excludeUrls: this.topicContext.shownImageUrls,
      pageOffset: this.topicContext.imagePage,
    });

    for (const img of imgData.images) {
      if (img.url && !this.topicContext.shownImageUrls.includes(img.url)) {
        this.topicContext.shownImageUrls.push(img.url);
      }
    }

    this.browser.setImageSearchResults(cleanQuery, imgData);
    this.frontImages = imgData.images;
    this.emit('browser', this.browser.getSnapshot());
    this.state.activity = 'reading';
    this.broadcastState();
    await sleep(320);

    const fetchMsg = await localizeReplyText(
      `Here ${imgData.images.length > 1 ? `are ${imgData.images.length}` : 'is'} ${isMore ? 'more ' : ''}HD ${
        imgData.images.length > 1 ? 'images' : 'image'
      } of "${cleanQuery}" — shown on the front screen!`,
      this.lastUserLanguage
    );
    this.addChatMessage('human', fetchMsg);
    this.state.applyEvent('discovery', 0.6);
    this.broadcastState();
  }

  async actLookupKnowledge(query, { count = 1 } = {}) {
    this.dockFrontImagesToLeft();
    const parsed = parseKnowledgeQuery(query);
    const requestedCount = Math.max(1, Math.min(25, Number(count) || parsed.count || 1));
    this.addThought(`Looking up "${parsed.subject}" (${requestedCount} item(s)) for the user.`, 'action');
    await this.humanMoveAndClick('tab:tab-1');
    if (this.browser.getActiveTab().url.startsWith('browser://article/')) {
      await this.humanMoveAndClick('backToSearch');
    }

    await this.humanType('searchInput', parsed.subject || query);
    await sleep(160 + Math.random() * 120);
    await this.humanMoveAndClick('searchBtn');

    const result = await lookupKnowledge(query, { count: requestedCount });
    const resolvedTopic = result.subject || parsed.subject || query;
    const sameTopic =
      this.topicContext.topic &&
      this.topicContext.topic.toLowerCase() === resolvedTopic.toLowerCase();
    this.topicContext = {
      topic: resolvedTopic,
      kind: 'knowledge',
      shownImageUrls: sameTopic ? this.topicContext.shownImageUrls : [],
      imagePage: sameTopic ? this.topicContext.imagePage : 0,
    };
    this.browser.setKnowledgeResult(result);
    this.emit('browser', this.browser.getSnapshot());
    this.state.activity = 'reading';
    this.broadcastState();
    await sleep(320);

    const first = this.browser.searchResults[0];
    if (first) {
      await this.humanMoveAndClick(`result:${first.id}`);
    }

    if (result.found) {
      const parts = [];
      if (result.summary) {
        parts.push(result.summary);
      }
      if (result.items.length > 0) {
        const heading = result.sectionTitle
          ? `${result.subject} — ${result.sectionTitle}:`
          : `${result.subject}:`;
        parts.push(`${heading}\n${result.items.map((item, i) => `${i + 1}. ${item}`).join('\n')}`);
      }
      const localizedKnowledge = await localizeReplyText(parts.join('\n\n'), this.lastUserLanguage);
      this.addChatMessage('human', localizedKnowledge);
      this.state.applyEvent('discovery', 0.7);
    } else {
      const offlineMsg = await localizeReplyText(
        `I couldn't reach Wikipedia/web lookup right now, so I set up a Google Search for "${query}" in the browser viewport — click "Google Search ↗" there to open it directly!`,
        this.lastUserLanguage
      );
      this.addChatMessage('human', offlineMsg);
    }
    this.broadcastState();
  }

  async actGoogleSearch(query) {
    this.dockFrontImagesToLeft();
    const parsed = parseKnowledgeQuery(query);
    const requestedCount = Math.max(1, Math.min(25, parsed.count || 1));
    this.addThought(`Searching Google.com and extracting live answers from websites for "${query}".`, 'action');
    await this.humanMoveAndClick('tab:tab-1');
    if (this.browser.getActiveTab().url.startsWith('browser://article/')) {
      await this.humanMoveAndClick('backToSearch');
    }

    await this.humanType('searchInput', query);
    await sleep(180 + Math.random() * 140);
    await this.humanMoveAndClick('searchBtn');

    const result = await lookupKnowledge(query, { count: requestedCount });
    this.browser.setGoogleSearchResults(query, result);
    this.emit('browser', this.browser.getSnapshot());
    this.state.activity = 'reading';
    this.broadcastState();
    await sleep(380);

    const first = this.browser.searchResults[0];
    if (first) {
      await this.humanMoveAndClick(`result:${first.id}`);
    }

    if (result.found) {
      const parts = [];
      if (result.summary) parts.push(result.summary);
      if (result.items?.length > 0) {
        const heading = result.sectionTitle
          ? `${result.subject} — ${result.sectionTitle}:`
          : `${result.subject || query}:`;
        parts.push(`${heading}\n${result.items.map((item, i) => `${i + 1}. ${item}`).join('\n')}`);
      }
      const googleReply = await localizeReplyText(
        parts.join('\n\n') || `Found results on Google for "${query}".`,
        this.lastUserLanguage
      );
      this.addChatMessage('human', googleReply);
      this.state.applyEvent('discovery', 0.7);
    } else {
      const googleReply = await localizeReplyText(
        `I searched Google for "${query}". You can click "Open Paper Site ↗" or "Google Web Search ↗" in the browser viewport to open it directly on Google!`,
        this.lastUserLanguage
      );
      this.addChatMessage('human', googleReply);
    }
    this.broadcastState();
  }

  async actSearchAndRead(query, { paperCount = 1, saveStructuredNotes = true } = {}) {
    this.dockFrontImagesToLeft();
    const count = Math.max(1, Math.min(10, Number(paperCount) || 1));
    this.addThought(`Searching academic databases & Google Scholar links for "${query}" (${count} paper(s)).`, 'action');
    await this.humanMoveAndClick('tab:tab-1');
    if (this.browser.getActiveTab().url.startsWith('browser://article/')) {
      await this.humanMoveAndClick('backToSearch');
    }

    await this.humanType('searchInput', query);
    await sleep(180 + Math.random() * 160);
    await this.humanMoveAndClick('searchBtn');

    // Exclude any already-reviewed papers so we never review the same paper twice
    const { excludeUrls, excludeTitles } = this.browser.getReviewedSets();
    const researchData = await searchAcademicPapers(query, {
      limit: count,
      excludeUrls,
      excludeTitles,
    });
    this.browser.setResearchResults(query, researchData);
    this.emit('browser', this.browser.getSnapshot());

    if (researchData.skippedCount > 0) {
      this.addThought(
        `Skipped ${researchData.skippedCount} already-reviewed paper(s) and found ${researchData.papers.length} new paper(s).`,
        'reasoning'
      );
    } else {
      const srcLabel =
        researchData.liveSources.length > 0
          ? researchData.liveSources.join(', ')
          : 'curated academic index + portal links';
      this.addThought(
        `Found ${researchData.papers.length} new paper(s) (${srcLabel}). Reviewing them one by one...`,
        'reasoning'
      );
    }

    // Read search results like a human scanning the page
    this.state.activity = 'reading';
    this.broadcastState();
    const skimDelay = calculateReadingDelayMs(25, this.state.getBehaviorModifiers());
    await sleep(skimDelay);

    const papersToReview = researchData.papers.slice(0, count);
    let reviewedCount = 0;

    for (let i = 0; i < papersToReview.length; i++) {
      if (this.abortFlag) break;
      const paper = papersToReview[i];

      // Visually open the first few results in the browser viewport so user sees natural reading
      if (i < 4) {
        this.addThought(`Reviewing paper ${i + 1}/${papersToReview.length}: "${paper.title}".`, 'action');
        await this.humanMoveAndClick(`result:${paper.id}`);
        this.state.activity = 'reading';
        this.broadcastState();
        const readMs = Math.min(1400, calculateReadingDelayMs(this.browser.getVisibleWordCount(), this.state.getBehaviorModifiers()));
        await sleep(readMs);
      } else {
        this.addThought(`Reviewing paper ${i + 1}/${papersToReview.length}: "${paper.title}".`, 'action');
        await sleep(320);
      }

      if (saveStructuredNotes) {
        this.browser.saveArticleAsResearchNote(paper);
        reviewedCount += 1;
        this.broadcastState();
      }
      this.state.applyEvent('discovery', 0.5);

      if (i < 3 && i + 1 < papersToReview.length) {
        await this.humanMoveAndClick('backToSearch');
      }
    }

    if (saveStructuredNotes && reviewedCount > 0) {
      this.addChatMessage(
        'human',
        `Finished reviewing ${reviewedCount} new paper${reviewedCount > 1 ? 's' : ''} on "${query}"${
          researchData.skippedCount > 0 ? ` (skipped ${researchData.skippedCount} already-reviewed paper${researchData.skippedCount > 1 ? 's' : ''})` : ''
        }. Saved structured notes with paper links in the Notes section!`
      );
      this.broadcastState();
    }
  }

  async actSaveArticleToNotes() {
    if (!this.browser.getActiveTab().url.startsWith('browser://article/')) return;
    const currentTitle = this.browser.activeArticle?.title;
    const alreadySaved = currentTitle && this.browser.notes.some((n) => n.title === currentTitle);
    if (!alreadySaved) {
      this.addThought('Saving structured paper insights into my Notes tab.', 'action');
      await this.humanMoveAndClick('saveToNotesBtn');
      await sleep(260);
    }
    await this.humanMoveAndClick('tab:tab-2');
    await sleep(400);
  }

  async runResearchTopic(topic) {
    const clean = String(topic || '').trim();
    if (!clean) return null;
    this.state.applyEvent('user_message', 1);
    this.pendingResearch = { topic: clean };
    this.researchDialog = { step: 'awaiting_count', topic: clean };
    this.addChatMessage('user', `Research topic: ${clean}`);
    this.addThought(`User added research topic "${clean}". Waiting for paper count (1-10).`, 'reasoning');
    const promptMsg = this.addChatMessage(
      'human',
      'How many papers you want me to review? (Minimum 1, maximum 10)'
    );
    this.broadcastState();
    return { awaitingCount: true, topic: clean, reply: promptMsg };
  }

  async actWriteNote(title, body) {
    this.addThought(`Switching to Notes to write "${title}".`, 'action');
    await this.humanMoveAndClick('tab:tab-2');
    await this.humanType('noteTitle', title);
    await sleep(220);
    await this.humanType('noteBody', body);
    await sleep(240);
    await this.humanMoveAndClick('saveNoteBtn');
  }

  async actAddTask(taskText) {
    this.addThought(`Opening Task Board to add "${taskText}".`, 'action');
    await this.humanMoveAndClick('tab:tab-3');
    await this.humanType('taskInput', taskText);
    await sleep(200);
    await this.humanMoveAndClick('addTaskBtn');
  }

  async actWriteJournal(text) {
    this.addThought('Writing a quick personal reflection in my Journal.', 'action');
    await this.humanMoveAndClick('tab:tab-4');
    await this.humanType('journalInput', text);
    await sleep(220);
    await this.humanMoveAndClick('saveJournalBtn');
  }

  async actTakeRest() {
    this.state.activity = 'resting';
    this.state.applyEvent('rest_break', 1);
    this.addThought('Stepping back from the screen for a quick mental reset.', 'biological');
    this.broadcastState();
    await sleep(2600);
    this.state.activity = 'awake_idle';
    this.broadcastState();
  }

  handleProactiveTrigger(trigger) {
    if (!this.state.proactiveEnabled) return;
    if (trigger.type === 'take_break') {
      this.addThought(trigger.reason, 'proactive');
      this.enqueueActions([{ type: 'take_rest' }], 'Self-care rest break');
    } else if (trigger.type === 'curious_browse') {
      const topic = CURIOUS_TOPICS[Math.floor(Math.random() * CURIOUS_TOPICS.length)];
      this.addThought(`Got a bit bored — feeling curious about "${topic}".`, 'proactive');
      this.enqueueActions([{ type: 'search_and_read', query: topic }], `Curious browsing: ${topic}`);
    } else if (trigger.type === 'check_in') {
      if (this.chatHistory.length === 0) return;
      const mood = this.state.getMood();
      this.addThought('Decided to say hello since things have been quiet.', 'proactive');
      this.addChatMessage(
        'human',
        `Hey — just checking in! Things are quiet here and I'm feeling ${mood}. Want me to look up anything or help organize your tasks?`
      );
      this.broadcastState();
    }
  }

  stopCurrentTask() {
    this.abortFlag = true;
    this.state.activity = 'awake_idle';
    this.state.currentTask = null;
    this.addThought('Paused what I was doing.', 'control');
    this.broadcastState();
  }
}
