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
  parseGoogleScholarHtml,
  searchAcademicPapers,
} from '../server/engine/researchService.js';
import { createZipBuffer, decodeDataImageUri, fetchImageBuffer } from '../server/engine/imageDownload.js';
import { createServerApp } from '../server/index.js';
import { extractNumberValue, normalizeUserIntentText } from '../server/engine/languageService.js';
import { classifyUtterance } from '../server/engine/intentClassifier.js';
import {
  calculateAge,
  detectBirthdayOrAgeQuery,
  formatBirthDateWithMonth,
  isBirthdayToday,
} from '../server/engine/birthdayUtils.js';
import {
  extractRelevantAnswerFromHtml,
  extractRequestedCount,
  formatToTwoLines,
  parseGoogleSearchHtml,
  parseKnowledgeQuery,
} from '../server/engine/knowledgeService.js';
import {
  configureImageSearch,
  getImageSearchPublicConfig,
  parseGoogleImagesHtml,
  searchImages,
  setImageSearchConfigFile,
} from '../server/engine/imageService.js';
import { BrainAdapter } from '../server/engine/brainAdapter.js';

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

test('HumanAgent starts with empty chat and enforces 1-10 paper count + skips already-reviewed papers', async () => {
  const agent = new HumanAgent();
  assert.equal(agent.chatHistory.length, 0, 'Chat should have no inbuilt initial message');

  // Task workflow still works
  const res = await agent.receiveUserMessage('Add a task: Test the human simulator');
  assert.ok(res.reply.text.length > 0);
  await agent.actionQueue;
  assert.ok(agent.browser.tasks.some((t) => t.text.includes('Test the human simulator')));

  // Research topic triggers "How many papers you want me to review?"
  const askRes = await agent.runResearchTopic('diabetic retinopathy');
  assert.equal(askRes.awaitingCount, true);
  assert.ok(askRes.reply.text.includes('How many papers you want me to review?'));

  // Invalid counts (<1 or >10) should be rejected
  const invalidHigh = await agent.receiveUserMessage('12');
  assert.equal(invalidHigh.awaitingCount, true);
  const invalidLow = await agent.receiveUserMessage('0');
  assert.equal(invalidLow.awaitingCount, true);

  // Valid count (2) reviews 2 unique papers
  const valid = await agent.receiveUserMessage('2');
  assert.equal(valid.startedResearch.count, 2);
  await agent.actionQueue;

  const firstRoundNotes = agent.browser.notes.filter((n) => n.paperMeta);
  assert.equal(firstRoundNotes.length, 2);
  const firstTitles = new Set(firstRoundNotes.map((n) => n.title));
  const firstUrls = new Set(firstRoundNotes.map((n) => n.paperMeta.url));
  assert.equal(firstTitles.size, 2);

  // Second request on same topic should skip the 2 already-reviewed papers and find 2 different ones
  await agent.runResearchTopic('diabetic retinopathy');
  const valid2 = await agent.receiveUserMessage('2');
  assert.equal(valid2.startedResearch.count, 2);
  await agent.actionQueue;

  const allPaperNotes = agent.browser.notes.filter((n) => n.paperMeta);
  assert.equal(allPaperNotes.length, 4);
  const uniqueTitles = new Set(allPaperNotes.map((n) => n.title));
  const uniqueUrls = new Set(allPaperNotes.map((n) => n.paperMeta.url));
  assert.equal(uniqueTitles.size, 4, 'Should never review the same paper title twice');
  assert.equal(uniqueUrls.size, 4, 'Should skip already-reviewed paper links and pick new ones');
  assert.ok(firstTitles.size === 2 && firstUrls.size === 2);

  agent.stopLoop();
});

test('HumanAgent handles conversational research-paper confirm flow and manual Google search', async () => {
  const agent = new HumanAgent();

  // 1. User says "research paper" -> asks if they want research help
  const askHelp = await agent.receiveUserMessage('research paper');
  assert.equal(askHelp.reply.text, 'Do you want me to help you for research?');

  // 2. If user says "no" -> asks how it can help
  const sayNo = await agent.receiveUserMessage('no');
  assert.equal(sayNo.reply.text, 'Tell me how can I help you?');

  // 3. If user says "research paper" then "yes" -> asks for topic -> then asks paper count
  await agent.receiveUserMessage('research paper');
  const sayYes = await agent.receiveUserMessage('yes');
  assert.ok(sayYes.reply.text.toLowerCase().includes('topic'));
  const giveTopic = await agent.receiveUserMessage('brain tumor MRI');
  assert.equal(giveTopic.awaitingCount, true);
  assert.ok(giveTopic.reply.text.includes('How many papers you want me to review?'));
  await agent.receiveUserMessage('cancel');

  // 4. Random search -> manually searches Google
  const googleRes = await agent.receiveUserMessage('search random pizza recipe');
  assert.ok(googleRes.plan.actions.some((a) => a.type === 'google_search'));
  await agent.actionQueue;
  assert.ok(agent.browser.searchResults[0].url.includes('google.com/search?q='));

  // 5. Confirmation works with "confirm" as well as "yes"
  await agent.receiveUserMessage('research paper');
  const confirmRes = await agent.receiveUserMessage('confirm');
  assert.ok(confirmRes.reply.text.toLowerCase().includes('topic'));
  await agent.receiveUserMessage('cancel');

  // 6. Direct image request -> pops at frontImages (NOT in chatbox), and asking different info docks it under left
  const imgReq = await agent.receiveUserMessage('a beautiful tree image');
  assert.ok(imgReq.plan.actions.some((a) => a.type === 'fetch_image'));
  await agent.actionQueue;
  assert.ok(agent.frontImages.length >= 1, 'Expected images in frontImages');
  assert.ok(agent.frontImages[0].url || agent.frontImages[0].thumbUrl);
  assert.equal(agent.frontImages[0].hd, true);
  assert.ok((agent.frontImages[0].width || 0) >= 1200);
  assert.equal(agent.chatHistory.some((m) => Array.isArray(m.images) && m.images.length > 0), false);

  // Asking for different info moves frontImages into dockedImages (under screen on left)
  await agent.receiveUserMessage('search pizza');
  await agent.actionQueue;
  assert.equal(agent.frontImages.length, 0);
  assert.ok(agent.dockedImages.length >= 1);

  agent.stopLoop();
});

