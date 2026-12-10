import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HumanStateEngine } from '../server/engine/humanState.js';
import { MemoryStore } from '../server/engine/memoryStore.js';
import { generateHumanMousePath, generateHumanTypingPlan } from '../server/engine/motorEngine.js';
import { VirtualBrowser } from '../server/engine/virtualBrowser.js';
import { HumanAgent } from '../server/engine/humanAgent.js';
import {
  buildResearchPortalLinks,
  extractStructuredResearchFields,
  searchAcademicPapers,
} from '../server/engine/researchService.js';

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

test('VirtualBrowser persists notes to disk and supports addNote/deleteNote', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vh-notes-'));
  const notesFile = path.join(tmpDir, 'notes.json');

  const vb1 = new VirtualBrowser({ notesFilePath: notesFile });
  const created = vb1.addNote({ title: 'Solar Summary', body: 'Tandem cells reach >33%.', author: 'Saide' });
  assert.ok(created && created.id);

  const vb2 = new VirtualBrowser({ notesFilePath: notesFile });
  assert.ok(vb2.notes.some((n) => n.title === 'Solar Summary' && n.body.includes('33%')));

  assert.equal(vb2.deleteNote(created.id), true);
  assert.equal(vb2.notes.some((n) => n.id === created.id), false);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('researchService extracts Dataset, Accuracy, and Research Gap and builds portal links', async () => {
  const portals = buildResearchPortalLinks('diabetic retinopathy');
  assert.ok(portals.some((p) => p.name === 'Google Scholar' && p.url.includes('scholar.google.com')));
  assert.ok(portals.some((p) => p.name === 'arXiv'));

  const extracted = extractStructuredResearchFields({
    title: 'Diabetic Retinopathy Detection using Vision Transformer',
    abstract:
      'We propose a Vision Transformer trained on the EyePACS and APTOS datasets. Experimental results achieved 96.4% accuracy and AUC 0.98. However, generalization to low-resolution handheld fundus cameras remains a challenge.',
  });
  assert.ok(extracted.datasetUsed.includes('EyePACS'));
  assert.ok(extracted.accuracy.includes('96.4%'));
  assert.ok(extracted.researchGap.toLowerCase().includes('however') || extracted.researchGap.toLowerCase().includes('challenge'));

  const offlineRes = await searchAcademicPapers('diabetic retinopathy', { useNetwork: false });
  assert.ok(offlineRes.papers.length >= 1);
  assert.ok(offlineRes.papers[0].scholarUrl.includes('scholar.google.com'));

  const vb = new VirtualBrowser();
  vb.setResearchResults('diabetic retinopathy', offlineRes);
  const savedNote = vb.saveArticleAsResearchNote(vb.searchResults[0]);
  assert.ok(savedNote.paperMeta);
  assert.ok(savedNote.paperMeta.datasetUsed);
  assert.ok(savedNote.paperMeta.accuracy);
  assert.ok(savedNote.paperMeta.researchGap);
  assert.ok(savedNote.paperMeta.scholarUrl.includes('scholar.google.com'));
});

test('HumanAgent processes chat messages and executes autonomous task', async () => {
  const agent = new HumanAgent();
  const res = await agent.receiveUserMessage('Add a task: Test the human simulator');
  assert.ok(res.reply.text.length > 0);
  await agent.actionQueue;
  assert.ok(agent.browser.tasks.some((t) => t.text.includes('Test the human simulator')));
  agent.stopLoop();
});
