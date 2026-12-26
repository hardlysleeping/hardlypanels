import {
	readPlacement,
	BRANCH_META,
	BRANCH_TYPES,
	type BranchType,
	type CoreBranchType,
	type GenerationDirection,
	type SceneSummary,
	type StoryFormat
} from '@hardlypanels/shared';

export interface IdeaDraft {
	branchType: BranchType;
	title: string;
	description: string;
	tone: string;
	shotSuggestion: string;
}

export interface StoryBibleInput {
	stylePrompt: string;
	cast: string[];
}

export interface NormalizeIdeasOptions {
	/** Validate the raw output has natural, drama and twist ideas with titles+descriptions. */
	strict?: boolean;
	direction?: GenerationDirection;
}

function asString(value: unknown, fallback = ''): string {
	if (typeof value === 'string') return value.trim();
	if (Array.isArray(value)) return value.map((v) => String(v)).join(', ').trim();
	if (typeof value === 'number') return String(value);
	return fallback;
}

export function normalizeSceneSummary(raw: unknown): SceneSummary {
	const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
	const charactersRaw = obj.characters;
	const characters = Array.isArray(charactersRaw)
		? charactersRaw.map((c) => asString(c)).filter(Boolean).slice(0, 8)
		: asString(charactersRaw)
				.split(/[,;]/)
				.map((c) => c.trim())
				.filter(Boolean)
				.slice(0, 8);

	return {
		characters,
		placement: readPlacement(obj.placement),
		storyThreads: asString(obj.storyThreads).slice(0,300),
		setting: asString(obj.setting, 'Unclear setting'),
		visible_actions: asString(obj.visible_actions ?? obj.visibleActions, 'A character caught mid-action'),
		emotional_state: asString(obj.emotional_state ?? obj.emotionalState, 'Tense, anticipating'),
		style: asString(obj.style, 'Inked comic art with bold shadows'),
		camera: asString(obj.camera, 'Medium shot'),
		continuity_notes: asString(obj.continuity_notes ?? obj.continuityNotes, 'Keep the same characters, outfits, palette and line style'),
		likely_story_context: asString(obj.likely_story_context ?? obj.likelyStoryContext, 'The story is at a turning point')
	};
}

export function describeScene(summary: SceneSummary): string {
	return [
		`Characters: ${summary.characters.length ? summary.characters.join(', ') : 'one lead figure'}`,
		`Setting: ${summary.setting}`,
		`Visible action: ${summary.visible_actions}`,
		`Emotional state: ${summary.emotional_state}`,
		`Art style: ${summary.style}`,
		`Camera: ${summary.camera}`,
		`Continuity notes: ${summary.continuity_notes}`,
		`Likely story context: ${summary.likely_story_context}`
	].join('\n');
}

export function analysisSystemPrompt(): string {
	return [
		'You are a comic editor reading a comic panel or page. For a page, follow the panels in reading order and identify the final visible action for continuity. Use whole-page coordinates for all lettering.',
		'First read what is actually visible in the image. Describe only what is visible or strongly implied, using concrete visual descriptors another artist needs for continuity.',
		'Identify:',
		'- the actual scene/setting and time of day',
		'- every character with specific identifying visual descriptors: hair color/style, apparent age, build, clothing/outfit, and distinguishing traits (never generic names or roles alone)',
		'- their visible actions and poses',
		'- the emotional state and mood',
		'- the art style: linework, palette, lighting, texture',
		'- camera framing and angle',
		'- continuity notes for keeping faces, hair, build and outfits consistent',
		'- the likely story context or beat this panel represents',
		'Return strict JSON with exactly these keys:',
		'{"characters": string[], "setting": string, "visible_actions": string, "emotional_state": string, "style": string, "camera": string, "continuity_notes": string, "likely_story_context": string, "storyThreads": string, "placement":{"style":"webtoon|classic|manga|cinematic","existing":boolean,"avoid":[{"x":number,"y":number,"w":number,"h":number}],"letters":[{"kind":"speech|caption|thought|effect","speaker":string,"text":string,"x":number,"y":number,"tx":number,"ty":number}]}}',
		'In storyThreads summarize unresolved stakes and motivations, including visible dialogue. Do not invent backstory.',
		'Choose a matching framing preset. Webtoon is borderless, classic is ink with a white gutter, manga has thin black rules, cinematic adds 7 percent top and bottom bars. Use webtoon if a frame would hide details or art is already framed.',
		'Plan optional lettering separately. All coordinates are percentages 0 to 100 from top left. Mark faces, key actions and existing text as avoid rectangles x,y (top left), width w, height h.',
		'If already lettered set existing true and return empty letters. Prefer silence when appropriate. Otherwise write 1 or 2 natural lines under 12 words grounded in this beat, in reading order. Use x,y for balloon center in negative space and tx,ty for speaker mouth. Use captions if speaker uncertain. Do not describe the image in dialogue.',
		'The "style" value should be a reusable locked art-style description (linework, palette, lighting).',
		'The "characters" entries should each be a full visual descriptor of one recurring character.',
		'No markdown, no commentary.'
	].join('\n');
}