test('knowledgeService and BrainAdapter route factual & movie-list queries instead of casual chat', () => {
  const parsed = parseKnowledgeQuery('give/tell me movie list of sadie sink');
  assert.equal(parsed.subject.toLowerCase(), 'sadie sink');
  assert.equal(parsed.aspect, 'movies');

  const brain = new BrainAdapter();
  const stateSnapshot = new HumanStateEngine().getSnapshot();
  const memories = { episodic: [], semantic: [] };

  const moviePlan = brain.heuristicPlan({
    userMessage: 'give/tell me movie list of sadie sink',
    stateSnapshot,
    memories,
  });
  assert.equal(moviePlan.actions[0]?.type, 'lookup_knowledge');

  const whoPlan = brain.heuristicPlan({
    userMessage: 'who is Sadie Sink',
    stateSnapshot,
    memories,
  });
  assert.equal(whoPlan.actions[0]?.type, 'lookup_knowledge');

  const tiredPlan = brain.heuristicPlan({
    userMessage: 'Hey, I am feeling tired today',
    stateSnapshot,
    memories,
  });
  assert.ok(tiredPlan.reply.toLowerCase().includes('tired'));

  const parsedWeather = parseKnowledgeQuery('What is the weather in dhaka today?');
  assert.equal(parsedWeather.aspect, 'weather');
  assert.equal(parsedWeather.subject.toLowerCase(), 'dhaka');

  const weatherPlan = brain.heuristicPlan({
    userMessage: 'What is the weather in dhaka today?',
    stateSnapshot,
    memories,
  });
  assert.equal(weatherPlan.actions[0]?.type, 'lookup_knowledge');

  const twoLine = formatToTwoLines('Sentence one is short. Sentence two is clear. Sentence three should be trimmed.', 2);
  assert.equal(twoLine, 'Sentence one is short. Sentence two is clear.');
});

test('HumanStateEngine does not proactively search or answer without user input by default', () => {
  const state = new HumanStateEngine();
  assert.equal(state.proactiveEnabled, false);
  state.lastInteractionAt = Date.now() - 120_000;
  state.lastProactiveAt = Date.now() - 120_000;
  state.boredom = 0.9;
  assert.equal(state.shouldActProactively(), null);
});

test('HumanAgent keeps topic continuity for "give me more image" and follow-up conversation', async () => {
  const agent = new HumanAgent();

  // 1. User asks for Sadie Sink images
  const first = await agent.receiveUserMessage('give me sadie sink images');
  assert.equal(first.plan.actions[0]?.type, 'fetch_image');
  assert.equal(first.plan.actions[0]?.query.toLowerCase(), 'sadie sink');
  await agent.actionQueue;

  assert.ok(agent.frontImages.length >= 1);
  const firstUrl = agent.frontImages[0].url;

  // 2. User asks "give me more image" -> keeps "sadie sink" (not "more") and returns a non-duplicate HD image
  const more = await agent.receiveUserMessage('give me more image');
  assert.equal(more.plan.actions[0]?.type, 'fetch_image');
  assert.equal(more.plan.actions[0]?.query.toLowerCase(), 'sadie sink');
  assert.equal(more.plan.actions[0]?.isMore, true);
  await agent.actionQueue;

  assert.ok(agent.frontImages.length >= 1);
  assert.notEqual(agent.frontImages[0].url, firstUrl, 'More images should not repeat previously shown URL');
  assert.ok(agent.dockedImages.some((i) => i.url === firstUrl), 'Previous image should dock under screen on the left');

  // 3. Pronoun follow-up "what about her movies?" resolves to "sadie sink"
  const brain = new BrainAdapter();
  const followUpPlan = brain.heuristicPlan({
    userMessage: 'her movies',
    stateSnapshot: agent.state.getSnapshot(),
    memories: { episodic: [], semantic: [] },
    topicContext: agent.topicContext,
  });
  assert.equal(followUpPlan.actions[0]?.type, 'lookup_knowledge');
  assert.ok(followUpPlan.actions[0]?.query.toLowerCase().includes('sadie sink'));

  // 4. Casual follow-up stays on the same topic ("sadie sink")
  const casualSameTopic = brain.heuristicPlan({
    userMessage: 'yeah she is awesome',
    stateSnapshot: agent.state.getSnapshot(),
    memories: { episodic: [], semantic: [] },
    topicContext: agent.topicContext,
  });
  assert.ok(casualSameTopic.reply.toLowerCase().includes('sadie sink'));

  agent.stopLoop();
});

test('extractRequestedCount and BrainAdapter honor requested count and default to 1', async () => {
  const brain = new BrainAdapter();
  const stateSnapshot = new HumanStateEngine().getSnapshot();
  const memories = { episodic: [], semantic: [] };

  // 1. No number mentioned -> defaults to 1
  const oneImgPlan = brain.heuristicPlan({ userMessage: 'give me sadie sink image', stateSnapshot, memories });
  assert.equal(oneImgPlan.actions[0]?.type, 'fetch_image');
  assert.equal(oneImgPlan.actions[0]?.count, 1);
  const oneImgRes = await searchImages('sadie sink', { limit: 1, useNetwork: false });
  assert.equal(oneImgRes.images.length, 1);

  // 2. Explicit 10 images -> returns 10
  const tenImgPlan = brain.heuristicPlan({ userMessage: 'give me 10 sadie sink images', stateSnapshot, memories });
  assert.equal(tenImgPlan.actions[0]?.type, 'fetch_image');
  assert.equal(tenImgPlan.actions[0]?.count, 10);
  assert.equal(tenImgPlan.actions[0]?.query.toLowerCase(), 'sadie sink');
  const tenImgRes = await searchImages('sadie sink', { limit: 10, useNetwork: false });
  assert.equal(tenImgRes.images.length, 10);

  // 3. "give me 10 bangladesh location" -> count 10, aspect places
  const locPlan = brain.heuristicPlan({ userMessage: 'give me 10 bangladesh location', stateSnapshot, memories });
  assert.equal(locPlan.actions[0]?.type, 'lookup_knowledge');
  assert.equal(locPlan.actions[0]?.count, 10);
  const parsedLoc = parseKnowledgeQuery('give me 10 bangladesh location');
  assert.equal(parsedLoc.count, 10);
  assert.equal(parsedLoc.aspect, 'places');
  assert.equal(parsedLoc.subject.toLowerCase(), 'bangladesh');

  // 4. "suggest me 10 best heooro movies" -> count 10, typo normalized to horror
  const moviePlan = brain.heuristicPlan({ userMessage: 'suggest me 10 best heooro movies', stateSnapshot, memories });
  assert.equal(moviePlan.actions[0]?.type, 'lookup_knowledge');
  assert.equal(moviePlan.actions[0]?.count, 10);
  const parsedMov = parseKnowledgeQuery('suggest me 10 best heooro movies');
  assert.equal(parsedMov.count, 10);
  assert.equal(parsedMov.aspect, 'movies');
  assert.ok(parsedMov.subject.toLowerCase().includes('horror'));

  // 5. No number in suggestion -> default 1
  const singleSuggest = extractRequestedCount('suggest me best horror movie', 1);
  assert.equal(singleSuggest.count, 1);

  // 6. "give me 10 more" and "10 more" after an image stay on fetch_image with same topic & count=10
  const ctx = { topic: 'sadie sink', kind: 'image' };
  const tenMorePlan = brain.heuristicPlan({ userMessage: 'give me 10 more', stateSnapshot, memories, topicContext: ctx });
  assert.equal(tenMorePlan.actions[0]?.type, 'fetch_image');
  assert.equal(tenMorePlan.actions[0]?.query.toLowerCase(), 'sadie sink');
  assert.equal(tenMorePlan.actions[0]?.count, 10);
  assert.equal(tenMorePlan.actions[0]?.isMore, true);

  const bareTenMore = brain.heuristicPlan({ userMessage: '10 more', stateSnapshot, memories, topicContext: ctx });
  assert.equal(bareTenMore.actions[0]?.type, 'fetch_image');
  assert.equal(bareTenMore.actions[0]?.query.toLowerCase(), 'sadie sink');
  assert.equal(bareTenMore.actions[0]?.count, 10);
});

