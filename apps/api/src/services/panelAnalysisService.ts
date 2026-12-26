import type { Panel, SceneSummary } from '@hardlypanels/shared';
import type { Repo } from '../db/repo.js';
import type { LocalStorage } from '../storage/local.js';
import type { TextProvider } from '../ai/text.js';
import { normalizeSceneSummary } from '../ai/prompts.js';
import { nowIso } from '../utils/id.js';

export interface AnalysisResult {
	summary: SceneSummary;
	source: string;
}

export class PanelAnalysisService {
	constructor(
		private readonly repo: Repo,
		private readonly storage: LocalStorage,
		private readonly text: TextProvider
	) {}

	async analyzeImage(imageUrl: string, note?: string): Promise<AnalysisResult> {
		const imageDataUrl = await this.storage.toDataUrl(imageUrl);
		const raw = await this.text.analyze({ imageDataUrl, note });
		const summary = normalizeSceneSummary(raw);
		const source = this.currentSource();
		return { summary, source };
	}

	/** Source label for the provider currently in use (`mock` or `live:<revision>`). */
	private currentSource(): string {
		if (this.text.name === 'mock') return 'mock';
		const revision = this.text.revision();
		return revision === 'mock' ? 'mock' : `live:${revision}`;
	}

	/**
	 * Fill the project's story bible from the first live vision read, only while
	 * both fields are still untouched. User PATCH edits always win afterward.
	 */
	autoFillBible(projectId: string, summary: SceneSummary, source: string): void {
		if (!source.startsWith('live:')) return;
		const project = this.repo.getProject(projectId);
		if (!project) return;
		if (project.stylePrompt.trim() !== '' || project.cast.length > 0) return;
		const stylePrompt = summary.style.trim().slice(0, 1200);
		const cast = summary.characters
			.map((member) => member.trim())
			.filter(Boolean)
			.slice(0, 12)
			.map((member) => member.slice(0, 240));
		if (!stylePrompt && cast.length === 0) return;
		this.repo.updateProject(projectId, { stylePrompt, cast }, nowIso());
	}

	/**
	 * Returns the stored scene summary when it is fresh for the current provider,
	 * otherwise (re-)analyzes the actual panel image and saves provenance.
	 * Generated SVG placeholders have no raster content for a vision model, so
	 * their summary is derived from the parent panel and chosen idea instead.
	 */
	async ensureSummaryForPanel(panel: Panel): Promise<SceneSummary> {
		return this.ensureSummaryForPanelInternal(panel, new Set());
	}

	private async ensureSummaryForPanelInternal(panel: Panel, seen: Set<string>): Promise<SceneSummary> {
		if (seen.has(panel.id)) return panel.sceneSummary ?? normalizeSceneSummary({});
		seen.add(panel.id);

		const isGeneratedSvg = panel.sourceType === 'generated' && panel.imageUrl.toLowerCase().endsWith('.svg');
		if (isGeneratedSvg) {
			const summary = await this.deriveGeneratedSummary(panel, seen);
			this.repo.setPanelSummary(panel.id, summary, 'derived');
			return summary;
		}

		const providerIsMock = this.text.name === 'mock';
		const revision = this.text.revision();
		const liveSource = `live:${revision}`;
		if (panel.sceneSummary) {
			if (providerIsMock) return panel.sceneSummary;
			if (this.repo.getSummarySource(panel.id) === liveSource) return panel.sceneSummary;
		}

		return this.refresh(panel);
	}

	// Parallel branch renders may all need the same first read.
	private readonly reads = new Map<string, Promise<SceneSummary>>();

	async refresh(panel: Panel): Promise<SceneSummary> {
		const key = panel.id + ':' + this.text.revision();
		const pending = this.reads.get(key);
		if (pending) return pending;
		const read = this.readPanel(panel);
		this.reads.set(key, read);
		try { return await read; }
		finally { this.reads.delete(key); }
	}

	private async readPanel(panel: Panel): Promise<SceneSummary> {
		const idea = panel.parentRenderId ? this.repo.getRender(panel.parentRenderId)?.idea : null;
		const note = idea ? `Chosen beat: ${idea.title} — ${idea.description}. Tone: ${idea.tone}` : panel.userNote;
		const project = this.repo.getProject(panel.projectId);
		const parent = panel.parentPanelId ? this.repo.getPanel(panel.parentPanelId) : null;
		const prior = parent?.layout ?? parent?.sceneSummary?.placement;
		const context = [
			note,
			prior?.letters.length ? 'Prior panel dialogue: ' + prior.letters.map(l=>l.speaker + ' ' + l.text).join(' / ').slice(0,400) : ''
		].filter(Boolean).join('\n');
		const result = await this.analyzeImage(panel.imageUrl, context || undefined);
		const placement = result.summary.placement;
		if (placement && !placement.existing) {
			if (project?.format === 'webtoon') placement.style = 'webtoon';
			else if (parent?.layout) placement.style = parent.layout.style;
		}
		this.repo.setPanelSummary(panel.id, result.summary, result.source);
		this.autoFillBible(panel.projectId, result.summary, result.source);
		return result.summary;
	}

	private async deriveGeneratedSummary(panel: Panel, seen: Set<string>): Promise<SceneSummary> {
		const parent = panel.parentPanelId ? this.repo.getPanel(panel.parentPanelId) : null;
		let parentSummary: SceneSummary | null = null;
		if (parent) {
			try {
				parentSummary = await this.ensureSummaryForPanelInternal(parent, seen);
			} catch {
				parentSummary = parent.sceneSummary;
			}
		}
		const render = panel.parentRenderId ? this.repo.getRender(panel.parentRenderId) : null;
		const idea = render?.idea ?? null;
		let sourceSummary: SceneSummary | null = null;
		if (!parentSummary && render?.panelId && render.panelId !== panel.id) {
			const sourcePanel = this.repo.getPanel(render.panelId);
			sourceSummary = sourcePanel?.sceneSummary ?? null;
		}
		const base: SceneSummary = parentSummary ?? sourceSummary ?? {
			characters: ['the lead character'],
			setting: 'the same scene as the previous panel',
			visible_actions: 'the story continues',
			emotional_state: 'tense anticipation',
			style: 'inked comic art, bold shadows, limited palette',
			camera: 'medium shot',
			continuity_notes: 'keep the same characters, outfits, palette and line style',
			likely_story_context: 'The story is at a turning point'
		};
		return {
			...base,
			placement: undefined,
			characters: [...base.characters],
			visible_actions: idea?.description ?? panel.selectedBranchLabel ?? base.visible_actions,
			emotional_state: idea?.tone || base.emotional_state,
			camera: idea?.shotSuggestion || base.camera,
			likely_story_context: idea
				? `Just happened: ${idea.title} — ${idea.description}. Continue from that beat.`
				: base.likely_story_context
		};
	}
}