export function analysisUserPrompt(note?: string): string {
	const base = 'Analyze this comic panel for continuity and story context. Read the actual image first.';
	return note ? `${base}\nThe user added this direction: ${note}` : base;
}

export function branchSystemPrompt(direction: GenerationDirection = 'after'): string {
	const dir: GenerationDirection = direction === 'before' ? 'before' : 'after';
	const moment = dir === 'before' ? 'immediately BEFORE the current comic panel (leading into it)' : 'immediately AFTER the current comic panel';
	const verb = dir === 'before' ? 'previous-panel' : 'next-panel';
	return [
		`You are a comic story breaker proposing what happens in the panel ${moment}.`,
		'The current panel has already been read by a vision model; work from its summary and continuity notes.',
		`Invent three clearly different, visual, renderable ${verb} ideas. Each idea must use a DIFFERENT type chosen from the list below, and different batches should vary the types so the options feel genuinely different:`,
		'- natural: the most likely continuing beat',
		'- drama: an emotionally heightened reaction',
		'- twist: a surprise, reveal or interruption',
		'- action: movement, chase or confrontation',
		'- mystery: a clue, question or hidden detail',
		'- comedy: a lighter beat, joke or awkward mishap',
		'Vary outcomes, not just tone. Carry forward unresolved stakes, respect motivations and previously spoken lines. Vary shot scale and angle. Honor pacing and allow quiet beats.',
		'If the user has already been shown ideas, do not repeat or rephrase them.',
		`Each idea must describe ONE new panel image (action, framing, emotional beat), never a full page or dialogue scene.`,
		'Return strict JSON: {"ideas":[{"type":"natural|drama|twist|action|mystery|comedy","title":string,"description":string,"tone":string,"shot":string}]}',
		'Titles max 6 words. Descriptions 1–2 sentences, visual and concrete. No markdown, no commentary.'
	].join('\n');
}

function bibleBlock(bible?: StoryBibleInput): string[] {
	const stylePrompt = bible?.stylePrompt?.trim() ?? '';
	const cast = (bible?.cast ?? []).map((member) => member.trim()).filter(Boolean);
	if (!stylePrompt && cast.length === 0) return [];
	const lines = ['STORY BIBLE (locked continuity — never redesign the cast):'];
	if (stylePrompt) lines.push(`Style prompt: ${stylePrompt}`);
	if (cast.length > 0) {
		lines.push('Cast:');
		for (const member of cast) lines.push(`- ${member}`);
	}
	lines.push('Keep recurring character faces, hair, build, outfits and ages exactly consistent.');
	lines.push('Keep the same linework, palette and lighting as the rest of the story.');
	return lines;
}