test('Multi-chat isolation: creating new chat and deleting a chat removes only that chat notes & memories', async () => {
  const agent = new HumanAgent();
  const chat1Id = agent.chatStore.activeChatId;

  // Populate Chat 1 with memory, note, and message
  await agent.receiveUserMessage('Hi, my name is Sam and I really like astronomy');
  agent.browser.addNote({ title: 'Chat 1 Note', body: 'Astronomy observations', author: 'User' });
  agent.syncActiveSession();

  assert.ok(agent.memory.semantic.some((s) => s.value.includes('Sam')));
  assert.equal(agent.browser.notes.length, 1);

  // Create Chat 2 -> starts empty, Chat 1 untouched
  const chat2 = agent.createNewChat();
  assert.notEqual(chat2.id, chat1Id);
  assert.equal(agent.chatHistory.length, 0);
  assert.equal(agent.browser.notes.length, 0);
  assert.equal(agent.memory.semantic.length, 0);

  // Populate Chat 2
  await agent.receiveUserMessage('Hi, my name is Leo');
  agent.browser.addNote({ title: 'Chat 2 Note', body: 'Temporary note', author: 'User' });
  agent.syncActiveSession();
  assert.ok(agent.memory.semantic.some((s) => s.value.includes('Leo')));

  // Delete Chat 2 -> Chat 2 messages/notes/memories gone; Chat 1 memories & notes remain intact
  const delRes = agent.deleteChat(chat2.id);
  assert.equal(delRes.deleted, true);
  assert.equal(agent.chatStore.activeChatId, chat1Id);
  assert.ok(agent.memory.semantic.some((s) => s.value.includes('Sam')), 'Previous chat memory should remain');
  assert.equal(agent.memory.semantic.some((s) => s.value.includes('Leo')), false, 'Deleted chat memory should be gone');
  assert.ok(agent.browser.notes.some((n) => n.title === 'Chat 1 Note'));
  assert.equal(agent.browser.notes.some((n) => n.title === 'Chat 2 Note'), false);

  agent.stopLoop();
});

test('Image download helpers & REST endpoints support single-image download and ZIP batch download', async () => {
  const svgUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80" fill="#22d3ee"/></svg>',
  )}`;
  const decoded = decodeDataImageUri(svgUri);
  assert.equal(decoded.contentType, 'image/svg+xml');
  assert.equal(decoded.ext, '.svg');
  assert.ok(decoded.buffer.toString('utf8').includes('<svg'));

  await assert.rejects(() => fetchImageBuffer('ftp://example.com/test.png'), /http\(s\)|data:image/i);

  const zipBuf = createZipBuffer([
    { name: '01_sample.svg', buffer: decoded.buffer },
    { name: '02_second.txt', buffer: Buffer.from('hello') },
  ]);
  assert.equal(zipBuf.subarray(0, 4).toString('binary'), 'PK\x03\x04');
  assert.ok(zipBuf.includes(Buffer.from('01_sample.svg')));
  assert.ok(zipBuf.includes(Buffer.from('02_second.txt')));

  const { app, agent } = createServerApp();
  const server = app.listen(0);
  const { port } = server.address();
  try {
    const base = `http://127.0.0.1:${port}`;
    const singleRes = await fetch(
      `${base}/api/image/download?url=${encodeURIComponent(svgUri)}&filename=tree_photo`,
    );
    assert.equal(singleRes.status, 200);
    assert.match(singleRes.headers.get('content-disposition') || '', /attachment; filename="tree_photo\.svg"/);
    const singleBody = await singleRes.text();
    assert.ok(singleBody.includes('<svg'));

    const zipRes = await fetch(`${base}/api/images/download-zip`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        zipName: 'tree-pack',
        images: [
          { title: 'Tree One', url: svgUri },
          { title: 'Tree Two', url: svgUri },
        ],
      }),
    });
    assert.equal(zipRes.status, 200);
    assert.equal(zipRes.headers.get('content-type'), 'application/zip');
    assert.match(zipRes.headers.get('content-disposition') || '', /attachment; filename="tree-pack\.zip"/);
    const zipArrayBuf = Buffer.from(await zipRes.arrayBuffer());
    assert.equal(zipArrayBuf.subarray(0, 4).toString('binary'), 'PK\x03\x04');
    assert.ok(zipArrayBuf.includes(Buffer.from('01_Tree_One.svg')));
    assert.ok(zipArrayBuf.includes(Buffer.from('02_Tree_Two.svg')));
  } finally {
    agent.stopLoop();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Spell-mistake tolerance & multilingual understanding work seamlessly across commands and dialogs', async () => {
  const brain = new BrainAdapter();
  const stateSnapshot = new HumanStateEngine().getSnapshot();
  const memories = { episodic: [], semantic: [] };

  // 1. Heavy English spelling mistakes -> still understood cleanly
  const misspelledImgPlan = brain.heuristicPlan({
    userMessage: 'gim me 5 sadie sinnk imges',
    stateSnapshot,
    memories,
  });
  assert.equal(misspelledImgPlan.actions[0]?.type, 'fetch_image');
  assert.equal(misspelledImgPlan.actions[0]?.count, 5);
  assert.equal(misspelledImgPlan.actions[0]?.query.toLowerCase(), 'sadie sink');

  const misspelledResearchPlan = brain.heuristicPlan({
    userMessage: 'resarch papper',
    stateSnapshot,
    memories,
  });
  assert.equal(misspelledResearchPlan.confirmResearchHelp, true);

  const misspelledWeatherPlan = brain.heuristicPlan({
    userMessage: 'whats the wheather in dhaka tody?',
    stateSnapshot,
    memories,
  });
  assert.equal(misspelledWeatherPlan.actions[0]?.type, 'lookup_knowledge');
  const parsedWx = parseKnowledgeQuery('whats the wheather in dhaka tody?');
  assert.equal(parsedWx.aspect, 'weather');
  assert.equal(parsedWx.subject.toLowerCase(), 'dhaka');

  const misspelledListPlan = brain.heuristicPlan({
    userMessage: 'sugest me 4 heooro moives',
    stateSnapshot,
    memories,
  });
  assert.equal(misspelledListPlan.actions[0]?.type, 'lookup_knowledge');
  assert.equal(misspelledListPlan.actions[0]?.count, 4);

  // 2. Multilingual inputs (Bangla, Hindi, Spanish, Arabic) + Unicode digits
  assert.equal(extractNumberValue('৫'), 5);
  assert.equal(extractNumberValue('five'), 5);

  const banglaImgPlan = brain.heuristicPlan({
    userMessage: 'সাদিয়া সিংক ৫টি ছবি দাও',
    stateSnapshot,
    memories,
  });
  assert.equal(banglaImgPlan.actions[0]?.type, 'fetch_image');
  assert.equal(banglaImgPlan.actions[0]?.count, 5);

  const banglishTreePlan = brain.heuristicPlan({
    userMessage: 'Amake gacher chobi daw',
    stateSnapshot,
    memories,
  });
  assert.equal(banglishTreePlan.actions[0]?.type, 'fetch_image');
  assert.equal(banglishTreePlan.actions[0]?.query.toLowerCase(), 'tree');
  assert.equal(banglishTreePlan.actions[0]?.count, 1);

  const terrTypoPlan = brain.heuristicPlan({
    userMessage: 'want terr image',
    stateSnapshot,
    memories,
  });
  assert.equal(terrTypoPlan.actions[0]?.type, 'fetch_image');
  assert.equal(terrTypoPlan.actions[0]?.query.toLowerCase(), 'tree');

  const spanishImgPlan = brain.heuristicPlan({
    userMessage: 'dame 3 fotos de árboles',
    stateSnapshot,
    memories,
  });
  assert.equal(spanishImgPlan.actions[0]?.type, 'fetch_image');
  assert.equal(spanishImgPlan.actions[0]?.count, 3);

  const arabicResearchPlan = brain.heuristicPlan({
    userMessage: 'ورقة بحثية',
    stateSnapshot,
    memories,
  });
  assert.equal(arabicResearchPlan.confirmResearchHelp, true);

  const hindiWeatherPlan = brain.heuristicPlan({
    userMessage: 'दिल्ली मौसम',
    stateSnapshot,
    memories,
  });
  assert.equal(hindiWeatherPlan.actions[0]?.type, 'lookup_knowledge');

  // 3. Misspelled confirmation ("confrim") & Unicode count ("৫") in HumanAgent research dialog (offline-safe)
  const prevOffline = process.env.VIEWLIKE_OFFLINE;
  process.env.VIEWLIKE_OFFLINE = '1';
  const agent = new HumanAgent();
  try {
    await agent.receiveUserMessage('resarch papper');
    assert.equal(agent.researchDialog?.step, 'confirm_help');

    const conf = await agent.receiveUserMessage('confrim');
    assert.equal(agent.researchDialog?.step, 'awaiting_topic');
    assert.ok(conf.reply.text.toLowerCase().includes('topic'));

    await agent.receiveUserMessage('deep learning CNN');
    assert.equal(agent.researchDialog?.step, 'awaiting_count');

    const cntRes = await agent.receiveUserMessage('৫');
    assert.equal(cntRes.startedResearch?.count, 5);
    assert.ok(normalizeUserIntentText('পাঁচ').includes('পাঁচ'));
  } finally {
    agent.stopLoop();
    if (prevOffline === undefined) delete process.env.VIEWLIKE_OFFLINE;
    else process.env.VIEWLIKE_OFFLINE = prevOffline;
  }
});

