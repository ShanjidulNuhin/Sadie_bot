import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Brain,
  Clock,
  Cpu,
  Mic,
  MicOff,
  Moon,
  Send,
  Settings,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import Avatar from './components/Avatar.jsx';
import BrowserViewport from './components/BrowserViewport.jsx';

const QUICK_TASKS = [
  'Research solar panels and save a summary in Notes',
  'Add a task: Review weekly goals',
  'How are you feeling right now?',
  'Write a reflection in your journal',
  'Take a rest break',
];

const MALE_VOICE_RE = /\b(david|mark|guy|daniel|alex|fred|george|james|ryan|thomas|oliver|male)\b/i;
const FEMALE_VOICE_RE = /\b(zira|aria|jenny|samantha|victoria|karen|susan|hazel|libby|sonia|natasha|female)\b/i;

function pickVoiceByGender(voices, gender) {
  if (!voices || voices.length === 0) return null;
  const englishVoices = voices.filter((v) => /^en/i.test(v.lang));
  const pool = englishVoices.length > 0 ? englishVoices : voices;
  const matcher = gender === 'male' ? MALE_VOICE_RE : FEMALE_VOICE_RE;
  const match = pool.find((v) => matcher.test(v.name));
  if (match) return match;
  // Fallback: avoid opposite-gender named voice if possible
  const opposite = gender === 'male' ? FEMALE_VOICE_RE : MALE_VOICE_RE;
  return pool.find((v) => !opposite.test(v.name)) || pool[0];
}

function Meter({ label, value, color }) {
  const pct = Math.round((value ?? 0) * 100);
  return (
    <div className="meter-row">
      <div className="meter-label">
        <span>{label}</span>
        <span>{pct}%</span>
      </div>
      <div className="meter-track">
        <div className="meter-fill" style={{ width: `${pct}%`, background: color }} />
      </div>
    </div>
  );
}