export function branchUserPrompt(
	summary: SceneSummary,
	instruction?: string,
	opts: {
		direction?: GenerationDirection;
		history?: string[];
		bible?: StoryBibleInput;
		existingIdeas?: Array<{ branchType?: string; title?: string; description: string }>;
	} = {}
): string {
	const direction = opts.direction === 'before' ? 'before' : 'after';
	const lines = [`Current panel summary:\n${describeScene(summary)}`];
	const bible = bibleBlock(opts.bible);
	if (bible.length > 0) lines.push('', ...bible);
	const history = (opts.history ?? []).map((line) => line.trim()).filter(Boolean);
	if (history.length > 0) {
		lines.push('', 'Previous story beats (oldest first):');
		for (const line of history) lines.push(`- ${line}`);
	}
	const existing = (opts.existingIdeas ?? []).filter((idea) => idea.description?.trim());
	if (existing.length > 0) {
		lines.push('', 'Already shown — do not repeat or rephrase these options:');
		for (const idea of existing.slice(-12)) {
			lines.push(`- [${idea.branchType ?? 'idea'}] ${idea.title?.trim() || 'Untitled'}: ${idea.description.trim()}`);
		}
	}
	if (instruction) {
		lines.push(
			'',
			direction === 'before'
				? `User direction for the panel before this one: ${instruction}`
				: `User direction for the next panel: ${instruction}`
		);
	}
	const types = 'natural, drama, twist, action, mystery, comedy';
	lines.push(
		'',
		direction === 'before'
			? existing.length > 0
				? `Give three MORE previous-panel ideas, each using a DIFFERENT type from ${types}, and do not repeat the options already shown.`
				: `Give three previous-panel ideas, each using a DIFFERENT type chosen from ${types}.`
			: existing.length > 0
				? `Give three MORE next-panel ideas, each using a DIFFERENT type from ${types}, and do not repeat the options already shown.`
				: `Give three next-panel ideas, each using a DIFFERENT type chosen from ${types}.`
	);
	return lines.join('\n');
}

export class IdeaValidationError extends Error {
	readonly kind: 'duplicate' | 'incomplete';
	constructor(kind: 'duplicate' | 'incomplete', message: string) {
		super(message);
		this.name = 'IdeaValidationError';
		this.kind = kind;
	}
}

function comparisonText(value: string): string {
	return value
		.toLowerCase()
		.normalize('NFKD')
		.replace(/[\u0300-\u036f]/g, '')
		.replace(/[^\p{L}\p{N}]+/gu, ' ')
		.trim();
}

export function isDuplicateIdea(
	candidate: { title?: string; description?: string },
	existing: Array<{ title?: string; description?: string }>
): boolean {
	const title = comparisonText(candidate.title ?? '');
	const description = comparisonText(candidate.description ?? '');
	const combined = `${title} ${description}`.trim();
	return existing.some((item) => {
		const otherTitle = comparisonText(item.title ?? '');
		const otherDescription = comparisonText(item.description ?? '');
		if (title && otherTitle && title === otherTitle) return true;
		if (description && otherDescription && description === otherDescription) return true;
		const otherCombined = `${otherTitle} ${otherDescription}`.trim();
		return !!combined && combined === otherCombined;
	});
}

export function rerollSystemPrompt(): string {
	return [
		'You are a comic story breaker re-rolling ONE branch idea card.',
		'Keep the same branch type and the same direction (before or after the current panel).',
		'Invent exactly ONE genuinely fresh, visual, renderable single-panel idea.',
		'Never repeat or paraphrase the current take or any earlier take or alternate option supplied. Change the outcome, action, reveal or framing — not just a few words.',
		'Vary shot scale and angle. Respect continuity, motivations and unresolved stakes.',
		'Return strict JSON: {"idea":{"type":"natural|drama|twist|action|mystery|comedy","title":string,"description":string,"tone":string,"shot":string}}',
		'Titles max 6 words. Description is 1–2 sentences, visual and concrete. No markdown, no commentary.'
	].join('\n');
}

