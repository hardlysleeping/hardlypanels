import {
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
		'You are a comic editor reading a single comic panel.',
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
		'{"characters": string[], "setting": string, "visible_actions": string, "emotional_state": string, "style": string, "camera": string, "continuity_notes": string, "likely_story_context": string}',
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
	if (dir === 'before') {
		return [
			'You are a comic story breaker proposing what happens in the panel immediately BEFORE the current comic panel (leading into it).',
			'First read what is really visible in the attached current panel image, then script ONE new previous-panel beat that leads naturally into it.',
			'Given the panel summary, the image and any continuity notes, invent exactly three clearly different, visual, renderable previous-panel ideas:',
			'- natural: the most likely preceding beat that leads into the current panel',
			'- drama: an emotionally heightened lead-in',
			'- twist: a surprise, reveal or interruption that sets up the current panel',
			'Each idea must describe ONE new panel image (action, framing, emotional beat), never a full page or dialogue scene.',
			'Return strict JSON: {"ideas":[{"type":"natural|drama|twist","title":string,"description":string,"tone":string,"shot":string}]}',
			'Titles max 6 words. Descriptions 1–2 sentences, visual and concrete. No markdown, no commentary.'
		].join('\n');
	}
	return [
		'You are a comic story breaker proposing what could happen in the NEXT panel of a comic.',
		'First read what is really visible in the attached current panel image, then script the panel immediately after it.',
		'Given the current panel summary, the image and any continuity notes, invent exactly three clearly different, visual, renderable next-panel ideas:',
		'- natural: the most likely next beat',
		'- drama: emotionally heightened continuation',
		'- twist: a surprise, reveal or interruption',
		'Each idea must describe ONE new panel image (action, framing, emotional beat), never a full page or dialogue scene.',
		'Return strict JSON: {"ideas":[{"type":"natural|drama|twist","title":string,"description":string,"tone":string,"shot":string}]}',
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
	if (instruction) {
		lines.push(
			'',
			direction === 'before'
				? `User direction for the panel before this one: ${instruction}`
				: `User direction for the next panel: ${instruction}`
		);
	}
	lines.push(
		'',
		direction === 'before'
			? 'Give the three previous-panel ideas (natural, drama, twist) that lead into the current panel.'
			: 'Give the three next-panel ideas (natural, drama, twist).'
	);
	return lines.join('\n');
}

export function defaultIdeaDrafts(
	summary: SceneSummary,
	instruction?: string,
	direction: GenerationDirection = 'after'
): IdeaDraft[] {
	const lead = summary.characters[0] || 'the lead character';
	const place = summary.setting || 'the scene';
	const mood = (summary.emotional_state || 'tense').toLowerCase();
	const extra = instruction ? ` (${instruction})` : '';
	const dir: GenerationDirection = direction === 'before' ? 'before' : 'after';

	if (dir === 'before') {
		return [
			{
				branchType: 'natural',
				title: 'Just before this',
				description: `${lead} approaches ${place} in the moment leading into the previous panel, carrying the ${mood} beat toward it${extra}.`,
				tone: 'steady',
				shotSuggestion: summary.camera || 'medium shot'
			},
			{
				branchType: 'drama',
				title: 'Tension builds before',
				description: `A close, charged lead-in: ${lead}'s reaction in ${place} sharpens just before the current beat, shadows closing in${extra}.`,
				tone: 'heightened',
				shotSuggestion: 'close-up reaction shot'
			},
			{
				branchType: 'twist',
				title: 'The setup before',
				description: `An unexpected detail in ${place} sets up what ${lead} is about to face in the current panel${extra}.`,
				tone: 'unsettling',
				shotSuggestion: 'over-the-shoulder lead-in'
			}
		];
	}

	return [
		{
			branchType: 'natural',
			title: 'The next step forward',
			description: `${lead} moves ahead into ${place}, carrying the ${mood} beat of the previous panel one step further${extra}.`,
			tone: 'steady',
			shotSuggestion: summary.camera || 'medium shot'
		},
		{
			branchType: 'drama',
			title: 'Everything sharpens',
			description: `A close, charged beat: ${lead}'s reaction to ${place} is pushed to its emotional edge, shadows closing in${extra}.`,
			tone: 'heightened',
			shotSuggestion: 'close-up reaction shot'
		},
		{
			branchType: 'twist',
			title: 'Something is off',
			description: `An unexpected detail breaks the moment in ${place} — a reveal that changes what ${lead} thought was happening${extra}.`,
			tone: 'unsettling',
			shotSuggestion: 'over-the-shoulder reveal'
		}
	];
}

/**
 * Coerce model output into exactly three ideas (natural, drama, twist).
 * In strict mode the raw output must include all three types with non-empty
 * titles and descriptions; otherwise a friendly error is thrown instead of
 * silently substituting placeholder drafts.
 */
export function normalizeIdeas(
	raw: unknown,
	instruction?: string,
	fallbackSummary?: SceneSummary,
	opts: NormalizeIdeasOptions = {}
): IdeaDraft[] {
	const direction: GenerationDirection = opts.direction === 'before' ? 'before' : 'after';
	const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
	const listRaw = Array.isArray(raw) ? raw : obj && Array.isArray(obj.ideas) ? obj.ideas : [];
	const fallback = defaultIdeaDrafts(fallbackSummary ?? normalizeSceneSummary({}), instruction, direction);

	const normalized: IdeaDraft[] = listRaw.map((item) => {
		const it = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
		const typeRaw = asString(it.type ?? it.branchType ?? it.branch_type).toLowerCase();
		const branchType: BranchType = (BRANCH_TYPES as readonly string[]).includes(typeRaw) ? (typeRaw as CoreBranchType) : 'custom';
		return {
			branchType,
			title: asString(it.title ?? it.name).slice(0, 60),
			description: asString(it.description ?? it.detail).slice(0, 400),
			tone: asString(it.tone).slice(0, 40),
			shotSuggestion: asString(it.shot ?? it.shotSuggestion ?? it.shot_suggestion).slice(0, 60)
		};
	});

	if (opts.strict) {
		const matches = new Map<CoreBranchType, IdeaDraft>();
		for (const type of BRANCH_TYPES) {
			const match = normalized.find((idea) => idea.branchType === type && idea.title.length > 0 && idea.description.length > 0);
			if (!match) {
				throw new Error(
					'The idea model returned an incomplete response. It must include all three ideas (natural, drama and twist), each with a non-empty title and description. Please try again.'
				);
			}
			matches.set(type, match);
		}
		const descriptions = BRANCH_TYPES.map((type) => matches.get(type)!.description.toLowerCase());
		if (new Set(descriptions).size !== BRANCH_TYPES.length) {
			throw new Error(
				'The idea model returned duplicate ideas. It must give three distinct natural, drama and twist options. Please try again.'
			);
		}
		return BRANCH_TYPES.map((type) => {
			const match = matches.get(type)!;
			const meta = BRANCH_META[type];
			return {
				branchType: type,
				title: match.title.trim(),
				description: match.description.trim(),
				tone: (match.tone || meta.label.toLowerCase()).trim(),
				shotSuggestion: (match.shotSuggestion || fallbackSummary?.camera || 'medium shot').trim()
			};
		});
	}

	return BRANCH_TYPES.map((type, index) => {
		const match = normalized.find((idea) => idea.branchType === type);
		const filler = fallback[index];
		const base = match && match.description ? match : filler;
		const meta = BRANCH_META[type];
		return {
			branchType: type,
			title: (base.title || meta.label).trim(),
			description: (base.description || filler.description).trim(),
			tone: (base.tone || filler.tone || meta.label.toLowerCase()).trim(),
			shotSuggestion: (base.shotSuggestion || filler.shotSuggestion).trim()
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
}): string {
	const { summary, idea, extraDirection, hasReferenceImage } = input;
	const direction: GenerationDirection = input.direction === 'before' ? 'before' : 'after';
	const format: StoryFormat = input.format === 'webtoon' ? 'webtoon' : 'panel';
	const branchType = idea.branchType;
	const meta =
		branchType !== 'custom' && branchType in BRANCH_META
			? BRANCH_META[branchType as CoreBranchType]
			: { label: 'Custom', blurb: 'Your custom direction' };

	const opening =
		direction === 'before'
			? 'Continue this comic in ONE new single comic panel immediately BEFORE the attached reference panel, leading directly into it.'
			: 'Continue this comic in ONE new single comic panel immediately AFTER the attached reference panel.';
	const referenceLine =
		direction === 'before'
			? 'Use the reference image as the panel that comes next. The new panel must lead into it: keep the exact same art style, character identity, outfit, setting and emotional continuity, and set up exactly ONE beat before it.'
			: 'Use the reference image as the previous panel. Keep the exact same art style, character identity, outfit, setting and emotional continuity. Advance the story by exactly ONE beat.';

	const lines: string[] = [
		opening,
		referenceLine,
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
		direction === 'before'
			? 'Output: a single finished comic panel image, same characters and style, showing only this previous beat that leads into the reference panel.'
			: 'Output: a single finished comic panel image, same characters and style, showing only this next beat.'
	);
	return lines.join('\n');
}
