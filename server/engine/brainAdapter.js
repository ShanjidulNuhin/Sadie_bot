/**
 * Pluggable AI Brain Adapter
 *
 * Supports:
 *  - 'heuristic': Zero-dependency offline human-like persona & task planner (works out of the box)
 *  - 'gemini': Google Gemini generateContent REST API
 *  - 'openai': OpenAI Chat Completions REST API
 *  - 'ollama': Local Ollama REST API (http://localhost:11434)
 */

export class BrainAdapter {
  constructor(config = {}) {
    this.provider = config.provider || 'heuristic'; // heuristic | gemini | openai | ollama
    this.apiKey = config.apiKey || process.env.GEMINI_API_KEY || process.env.OPENAI_API_KEY || '';
    this.model = config.model || '';
    this.ollamaUrl = config.ollamaUrl || 'http://localhost:11434';
  }

  getPublicConfig() {
    return {
      provider: this.provider,
      model: this.getEffectiveModel(),
      hasApiKey: Boolean(this.apiKey),
      ollamaUrl: this.ollamaUrl,
    };
  }

  getEffectiveModel() {
    if (this.model) return this.model;
    if (this.provider === 'gemini') return 'gemini-2.5-flash';
    if (this.provider === 'openai') return 'gpt-4o-mini';
    if (this.provider === 'ollama') return 'llama3.2';
    return 'builtin-human-v1';
  }

  configure(patch = {}) {
    if (patch.provider) this.provider = patch.provider;
    if (patch.apiKey !== undefined) this.apiKey = patch.apiKey;
    if (patch.model !== undefined) this.model = patch.model;
    if (patch.ollamaUrl !== undefined) this.ollamaUrl = patch.ollamaUrl;
  }

  /**
   * Plan a human response + optional autonomous browser actions from user input
   */
  async thinkAndPlan({ userMessage, stateSnapshot, memories, browserSnapshot }) {
    if (this.provider !== 'heuristic') {
      try {
        const llmResult = await this.callLLM({ userMessage, stateSnapshot, memories, browserSnapshot });
        if (llmResult) return llmResult;
      } catch (err) {
        // Gracefully fall back to built-in heuristic brain and surface note
        const fallback = this.heuristicPlan({ userMessage, stateSnapshot, memories });
        fallback.thought = `(LLM fallback: ${err.message}) ${fallback.thought}`;
        return fallback;
      }
    }
    return this.heuristicPlan({ userMessage, stateSnapshot, memories });
  }

