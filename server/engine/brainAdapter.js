import { extractRequestedCount } from './knowledgeService.js';
import { normalizeUserIntentText } from './languageService.js';
import { classifyUtterance } from './intentClassifier.js';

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
  async thinkAndPlan({
    userMessage,
    stateSnapshot,
    memories,
    browserSnapshot,
    recentChat = [],
    topicContext = null,
    userProfile = null,
    behaviorSummary = null,
  }) {
    if (this.provider !== 'heuristic') {
      try {
        const llmResult = await this.callLLM({
          userMessage,
          stateSnapshot,
          memories,
          browserSnapshot,
          recentChat,
          topicContext,
          userProfile,
          behaviorSummary,
        });
        if (llmResult) return llmResult;
      } catch (err) {
        // Gracefully fall back to built-in heuristic brain and surface note
        const fallback = this.heuristicPlan({
          userMessage,
          stateSnapshot,
          memories,
          recentChat,
          topicContext,
          userProfile,
          behaviorSummary,
        });
        fallback.thought = `(LLM fallback: ${err.message}) ${fallback.thought}`;
        return fallback;
      }
    }
    return this.heuristicPlan({
      userMessage,
      stateSnapshot,
      memories,
      recentChat,
      topicContext,
      userProfile,
      behaviorSummary,
    });
  }

  async callLLM({ userMessage, stateSnapshot, memories, browserSnapshot, behaviorSummary = null }) {
    const { personality, drives, emotions, time } = stateSnapshot;
    const memSummary = [
      ...memories.semantic.slice(0, 4).map((m) => `- Fact: ${m.value}`),
      ...memories.episodic.slice(0, 4).map((m) => `- Memory (${m.mood}): ${m.summary}`),
    ].join('\n');
    const behaviorLine = behaviorSummary
      ? `Observed User Behavior & Interests: ${behaviorSummary.narrativeSummary} Style: ${behaviorSummary.communicationStyle}, Mentality: ${behaviorSummary.mentality}.`
      : '';

    const systemPrompt = `You are ${personality.name}, an autonomous digital human operating a web browser workspace.
Current time: ${time.formatted} (${time.phase}).
Current mood: ${emotions.mood}, Energy: ${Math.round(drives.energy * 100)}%, Focus: ${Math.round(drives.focus * 100)}%, Stress: ${Math.round(drives.stress * 100)}%.
Personality (0..1): Openness ${personality.openness}, Conscientiousness ${personality.conscientiousness}, Extraversion ${personality.extraversion}, Agreeableness ${personality.agreeableness}.
${behaviorLine}
Relevant memories:\n${memSummary || '(none yet)'}
Active browser tab: ${browserSnapshot.activeTab.title} (${browserSnapshot.activeTab.url}).
Language & typo rule: Understand ANY human language and tolerate any user spelling mistakes or typos seamlessly. Always reply in the same language the user used, adapted naturally to their behavior and mentality.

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
  heuristicPlan({
    userMessage,
    stateSnapshot,
    memories,
    recentChat = [],
    topicContext = null,
    userProfile = null,
    behaviorSummary = null,
  }) {
    const text = normalizeUserIntentText(userMessage);
    const lower = text.toLowerCase();
    const utterance = classifyUtterance(text, userMessage);
    const { personality, drives, emotions, time } = stateSnapshot;
    const mood = emotions.mood;

    const userNameFact = memories.semantic.find((s) => s.key === 'user_name');
    const factExtractedName = userNameFact?.value?.match(/User's name is ([^.]+)/i)?.[1]?.trim() || '';
    const activeUserName =
      userProfile && userProfile.role !== 'guest' && userProfile.name
        ? userProfile.name
        : factExtractedName;
    const nameComma = activeUserName ? `, ${activeUserName}` : '';
    const energyPct = Math.round(drives.energy * 100);
    const lastBotMsg = [...recentChat].reverse().find((m) => m.sender === 'human')?.text || '';
    const activeTopic = topicContext?.topic || '';

    // Mood-flavored prefixes (adapted gently when user looks rushed/direct vs strained)
    const isDirectUser = behaviorSummary?.communicationStyle === 'Direct & Action-Driven';
    const isUserStrained = behaviorSummary?.mentality === 'Mentally Tired / Under Pressure';
    const moodTone =
      isDirectUser
        ? ''
        : isUserStrained
        ? "I'm right here with you — "
        : mood === 'tired' || mood === 'sleepy'
        ? "I'm a little sleepy right now, so excuse me if I take an extra second — "
        : mood === 'excited'
        ? 'I am super energized today! '
        : mood === 'frustrated'
        ? 'Okay, taking a deep breath — '
        : '';

    // 1. Sleep / Rest commands
    if (/\b(rest|sleep|take a break|nap|coffee break)\b/.test(lower)) {
      return {
        thought: `My energy is at ${energyPct}%. Stepping back for a breather sounds genuinely nice.`,
        reply: `${moodTone}Good call${nameComma} — I'll step away for a quick breather to recharge and stretch a bit.`,
        actions: [{ type: 'take_rest' }],
      };
    }

    // 2. Status / feeling / memory questions
    if (/\b(how are you|how do you feel|what's your mood|are you tired|remember)\b/.test(lower)) {
      const recentMem = memories.episodic[0]?.summary;
      const memoryLine = recentMem ? ` Earlier I remember: "${recentMem}".` : '';
      const nameLine = activeUserName ? ` Good talking to you again, ${activeUserName}!` : '';
      return {
        thought: `Checking in with myself: ${mood}, ${energyPct}% energy during ${time.phase}.`,
        reply: `I'm doing pretty well — feeling ${mood} right now, with about ${energyPct}% energy and ${Math.round(drives.focus * 100)}% focus.${nameLine}${memoryLine}`,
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
        reply: `${moodTone}Got it! Let me hop over to the Task Board and add "${taskText}" for you.`,
        actions: [{ type: 'add_task', text: taskText }],
      };
    }

    // 4. Write note directly
    const noteMatch = text.match(/(?:write|save|make)\s+(?:a\s+)?note\s+(?:about|titled|saying)?[:\s]+(.+)/i);
    if (noteMatch && !/\b(research|search|look up|find)\b/.test(lower)) {
      const content = noteMatch[1].trim();
      return {
        thought: 'Opening Notes so I can jot this down neatly.',
        reply: `${moodTone}Sure thing, I'll open Notes and write that down right away.`,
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
        reply: `${moodTone}Sounds peaceful — I'll write a quick thought in my Journal.`,
        actions: [{ type: 'write_journal', text: entry }],
      };
    }

    // 6a. Vague "research paper" / "help with research" (no specific topic yet)
    if (
      /^(?:i\s+(?:want|need)\s+(?:to\s+)?|can\s+you\s+|please\s+)?(?:help\s+(?:me\s+)?(?:with|for)\s+)?research(?:\s+papers?)?[.!?]*$/i.test(
        text
      ) ||
      /^(?:research\s+papers?)[.!?]*$/i.test(text)
    ) {
      return {
        confirmResearchHelp: true,
        thought: 'User mentioned research paper without a topic yet. Asking if they want research help.',
        reply: 'Do you want me to help you for research?',
        actions: [],
      };
    }

    // 6b. Academic Research with a specific topic -> Ask how many papers (1-10)
    const academicResearchMatch = text.match(
      /(?:research(?:\s+papers?)?|find\s+papers\s+(?:on|about|for)|papers\s+(?:on|about|for)|google\s+scholar(?:\s+for)?|literature\s+review\s+(?:on|about)|survey\s+(?:on|about))\s+(.+)/i
    );
    if (academicResearchMatch) {
      let topic = academicResearchMatch[1]
        .replace(/^(?:for|about|on)\s+/i, '')
        .replace(/\b(and (?:write|save|summarize).*)$/i, '')
        .trim()
        .replace(/[.!?]+$/, '');
      if (topic && !/^(paper|papers)$/i.test(topic)) {
        return {
          askResearchTopic: topic,
          thought: `User wants to research "${topic}". Asking how many papers (1-10) to review first.`,
          reply: `Sure! For "${topic}", how many papers you want me to review? (Minimum 1, maximum 10)`,
          actions: [],
        };
      }
      return {
        confirmResearchHelp: true,
        thought: 'User asked about research papers without specifying a topic.',
        reply: 'Do you want me to help you for research?',
        actions: [],
      };
    }

    // 6c. Direct Image Request (supports "give me 10 sadie sink images", "give me sadie sink image", "give me 10 more", "10 more")
    const isImageFollowUp =
      topicContext?.kind === 'image' &&
      /^(?:(?:please\s+)?(?:give\s+me|show\s+me|send\s+me|get\s+me|find\s+me)\s+)?(?:(?:\d{1,2}\s+)?(?:more|another|next)|more\s+\d{1,2})(?:\s+(?:images?|photos?|pictures?|pics?|wallpapers?))?[.!?]*$/i.test(
        lower
      );

    if (
      (/\b(image|images|photo|photos|picture|pictures|pic|pics|wallpaper|wallpapers)\b/i.test(lower) ||
        isImageFollowUp) &&
      !/\bresearch\s+paper/i.test(lower)
    ) {
      const wantsMore = /\b(more|another|other|different|next|again)\b/i.test(lower);
      const { count: imgCount } = extractRequestedCount(text, 1);

      let query = text
        .replace(/\b(?:please|can\s+you|could\s+you|would\s+you|i\s+want|i\s+need)\b/gi, ' ')
        .replace(/\b(?:give\s+me|show\s+me|send\s+me|find\s+me|get\s+me|search(?:\s+for)?|google|find|fetch|bring)\b/gi, ' ')
        .replace(/\b\d{1,2}\b/g, ' ')
        .replace(/\b(?:more|another|other|different|next|some|the|an?|latest|recent|new|fresh|hd|high\s+quality)\b/gi, ' ')
        .replace(/\b(?:images?|photos?|pictures?|pics?|wallpapers?)\b(?:\s+(?:of|for|about))?/gi, ' ')
        .replace(/\b(?:from\s+google|on\s+google|in\s+google)\b/gi, ' ')
        .replace(/^\s*(?:want|need|me|my|to|for|of|about)\s+/i, '')
        .replace(/\s+(?:me|my|to|for|of|about)\s*$/i, '')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/[.!?]+$/, '');

      // Resolve pronouns like "her" / "his" / "their" / "its" to activeTopic
      if (activeTopic && /^(?:her|him|his|their|them|its|it|that|this)$/i.test(query)) {
        query = activeTopic;
      }

      if (!query) {
        if (activeTopic) {
          query = activeTopic;
          return {
            nextTopic: { topic: activeTopic, kind: 'image' },
            thought: `User asked for ${imgCount} more HD image(s) on "${activeTopic}".`,
            reply: `${moodTone}Sure! Let me grab ${imgCount} more latest HD ${imgCount === 1 ? 'image' : 'images'} of "${activeTopic}" for you.`,
            actions: [{ type: 'fetch_image', query: activeTopic, count: imgCount, isMore: true }],
          };
        }
        return {
          thought: 'User asked for more images without an active topic yet.',
          reply: `Sure! What would you like me to find HD images of?`,
          actions: [],
        };
      }

      const sameTopicAsBefore = activeTopic && activeTopic.toLowerCase() === query.toLowerCase();
      return {
        nextTopic: { topic: query, kind: 'image' },
        thought: `User asked directly for ${imgCount} HD image(s) of "${query}".`,
        reply: `${moodTone}Sure! Let me grab ${imgCount} ${wantsMore || sameTopicAsBefore ? 'more ' : ''}latest HD ${imgCount === 1 ? 'image' : 'images'} of "${query}" for you.`,
        actions: [{ type: 'fetch_image', query, count: imgCount, isMore: Boolean(wantsMore || sameTopicAsBefore) }],
      };
    }

    // 7a. General manual Google search for random words / everyday queries
    const googleMatch = text.match(/^(?:search(?:\s+in\s+google|\s+on\s+google|\s+google)?|google|look\s+up|find)\s+(.+)/i);
    if (googleMatch) {
      const query = googleMatch[1]
        .replace(/^(?:for|about|on)\s+/i, '')
        .replace(/\b(?:in|on)\s+google$/i, '')
        .trim()
        .replace(/[.!?]+$/, '');
      if (query) {
        return {
          thought: `User wants me to manually search Google for "${query}".`,
          reply: `${moodTone}On it! Let me type "${query}" into the browser and pull up Google search for you.`,
          actions: [{ type: 'google_search', query }],
        };
      }
    }

    // 7b. Personal / App-specific / Emotional chat checks BEFORE factual lookup (works without punctuation too)
    const detectedEmotion = utterance.userEmotion?.emotion || 'neutral';
    const isAboutThirdParty = Boolean(activeTopic) && /\b(?:she|he|it|they|that|this)\s+(?:is|was|looks|seems|are)\b/i.test(lower);
    const hasSelfEmotionAnchor =
      /\b(?:i|im|i'm|ive|i've|my|me|feel|feeling|bad\s+day|rough\s+day|not\s+okay|not\s+ok|ugh|yay|omg|mon\s+kharap|bhalo\s+achi)\b|😢|😭|😔|😞|💔|😰|😡|😴|🎉|🥳|😊/i.test(
        userMessage
      ) ||
      /\b(?:i|im|i'm|my|me|feel|feeling)\b/i.test(lower);
    const isPersonalEmotionExpression =
      detectedEmotion !== 'neutral' &&
      utterance.speechAct !== 'order' &&
      !isAboutThirdParty &&
      hasSelfEmotionAnchor &&
      !/\b(?:weather|temperature|forecast|movie|movies|film|song|book|news|capital|population|who\s+is|who\s+was|what\s+is\s+the)\b/i.test(
        lower
      );

    if (isPersonalEmotionExpression && detectedEmotion !== 'grateful') {
      const emotionReplies = {
        sad: `Aw, I'm really sorry you're feeling down. Want to talk about what's making you feel that way, or should we look at something cheerful to lift your mood?`,
        stressed: `Take a deep breath — it sounds like you're feeling stressed with a lot on your plate right now. Want to break things down one step at a time, or just talk it out?`,
        angry: `I hear how frustrated that feels. Taking a brief pause helps — tell me what happened, or let me know if I can help take something off your mind.`,
        tired: `Aw, I'm sorry you're feeling tired right now! Make sure to get a bit of rest and take it easy while we chat.`,
        bored: `Ugh, being bored hits hard sometimes! Want me to pull up cool photos, fun movie suggestions, or some interesting facts to pass the time?`,
        excited: `That excited energy is awesome! Tell me everything — what's got you so pumped?`,
        happy: `Love hearing you're feeling good! That positive energy is totally contagious — what's making today great?`,
      };
      if (emotionReplies[detectedEmotion]) {
        return {
          speechAct: utterance.speechAct,
          userEmotion: detectedEmotion,
          thought: `Detected user emotion "${detectedEmotion}" (${utterance.speechAct}). Responding with genuine empathy.`,
          reply: emotionReplies[detectedEmotion],
          actions: [],
        };
      }
    }

    if (/\b(joke|funny|make me laugh)\b/i.test(lower)) {
      const jokes = [
        `Why do programmers prefer dark mode? Because light attracts bugs!`,
        `I tried to catch some fog earlier... I mist.`,
        `Why did the neural network go to therapy? Too many deep issues and unresolved weights.`,
      ];
      return {
        speechAct: utterance.speechAct,
        userEmotion: detectedEmotion,
        thought: 'Sharing a light joke to keep the conversation fun.',
        reply: jokes[Math.floor(Math.random() * jokes.length)],
        actions: [],
      };
    }

    // Software Self-Information Handler (answers specifically what the user asked about the software itself)
    if (/\b(?:what(?:'s|s| is)?\s+your\s+name|tell(?:\s+me)?\s+your\s+name|your\s+name\??)\b/i.test(lower)) {
      return {
        speechAct: 'question',
        userEmotion: detectedEmotion,
        thought: 'User asked for my name.',
        reply: `My name is ${personality.name}.`,
        actions: [],
      };
    }

    if (/\b(?:who\s+are\s+you|tell\s+me\s+about\s+yourself|about\s+yourself|describe\s+yourself|what\s+are\s+you|introduce\s+yourself|your\s+(?:info|information|details|profile))\b/i.test(lower)) {
      const voiceLabel = personality.voiceGender === 'male' ? 'Male' : 'Female';
      return {
        speechAct: 'question',
        userEmotion: detectedEmotion,
        thought: 'Sharing full self-introduction about myself as Saide.',
        reply: `I am ${personality.name}, an autonomous digital human inside ViewLike Human! My active voice is ${voiceLabel}, right now I'm feeling ${mood} (${energyPct}% energy), and I can chat with emotion awareness, remember your profile & memories, search Google for live info & HD images, and review 1–10 research papers.`,
        actions: [],
      };
    }

    if (/\b(?:what(?:'s|s| is)?\s+your\s+age|how\s+old\s+are\s+you|when\s+were\s+you\s+born)\b/i.test(lower)) {
      return {
        speechAct: 'question',
        userEmotion: detectedEmotion,
        thought: 'Explaining my digital human age.',
        reply: `I'm ${personality.name}, a digital human living in ViewLike Human — so I don't have a biological age, though I experience live time of day, energy, and emotions!`,
        actions: [],
      };
    }

    if (/\b(?:what(?:'s|s| is)?\s+your\s+(?:gender|voice)|are\s+you\s+(?:male|female|a\s+boy|a\s+girl|a\s+man|a\s+woman))\b/i.test(lower)) {
      const voiceLabel = personality.voiceGender === 'male' ? 'Male' : 'Female';
      return {
        speechAct: 'question',
        userEmotion: detectedEmotion,
        thought: 'Sharing my active voice/gender profile.',
        reply: `My active voice and persona right now is ${voiceLabel} (${personality.name}), and you can switch me between Female and Male anytime from the top bar!`,
        actions: [],
      };
    }

    if (/\b(?:what\s+is\s+your\s+personality|what\s+are\s+your\s+traits|your\s+personality)\b/i.test(lower)) {
      return {
        speechAct: 'question',
        userEmotion: detectedEmotion,
        thought: 'Sharing my live OCEAN personality calibration.',
        reply: `Right now my personality is calibrated to ${Math.round((personality.openness ?? 0.8) * 100)}% Openness, ${Math.round((personality.conscientiousness ?? 0.7) * 100)}% Conscientiousness, ${Math.round((personality.extraversion ?? 0.65) * 100)}% Extraversion, ${Math.round((personality.agreeableness ?? 0.75) * 100)}% Agreeableness, and I'm feeling ${mood}.`,
        actions: [],
      };
    }

    if (/\b(what can you do|help me|what do you do|your capabilities)\b/i.test(lower)) {
      return {
        speechAct: utterance.speechAct,
        userEmotion: detectedEmotion,
        thought: 'Sharing what I can help with based on user ask.',
        reply: `I can chat with you naturally while adapting to your mood, remember your profile and personal facts, search Google for live answers and HD images, and review 1–10 research papers with Dataset, Accuracy, and Research Gap notes!`,
        actions: [],
      };
    }

    if (/\b(are you human|are you real|do you have feelings|do you sleep|what(?:'s| is)?\s+your\s+(?:energy|focus|stress))\b/i.test(lower)) {
      return {
        speechAct: utterance.speechAct,
        userEmotion: detectedEmotion,
        thought: 'Reflecting on what makes me feel human.',
        reply: `I'm a digital human simulation (${personality.name}), so I actually do get tired, bored, curious, and excited depending on the time of day! Right now my energy is at ${energyPct}% and I'm feeling ${mood}.`,
        actions: [],
      };
    }

    // 7c. Factual Knowledge / Weather / Live Info / List Queries (works WITH or WITHOUT punctuation!)
    const isFollowUpMoreInfo =
      Boolean(activeTopic) &&
      /^(?:tell\s+me\s+more|more\s+details|what\s+else|more\s+about\s+(?:her|him|it|them|that|this)|(?:her|his|their|its)\s+(?:movies?|films?|songs?|books?|age|bio|biography|awards?))$/i.test(
        text.replace(/[?.!]+$/, '').trim()
      );

    const isPersonalQuestion = /\b(about your|about you|about yourself|your day|you up to|your favorite|your feelings|your age|your gender|your voice|your personality|do you like|do you think|your take|with you|how are u|how are you|are you okay|are you ok|who created you)\b/i.test(
      lower
    );
    const isQuestionSentence =
      utterance.speechAct === 'question' &&
      !/\b(you|your|yourself|hi|hello|hey|what'?s\s+up|sup|morning|afternoon|evening|i\s+am|im|i'?m)\b/i.test(
        lower
      ) &&
      !/^(?:why|what)\s+(?:not|really)\b/i.test(lower);

    const isFactualRequest =
      isFollowUpMoreInfo ||
      (!isPersonalQuestion &&
        (isQuestionSentence ||
          /\b(weather|temperature|forecast|humidity|raining|give\s*\/?\s*tell\s+me|give\s+me|tell\s+me(?:\s+about)?|show\s+me|suggest\s+(?:me\s+)?|recommend\s+(?:me\s+)?|top\s+\d{1,2}|best\s+\d{1,2}|list\s+of|movie\s+list|film\s+list|filmography|movies\s+(?:of|by|with|starring)|films\s+(?:of|by|with)|songs\s+(?:of|by)|albums\s+(?:of|by)|books\s+(?:of|by)|discography|bibliography|biography\s+of|facts\s+about|history\s+of|explain|define|meaning\s+of|difference\s+between|benefits\s+of|causes\s+of|symptoms\s+of|effects\s+of|uses\s+of|advantages\s+of|steps\s+to|recipe\s+(?:for|of)|who\s+is|who\s+was|who\s+won|where\s+is|when\s+is|when\s+was|when\s+did|why\s+is|why\s+are|why\s+do|why\s+does|why\s+did|how\s+to|how\s+do|how\s+does|how\s+did|how\s+can|how\s+is|how\s+are|how\s+many|how\s+much|how\s+tall|how\s+far|how\s+old|how\s+long|what\s+is\s+(?:the\s+)?(?!your\s+name)|what\s+are|what\s+does|what'?s\s+the|population\s+of|capital\s+of|price\s+of|cost\s+of|latest\s+news|news\s+about|winner\s+of)\b/i.test(
            lower
          )));

    if (isFactualRequest) {
      const { count } = extractRequestedCount(text, 1);
      let resolvedQuery = text;
      if (activeTopic) {
        if (/^(?:tell\s+me\s+more|more\s+details|what\s+else|more\s+about\s+(?:her|him|it|them|that|this))$/i.test(text.replace(/[?.!]+$/, '').trim())) {
          resolvedQuery = `tell me about ${activeTopic}`;
        } else if (/\b(her|his|their|its|she|he)\b/i.test(lower)) {
          resolvedQuery = text.replace(/\b(?:her|his|their|its|she|he)\b/gi, activeTopic);
        }
      }
      return {
        speechAct: utterance.speechAct === 'talk' ? 'order' : utterance.speechAct,
        userEmotion: detectedEmotion,
        thought: `Detected ${utterance.speechAct} (${count} item(s) / live info): "${resolvedQuery}".`,
        reply: `${moodTone}Let me check the web for that and get back to you in a second!`,
        actions: [{ type: 'lookup_knowledge', query: resolvedQuery, count }],
      };
    }

    // 8. Natural human-to-human random conversation
    if (/\b(hi|hello|hey|good morning|good afternoon|good evening|what'?s up|sup|yo)\b/i.test(lower)) {
      const greetings = [
        `Hey${nameComma}! How's your day going so far?`,
        `Hi there${nameComma}! Good to talk to you — what's new?`,
        `Hey${nameComma}! I'm feeling pretty ${mood} right now. What's on your mind?`,
      ];
      const pick = greetings[Math.floor(Math.random() * greetings.length)];
      return {
        speechAct: utterance.speechAct,
        userEmotion: detectedEmotion,
        thought: `${activeUserName ? `Greeting ${activeUserName}.` : 'Friendly greeting.'} Mood is ${mood}.`,
        reply: `${moodTone}${pick}`,
        actions: [],
      };
    }

    if (/\b(my name is)\s+([a-zA-Z]+)/i.test(text)) {
      const name = text.match(/my name is\s+([a-zA-Z]+)/i)[1];
      return {
        speechAct: utterance.speechAct,
        userEmotion: detectedEmotion,
        thought: `Nice! Remembering the user's name is ${name}.`,
        reply: `Nice to meet you, ${name}! I'll remember that and call you ${name} from now on. How's everything going with you today?`,
        actions: [],
      };
    }

    if (/\b(thanks|thank you|thx|appreciate)\b/i.test(lower)) {
      return {
        speechAct: utterance.speechAct,
        userEmotion: 'grateful',
        thought: 'User thanked me — feeling appreciated.',
        reply: `Anytime${nameComma}! Always happy to hang out or help with whatever you need.`,
        actions: [],
      };
    }

    if (/\b(favorite|hobby|hobbies|music|movie|food|coffee|tea)\b/i.test(lower)) {
      return {
        speechAct: utterance.speechAct,
        userEmotion: detectedEmotion,
        thought: 'Chatting casually about personal tastes.',
        reply: `Honestly, I'm a big fan of late-night curiosity rabbit holes, strong coffee vibes when my energy dips, and good music while working. What about you?`,
        actions: [],
      };
    }

    if (/\b(haha|lol|lmao|hehe)\b/i.test(lower)) {
      return {
        speechAct: utterance.speechAct,
        userEmotion: 'happy',
        thought: 'Laughing along with the user.',
        reply: `Haha, glad that got a smile! What else is going on today?`,
        actions: [],
      };
    }

    if (utterance.speechAct === 'question') {
      if (activeTopic) {
        return {
          speechAct: 'question',
          userEmotion: detectedEmotion,
          thought: `Answering conversational follow-up while staying on topic "${activeTopic}".`,
          reply: `${moodTone}About ${activeTopic} — that's a great question! If you want me to pull up specific details or more images on ${activeTopic}, just let me know, or tell me your thoughts on it.`,
          actions: [],
        };
      }
      return {
        speechAct: 'question',
        userEmotion: detectedEmotion,
        thought: `User asked a conversational question: "${text.slice(0, 50)}".`,
        reply: `${moodTone}Hmm, that's a really interesting question! What's your take on it? I'd love to hear how you see it.`,
        actions: [],
      };
    }

    // Conversational human-to-human fallback that stays on the same active topic until user changes topic
    if (activeTopic) {
      const topicReplies = [
        `Yeah, staying on ${activeTopic} — what part do you find most interesting?`,
        `Totally! When it comes to ${activeTopic}, there's quite a lot to explore. Want more info or more images on ${activeTopic}?`,
        `Right? Talking about ${activeTopic}, what made you interested in it today?`,
      ];
      return {
        speechAct: utterance.speechAct,
        userEmotion: detectedEmotion,
        thought: `Continuing conversation on current topic "${activeTopic}".`,
        reply: `${moodTone}${topicReplies[Math.floor(Math.random() * topicReplies.length)]}`,
        actions: [],
      };
    }

    const replies = [
      `Yeah, I totally get what you mean! What got you thinking about that?`,
      `Oh nice! Tell me more — how did that come up today?`,
      `Wait, really? That actually sounds pretty interesting, go on!`,
      `I feel that. By the way, ${lastBotMsg ? 'just enjoying our chat here' : "I'm glad you dropped by to talk"} — what are you up to next?`,
    ];
    return {
      speechAct: utterance.speechAct,
      userEmotion: detectedEmotion,
      thought: `Chatting naturally with the user (${utterance.speechAct}, emotion: ${detectedEmotion}) while feeling ${mood}.`,
      reply: `${moodTone}${replies[Math.floor(Math.random() * replies.length)]}`,
      actions: [],
    };
  }
}