export function rerollUserPrompt(input: {
	summary: SceneSummary;
	idea: { branchType: BranchType; title: string; description: string; direction?: GenerationDirection };
	avoidIdeas?: Array<{ branchType?: string; title?: string; description?: string }>;
	instruction?: string;
	history?: string[];
	bible?: StoryBibleInput;
}): string {
	const direction: GenerationDirection = input.idea.direction === 'before' ? 'before' : 'after';
	const lines = [`Current panel summary:\n${describeScene(input.summary)}`];
	const bible = bibleBlock(input.bible);
	if (bible.length > 0) lines.push('', ...bible);
	const history = (input.history ?? []).map((line) => line.trim()).filter(Boolean);
	if (history.length > 0) {
		lines.push('', 'Previous story beats (oldest first):');
		for (const line of history) lines.push(`- ${line}`);
	}
	lines.push(
		'',
		`Current card: [${input.idea.branchType}] ${input.idea.title} — ${input.idea.description}`,
		`Re-roll this ${input.idea.branchType} card with a genuinely different ${direction === 'before' ? 'previous-panel' : 'next-panel'} idea.`
	);
	const avoid = (input.avoidIdeas ?? []).filter((idea) => idea.title?.trim() || idea.description?.trim());
	if (avoid.length > 0) {
		lines.push('', 'Every take and option already used — never repeat, rewrite or paraphrase any of these:');
		for (const idea of avoid.slice(-30)) {
			lines.push(`- [${idea.branchType ?? 'idea'}] ${idea.title?.trim() || 'Untitled'}: ${idea.description?.trim() ?? ''}`);
		}
	}
	if (input.instruction) {
		lines.push('', `User direction for this panel: ${input.instruction}`);
	}
	lines.push('', 'Return exactly one replacement idea of the SAME branch type. Do not return a list.');
	return lines.join('\n');
}

export function normalizeRerollIdea(
	raw: unknown,
	opts: {
		expectedType: CoreBranchType;
		summary: SceneSummary;
		avoidIdeas?: Array<{ title?: string; description?: string }>;
	}
): IdeaDraft {
	const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
	const nested = obj && obj.idea && typeof obj.idea === 'object' ? (obj.idea as Record<string, unknown>) : null;
	const fromIdeas = obj && Array.isArray(obj.ideas) ? obj.ideas : null;
	const listRaw = nested ? [nested] : fromIdeas ?? (Array.isArray(raw) ? raw : obj ? [obj] : []);
	const avoid = opts.avoidIdeas ?? [];
	let sawDuplicate = false;
	for (const item of listRaw) {
		const it = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
		const typeRaw = asString(it.type ?? it.branchType ?? it.branch_type).toLowerCase();
		if (typeRaw && typeRaw !== opts.expectedType) continue;
		const title = asString(it.title ?? it.name).slice(0, 60);
		const description = asString(it.description ?? it.detail).slice(0, 400);
		if (!title || !description) continue;
		if (isDuplicateIdea({ title, description }, avoid)) {
			sawDuplicate = true;
			continue;
		}
		const meta = BRANCH_META[opts.expectedType];
		return {
			branchType: opts.expectedType,
			title: title.trim(),
			description: description.trim(),
			tone: (asString(it.tone) || meta.label.toLowerCase()).slice(0, 40).trim(),
			shotSuggestion: (asString(it.shot ?? it.shotSuggestion ?? it.shot_suggestion) || opts.summary.camera || 'medium shot')
				.slice(0, 60)
				.trim()
		};
	}
	if (sawDuplicate) {
		throw new IdeaValidationError(
			'duplicate',
			'The idea model repeated an earlier take. Tap the die to try again.'
		);
	}
	throw new IdeaValidationError(
		'incomplete',
		`The idea model did not return a complete ${BRANCH_META[opts.expectedType].label.toLowerCase()} idea. Tap the die to try again.`
	);
}

const REROLL_ANGLES = [
	'push the reaction closer and let the background fall away',
	'open on the consequence before revealing who caused it',
	'shift the blocking to the opposite side of the frame',
	'turn the quiet detail into the thing everyone notices',
	'cut to the moment just after the decision lands',
	'widen the shot and use the space around the figure as pressure',
	'catch the expression a half-second before the obvious reaction'
];

export function defaultRerollDraft(
	summary: SceneSummary,
	type: CoreBranchType,
	instruction: string,
	direction: GenerationDirection,
	avoidIdeas: Array<{ title?: string; description?: string }> = []
): IdeaDraft {
	const base = draftForType(type, summary, instruction, direction);
	let take = Math.max(2, avoidIdeas.length + 1);
	for (let step = 0; step < 5000; step += 1, take += 1) {
		const angle = REROLL_ANGLES[(take - 2) % REROLL_ANGLES.length];
		const candidate: IdeaDraft = {
			...base,
			title: `${base.title} · ${take}`.slice(0, 60),
			description: `${base.description.replace(/\s*\(variation \d+\)\.?$/i, '').replace(/\.?$/, '.')} Take ${take}: ${angle}.`.slice(0, 400)
		};
		if (!isDuplicateIdea(candidate, avoidIdeas)) return candidate;
	}
	return {
		...base,
		title: `${base.title} · fresh ${take}`.slice(0, 60),
		description: `${base.description} Take ${take}.`.slice(0, 400)
	};
}

