import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	buildRenderPrompt,
	defaultIdeaDrafts,
	describeScene,
	normalizeIdeas,
	normalizeSceneSummary
} from '../src/ai/prompts.js';
import { BRANCH_TYPES, type SceneSummary } from '@hardlypanels/shared';

const summary: SceneSummary = {
	characters: ['Mara', 'the courier'],
	setting: 'rain-soaked rooftop',
	visible_actions: 'Mara grabs the case from the courier',
	emotional_state: 'urgent suspicion',
	style: 'inked noir comic, heavy shadows',
	camera: 'low-angle close-up',
	continuity_notes: 'same coats, same palette',
	likely_story_context: 'A handoff went wrong'
};

test('normalizeSceneSummary fills defaults and accepts aliases', () => {
	const out = normalizeSceneSummary({
		characters: 'Mara; the courier',
		setting: 'a rooftop',
		visibleActions: 'running',
		emotionalState: 'fear',
		camera: 'wide shot'
	});
	assert.deepEqual(out.characters, ['Mara', 'the courier']);
	assert.equal(out.visible_actions, 'running');
	assert.equal(out.emotional_state, 'fear');
	assert.equal(out.camera, 'wide shot');
	assert.ok(out.style.length > 0);
	assert.ok(out.continuity_notes.length > 0);
	assert.ok(out.likely_story_context.length > 0);

	const empty = normalizeSceneSummary(null);
	assert.deepEqual(empty.characters, []);
	assert.ok(empty.setting.length > 0);
});

test('normalizeIdeas returns three varied types from the expanded set', () => {
	const ideas = normalizeIdeas({ ideas: [{ type: 'twist', title: 'The case is empty', description: 'She opens it.' }] }, undefined, summary);
	assert.equal(ideas.length, 3);
	assert.equal(ideas[0].branchType, 'twist');
	assert.equal(ideas[0].title, 'The case is empty');
	assert.equal(ideas[0].description, 'She opens it.');
	assert.equal(new Set(ideas.map((i) => i.branchType)).size, 3);
	assert.ok(ideas.every((i) => (BRANCH_TYPES as readonly string[]).includes(i.branchType)));
	assert.ok(ideas[1].description.length > 0);
	assert.ok(ideas[2].description.length > 0);

	const fromGarbage = normalizeIdeas('not json', 'make it funny', summary);
	assert.equal(fromGarbage.length, 3);
	assert.equal(new Set(fromGarbage.map((i) => i.branchType)).size, 3);
	assert.ok(fromGarbage.every((i) => i.description.length > 0 && i.title.length > 0));
});

test('defaultIdeaDrafts honours a user direction in the ideas and varies batches', () => {
	const drafts = defaultIdeaDrafts(summary, 'make it suspenseful');
	assert.equal(drafts.length, 3);
	assert.ok(drafts.some((d) => /suspenseful/i.test(d.description) || /suspenseful/i.test(d.tone)));
	const more = defaultIdeaDrafts(summary, 'make it suspenseful', 'after', { existingCount: 3 });
	assert.equal(more.length, 3);
	assert.ok(more.every((draft) => !drafts.some((first) => first.branchType === draft.branchType)));
});

test('buildRenderPrompt carries scene continuity, the idea and extra direction', () => {
	const prompt = buildRenderPrompt({
		summary,
		idea: { branchType: 'drama', title: 'The case pops open', description: 'The latch snaps.', tone: 'shock', shotSuggestion: 'extreme close-up' },
		extraDirection: 'no new characters'
	});
	assert.match(prompt, /rain-soaked rooftop/);
	assert.match(prompt, /Mara/);
	assert.match(prompt, /The case pops open/);
	assert.match(prompt, /The latch snaps\./);
	assert.match(prompt, /no new characters/);
	assert.match(prompt, /continu/i);
});

test('describeScene lists every summary field', () => {
	const text = describeScene(summary);
	for (const value of ['Mara, the courier', 'rain-soaked rooftop', 'low-angle close-up', 'A handoff went wrong']) {
		assert.ok(text.includes(value), `expected describeScene to include ${value}`);
	}
});

test('placement rejects malformed lines and keeps pre-lettered panels silent', () => {
	const line = { kind: 'speech', text: 'Wait!', speaker: 'Mara', x: 25, y: 20, tx: 65, ty: 45 };
	const placement = { letters: [line, {...line, x: -8}, null], avoid: [{x:20,y:20,w:10,h:10}], style:'manga' };
	const read = normalizeSceneSummary({ placement });
	assert.equal(read.placement?.letters.length, 1);
	assert.equal(read.placement?.style, 'manga');
	assert.equal(read.placement?.avoid.length, 1);
	const existing = normalizeSceneSummary({ placement: {...placement,existing:true} });
	assert.deepEqual(existing.placement?.letters, []);
	assert.equal(existing.placement?.style, 'webtoon');
});
