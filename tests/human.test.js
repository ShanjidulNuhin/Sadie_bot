import test from 'node:test';
import assert from 'node:assert/strict';
import { HumanStateEngine } from '../server/engine/humanState.js';
import { MemoryStore } from '../server/engine/memoryStore.js';
import { generateHumanMousePath, generateHumanTypingPlan } from '../server/engine/motorEngine.js';
import { VirtualBrowser } from '../server/engine/virtualBrowser.js';
import { HumanAgent } from '../server/engine/humanAgent.js';

test('HumanStateEngine adjusts typing speed & typo rate under fatigue', () => {
  const fresh = new HumanStateEngine({ energy: 0.95 });
  const tired = new HumanStateEngine({ energy: 0.22 });

  const freshMods = fresh.getBehaviorModifiers();
  const tiredMods = tired.getBehaviorModifiers();

  assert.ok(freshMods.effectiveWpm > tiredMods.effectiveWpm, 'Fresh human should type faster than tired human');
  assert.ok(tiredMods.typoRate > freshMods.typoRate, 'Tired human should have higher typo rate');
  assert.equal(tiredMods.mood, 'tired');
  assert.equal(fresh.personality.name, 'Saide');

  fresh.updatePersonality({ voiceGender: 'male' });
  assert.equal(fresh.personality.voiceGender, 'male');
  fresh.updatePersonality({ voiceGender: 'female' });
  assert.equal(fresh.personality.voiceGender, 'female');
});

test('MemoryStore extracts user facts and ranks relevant memories', () => {
  const mem = new MemoryStore(null);
  mem.extractFactsFromText('Hi, my name is Alex and I really like solar technology.');
  mem.addEpisode({
    type: 'research',
    summary: 'Looked up solar panel efficiency benchmarks.',
    mood: 'curious',
    salience: 0.9,
    tags: ['solar', 'energy'],
  });

  const recalled = mem.recall('solar panels', 5);
  assert.ok(recalled.semantic.some((s) => s.value.includes('Alex')));
  assert.ok(recalled.episodic[0].summary.includes('solar panel'));
});

test('motorEngine generates Bezier mouse path ending at target and self-corrected typing', () => {
  const path = generateHumanMousePath(100, 100, 520, 340, { overshootProb: 1.0 });
  assert.ok(path.length >= 12);
  const last = path[path.length - 1];
  assert.equal(last.x, 520);
  assert.equal(last.y, 340);

  // Reconstruct typed output with 50% typo rate to ensure backspaces still yield exact string
  const targetText = 'Hello human world!';
  const plan = generateHumanTypingPlan(targetText, { effectiveWpm: 60, typoRate: 0.5 });
  let buffer = '';
  for (const step of plan) {
    if (step.type === 'backspace') buffer = buffer.slice(0, -1);
    else if (step.type === 'char') buffer += step.char;
  }
  assert.equal(buffer, targetText);
});

test('VirtualBrowser supports search, article view, notes, and tasks', () => {
  const vb = new VirtualBrowser();
  vb.clickElement('searchInput');
  for (const ch of 'solar') {
    vb.applyKeystroke({ type: 'char', char: ch });
  }
  vb.clickElement('searchBtn');
  assert.ok(vb.searchResults[0].id === 'solar-energy');

  vb.clickElement('result:solar-energy');
  assert.ok(vb.getActiveTab().url.startsWith('browser://article/'));

  vb.clickElement('saveToNotesBtn');
  assert.ok(vb.notes.some((n) => n.title.includes('Solar')));

  vb.clickElement('tab:tab-3');
  vb.clickElement('taskInput');
  for (const ch of 'Buy coffee') {
    vb.applyKeystroke({ type: 'char', char: ch });
  }
  vb.clickElement('addTaskBtn');
  assert.ok(vb.tasks.some((t) => t.text === 'Buy coffee'));
});

test('HumanAgent processes chat messages and executes autonomous task', async () => {
  const agent = new HumanAgent();
  const res = await agent.receiveUserMessage('Add a task: Test the human simulator');
  assert.ok(res.reply.text.length > 0);
  await agent.actionQueue;
  assert.ok(agent.browser.tasks.some((t) => t.text.includes('Test the human simulator')));
  agent.stopLoop();
});