export default function App() {
  const [snapshot, setSnapshot] = useState(null);
  const [rightTab, setRightTab] = useState('chat'); // chat | memory | settings
  const [inputText, setInputText] = useState('');
  const [sending, setSending] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [voices, setVoices] = useState([]);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);

  const [brainForm, setBrainForm] = useState({
    provider: 'heuristic',
    model: '',
    apiKey: '',
    ollamaUrl: 'http://localhost:11434',
  });

  const chatEndRef = useRef(null);
  const lastSpokenIdRef = useRef(null);
  const recognitionRef = useRef(null);

  // Fetch initial state + connect WebSocket stream
  useEffect(() => {
    fetch('/api/state')
      .then((r) => r.json())
      .then((data) => {
        setSnapshot(data);
        if (data?.brain) {
          setBrainForm((prev) => ({
            ...prev,
            provider: data.brain.provider,
            model: data.brain.model || '',
            ollamaUrl: data.brain.ollamaUrl || 'http://localhost:11434',
          }));
        }
      })
      .catch(() => {});

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        if (msg.type === 'snapshot') {
          setSnapshot(msg.payload);
        } else if (msg.type === 'browser') {
          setSnapshot((prev) => (prev ? { ...prev, browser: msg.payload } : prev));
        } else if (msg.type === 'thought') {
          setSnapshot((prev) =>
            prev ? { ...prev, thoughts: [msg.payload, ...(prev.thoughts || [])].slice(0, 25) } : prev
          );
        } else if (msg.type === 'chat') {
          setSnapshot((prev) => {
            if (!prev) return prev;
            const exists = prev.chat.some((c) => c.id === msg.payload.id);
            if (exists) return prev;
            return { ...prev, chat: [...prev.chat, msg.payload].slice(-40) };
          });
        }
      } catch {
        // ignore malformed packets
      }
    };
    return () => ws.close();
  }, []);

  // Load available browser TTS voices
  useEffect(() => {
    if (!('speechSynthesis' in window)) return;
    const loadVoices = () => setVoices(window.speechSynthesis.getVoices());
    loadVoices();
    window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
    return () => window.speechSynthesis.removeEventListener('voiceschanged', loadVoices);
  }, []);

  const speakText = (text, genderOverride) => {
    if (!('speechSynthesis' in window) || !text) return;
    const gender = genderOverride || snapshot?.human?.personality?.voiceGender || 'female';
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    const selectedVoice = pickVoiceByGender(voices, gender);
    if (selectedVoice) utter.voice = selectedVoice;
    utter.pitch = gender === 'male' ? 0.85 : 1.12;
    utter.rate = snapshot?.human?.drives?.energy < 0.35 ? 0.9 : 1.03;
    utter.onstart = () => setSpeaking(true);
    utter.onend = () => setSpeaking(false);
    utter.onerror = () => setSpeaking(false);
    window.speechSynthesis.speak(utter);
  };

  // Scroll chat to bottom & speak new human messages if voice enabled
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    const chat = snapshot?.chat || [];
    const last = chat[chat.length - 1];
    if (
      voiceEnabled &&
      last &&
      last.sender === 'human' &&
      last.id !== lastSpokenIdRef.current
    ) {
      lastSpokenIdRef.current = last.id;
      speakText(last.text);
    }
  }, [snapshot?.chat, voiceEnabled, voices]);

  const sendMessage = async (textOverride) => {
    const msg = (textOverride ?? inputText).trim();
    if (!msg || sending) return;
    setSending(true);
    if (!textOverride) setInputText('');
    try {
      await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: msg }),
      });
    } finally {
      setSending(false);
    }
  };

  const toggleMic = () => {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) return;
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    const rec = new SpeechRec();
    rec.lang = 'en-US';
    rec.interimResults = false;
    rec.onresult = (e) => {
      const transcript = e.results?.[0]?.[0]?.transcript;
      if (transcript) sendMessage(transcript);
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  };

  const changeVoiceGender = async (gender) => {
    await fetch('/api/voice', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ voiceGender: gender }),
    });
    setVoiceEnabled(true);
    const name = snapshot?.human?.personality?.name || 'Saide';
    speakText(`Hi, I'm ${name}. Switched to ${gender} voice.`, gender);
  };

  const triggerSim = async (payload) => {
    await fetch('/api/simulate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  };

  const updateTrait = async (key, val) => {
    await fetch('/api/personality', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ [key]: Number(val) }),
    });
  };

  const saveBrainSettings = async (e) => {
    e.preventDefault();
    await fetch('/api/brain', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(brainForm),
    });
  };

  const handleBrowserDirectClick = async (elementId) => {
    await fetch('/api/browser/click', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ elementId }),
    });
  };

  const human = snapshot?.human;
  const personality = human?.personality || {};
  const drives = human?.drives || {};
  const emotions = human?.emotions || {};
  const modifiers = human?.modifiers || {};

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-dot" />
          <h1>ViewLike Human</h1>
          <span>Autonomous Digital Human Control Center</span>
        </div>

        <div className="topbar-controls">
          <button
            className={`pill-btn ${human?.proactiveEnabled ? 'active' : ''}`}
            onClick={() => triggerSim({ proactiveEnabled: !human?.proactiveEnabled })}
            title="Allow autonomous curiosity & check-ins when idle"
          >
            <Sparkles size={14} />
            Proactive: {human?.proactiveEnabled ? 'ON' : 'OFF'}
          </button>

          <button
            className={`pill-btn ${voiceEnabled ? 'active' : ''}`}
            onClick={() => setVoiceEnabled((v) => !v)}
          >
            {voiceEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
            Voice {voiceEnabled ? 'ON' : 'OFF'}
          </button>

          <div
            style={{
              display: 'inline-flex',
              border: '1px solid var(--border)',
              borderRadius: 8,
              overflow: 'hidden',
            }}
            title="Switch Saide's voice between Female and Male"
          >
            <button
              className={`pill-btn ${personality.voiceGender !== 'male' ? 'active' : ''}`}
              style={{ border: 'none', borderRadius: 0 }}
              onClick={() => changeVoiceGender('female')}
            >
              Female
            </button>
            <button
              className={`pill-btn ${personality.voiceGender === 'male' ? 'active' : ''}`}
              style={{ border: 'none', borderRadius: 0 }}
              onClick={() => changeVoiceGender('male')}
            >
              Male
            </button>
          </div>

          <button className="pill-btn danger" onClick={() => triggerSim({ action: 'stop' })}>
            <Square size={13} /> Stop Action
          </button>
        </div>
      </header>

      <div className="main-grid">
        {/* LEFT COLUMN: Avatar, Biological Drives, Personality */}
        <div className="col scroll-y">
          <div className="card">
            <div className="avatar-box">
              <Avatar
                mood={emotions.mood}
                activity={human?.activity}
                cursor={snapshot?.browser?.cursor}
                speaking={speaking}
                voiceGender={personality.voiceGender}
              />
              <div className="avatar-meta">
                <h2>{personality.name || 'Saide'}</h2>
                <span className="mood-badge">{emotions.mood || 'calm'}</span>
                <div className="activity-line">
                  State: <strong>{human?.activity?.replace('_', ' ') || 'idle'}</strong>
                </div>
              </div>
            </div>
            {human?.currentTask && (
              <div
                style={{
                  marginTop: 10,
                  padding: '6px 9px',
                  borderRadius: 8,
                  background: 'rgba(99, 102, 241, 0.14)',
                  fontSize: 12,
                  color: '#c7d2fe',
                }}
              >
                Goal: {human.currentTask}
              </div>
            )}
          </div>

          <div className="card">
            <div className="card-header">
              <span>Biological & Emotional Drives</span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <Clock size={12} /> {human?.time?.formatted || '--:--'}
              </span>
            </div>

            <Meter label="Energy" value={drives.energy} color="#10b981" />
            <Meter label="Focus" value={drives.focus} color="#6366f1" />
            <Meter label="Boredom" value={drives.boredom} color="#f59e0b" />
            <Meter label="Stress" value={drives.stress} color="#ef4444" />

            <div className="sim-actions">
              <button className="pill-btn" onClick={() => triggerSim({ action: 'energize' })}>
                <Zap size={12} /> Coffee
              </button>
              <button className="pill-btn" onClick={() => triggerSim({ action: 'drain' })}>
                <Moon size={12} /> Tire
              </button>
              <button className="pill-btn" onClick={() => triggerSim({ action: 'rest' })}>
                <Activity size={12} /> Rest
              </button>
            </div>

            <div className="mini-stats">
              <div>
                <strong>{modifiers.effectiveWpm || 58}</strong>
                WPM
              </div>
              <div>
                <strong>{((modifiers.typoRate || 0.02) * 100).toFixed(1)}%</strong>
                Typo Rate
              </div>
              <div>
                <strong>{modifiers.readingWpm || 220}</strong>
                Read WPM
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <span>Personality (OCEAN)</span>
              <span>{human?.time?.phase?.replace('_', ' ')}</span>
            </div>
            {[
              ['openness', 'Openness (Curiosity)'],
              ['conscientiousness', 'Conscientiousness'],
              ['extraversion', 'Extraversion'],
              ['agreeableness', 'Agreeableness'],
              ['neuroticism', 'Neuroticism (Sensitivity)'],
            ].map(([key, label]) => (
              <div className="slider-row" key={key}>
                <label>
                  <span>{label}</span>
                  <span>{Math.round((personality[key] ?? 0.5) * 100)}%</span>
                </label>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={personality[key] ?? 0.5}
                  onChange={(e) => updateTrait(key, e.target.value)}
                />
              </div>
            ))}

            <div className="slider-row" style={{ marginTop: 4 }}>
              <label>
                <span>Circadian Time Offset</span>
                <span>{human?.simulatedHourOffset || 0}h</span>
              </label>
              <input
                type="range"
                min="-12"
                max="12"
                step="1"
                value={human?.simulatedHourOffset || 0}
                onChange={(e) => triggerSim({ hourOffset: Number(e.target.value) })}
              />
            </div>
          </div>
        </div>

        {/* CENTER COLUMN: Live Browser Viewport & Inner Monologue */}
        <div className="col">
          <div className="card" style={{ padding: 10 }}>
            <div className="card-header" style={{ marginBottom: 6 }}>
              <span>Live Autonomous Browser Viewport</span>
              <span style={{ color: '#22d3ee' }}>Human Bezier Cursor + Realistic Typing</span>
            </div>
            <BrowserViewport
              browser={snapshot?.browser}
              activity={human?.activity}
              onDirectClick={handleBrowserDirectClick}
            />
          </div>

          <div className="card" style={{ flex: 1 }}>
            <div className="card-header">
              <span>Inner Monologue & Thought Stream</span>
              <Brain size={14} />
            </div>
            <div className="scroll-y">
              {(snapshot?.thoughts || []).map((th) => (
                <div className="thought-item" key={th.id}>
                  <div className="thought-meta">
                    <span style={{ textTransform: 'uppercase', color: '#818cf8' }}>{th.category}</span>
                    <span>
                      {th.mood} · {new Date(th.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                    </span>
                  </div>
                  <div>{th.text}</div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN: Chat, Memory Inspector, Brain Settings */}
        <div className="col">
          <div className="card" style={{ flex: 1 }}>
            <div className="tab-strip">
              <button
                className={`tab-chip ${rightTab === 'chat' ? 'active' : ''}`}
                onClick={() => setRightTab('chat')}
              >
                Chat & Tasks
              </button>
              <button
                className={`tab-chip ${rightTab === 'memory' ? 'active' : ''}`}
                onClick={() => setRightTab('memory')}
              >
                Memory ({(snapshot?.memories?.episodic?.length || 0) + (snapshot?.memories?.semantic?.length || 0)})
              </button>
              <button
                className={`tab-chip ${rightTab === 'settings' ? 'active' : ''}`}
                onClick={() => setRightTab('settings')}
              >
                <Settings size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                Brain
              </button>
            </div>

            {rightTab === 'chat' && (
              <>
                <div className="chat-list">
                  {(snapshot?.chat || []).map((m) => (
                    <div key={m.id} className={`chat-bubble ${m.sender}`}>
                      <div>{m.text}</div>
                    </div>
                  ))}
                  <div ref={chatEndRef} />
                </div>

                <div className="quick-prompts">
                  {QUICK_TASKS.map((q) => (
                    <button key={q} className="quick-chip" onClick={() => sendMessage(q)}>
                      {q}
                    </button>
                  ))}
                </div>

                <form
                  className="chat-input-row"
                  onSubmit={(e) => {
                    e.preventDefault();
                    sendMessage();
                  }}
                >
                  <input
                    value={inputText}
                    onChange={(e) => setInputText(e.target.value)}
                    placeholder="Talk or give a browser task..."
                  />
                  <button
                    type="button"
                    className={`pill-btn ${listening ? 'active' : ''}`}
                    onClick={toggleMic}
                    title="Voice input (Web Speech API)"
                  >
                    {listening ? <Mic size={15} /> : <MicOff size={15} />}
                  </button>
                  <button type="submit" className="pill-btn active" disabled={sending}>
                    <Send size={15} />
                  </button>
                </form>
              </>
            )}

            {rightTab === 'memory' && (
              <div className="scroll-y" style={{ flex: 1 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <strong style={{ fontSize: 12, color: '#a5f3fc' }}>Learned Facts (Semantic)</strong>
                  <button className="pill-btn danger" onClick={() => triggerSim({ action: 'clear_memories' })}>
                    Reset Memory
                  </button>
                </div>
                {(snapshot?.memories?.semantic || []).map((s) => (
                  <div className="mem-item" key={s.id}>
                    <div style={{ fontSize: 10, color: '#22d3ee', textTransform: 'uppercase' }}>{s.key}</div>
                    <div>{s.value}</div>
                  </div>
                ))}

                <strong style={{ fontSize: 12, color: '#c7d2fe', display: 'block', margin: '10px 0 8px' }}>
                  Recent Experiences (Episodic)
                </strong>
                {(snapshot?.memories?.episodic || []).map((ep) => (
                  <div className="mem-item" key={ep.id}>
                    <div style={{ fontSize: 10, color: '#94a3b8' }}>
                      {ep.type} · mood: {ep.mood}
                    </div>
                    <div>{ep.summary}</div>
                  </div>
                ))}
              </div>
            )}

            {rightTab === 'settings' && (
              <form className="settings-group scroll-y" onSubmit={saveBrainSettings}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#a5f3fc' }}>
                  <Cpu size={14} />
                  <span>Active: {snapshot?.brain?.provider} ({snapshot?.brain?.model})</span>
                </div>

                <label>
                  AI Provider
                  <select
                    value={brainForm.provider}
                    onChange={(e) => setBrainForm({ ...brainForm, provider: e.target.value })}
                  >
                    <option value="heuristic">Built-in Offline Human Brain (Default)</option>
                    <option value="gemini">Google Gemini API</option>
                    <option value="openai">OpenAI API</option>
                    <option value="ollama">Local Ollama</option>
                  </select>
                </label>

                <label>
                  Model Name (optional override)
                  <input
                    value={brainForm.model}
                    onChange={(e) => setBrainForm({ ...brainForm, model: e.target.value })}
                    placeholder="e.g. gemini-2.5-flash, gpt-4o-mini, llama3.2"
                  />
                </label>

                {(brainForm.provider === 'gemini' || brainForm.provider === 'openai') && (
                  <label>
                    API Key (stored in server RAM only)
                    <input
                      type="password"
                      value={brainForm.apiKey}
                      onChange={(e) => setBrainForm({ ...brainForm, apiKey: e.target.value })}
                      placeholder="Paste API key..."
                    />
                  </label>
                )}

                {brainForm.provider === 'ollama' && (
                  <label>
                    Ollama URL
                    <input
                      value={brainForm.ollamaUrl}
                      onChange={(e) => setBrainForm({ ...brainForm, ollamaUrl: e.target.value })}
                    />
                  </label>
                )}

                <button type="submit" className="pill-btn active" style={{ justifyContent: 'center', padding: 9 }}>
                  Apply AI Brain Config
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