test('Google.com SERP parsing & multi-website answer extraction + expanded factual routing', async () => {
  const sampleGoogleHtml = `
    <html><body>
      <div class="g">
        <a href="/url?q=https%3A%2F%2Fspace.example.org%2Fblack-holes&sa=U">Black Holes Explained - Space Example</a>
        <span>A black hole is a region of spacetime where gravity is so strong that nothing can escape from it.</span>
      </div>
      <div class="g">
        <a href="/url?q=https%3A%2F%2Fsupport.google.com%2Fhelp">Google Help</a>
      </div>
    </body></html>
  `;
  const serp = parseGoogleSearchHtml(sampleGoogleHtml);
  assert.equal(serp.gated, false);
  assert.equal(serp.results.length, 1);
  assert.equal(serp.results[0].url, 'https://space.example.org/black-holes');
  assert.equal(serp.results[0].domain, 'space.example.org');

  const captchaSerp = parseGoogleSearchHtml('<html><body>Our systems detected unusual traffic /sorry/index g-recaptcha</body></html>');
  assert.equal(captchaSerp.gated, true);
  assert.equal(captchaSerp.results.length, 0);

  const sampleSiteHtml = `
    <html>
      <head><title>Why is the sky blue? | Science</title></head>
      <body>
        <nav>Home Menu About Contact</nav>
        <p>Welcome to our science website where you can read lots of articles every day.</p>
        <p>The sky looks blue because molecules in Earth's atmosphere scatter short-wavelength blue sunlight much more strongly than red light, a process called Rayleigh scattering.</p>
        <footer>Copyright 2026</footer>
      </body>
    </html>
  `;
  const extracted = extractRelevantAnswerFromHtml(sampleSiteHtml, 'why is the sky blue');
  assert.ok(extracted.bestAnswer.toLowerCase().includes('rayleigh scattering'));

  const brain = new BrainAdapter();
  const stateSnapshot = new HumanStateEngine().getSnapshot();
  const memories = { episodic: [], semantic: [] };

  const whyPlan = brain.heuristicPlan({ userMessage: 'why is the sky blue?', stateSnapshot, memories });
  assert.equal(whyPlan.actions[0]?.type, 'lookup_knowledge');

  const explainPlan = brain.heuristicPlan({ userMessage: 'explain photosynthesis', stateSnapshot, memories });
  assert.equal(explainPlan.actions[0]?.type, 'lookup_knowledge');

  const howToPlan = brain.heuristicPlan({ userMessage: 'how does a battery work?', stateSnapshot, memories });
  assert.equal(howToPlan.actions[0]?.type, 'lookup_knowledge');
});

