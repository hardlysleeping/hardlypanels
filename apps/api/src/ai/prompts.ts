import {
	BRANCH_META,
	BRANCH_TYPES,
	type BranchType,
	type CoreBranchType,
	type SceneSummary
} from '@hardlypanels/shared';

export interface IdeaDraft {
	branchType: BranchType;
	title: string;
	description: string;
	tone: string;
	shotSuggestion: string;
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
		'Describe only what is visible or strongly implied, in reusable structured form so another artist can continue the story.',
		'Return strict JSON with exactly these keys:',
		'{"characters": string[], "setting": string, "visible_actions": string, "emotional_state": string, "style": string, "camera": string, "continuity_notes": string, "likely_story_context": string}',
		'No markdown, no commentary.'
	].join('\n');
}

export function analysisUserPrompt(note?: string): string {
	const base = 'Analyze this comic panel for continuity and story context.';
	return note ? `${base}\nThe user added this direction: ${note}` : base;
}

export function branchSystemPrompt(): string {
	return [
		'You are a comic story breaker proposing what could happen in the NEXT panel of a comic.',
		'Given the current panel summary, invent exactly three clearly different, visual, renderable next-panel ideas:',
		'- natural: the most likely next beat',
		'- drama: emotionally heightened continuation',
		'- twist: a surprise, reveal or interruption',
		'Each idea must describe ONE new panel image (action, framing, emotional beat), never a full page or dialogue scene.',
		'Return strict JSON: {"ideas":[{"type":"natural|drama|twist","title":string,"description":string,"tone":string,"shot":string}]}',
		'Titles max 6 words. Descriptions 1–2 sentences, visual and concrete. No markdown, no commentary.'
	].join('\n');
}

export function branchUserPrompt(summary: SceneSummary, instruction?: string): string {
	const lines = [`Current panel summary:\n${describeScene(summary)}`];
	if (instruction) lines.push(`\nUser direction for the next panel: ${instruction}`);
	lines.push('\nGive the three next-panel ideas (natural, drama, twist).');
	return lines.join('\n');
}

export function defaultIdeaDrafts(summary: SceneSummary, instruction?: string): IdeaDraft[] {
	const lead = summary.characters[0] || 'the lead character';
	const place = summary.setting || 'the scene';
	const mood = (summary.emotional_state || 'tense').toLowerCase();
	const extra = instruction ? ` (${instruction})` : '';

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
 * Coerce model output into exactly three ideas (natural, drama, twist), distinct by construction.
 */
export function normalizeIdeas(raw: unknown, instruction?: string, fallbackSummary?: SceneSummary): IdeaDraft[] {
	const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
	const listRaw = Array.isArray(raw) ? raw : obj && Array.isArray(obj.ideas) ? obj.ideas : [];
	const fallback = defaultIdeaDrafts(
		fallbackSummary ?? normalizeSceneSummary({}),
		instruction
	);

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
}): string {
	const { summary, idea, extraDirection, hasReferenceImage } = input;
	const branchType = idea.branchType;
	const meta =
		branchType !== 'custom' && branchType in BRANCH_META
			? BRANCH_META[branchType as CoreBranchType]
			: { label: 'Custom', blurb: 'Your custom direction' };
	return [
		'Continue this comic in ONE new single comic panel (not a page, no gutters, no speech balloons unless essential).',
		'Use the reference image as the previous panel. Keep the exact same art style, character identity, outfit, setting and emotional continuity. Advance the story by exactly ONE beat.',
		'',
		`Continuity from the previous panel:\n${describeScene(summary)}`,
		'',
		`Next beat (${meta.label} — ${idea.title}): ${idea.description}`,
		`Tone: ${idea.tone || meta.label}`,
		`Shot suggestion: ${idea.shotSuggestion || summary.camera}`,
		...(extraDirection ? ['', `Extra direction: ${extraDirection}`] : []),
		...(hasReferenceImage
			? [
					'',
					'Reference image: the attached second image is the basis for this next panel — use its subject, composition or mood as the starting point while keeping the comic continuity above.'
				]
			: []),
		'',
		'Output: a single finished comic panel image, same characters and style, showing only this next beat.'
	].join('\n');
}