const DEFAULT_IDEA_ROTATION: readonly CoreBranchType[] = [
	'natural',
	'action',
	'mystery',
	'drama',
	'twist',
	'comedy'
];

function draftForType(
	type: CoreBranchType,
	summary: SceneSummary,
	instruction: string,
	direction: GenerationDirection,
	variation = ''
): IdeaDraft {
	const lead = summary.characters[0] || 'the lead character';
	const place = summary.setting || 'the scene';
	const mood = (summary.emotional_state || 'tense').toLowerCase();
	const extra = instruction ? ` (${instruction})` : '';
	const tail = `${extra}${variation}`;
	const dir: GenerationDirection = direction === 'before' ? 'before' : 'after';
	const whenBefore = dir === 'before';
	const camera = summary.camera || 'medium shot';

	switch (type) {
		case 'natural':
			return {
				branchType: 'natural',
				title: whenBefore ? 'Just before this' : 'The next step forward',
				description: whenBefore
					? `${lead} approaches ${place} in the moment just before this panel, carrying the ${mood} beat forward${tail}.`
					: `${lead} moves ahead in ${place}, carrying the ${mood} beat one step further${tail}.`,
				tone: 'steady',
				shotSuggestion: camera
			};
		case 'drama':
			return {
				branchType: 'drama',
				title: whenBefore ? 'Tension builds before' : 'Everything sharpens',
				description: whenBefore
					? `A charged close-up in ${place}: ${lead}'s ${mood} reaction sharpens just before this panel, shadows closing in${tail}.`
					: `A charged close-up in ${place}: ${lead}'s ${mood} reaction is pushed to its edge, shadows closing in${tail}.`,
				tone: 'heightened',
				shotSuggestion: 'close-up reaction shot'
			};
		case 'twist':
			return {
				branchType: 'twist',
				title: whenBefore ? 'The setup before' : 'Something is off',
				description: whenBefore
					? `An unexpected detail in ${place} sets up the moment that leads into this panel${tail}.`
					: `An unexpected detail in ${place} breaks the moment — a reveal that changes what ${lead} thought was happening${tail}.`,
				tone: 'unsettling',
				shotSuggestion: whenBefore ? 'over-the-shoulder lead-in' : 'over-the-shoulder reveal'
			};
		case 'action':
			return {
				branchType: 'action',
				title: whenBefore ? 'The rush before' : 'Sudden movement',
				description: whenBefore
					? `${lead} bursts into motion in ${place}, the fast run-up that lands right before this panel${tail}.`
					: `${lead} bursts into motion in ${place} — a sudden chase, clash or urgent escape${tail}.`,
				tone: 'punchy',
				shotSuggestion: 'wide dynamic action shot'
			};
		case 'mystery':
			return {
				branchType: 'mystery',
				title: whenBefore ? 'A quiet clue before' : 'A hidden detail',
				description: whenBefore
					? `A subtle clue surfaces in ${place}, hinting at the moment that leads into this panel${tail}.`
					: `A subtle clue surfaces in ${place}, raising a question about what happens next${tail}.`,
				tone: 'curious',
				shotSuggestion: 'insert close-up on the clue'
			};
		case 'comedy':
			return {
				branchType: 'comedy',
				title: whenBefore ? 'Awkward beat before' : 'The awkward beat',
				description: whenBefore
					? `The mood turns light in ${place}: ${lead} hits an awkward mishap or dry joke just before this panel${tail}.`
					: `The mood turns light in ${place}: ${lead} hits an awkward mishap or dry joke right after the tension${tail}.`,
				tone: 'wry',
				shotSuggestion: 'medium reaction shot'
			};
	}
}