test('Research Mode toggle, welcome message, direct scholar search, and auto-saved Notes with paper links', async () => {
  // Verify Google Scholar HTML parsing works cleanly and respects CAPTCHA gate
  const sampleScholarHtml = `
    <html><body>
      <div class="gs_r gs_or gs_scl">
        <h3 class="gs_rt"><a href="https://arxiv.org/abs/2401.12345">Vision Transformers for Brain Tumor MRI</a></h3>
        <div class="gs_a">A. Rahman, S. Roy - Medical Imaging Journal, 2024</div>
        <div class="gs_rs">Evaluated on BraTS dataset with 95.8% accuracy. However, multi-scanner domain shift remains a gap.</div>
      </div>
    </body></html>
  `;
  const parsedScholar = parseGoogleScholarHtml(sampleScholarHtml);
  assert.equal(parsedScholar.gated, false);
  assert.equal(parsedScholar.papers.length, 1);
  assert.equal(parsedScholar.papers[0].title, 'Vision Transformers for Brain Tumor MRI');
  assert.equal(parsedScholar.papers[0].url, 'https://arxiv.org/abs/2401.12345');

  const gatedScholar = parseGoogleScholarHtml('<html><body>Please show you are not a robot g-recaptcha</body></html>');
  assert.equal(gatedScholar.gated, true);
  assert.equal(gatedScholar.papers.length, 0);

  // Verify REST endpoint /api/chats/research-mode & focused research chat behavior
  const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'vh-research-'));
  const { app, agent } = createServerApp({ customDataDir: tmpData });
  const server = app.listen(0);
  const { port } = server.address();
  try {
    const base = `http://127.0.0.1:${port}`;
    const enableRes = await fetch(`${base}/api/chats/research-mode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: true }),
    });
    assert.equal(enableRes.status, 200);
    const enableJson = await enableRes.json();
    assert.equal(enableJson.researchMode, true);
    assert.equal(enableJson.welcomeMessage?.text, 'How can I help you?');

    // User gives a research topic in Research Mode without number -> asks "How many papers you want me to review? (1-10)"
    const askCountRes = await agent.receiveUserMessage('diabetic retinopathy');
    assert.equal(askCountRes.researchMode, true);
    assert.equal(askCountRes.awaitingCount, true);
    assert.ok(askCountRes.reply.text.includes('How many papers you want me to review?'));

    // Rejects invalid >10 count cleanly
    const invalidRes = await agent.receiveUserMessage('12');
    assert.equal(invalidRes.awaitingCount, true);

    // User enters 3 -> searches Google Scholar + academic sites, reviews all 3 papers & saves structured Notes + links
    const topicRes = await agent.receiveUserMessage('3');
    assert.equal(topicRes.researchMode, true);
    assert.equal(topicRes.startedResearch?.count, 3);
    assert.ok(topicRes.startedResearch?.topic.toLowerCase().includes('diabetic retinopathy'));
    await agent.actionQueue;

    const savedPaperNotes = agent.browser.notes.filter((n) => n.paperMeta);
    assert.equal(savedPaperNotes.length, 3);
    assert.ok(savedPaperNotes[0].body.includes('Dataset Used:'));
    assert.ok(savedPaperNotes[0].body.includes('Accuracy / Metrics:'));
    assert.ok(savedPaperNotes[0].body.includes('Research Gap:'));
    assert.ok(savedPaperNotes[0].body.includes('Paper Link:'));
    assert.ok(savedPaperNotes[0].paperMeta.url);
    assert.ok(savedPaperNotes[0].paperMeta.scholarUrl.includes('scholar.google.com'));

    // Switching off Research Mode works cleanly
    const disableRes = await fetch(`${base}/api/chats/research-mode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: false }),
    });
    const disableJson = await disableRes.json();
    assert.equal(disableJson.researchMode, false);
  } finally {
    agent.stopLoop();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpData, { recursive: true, force: true });
  }
});