  async callLLM({ userMessage, stateSnapshot, memories, browserSnapshot }) {
    const { personality, drives, emotions, time } = stateSnapshot;
    const memSummary = [
      ...memories.semantic.slice(0, 4).map((m) => `- Fact: ${m.value}`),
      ...memories.episodic.slice(0, 4).map((m) => `- Memory (${m.mood}): ${m.summary}`),
    ].join('\n');

    const systemPrompt = `You are ${personality.name}, an autonomous digital human operating a web browser workspace.
Current time: ${time.formatted} (${time.phase}).
Current mood: ${emotions.mood}, Energy: ${Math.round(drives.energy * 100)}%, Focus: ${Math.round(drives.focus * 100)}%, Stress: ${Math.round(drives.stress * 100)}%.
Personality (0..1): Openness ${personality.openness}, Conscientiousness ${personality.conscientiousness}, Extraversion ${personality.extraversion}, Agreeableness ${personality.agreeableness}.
Relevant memories:\n${memSummary || '(none yet)'}
Active browser tab: ${browserSnapshot.activeTab.title} (${browserSnapshot.activeTab.url}).

Respond ONLY with valid JSON matching:
{
  "thought": "short 1-sentence inner monologue reflecting your mood/energy",
  "reply": "natural, warm, human response (2-4 sentences)",
  "actions": [
    // optional array of browser actions to perform sequentially:
    // {"type":"search_and_read","query":"..."}
    // {"type":"write_note","title":"...","body":"..."}
    // {"type":"add_task","text":"..."}
    // {"type":"write_journal","text":"..."}
    // {"type":"take_rest"}
  ]
}`;

    let rawText = '';

    if (this.provider === 'gemini') {
      if (!this.apiKey) throw new Error('Gemini API key not configured');
      const model = this.getEffectiveModel();
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: `${systemPrompt}\n\nUser says: ${userMessage}` }] }],
            generationConfig: { responseMimeType: 'application/json', temperature: 0.7 },
          }),
        }
      );
      if (!resp.ok) throw new Error(`Gemini HTTP ${resp.status}`);
      const data = await resp.json();
      rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    } else if (this.provider === 'openai') {
      if (!this.apiKey) throw new Error('OpenAI API key not configured');
      const resp = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.getEffectiveModel(),
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userMessage },
          ],
        }),
      });
      if (!resp.ok) throw new Error(`OpenAI HTTP ${resp.status}`);
      const data = await resp.json();
      rawText = data?.choices?.[0]?.message?.content || '';
    } else if (this.provider === 'ollama') {
      const resp = await fetch(`${this.ollamaUrl.replace(/\/$/, '')}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: this.getEffectiveModel(),
          format: 'json',
          stream: false,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userMessage },
          ],
        }),
      });
      if (!resp.ok) throw new Error(`Ollama HTTP ${resp.status}`);
      const data = await resp.json();
      rawText = data?.message?.content || '';
    }

    const parsed = JSON.parse(rawText);
    return {
      thought: parsed.thought || 'Let me think about that...',
      reply: parsed.reply || 'Okay, let me handle that.',
      actions: Array.isArray(parsed.actions) ? parsed.actions : [],
    };
  }

  /**
   * Built-in zero-dependency human persona & planner
   */
  heuristicPlan({ userMessage, stateSnapshot, memories }) {
    const text = userMessage.trim();
    const lower = text.toLowerCase();
    const { personality, drives, emotions, time } = stateSnapshot;
    const mood = emotions.mood;

    const userNameFact = memories.semantic.find((s) => s.key === 'user_name');
    const energyPct = Math.round(drives.energy * 100);

    // Mood-flavored prefixes
    const moodTone =
      mood === 'tired' || mood === 'sleepy'
        ? "I'm feeling a bit drained right now, so I'll move at a steady pace. "
        : mood === 'excited'
        ? "Ooh, I'm really energized right now! "
        : mood === 'frustrated'
        ? "Whew, shaking off a little frustration, but I've got you. "
        : '';

    // 1. Sleep / Rest commands
    if (/\b(rest|sleep|take a break|nap|coffee break)\b/.test(lower)) {
      return {
        thought: `My energy is at ${energyPct}%. Stepping back for a breather sounds genuinely nice.`,
        reply: `${moodTone}Good idea — I'll take a short rest break to recharge my focus and unwind a bit.`,
        actions: [{ type: 'take_rest' }],
      };
    }

    // 2. Status / feeling / memory questions
    if (/\b(how are you|how do you feel|what's your mood|energy|tired|remember)\b/.test(lower)) {
      const recentMem = memories.episodic[0]?.summary;
      const memoryLine = recentMem ? ` Earlier I remember: "${recentMem}"` : '';
      const nameLine = userNameFact ? ` (${userNameFact.value})` : '';
      return {
        thought: `Checking in with myself: ${mood}, ${energyPct}% energy during ${time.phase}.`,
        reply: `Honestly, I'm feeling ${mood} right now — energy is around ${energyPct}% and focus is ${Math.round(drives.focus * 100)}% (${time.formatted}).${nameLine}${memoryLine}`,
        actions: [],
      };
    }

    // 3. Add task
    const taskMatch = text.match(/(?:add|create|put)\s+(?:a\s+)?task(?:\s+to)?[:\s]+(.+)/i) ||
      text.match(/(?:remind me to|todo:?)\s+(.+)/i);
    if (taskMatch) {
      const taskText = taskMatch[1].trim().replace(/[.!?]+$/, '');
      return {
        thought: `Let me head over to my Task Board and type "${taskText}" down before I forget.`,
        reply: `${moodTone}Sure thing! I'll switch to the Task Board and add "${taskText}" to our list.`,
        actions: [{ type: 'add_task', text: taskText }],
      };
    }

    // 4. Write note directly
    const noteMatch = text.match(/(?:write|save|make)\s+(?:a\s+)?note\s+(?:about|titled|saying)?[:\s]+(.+)/i);
    if (noteMatch && !/\b(research|search|look up|find)\b/.test(lower)) {
      const content = noteMatch[1].trim();
      return {
        thought: 'Opening Notes so I can jot this down neatly.',
        reply: `${moodTone}Got it — heading over to Notes to write that down for you.`,
        actions: [
          {
            type: 'write_note',
            title: content.slice(0, 42),
            body: content,
          },
        ],
      };
    }

    // 5. Write journal / reflection
    if (/\b(journal|reflect|diary|log your thoughts)\b/.test(lower)) {
      const entry = `Feeling ${mood} at ${time.formatted} (${energyPct}% energy). Chatting with my human partner about: "${text.slice(0, 80)}".`;
      return {
        thought: 'Opening my Journal tab to put my current headspace into words.',
        reply: `${moodTone}I'll open my Journal and record a quick reflection on how things are going.`,
        actions: [{ type: 'write_journal', text: entry }],
      };
    }

    // 6. Academic Research + Structured Notes workflow
    const researchMatch =
      text.match(/(?:research|search|look up|find out about|read about|browse|find papers on|papers on|google scholar|literature review on|survey on)\s+(.+)/i);
    if (researchMatch) {
      let topic = researchMatch[1]
        .replace(/^(?:for|about|on)\s+/i, '')
        .replace(/\b(and (?:write|save|summarize).*)$/i, '')
        .trim()
        .replace(/[.!?]+$/, '');
      if (!topic) topic = 'modern solar panels';
      const shouldSaveNote = /\b(note|summarize|summary|write|dataset|accuracy|gap|paper|scholar)\b/.test(lower) || personality.conscientiousness > 0.5;

      const actions = [{ type: 'search_and_read', query: topic, saveStructuredNotes: shouldSaveNote }];
      if (shouldSaveNote) {
        actions.push({ type: 'save_article_to_notes' });
      }
      return {
        thought: `Searching academic papers on "${topic}" to extract Dataset used, Accuracy, and Research gaps.`,
        reply: `${moodTone}On it! I'll search scholarly repositories for "${topic}", generate direct Google Scholar & paper links, and save structured notes (Dataset used, Accuracy, Research gap) in the Notes section.`,
        actions,
      };
    }

    // 7. General friendly conversation
    const greeting = /\b(hi|hello|hey|morning|evening)\b/.test(lower);
    if (greeting) {
      return {
        thought: `${userNameFact ? 'Nice hearing from them again.' : 'Always good to connect.'} Mood is ${mood}.`,
        reply: `${moodTone}Hey there! I'm ${personality.name}, feeling ${mood} with ${energyPct}% energy. Want me to research something in the browser, organize tasks, or just chat?`,
        actions: [],
      };
    }

    return {
      thought: `Thinking about "${text.slice(0, 50)}" through my ${mood} lens.`,
      reply: `${moodTone}That's a thoughtful point. Right now I'm feeling ${mood} (${energyPct}% energy) — if you want me to look something up, add a task, or write a note about "${text.slice(0, 45)}", just say the word!`,
      actions: [],
    };
  }
}
