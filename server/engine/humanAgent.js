import EventEmitter from 'node:events';
import path from 'node:path';
import { HumanStateEngine } from './humanState.js';
import { MemoryStore } from './memoryStore.js';
import { VirtualBrowser } from './virtualBrowser.js';
import { BrainAdapter } from './brainAdapter.js';
import { searchAcademicPapers } from './researchService.js';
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
    this.chatHistory = [
      {
        id: 'msg-welcome',
        sender: 'human',
        text: `Hi! I'm ${this.state.personality.name}. You can watch my cursor, mood, energy, and inner thoughts live — or ask me to research something, add tasks, take notes, or just chat.`,
        mood: this.state.getMood(),
        timestamp: new Date().toISOString(),
      },
    ];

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

  addChatMessage(sender, text) {
    const entry = {
      id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sender, // 'user' | 'human'
      text,
      mood: this.state.getMood(),
      timestamp: new Date().toISOString(),
    };
    this.chatHistory.push(entry);
    if (this.chatHistory.length > 100) this.chatHistory.shift();
    this.emit('chat', entry);
    return entry;
  }

  broadcastState() {
    this.emit('snapshot', this.getFullSnapshot());
  }

  getFullSnapshot() {
    return {
      human: this.state.getSnapshot(),
      browser: this.browser.getSnapshot(),
      brain: this.brain.getPublicConfig(),
      memories: this.memory.getAll(),
      thoughts: this.thoughts.slice(0, 25),
      chat: this.chatHistory.slice(-40),
    };
  }

  /**
   * Handle a message or task request from the user
   */
  async receiveUserMessage(text) {
    const clean = String(text || '').trim();
    if (!clean) return null;

    this.addChatMessage('user', clean);
    this.state.applyEvent('user_message', 1);
    this.memory.extractFactsFromText(clean);
    this.state.activity = 'thinking';
    this.broadcastState();

    const memories = this.memory.recall(clean, 6);
    const plan = await this.brain.thinkAndPlan({
      userMessage: clean,
      stateSnapshot: this.state.getSnapshot(),
      memories,
      browserSnapshot: this.browser.getSnapshot(),
    });

    this.addThought(plan.thought, 'reasoning');

    // Simulate natural human reading/formulation pause before replying
    await sleep(320 + Math.random() * 420);
    const replyMsg = this.addChatMessage('human', plan.reply);

    if (plan.actions && plan.actions.length > 0) {
      this.enqueueActions(plan.actions, clean);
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
      case 'search_and_read':
        await this.actSearchAndRead(action.query || 'solar panels', {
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

  async actSearchAndRead(query, { saveStructuredNotes = true } = {}) {
    this.addThought(`Searching academic databases & Google Scholar links for "${query}".`, 'action');
    await this.humanMoveAndClick('tab:tab-1');
    if (this.browser.getActiveTab().url.startsWith('browser://article/')) {
      await this.humanMoveAndClick('backToSearch');
    }

    await this.humanType('searchInput', query);
    await sleep(180 + Math.random() * 160);
    await this.humanMoveAndClick('searchBtn');

    // Fetch live scholarly papers from OpenAlex, Semantic Scholar & arXiv (with offline fallback)
    const researchData = await searchAcademicPapers(query, { limit: 5 });
    this.browser.setResearchResults(query, researchData);
    this.emit('browser', this.browser.getSnapshot());

    const srcLabel =
      researchData.liveSources.length > 0
        ? researchData.liveSources.join(', ')
        : 'curated academic index + portal links';
    this.addThought(
      `Found ${researchData.papers.length} relevant papers (${srcLabel}). Scanning titles & abstracts...`,
      'reasoning'
    );

    // Read search results like a human scanning the page
    this.state.activity = 'reading';
    this.broadcastState();
    const skimDelay = calculateReadingDelayMs(30, this.state.getBehaviorModifiers());
    await sleep(skimDelay);

    const topResult = this.browser.searchResults[0];
    if (topResult) {
      this.addThought(`Opening "${topResult.title}" to extract Dataset, Accuracy & Research Gap.`, 'action');
      await this.humanMoveAndClick(`result:${topResult.id}`);
      this.state.activity = 'reading';
      this.broadcastState();
      const readMs = calculateReadingDelayMs(
        this.browser.getVisibleWordCount(),
        this.state.getBehaviorModifiers()
      );
      await sleep(readMs);
      this.state.applyEvent('discovery', 0.9);
    }

    if (saveStructuredNotes && researchData.papers.length > 0) {
      // Save structured research notes for up to top 2 papers so the user gets rich findings
      const papersToSave = researchData.papers.slice(0, 2);
      for (const paper of papersToSave.reverse()) {
        this.browser.saveArticleAsResearchNote(paper);
      }
      this.addThought(
        `Saved structured research notes (Dataset used, Accuracy, Research gap & Paper links) for ${papersToSave.length} paper(s).`,
        'action'
      );
      this.broadcastState();
    }
  }

  async actSaveArticleToNotes() {
    if (!this.browser.getActiveTab().url.startsWith('browser://article/')) return;
    // Avoid duplicating if actSearchAndRead already saved structured paper notes for this article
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
    this.addThought(`Starting structured literature search on "${clean}".`, 'reasoning');
    this.addChatMessage(
      'human',
      `Researching "${clean}" across academic repositories (OpenAlex, Semantic Scholar, arXiv & Google Scholar links). I'll extract datasets, accuracy metrics, and research gaps into the Notes section!`
    );
    this.enqueueActions(
      [{ type: 'search_and_read', query: clean, saveStructuredNotes: true }, { type: 'save_article_to_notes' }],
      `Research topic: ${clean}`
    );
    return { started: true, topic: clean };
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
    if (trigger.type === 'take_break') {
      this.addThought(trigger.reason, 'proactive');
      this.enqueueActions([{ type: 'take_rest' }], 'Self-care rest break');
    } else if (trigger.type === 'curious_browse') {
      const topic = CURIOUS_TOPICS[Math.floor(Math.random() * CURIOUS_TOPICS.length)];
      this.addThought(`Got a bit bored — feeling curious about "${topic}".`, 'proactive');
      this.enqueueActions([{ type: 'search_and_read', query: topic }], `Curious browsing: ${topic}`);
    } else if (trigger.type === 'check_in') {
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