test('Registration (@gmail/@yahoo, DOB, 6+ password), Sign In ("Invalid mail or password"), and Guest limits work cleanly', async () => {
  const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'vh-auth-'));
  const prevOffline = process.env.VIEWLIKE_OFFLINE;
  process.env.VIEWLIKE_OFFLINE = '1';
  const { app, agent } = createServerApp({ customDataDir: tmpData });
  const server = app.listen(0);
  const { port } = server.address();

  try {
    const base = `http://127.0.0.1:${port}`;

    // 1a. Reject non-@gmail.com/@yahoo.com email
    const badDomainRes = await fetch(`${base}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Sarah Khan',
        gender: 'Female',
        dateOfBirth: '2001-05-14',
        email: 'sarah@example.com',
        password: 'secret123',
        confirmPassword: 'secret123',
      }),
    });
    assert.equal(badDomainRes.status, 400);

    // 1b. Reject password shorter than 6 characters
    const shortPassRes = await fetch(`${base}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Sarah Khan',
        gender: 'Female',
        dateOfBirth: '2001-05-14',
        email: 'sarah@gmail.com',
        password: '12345',
        confirmPassword: '12345',
      }),
    });
    assert.equal(shortPassRes.status, 400);

    // 1c. Reject mismatched confirmPassword, missing DOB, and missing gender
    const mismatchPassRes = await fetch(`${base}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Sarah Khan',
        gender: 'Female',
        dateOfBirth: '2001-05-14',
        email: 'sarah@yahoo.com',
        password: 'secret123',
        confirmPassword: 'otherpass',
      }),
    });
    assert.equal(mismatchPassRes.status, 400);

    const noDobRes = await fetch(`${base}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Sarah Khan',
        gender: 'Female',
        email: 'sarah@yahoo.com',
        password: 'secret123',
        confirmPassword: 'secret123',
      }),
    });
    assert.equal(noDobRes.status, 400);

    const noGenderRes = await fetch(`${base}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Sarah Khan',
        dateOfBirth: '2001-05-14',
        email: 'sarah@yahoo.com',
        password: 'secret123',
        confirmPassword: 'secret123',
      }),
    });
    assert.equal(noGenderRes.status, 400);

    // 1d. Valid registration creates account (redirects to Sign In page; no session token issued yet)
    const signupRes = await fetch(`${base}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Sarah Khan',
        gender: 'Female',
        dateOfBirth: '2001-05-14',
        email: 'sarah@gmail.com',
        password: 'secret123',
        confirmPassword: 'secret123',
      }),
    });
    assert.equal(signupRes.status, 200);
    const signupJson = await signupRes.json();
    assert.equal(signupJson.ok, true);
    assert.equal(signupJson.email, 'sarah@gmail.com');
    assert.equal(signupJson.gender, 'Female');
    assert.equal(signupJson.token, undefined);

    // 2. Login mismatch returns exact "Invalid mail or password"
    const badLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'sarah@gmail.com', password: 'wrongpass' }),
    });
    assert.equal(badLogin.status, 401);
    const badLoginJson = await badLogin.json();
    assert.equal(badLoginJson.error, 'Invalid mail or password');

    // Login with created email + password works
    const goodLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'sarah@gmail.com', password: 'secret123' }),
    });
    assert.equal(goodLogin.status, 200);
    const goodLoginJson = await goodLogin.json();
    assert.ok(goodLoginJson.token);
    assert.equal(goodLoginJson.user.role, 'user');

    // Login with derived username also works
    const userLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: goodLoginJson.user.username, password: 'secret123' }),
    });
    assert.equal(userLogin.status, 200);

    // 3. Continue as a Guest -> direct login, max 2 research papers, and image downloads blocked (403)
    const guestRes = await fetch(`${base}/api/auth/guest`, { method: 'POST' });
    const guestJson = await guestRes.json();
    assert.equal(guestJson.user.role, 'guest');
    const guestToken = guestJson.token;

    // Image downloads blocked for Guest (single & batch ZIP)
    const svgUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>')}`;
    const guestSingleDl = await fetch(
      `${base}/api/image/download?url=${encodeURIComponent(svgUri)}&token=${encodeURIComponent(guestToken)}`
    );
    assert.equal(guestSingleDl.status, 403);

    const guestZipDl = await fetch(`${base}/api/images/download-zip`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-auth-token': guestToken },
      body: JSON.stringify({ images: [{ title: 'A', url: svgUri }, { title: 'B', url: svgUri }] }),
    });
    assert.equal(guestZipDl.status, 403);

    // Research paper > 2 blocked for Guest (requiresLogin: true)
    await fetch(`${base}/api/chats/research-mode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-auth-token': guestToken },
      body: JSON.stringify({ enabled: true }),
    });
    await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-auth-token': guestToken },
      body: JSON.stringify({ message: 'diabetic retinopathy' }),
    });
    const guestTenRes = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-auth-token': guestToken },
      body: JSON.stringify({ message: '10' }),
    });
    const guestTenJson = await guestTenRes.json();
    assert.equal(guestTenJson.requiresLogin, true);
    assert.equal(guestTenJson.reason, 'guest_paper_limit');

    // Guest CAN review 2 papers
    const guestTwoRes = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-auth-token': guestToken },
      body: JSON.stringify({ message: '2' }),
    });
    const guestTwoJson = await guestTwoRes.json();
    assert.equal(guestTwoJson.startedResearch?.count, 2);
    await agent.actionQueue;
  } finally {
    agent.stopLoop();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpData, { recursive: true, force: true });
    if (prevOffline === undefined) delete process.env.VIEWLIKE_OFFLINE;
    else process.env.VIEWLIKE_OFFLINE = prevOffline;
  }
});

test('Google Image Search API configuration persists cleanly and reports live status', async () => {
  const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'vh-imgcfg-'));
  const { app, agent } = createServerApp({ customDataDir: tmpData });
  const server = app.listen(0);
  const { port } = server.address();
  try {
    const base = `http://127.0.0.1:${port}`;
    const res = await fetch(`${base}/api/image-search/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'serper',
        serperApiKey: 'demo-serper-key-12345',
      }),
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.provider, 'serper');
    assert.equal(json.hasSerperKey, true);
    assert.equal(json.liveGoogleActive, true);

    const cfgPath = path.join(tmpData, 'image-search.json');
    assert.ok(fs.existsSync(cfgPath));
    setImageSearchConfigFile(cfgPath);
    assert.equal(getImageSearchPublicConfig().hasSerperKey, true);
  } finally {
    configureImageSearch({ provider: 'auto', serperApiKey: '', googleCseKey: '', googleCseCx: '', serpApiKey: '' });
    agent.stopLoop();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpData, { recursive: true, force: true });
  }
});

test('Birthday memory, birth date with month reply, "You are age years old" reply, and account deletion work cleanly', async () => {
  assert.equal(formatBirthDateWithMonth('2001-05-14'), 'May 14, 2001');
  assert.equal(calculateAge('2001-05-14', new Date(2026, 4, 13)), 24);
  assert.equal(calculateAge('2001-05-14', new Date(2026, 4, 14)), 25);
  assert.equal(isBirthdayToday('2001-05-14', new Date(2026, 4, 14)), true);
  assert.equal(isBirthdayToday('2001-05-14', new Date(2026, 4, 15)), false);
  assert.equal(detectBirthdayOrAgeQuery('what is my birth date'), 'birthdate');
  assert.equal(detectBirthdayOrAgeQuery('what is my age'), 'age');
  assert.equal(detectBirthdayOrAgeQuery('how old is sadie sink'), null);

  const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'vh-bday-'));
  const prevOffline = process.env.VIEWLIKE_OFFLINE;
  process.env.VIEWLIKE_OFFLINE = '1';
  const { app, agent } = createServerApp({ customDataDir: tmpData });
  const server = app.listen(0);
  const { port } = server.address();

  try {
    const base = `http://127.0.0.1:${port}`;
    const now = new Date();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    const birthYear = now.getFullYear() - 23;
    const todayDob = `${birthYear}-${mm}-${dd}`;

    const reg = await fetch(`${base}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Ayman',
        gender: 'Male',
        dateOfBirth: todayDob,
        email: 'ayman@yahoo.com',
        password: 'mypassword',
        confirmPassword: 'mypassword',
      }),
    });
    assert.equal(reg.status, 200);

    const login = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'ayman@yahoo.com', password: 'mypassword' }),
    });
    const loginJson = await login.json();
    assert.equal(login.status, 200);
    assert.equal(loginJson.user.dateOfBirth, todayDob);
    assert.equal(loginJson.user.gender, 'Male');
    assert.equal(isBirthdayToday(loginJson.user.dateOfBirth), true);

    const token = loginJson.token;

    // Ask birth date -> replies with birth date and month name
    const dobChat = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-auth-token': token },
      body: JSON.stringify({ message: 'what is my birth date?' }),
    });
    const dobChatJson = await dobChat.json();
    assert.ok(dobChatJson.reply.text.includes(formatBirthDateWithMonth(todayDob)));

    // Ask age -> replies exactly "You are <age> years old."
    const ageChat = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-auth-token': token },
      body: JSON.stringify({ message: 'what is my age?' }),
    });
    const ageChatJson = await ageChat.json();
    assert.equal(ageChatJson.reply.text, 'You are 23 years old.');

    // Delete account permanently clears DOB/session/data
    const delRes = await fetch(`${base}/api/auth/account`, {
      method: 'DELETE',
      headers: { 'x-auth-token': token },
    });
    assert.equal(delRes.status, 200);

    const meAfter = await fetch(`${base}/api/auth/me`, {
      headers: { 'x-auth-token': token },
    });
    const meJson = await meAfter.json();
    assert.equal(meJson.authenticated, false);
    assert.equal(meJson.user, null);

    const dobAfterDelete = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-auth-token': token },
      body: JSON.stringify({ message: 'what is my age?' }),
    });
    const dobAfterJson = await dobAfterDelete.json();
    assert.match(dobAfterJson.reply.text, /don't have your birth date saved/i);
  } finally {
    agent.stopLoop();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpData, { recursive: true, force: true });
    if (prevOffline === undefined) delete process.env.VIEWLIKE_OFFLINE;
    else process.env.VIEWLIKE_OFFLINE = prevOffline;
  }
});

test('Case-insensitive/typo image normalization, "Kemon acho tumi?", and punctuation-free emotion + order/question/talk detection work cleanly', async () => {
  // 1. Mixed capitalization & spelling mistakes in image queries
  const mixedLower = normalizeUserIntentText('give me sadie sink images');
  const mixedUpper = normalizeUserIntentText('give me SADIE SINK Imges');
  const misspelledName = normalizeUserIntentText('give me sadei snik Photoss');
  assert.match(mixedLower, /sadie sink images/i);
  assert.match(mixedUpper, /sadie sink images/i);
  assert.match(misspelledName, /sadie sink photos/i);

  // 2. Multilingual "Kemon acho tumi?" preserves greeting meaning instead of dropping words
  const kemonNorm = normalizeUserIntentText('Kemon acho tumi?');
  assert.match(kemonNorm, /how are you/i);

  const brain = new BrainAdapter({ provider: 'heuristic' });
  const baseState = {
    personality: { name: 'Saide' },
    drives: { energy: 0.8, focus: 0.8, boredom: 0.1, stress: 0.1 },
    emotions: { mood: 'calm' },
    time: { phase: 'evening', formatted: '07:30 PM' },
  };
  const emptyMem = { episodic: [], semantic: [] };

  const kemonPlan = brain.heuristicPlan({
    userMessage: kemonNorm,
    stateSnapshot: baseState,
    memories: emptyMem,
  });
  assert.equal(kemonPlan.actions.length, 0);
  assert.match(kemonPlan.reply, /doing pretty well|feeling/i);

  // 3. Punctuation-free speechAct (order vs question vs talk) and user emotions
  const orderRes = classifyUtterance('give me sadie sink images');
  assert.equal(orderRes.speechAct, 'order');

  const questionNoMark = classifyUtterance('is dhaka the capital of bangladesh');
  assert.equal(questionNoMark.speechAct, 'question');

  const qPlan = brain.heuristicPlan({
    userMessage: 'is dhaka the capital of bangladesh',
    stateSnapshot: baseState,
    memories: emptyMem,
  });
  assert.equal(qPlan.speechAct, 'question');
  assert.equal(qPlan.actions[0]?.type, 'lookup_knowledge');

  const sadTalk = classifyUtterance('im feeling really low today');
  assert.equal(sadTalk.speechAct, 'talk');
  assert.equal(sadTalk.userEmotion.emotion, 'sad');

  const sadPlan = brain.heuristicPlan({
    userMessage: 'im feeling really low today',
    stateSnapshot: baseState,
    memories: emptyMem,
  });
  assert.equal(sadPlan.speechAct, 'talk');
  assert.equal(sadPlan.userEmotion, 'sad');
  assert.equal(sadPlan.actions.length, 0);
  assert.match(sadPlan.reply, /sorry you're feeling down/i);

  const excitedPlan = brain.heuristicPlan({
    userMessage: 'omg yay i passed my exam',
    stateSnapshot: baseState,
    memories: emptyMem,
  });
  assert.equal(excitedPlan.userEmotion, 'excited');
  assert.equal(excitedPlan.actions.length, 0);
  assert.match(excitedPlan.reply, /excited|awesome/i);
});

test('Direct Google Images HTML parser & case-insensitive "sadie sink" vs "Sadie Sink" agent action behave identically', async () => {
  const sampleGoogleImgHtml = `
    <html><body>
      <script>
        AF_initDataCallback({data:[
          ["https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcABC123",225,225],
          ["https://cdn.example.com/photos/sadie-sink-2026-hd.jpg",1600,1200],
          ["https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcDEF456",225,225],
          ["https://cdn.example.com/photos/sadie-sink-premiere\\u0026size\\u003d1920.png",1080,1920]
        ]});
      </script>
    </body></html>
  `;
  const parsed = parseGoogleImagesHtml(sampleGoogleImgHtml, 'Sadie Sink');
  assert.equal(parsed.gated, false);
  assert.equal(parsed.images.length, 2);
  assert.equal(parsed.images[0].url, 'https://cdn.example.com/photos/sadie-sink-2026-hd.jpg');
  assert.equal(parsed.images[0].thumbUrl, 'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcABC123');
  assert.equal(parsed.images[0].source, 'Google Images');
  assert.equal(parsed.images[0].hd, true);
  assert.equal(parsed.images[1].url, 'https://cdn.example.com/photos/sadie-sink-premiere&size=1920.png');

  // Agent receives "give me sadie sink image" and "Give me Sadie Sink image" and extracts identical clean query
  const agent = new HumanAgent();
  const resLower = await agent.receiveUserMessage('give me sadie sink image');
  await agent.actionQueue;
  assert.equal(resLower.plan.actions[0]?.type, 'fetch_image');
  assert.equal(agent.topicContext.topic, 'Sadie Sink');
  assert.equal(agent.browser.portalLinks[0]?.name, 'Google Images');

  const offlineResLower = await searchImages('sadie sink', { limit: 1, useNetwork: false });
  const offlineResTitle = await searchImages('Sadie Sink', { limit: 1, useNetwork: false });
  assert.equal(offlineResLower.query.toLowerCase(), offlineResTitle.query.toLowerCase());
  agent.stopLoop();
});

test('Software remembers user profile, switches to new name while preserving previous name/birthday/gender, and recalls personal info', async () => {
  const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'vh-profile-'));
  const prevOffline = process.env.VIEWLIKE_OFFLINE;
  process.env.VIEWLIKE_OFFLINE = '1';
  const { app, agent } = createServerApp({ customDataDir: tmpData });
  const server = app.listen(0);
  const { port } = server.address();

  try {
    const base = `http://127.0.0.1:${port}`;

    // 1. Create account with full name "Shanjidul Islam", gender "Male", DOB "2001-05-14"
    const reg = await fetch(`${base}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Shanjidul Islam',
        gender: 'Male',
        dateOfBirth: '2001-05-14',
        email: 'shanjidul@gmail.com',
        password: 'password123',
        confirmPassword: 'password123',
      }),
    });
    assert.equal(reg.status, 200);

    const login = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'shanjidul@gmail.com', password: 'password123' }),
    });
    const loginJson = await login.json();
    assert.equal(login.status, 200);
    const token = loginJson.token;
    assert.equal(loginJson.user.name, 'Shanjidul Islam');

    // 2. User tells software his name is "Nuhin" -> software calls him Nuhin AND remembers Shanjidul Islam
    const nameChange = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-auth-token': token },
      body: JSON.stringify({ message: 'my name is Nuhin' }),
    });
    const nameChangeJson = await nameChange.json();
    assert.equal(nameChangeJson.user.name, 'Nuhin');
    assert.equal(nameChangeJson.user.originalName, 'Shanjidul Islam');
    assert.match(nameChangeJson.reply.text, /Nuhin/i);

    // 3. Greeting addresses user as "Nuhin", not "Shanjidul"
    const hiRes = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-auth-token': token },
      body: JSON.stringify({ message: 'hello' }),
    });
    const hiJson = await hiRes.json();
    assert.match(hiJson.reply.text, /Nuhin/);
    assert.doesNotMatch(hiJson.reply.text, /Shanjidul/);

    // 4. Ask for previous name -> software recalls full account-creation name "Shanjidul Islam"
    const prevNameRes = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-auth-token': token },
      body: JSON.stringify({ message: 'what was my previous name?' }),
    });
    const prevNameJson = await prevNameRes.json();
    assert.match(prevNameJson.reply.text, /Shanjidul Islam/);
    assert.match(prevNameJson.reply.text, /Nuhin/);

    // 5. Update birthday & gender and verify both current and previous values are remembered
    await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-auth-token': token },
      body: JSON.stringify({ message: 'my birth date is June 20, 2000' }),
    });
    await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-auth-token': token },
      body: JSON.stringify({ message: 'my gender is Other' }),
    });

    const curDob = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-auth-token': token },
      body: JSON.stringify({ message: 'what is my birth date?' }),
    });
    assert.match((await curDob.json()).reply.text, /June 20, 2000/);

    const prevDob = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-auth-token': token },
      body: JSON.stringify({ message: 'what was my previous birth date?' }),
    });
    assert.match((await prevDob.json()).reply.text, /May 14, 2001/);

    const curGender = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-auth-token': token },
      body: JSON.stringify({ message: 'what is my gender?' }),
    });
    assert.match((await curGender.json()).reply.text, /Other/);

    const prevGender = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-auth-token': token },
      body: JSON.stringify({ message: 'what was my previous gender?' }),
    });
    assert.match((await prevGender.json()).reply.text, /Male/);

    // 6. Share additional personal info -> remembered and recalled
    await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-auth-token': token },
      body: JSON.stringify({ message: 'I live in Dhaka and my favorite color is cyan' }),
    });

    const whereRes = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-auth-token': token },
      body: JSON.stringify({ message: 'where do i live?' }),
    });
    assert.match((await whereRes.json()).reply.text, /Dhaka/);

    const allInfoRes = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-auth-token': token },
      body: JSON.stringify({ message: 'what do you know about me?' }),
    });
    const allInfoText = (await allInfoRes.json()).reply.text;
    assert.match(allInfoText, /Nuhin/);
    assert.match(allInfoText, /Shanjidul Islam/);
    assert.match(allInfoText, /Dhaka/);
    assert.match(allInfoText, /cyan/i);
  } finally {
    agent.stopLoop();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpData, { recursive: true, force: true });
    if (prevOffline === undefined) delete process.env.VIEWLIKE_OFFLINE;
    else process.env.VIEWLIKE_OFFLINE = prevOffline;
  }
});

test('User identity ("Your name is ...", "You are ..."), combined/single info asks, and software self-info replies work cleanly', async () => {
  const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'vh-self-'));
  const prevOffline = process.env.VIEWLIKE_OFFLINE;
  process.env.VIEWLIKE_OFFLINE = '1';
  const { app, agent } = createServerApp({ customDataDir: tmpData });
  const server = app.listen(0);
  const { port } = server.address();

  try {
    const base = `http://127.0.0.1:${port}`;
    await fetch(`${base}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Shanjidul',
        gender: 'Male',
        dateOfBirth: '2001-05-14',
        email: 'shanjidul2@gmail.com',
        password: 'password123',
        confirmPassword: 'password123',
      }),
    });
    const login = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'shanjidul2@gmail.com', password: 'password123' }),
    });
    const token = (await login.json()).token;

    // 1. "what is my name?" -> "Your name is Shanjidul."
    const myNameRes = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-auth-token': token },
      body: JSON.stringify({ message: 'what is my name?' }),
    });
    assert.equal((await myNameRes.json()).reply.text, 'Your name is Shanjidul.');

    // 2. "who am I?" -> "You are Shanjidul."
    const whoAmIRes = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-auth-token': token },
      body: JSON.stringify({ message: 'who am I?' }),
    });
    assert.equal((await whoAmIRes.json()).reply.text, 'You are Shanjidul.');

    // 3. Single-chat multi-field ask ("what is my name, age, and gender?")
    const comboRes = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-auth-token': token },
      body: JSON.stringify({ message: 'what is my name, age, and gender?' }),
    });
    const comboText = (await comboRes.json()).reply.text;
    assert.match(comboText, /Shanjidul/);
    assert.match(comboText, /years old/i);
    assert.match(comboText, /Male/);

    // 4. Software self-info questions ("what is your name?", "who are you?", "what is your gender?", "what is your age?")
    const botNameRes = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-auth-token': token },
      body: JSON.stringify({ message: 'what is your name?' }),
    });
    assert.equal((await botNameRes.json()).reply.text, 'My name is Saide.');

    const botGenderRes = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-auth-token': token },
      body: JSON.stringify({ message: 'what is your gender?' }),
    });
    const botGenderJson = await botGenderRes.json();
    assert.equal(botGenderJson.plan.actions.length, 0);
    assert.match(botGenderJson.reply.text, /Female|Male/i);

    const botAgeRes = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-auth-token': token },
      body: JSON.stringify({ message: 'what is your age?' }),
    });
    const botAgeJson = await botAgeRes.json();
    assert.equal(botAgeJson.plan.actions.length, 0);
    assert.match(botAgeJson.reply.text, /digital human/i);
  } finally {
    agent.stopLoop();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpData, { recursive: true, force: true });
    if (prevOffline === undefined) delete process.env.VIEWLIKE_OFFLINE;
    else process.env.VIEWLIKE_OFFLINE = prevOffline;
  }
});

test('User Behavior, Mentality & Interest Analytics track chats/views and answer behavior & interest queries', async () => {
  const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'vh-behavior-'));
  const prevOffline = process.env.VIEWLIKE_OFFLINE;
  process.env.VIEWLIKE_OFFLINE = '1';
  const { app, agent } = createServerApp({ customDataDir: tmpData });
  const server = app.listen(0);
  const { port } = server.address();

  try {
    const base = `http://127.0.0.1:${port}`;
    await fetch(`${base}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Shanjidul',
        gender: 'Male',
        dateOfBirth: '2001-05-14',
        email: 'behavior@gmail.com',
        password: 'password123',
        confirmPassword: 'password123',
      }),
    });
    const login = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'behavior@gmail.com', password: 'password123' }),
    });
    const token = (await login.json()).token;

    // 1. User interacts with repeated image searches, views, and positive/curious messages
    await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-auth-token': token },
      body: JSON.stringify({ message: 'give me 3 sadie sink images' }),
    });
    await agent.actionQueue;

    await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-auth-token': token },
      body: JSON.stringify({ message: 'give me 4 more' }),
    });
    await agent.actionQueue;

    await fetch(`${base}/api/behavior/view`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-auth-token': token },
      body: JSON.stringify({ topic: 'Sadie Sink', kind: 'image', count: 2 }),
    });

    await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-auth-token': token },
      body: JSON.stringify({ message: 'i am super excited today!' }),
    });

    // 2. Ask what user looks at / shows interest in most
    const interestRes = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-auth-token': token },
      body: JSON.stringify({ message: 'what do i look at most?' }),
    });
    const interestJson = await interestRes.json();
    assert.match(interestJson.reply.text, /Images & Visuals/i);
    assert.match(interestJson.reply.text, /Sadie Sink/i);

    // 3. Ask for behavior & mentality analysis
    const behaviorRes = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-auth-token': token },
      body: JSON.stringify({ message: 'analyze my behavior and mentality' }),
    });
    const behaviorJson = await behaviorRes.json();
    assert.ok(behaviorJson.behaviorAnalysis);
    assert.ok(behaviorJson.behaviorAnalysis.totalMessages >= 3);
    assert.equal(behaviorJson.behaviorAnalysis.topInterests[0].topic, 'Sadie Sink');
    assert.match(behaviorJson.reply.text, /Curiosity:|Directness:|Positivity:/i);

    // 4. Snapshot exposes live behaviorAnalysis for UI dashboard
    const stateRes = await fetch(`${base}/api/state`);
    const stateJson = await stateRes.json();
    assert.ok(stateJson.behaviorAnalysis);
    assert.equal(stateJson.behaviorAnalysis.topInterests[0].topic, 'Sadie Sink');
  } finally {
    agent.stopLoop();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpData, { recursive: true, force: true });
    if (prevOffline === undefined) delete process.env.VIEWLIKE_OFFLINE;
    else process.env.VIEWLIKE_OFFLINE = prevOffline;
  }
});
