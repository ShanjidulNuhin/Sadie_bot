# ViewLike Human

An autonomous digital human platform with realistic human motor kinematics, dynamic biological/emotional drives, long-term memory, proactive behavior, voice/avatar presence, and a live Web Control Center.

## Features

- **Human Motor Kinematics (`server/engine/motorEngine.js`)**: Cubic Bézier mouse arcs with Fitts's law timing, occasional target overshoot + micro-corrections, physiological hand jitter, variable bigram typing rhythm, and realistic QWERTY-adjacent typos with Backspace self-correction.
- **Cognitive, Biological & Emotional Engine (`server/engine/humanState.js`)**: Circadian energy cycles, focus/boredom/stress drives, PAD emotional model + discrete moods (`curious`, `focused`, `cheerful`, `excited`, `tired`, `sleepy`, `frustrated`, `bored`, `calm`), and Big Five (OCEAN) personality sliders.
- **Long-Term Memory (`server/engine/memoryStore.js`)**: Persists episodic experiences and semantic user facts to `data/memory.json` with relevance + recency + emotional salience recall.
- **Pluggable AI Brain (`server/engine/brainAdapter.js`)**: Works immediately offline with a built-in human persona & task planner, and supports **Google Gemini**, **OpenAI**, or local **Ollama** via the Brain settings tab.
- **Interactive Virtual Browser & Live Control Center (`client/`)**: Real-time 960×560 browser viewport with visible cursor trail, animated gaze-tracking SVG avatar, Web Speech API voice input/output, inner monologue thought stream, and memory inspector.

## Getting Started

```bash
npm install
npm run build
npm start
```

Then open [http://localhost:3001](http://localhost:3001) in your browser.

For frontend hot-reload during development:

```bash
# Terminal 1
npm run dev

# Terminal 2
npm run dev:client
```

## Run Tests

```bash
npm test
```
