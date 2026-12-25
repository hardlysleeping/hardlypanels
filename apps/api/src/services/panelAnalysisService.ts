import type { Panel, SceneSummary } from '@hardlypanels/shared';
import type { Repo } from '../db/repo.js';
import type { LocalStorage } from '../storage/local.js';
import type { TextProvider } from '../ai/text.js';
import { normalizeSceneSummary } from '../ai/prompts.js';

export class PanelAnalysisService {
	constructor(
		private readonly repo: Repo,
		private readonly storage: LocalStorage,
		private readonly text: TextProvider
	) {}

	async analyzeImage(imageUrl: string, note?: string): Promise<SceneSummary> {
		const imageDataUrl = await this.storage.toDataUrl(imageUrl);
		const raw = await this.text.analyze({ imageDataUrl, note });
		return normalizeSceneSummary(raw);
	}

	/**
	 * Returns the stored scene summary, analyzing the panel image first if needed.
	 * Generated mock panels are SVG storyboard placeholders (no raster content for a
	 * vision model), so their summary is derived from the parent panel and chosen idea.
	 */
	async ensureSummaryForPanel(panel: Panel): Promise<SceneSummary> {
		if (panel.sceneSummary) return panel.sceneSummary;

		let summary: SceneSummary;
		if (panel.sourceType === 'generated' && panel.imageUrl.toLowerCase().endsWith('.svg')) {
			summary = this.deriveGeneratedSummary(panel);
		} else {
			try {
				summary = await this.analyzeImage(panel.imageUrl, panel.userNote ?? undefined);
			} catch (err) {
				// Last resort: if this generated panel descends from another panel, carry the beat forward.
				if (panel.sourceType === 'generated' && panel.parentPanelId) {
					summary = this.deriveGeneratedSummary(panel);
				} else {
					throw err;
				}
			}
		}
		this.repo.setPanelSummary(panel.id, summary);
		return summary;
	}

	private deriveGeneratedSummary(panel: Panel): SceneSummary {
		const parent = panel.parentPanelId ? this.repo.getPanel(panel.parentPanelId) : null;
		const parentSummary = parent?.sceneSummary ?? null;
		const render = panel.parentRenderId ? this.repo.getRender(panel.parentRenderId) : null;
		const idea = render?.idea ?? null;
		const base: SceneSummary = parentSummary ?? {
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