function defaultDraftPool(
	summary: SceneSummary,
	instruction: string,
	direction: GenerationDirection,
	variation = ''
): IdeaDraft[] {
	return DEFAULT_IDEA_ROTATION.map((type) => draftForType(type, summary, instruction, direction, variation));
}

export function defaultIdeaDrafts(
	summary: SceneSummary,
	instruction?: string,
	direction: GenerationDirection = 'after',
	opts: { existingCount?: number } = {}
): IdeaDraft[] {
	const existingCount = Math.max(0, opts.existingCount ?? 0);
	const start = existingCount % DEFAULT_IDEA_ROTATION.length;
	const round = Math.floor(existingCount / DEFAULT_IDEA_ROTATION.length);
	const variation = round > 0 ? ` (variation ${round + 1})` : '';
	return [0, 1, 2].map((offset) => {
		const type = DEFAULT_IDEA_ROTATION[(start + offset) % DEFAULT_IDEA_ROTATION.length];
		return draftForType(type, summary, instruction ?? '', direction, variation);
	});
}

/**
 * Coerce model output into three ideas, preserving the model's variety of types.
 * In strict mode the raw output must include three distinct idea types from
 * BRANCH_TYPES with non-empty, unique titles and descriptions; otherwise a
 * friendly error is thrown instead of silently substituting placeholders.
 */
export function normalizeIdeas(
	raw: unknown,
	instruction?: string,
	fallbackSummary?: SceneSummary,
	opts: NormalizeIdeasOptions & { excludeDescriptions?: string[] } = {}
): IdeaDraft[] {
	const direction: GenerationDirection = opts.direction === 'before' ? 'before' : 'after';
	const summary = fallbackSummary ?? normalizeSceneSummary({});
	const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
	const listRaw = Array.isArray(raw) ? raw : obj && Array.isArray(obj.ideas) ? obj.ideas : [];
	const exclude = new Set(
		(opts.excludeDescriptions ?? [])
			.map((item) => item.trim().toLowerCase())
			.filter(Boolean)
	);

	const candidates: IdeaDraft[] = [];
	const seenTypes = new Set<CoreBranchType>();
	const seenDescriptions = new Set<string>();
	for (const item of listRaw) {
		const it = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
		const typeRaw = asString(it.type ?? it.branchType ?? it.branch_type).toLowerCase();
		if (!(BRANCH_TYPES as readonly string[]).includes(typeRaw)) continue;
		const type = typeRaw as CoreBranchType;
		if (seenTypes.has(type)) continue;
		const title = asString(it.title ?? it.name).slice(0, 60);
		const description = asString(it.description ?? it.detail).slice(0, 400);
		if (!title || !description) continue;
		const descriptionKey = description.toLowerCase();
		if (exclude.has(descriptionKey) || seenDescriptions.has(descriptionKey)) continue;
		seenTypes.add(type);
		seenDescriptions.add(descriptionKey);
		candidates.push({
			branchType: type,
			title,
			description,
			tone: asString(it.tone).slice(0, 40),
			shotSuggestion: asString(it.shot ?? it.shotSuggestion ?? it.shot_suggestion).slice(0, 60)
		});
	}

	if (opts.strict) {
		if (candidates.length < 3) {
			throw new Error(
				'The idea model returned an incomplete response. It must include three distinct ideas using different types (natural, drama, twist, action, mystery or comedy), each with a non-empty title and description, and without repeating options already shown. Please try again.'
			);
		}
		return candidates.slice(0, 3).map((candidate) => {
			const meta = BRANCH_META[candidate.branchType as CoreBranchType];
			return {
				branchType: candidate.branchType,
				title: candidate.title.trim(),
				description: candidate.description.trim(),
				tone: (candidate.tone || meta.label.toLowerCase()).trim(),
				shotSuggestion: (candidate.shotSuggestion || summary.camera || 'medium shot').trim()
			};
		});
	}

	const picked = candidates.slice(0, 3);
	if (picked.length < 3) {
		const pool = defaultDraftPool(summary, instruction ?? '', direction);
		for (const filler of pool) {
			if (picked.length >= 3) break;
			if (picked.some((idea) => idea.branchType === filler.branchType)) continue;
			if (picked.some((idea) => idea.description.toLowerCase() === filler.description.toLowerCase())) continue;
			picked.push(filler);
		}
		// Last resort if the model output left no usable types at all.
		for (const filler of pool) {
			if (picked.length >= 3) break;
			if (picked.includes(filler)) continue;
			picked.push(filler);
		}
	}
	return picked.slice(0, 3).map((idea) => {
		const meta = BRANCH_META[idea.branchType as CoreBranchType];
		return {
			branchType: idea.branchType,
			title: (idea.title || meta.label).trim(),
			description: idea.description.trim(),
			tone: (idea.tone || meta.label.toLowerCase()).trim(),
			shotSuggestion: (idea.shotSuggestion || summary.camera || 'medium shot').trim()
		};
	});
}

export function buildRenderPrompt(input: {
	summary: SceneSummary;
	idea: Pick<IdeaDraft, 'branchType' | 'title' | 'description' | 'tone' | 'shotSuggestion'>;
	extraDirection?: string;
	hasReferenceImage?: boolean;
	direction?: GenerationDirection;
	bible?: StoryBibleInput;
	format?: StoryFormat;
	pageCount?: number;
}): string {
	const { summary, idea, extraDirection, hasReferenceImage } = input;
	const direction: GenerationDirection = input.direction === 'before' ? 'before' : 'after';
	const format: StoryFormat = input.format === 'webtoon' ? 'webtoon' : 'panel';
	const branchType = idea.branchType;
	const meta =
		branchType !== 'custom' && branchType in BRANCH_META
			? BRANCH_META[branchType as CoreBranchType]
			: { label: 'Custom', blurb: 'Your custom direction' };

	const multi = input.pageCount && input.pageCount > 1;
	const opening = multi
		? `Break one story beat into ${input.pageCount} consecutive moments immediately ${direction.toUpperCase()} the attached artwork. Draw just the requested moment.`
		: direction === 'before'
			? 'Continue this comic in ONE new single comic panel immediately BEFORE the attached reference panel, leading directly into it.'
			: 'Continue this comic in ONE new single comic panel immediately AFTER the attached reference panel.';
	const referenceLine =
		direction === 'before'
			? 'Use the reference image as the panel that comes next. The new panel must lead into it: keep the exact same art style, character identity, outfit, setting and emotional continuity, and set up exactly ONE beat before it.'
			: 'Use the reference image as the previous panel. Keep the exact same art style, character identity, outfit, setting and emotional continuity. Advance the story by exactly ONE beat.';

	const lines: string[] = [
		opening,
		'Draw clean artwork only. No lettering, text, captions, speech balloons, sound effects, borders or gutters. Leave some natural negative space for later lettering.',
		multi ? 'Match the characters, outfits, setting and art style of the source. Treat the described beat as the arc of the whole sequence.' : referenceLine,
		'',
		`Continuity from the ${direction === 'before' ? 'next/current' : 'previous'} panel:\n${describeScene(summary)}`,
		''
	];

	const bible = bibleBlock(input.bible);
	if (bible.length > 0) {
		lines.push(...bible, '');
	}

	if (format === 'webtoon') {
		lines.push(
			'Format: vertical webtoon panel — tall portrait composition, edge-to-edge color, designed to stack seamlessly with the reference panel. No gutters, no outer border, no page margins.',
			''
		);
	}

	lines.push(
		direction === 'before'
			? `Previous beat (${meta.label} — ${idea.title}): ${idea.description}`
			: `Next beat (${meta.label} — ${idea.title}): ${idea.description}`,
		`Tone: ${idea.tone || meta.label}`,
		`Shot suggestion: ${idea.shotSuggestion || summary.camera}`
	);

	if (extraDirection) lines.push('', `Extra direction: ${extraDirection}`);
	if (hasReferenceImage) {
		lines.push(
			'',
			'Reference image: the attached second image is the basis for this panel — use its subject, composition or mood as the starting point while keeping the comic continuity above.'
		);
	}

	lines.push(
		'',
		multi ? 'Output one borderless image, never the whole page.' : direction === 'before'
			? 'Output: a single finished comic panel image, same characters and style, showing only this previous beat that leads into the reference panel.'
			: 'Output: a single finished comic panel image, same characters and style, showing only this next beat.'
	);
	return lines.join('\n');
}
