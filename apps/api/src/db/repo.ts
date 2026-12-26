import {
	BRANCH_TYPES,
	type BranchIdea,
	type BranchType,
	type CoreBranchType,
	type GenerationDirection,
	type Panel,
	type PanelLink,
	type Project,
	type ProjectPatch,
	type ProjectSummary,
	type Render,
	type SceneSummary
} from '@hardlypanels/shared';
import type { Db } from './client.js';
import { newId, nowIso } from '../utils/id.js';

type Row = Record<string, unknown>;

export interface PanelEdge {
	id: string;
	projectId: string;
	fromPanelId: string;
	toPanelId: string;
	canonical: boolean;
	branchType: BranchType | null;
	createdAt: string;
}

function str(v: unknown): string {
	return typeof v === 'string' ? v : '';
}

function strOrNull(v: unknown): string | null {
	return typeof v === 'string' && v.length > 0 ? v : null;
}

function parseSummary(raw: unknown): SceneSummary | null {
	if (typeof raw !== 'string' || !raw) return null;
	try {
		return JSON.parse(raw) as SceneSummary;
	} catch {
		return null;
	}
}

function parseCast(raw: unknown): string[] {
	if (typeof raw !== 'string' || !raw) return [];
	try {
		const parsed = JSON.parse(raw) as unknown;
		if (!Array.isArray(parsed)) return [];
		return parsed.filter((value): value is string => typeof value === 'string' && value.trim().length > 0);
	} catch {
		return [];
	}
}

export function mapProject(row: Row): Project {
	return {
		id: str(row.id),
		title: str(row.title),
		createdAt: str(row.created_at),
		updatedAt: str(row.updated_at),
		format: row.format === 'webtoon' ? 'webtoon' : 'panel',
		stylePrompt: str(row.style_prompt),
		cast: parseCast(row.cast_json)
	};
}

export function mapPanel(row: Row): Panel {
	return {
		id: str(row.id),
		projectId: str(row.project_id),
		parentPanelId: strOrNull(row.parent_panel_id),
		parentRenderId: strOrNull(row.parent_render_id),
		imageUrl: str(row.image_url),
		sourceType: row.source_type === 'generated' ? 'generated' : 'upload',
		sceneSummary: parseSummary(row.scene_summary),
		userNote: strOrNull(row.user_note),
		selectedBranchLabel: strOrNull(row.selected_branch_label),
		createdAt: str(row.created_at)
	};
}

export function mapIdea(row: Row): BranchIdea {
	return {
		id: str(row.id),
		panelId: str(row.panel_id),
		branchType: str(row.branch_type) as BranchType,
		title: str(row.title),
		description: str(row.description),
		shotSuggestion: str(row.shot_suggestion),
		tone: str(row.tone),
		referenceImageUrl: strOrNull(row.reference_image_url),
		direction: row.direction === 'before' ? 'before' : 'after',
		createdAt: str(row.created_at)
	};
}

function mapRender(row: Row): Render {
	const ideaId = strOrNull(row.i_id);
	return {
		id: str(row.id),
		panelId: str(row.panel_id),
		branchIdeaId: str(row.branch_idea_id),
		promptUsed: str(row.prompt_used),
		imageUrl: strOrNull(row.image_url),
		status: (row.status === 'done' || row.status === 'failed' ? row.status : 'pending') as Render['status'],
		error: strOrNull(row.error),
		costUsd: typeof row.cost_usd === 'number' ? row.cost_usd : 0,
		selectedPanelId: strOrNull(row.selected_panel_id),
		createdAt: str(row.created_at),
		idea: ideaId
			? {
					id: ideaId,
					branchType: str(row.i_branch_type) as BranchType,
					title: str(row.i_title),
					description: str(row.i_description),
					tone: str(row.i_tone),
					shotSuggestion: str(row.i_shot),
					referenceImageUrl: strOrNull(row.i_reference_image_url),
					direction: row.i_direction === 'before' ? 'before' : 'after'
				}
			: null
	};
}

function mapEdge(row: Row): PanelEdge {
	const branchRaw = strOrNull(row.branch_type);
	return {
		id: str(row.id),
		projectId: str(row.project_id),
		fromPanelId: str(row.from_panel_id),
		toPanelId: str(row.to_panel_id),
		canonical: Number(row.canonical) === 1,
		branchType: branchRaw as BranchType | null,
		createdAt: str(row.created_at)
	};
}

const RENDER_SELECT = `
SELECT r.*, i.id AS i_id, i.branch_type AS i_branch_type, i.title AS i_title,
	i.description AS i_description, i.tone AS i_tone, i.shot_suggestion AS i_shot,
	i.reference_image_url AS i_reference_image_url, i.direction AS i_direction
FROM renders r LEFT JOIN branch_ideas i ON i.id = r.branch_idea_id`;

export class Repo {
	constructor(private readonly db: Db) {}

	transaction<T>(fn: () => T): T {
		this.db.exec('BEGIN');
		try {
			const out = fn();
			this.db.exec('COMMIT');
			return out;
		} catch (err) {
			this.db.exec('ROLLBACK');
			throw err;
		}
	}

	// ---- projects -------------------------------------------------------

	createProject(project: Project): Project {
		const format = project.format === 'webtoon' ? 'webtoon' : 'panel';
		const stylePrompt = project.stylePrompt ?? '';
		const cast = Array.isArray(project.cast) ? project.cast : [];
		this.db
			.prepare(
				`INSERT INTO projects (id, title, format, style_prompt, cast_json, created_at, updated_at)
				VALUES (?, ?, ?, ?, ?, ?, ?)`
			)
			.run(project.id, project.title, format, stylePrompt, JSON.stringify(cast), project.createdAt, project.updatedAt);
		this.db.prepare('INSERT INTO project_state (project_id, current_panel_id) VALUES (?, NULL)').run(project.id);
		return { ...project, format, stylePrompt, cast };
	}

	getProject(id: string): Project | null {
		const row = this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Row | undefined;
		return row ? mapProject(row) : null;
	}

	touchProject(id: string, at: string): void {
		this.db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(at, id);
	}

	updateProject(id: string, patch: ProjectPatch, at = nowIso()): Project | null {
		const current = this.getProject(id);
		if (!current) return null;
		const nextTitle = patch.title ?? current.title;
		const nextFormat = patch.format ?? current.format;
		const nextStylePrompt = patch.stylePrompt ?? current.stylePrompt;
		const nextCast = patch.cast ?? current.cast;
		this.db
			.prepare(
				`UPDATE projects SET title = ?, format = ?, style_prompt = ?, cast_json = ?, updated_at = ? WHERE id = ?`
			)
			.run(nextTitle, nextFormat, nextStylePrompt, JSON.stringify(nextCast), at, id);
		return this.getProject(id);
	}

	listProjects(): ProjectSummary[] {
		const rows = this.db
			.prepare(
				`SELECT p.*, s.current_panel_id AS state_current_panel_id,
					(SELECT COUNT(*) FROM panels WHERE project_id = p.id) AS panel_count
				FROM projects p LEFT JOIN project_state s ON s.project_id = p.id
				ORDER BY p.updated_at DESC`
			)
			.all() as Row[];
		return rows.map((row) => {
			const project = mapProject(row);
			const currentId = strOrNull(row.state_current_panel_id);
			return {
				...project,
				currentPanel: currentId ? this.getPanel(currentId) : null,
				panelCount: typeof row.panel_count === 'number' ? row.panel_count : 0
			};
		});
	}

	getCurrentPanelId(projectId: string): string | null {
		const row = this.db.prepare('SELECT current_panel_id FROM project_state WHERE project_id = ?').get(projectId) as Row | undefined;
		return row ? strOrNull(row.current_panel_id) : null;
	}

	setCurrentPanel(projectId: string, panelId: string | null): void {
		this.db
			.prepare(
				`INSERT INTO project_state (project_id, current_panel_id) VALUES (?, ?)
				ON CONFLICT(project_id) DO UPDATE SET current_panel_id = excluded.current_panel_id`
			)
			.run(projectId, panelId);
	}

	// ---- panels ---------------------------------------------------------

	insertPanel(panel: Panel, summarySource: string | null = null): Panel {
		this.db
			.prepare(
				`INSERT INTO panels (id, project_id, parent_panel_id, parent_render_id, image_url, source_type, scene_summary, summary_source, user_note, selected_branch_label, created_at)
				VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
			)
			.run(
				panel.id,
				panel.projectId,
				panel.parentPanelId,
				panel.parentRenderId,
				panel.imageUrl,
				panel.sourceType,
				panel.sceneSummary ? JSON.stringify(panel.sceneSummary) : null,
				panel.sceneSummary ? summarySource : null,
				panel.userNote,
				panel.selectedBranchLabel,
				panel.createdAt
			);
		return panel;
	}

	getPanel(id: string): Panel | null {
		const row = this.db.prepare('SELECT * FROM panels WHERE id = ?').get(id) as Row | undefined;
		return row ? mapPanel(row) : null;
	}

	listPanelsByProject(projectId: string): Panel[] {
		const rows = this.db
			.prepare('SELECT * FROM panels WHERE project_id = ? ORDER BY created_at ASC, rowid ASC')
			.all(projectId) as Row[];
		return rows.map(mapPanel);
	}

	setPanelSummary(panelId: string, summary: SceneSummary, source?: string | null): void {
		if (source === undefined) {
			this.db.prepare('UPDATE panels SET scene_summary = ? WHERE id = ?').run(JSON.stringify(summary), panelId);
			return;
		}
		this.db
			.prepare('UPDATE panels SET scene_summary = ?, summary_source = ? WHERE id = ?')
			.run(JSON.stringify(summary), source, panelId);
	}

	getSummarySource(panelId: string): string | null {
		const row = this.db.prepare('SELECT summary_source FROM panels WHERE id = ?').get(panelId) as Row | undefined;
		return row ? strOrNull(row.summary_source) : null;
	}

	updatePanelParent(panelId: string, parentPanelId: string | null): void {
		this.db.prepare('UPDATE panels SET parent_panel_id = ? WHERE id = ?').run(parentPanelId, panelId);
	}

	// ---- panel edges ----------------------------------------------------

	listEdges(projectId: string): PanelEdge[] {
		const rows = this.db
			.prepare('SELECT * FROM panel_edges WHERE project_id = ? ORDER BY created_at ASC, rowid ASC')
			.all(projectId) as Row[];
		return rows.map(mapEdge);
	}

	listLinks(projectId: string): PanelLink[] {
		return this.listEdges(projectId).map((edge) => ({
			fromPanelId: edge.fromPanelId,
			toPanelId: edge.toPanelId,
			canonical: edge.canonical,
			branchType: edge.branchType
		}));
	}

	getEdge(fromPanelId: string, toPanelId: string): PanelEdge | null {
		const row = this.db
			.prepare('SELECT * FROM panel_edges WHERE from_panel_id = ? AND to_panel_id = ?')
			.get(fromPanelId, toPanelId) as Row | undefined;
		return row ? mapEdge(row) : null;
	}

	upsertEdge(input: {
		projectId: string;
		fromPanelId: string;
		toPanelId: string;
		canonical: boolean;
		branchType?: BranchType | null;
		createdAt?: string;
	}): PanelEdge {
		const createdAt = input.createdAt ?? nowIso();
		this.db
			.prepare(
				`INSERT INTO panel_edges (id, project_id, from_panel_id, to_panel_id, canonical, branch_type, created_at)
				VALUES (?, ?, ?, ?, ?, ?, ?)
				ON CONFLICT(from_panel_id, to_panel_id) DO UPDATE SET
					canonical = excluded.canonical,
					branch_type = COALESCE(excluded.branch_type, panel_edges.branch_type)`
			)
			.run(
				newId('edge'),
				input.projectId,
				input.fromPanelId,
				input.toPanelId,
				input.canonical ? 1 : 0,
				input.branchType ?? null,
				createdAt
			);
		const edge = this.getEdge(input.fromPanelId, input.toPanelId);
		if (!edge) throw new Error('Edge upsert failed');
		return edge;
	}

	/** Demote every canonical edge entering a panel to an alternate fork edge. */
	clearCanonicalIncoming(projectId: string, toPanelId: string): void {
		this.db
			.prepare('UPDATE panel_edges SET canonical = 0 WHERE project_id = ? AND to_panel_id = ? AND canonical = 1')
			.run(projectId, toPanelId);
	}

	// ---- branch ideas ---------------------------------------------------

	insertIdeas(ideas: BranchIdea[]): void {
		const stmt = this.db.prepare(
			`INSERT INTO branch_ideas (id, panel_id, branch_type, title, description, shot_suggestion, tone, reference_image_url, direction, created_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
		);
		this.transaction(() => {
			for (const idea of ideas) {
				stmt.run(
					idea.id,
					idea.panelId,
					idea.branchType,
					idea.title,
					idea.description,
					idea.shotSuggestion,
					idea.tone,
					idea.referenceImageUrl ?? null,
					idea.direction === 'before' ? 'before' : 'after',
					idea.createdAt
				);
			}
		});
	}

	getIdea(id: string): BranchIdea | null {
		const row = this.db.prepare('SELECT * FROM branch_ideas WHERE id = ?').get(id) as Row | undefined;
		return row ? mapIdea(row) : null;
	}

	/**
	 * The current suggestion set for a panel: the newest idea for each core branch
	 * (natural, drama, twist) per direction (after/before), plus every custom branch,
	 * which the user authored.
	 */
	listIdeasForPanel(panelId: string): BranchIdea[] {
		const all = this.listAllIdeasForPanel(panelId);
		const latestCore = new Map<string, BranchIdea>();
		const customIdeas: BranchIdea[] = [];
		for (const idea of all) {
			if (idea.branchType === 'custom') {
				customIdeas.push(idea);
			} else if ((BRANCH_TYPES as readonly string[]).includes(idea.branchType)) {
				latestCore.set(`${idea.direction}:${idea.branchType}`, idea);
			}
		}
		const core: BranchIdea[] = [];
		for (const direction of ['after', 'before'] as const) {
			for (const type of BRANCH_TYPES) {
				const idea = latestCore.get(`${direction}:${type}`);
				if (idea) core.push(idea);
			}
		}
		return [...core, ...customIdeas];
	}

	listAllIdeasForPanel(panelId: string): BranchIdea[] {
		const rows = this.db.prepare('SELECT * FROM branch_ideas WHERE panel_id = ? ORDER BY rowid ASC').all(panelId) as Row[];
		return rows.map(mapIdea);
	}

	/**
	 * Remove stale generated suggestions for one direction that were never rendered;
	 * custom user branches and the other direction stay.
	 */
	deleteUnrenderedIdeas(panelId: string, direction: GenerationDirection = 'after'): void {
		this.db
			.prepare(
				`DELETE FROM branch_ideas WHERE panel_id = ? AND direction = ? AND branch_type != 'custom' AND id NOT IN (
					SELECT branch_idea_id FROM renders WHERE panel_id = ?
				)`
			)
			.run(panelId, direction === 'before' ? 'before' : 'after', panelId);
	}

	updateIdea(id: string, patch: Partial<Pick<BranchIdea, 'title' | 'description' | 'tone' | 'shotSuggestion'>>): BranchIdea | null {
		const current = this.getIdea(id);
		if (!current) return null;
		const next = {
			title: patch.title ?? current.title,
			description: patch.description ?? current.description,
			tone: patch.tone ?? current.tone,
			shotSuggestion: patch.shotSuggestion ?? current.shotSuggestion
		};
		this.db
			.prepare('UPDATE branch_ideas SET title = ?, description = ?, tone = ?, shot_suggestion = ? WHERE id = ?')
			.run(next.title, next.description, next.tone, next.shotSuggestion, id);
		return { ...current, ...next };
	}

	// ---- renders --------------------------------------------------------

	insertRender(render: { id: string; panelId: string; branchIdeaId: string; promptUsed: string; createdAt: string }): Render {
		this.db
			.prepare(
				`INSERT INTO renders (id, panel_id, branch_idea_id, prompt_used, status, cost_usd, created_at)
				VALUES (?, ?, ?, ?, 'pending', 0, ?)`
			)
			.run(render.id, render.panelId, render.branchIdeaId, render.promptUsed, render.createdAt);
		const fresh = this.getRender(render.id);
		if (!fresh) throw new Error('Render insert failed');
		return fresh;
	}

	getRender(id: string): Render | null {
		const row = this.db.prepare(`${RENDER_SELECT} WHERE r.id = ?`).get(id) as Row | undefined;
		return row ? mapRender(row) : null;
	}

	listRendersForPanel(panelId: string): Render[] {
		const rows = this.db.prepare(`${RENDER_SELECT} WHERE r.panel_id = ? ORDER BY r.rowid DESC`).all(panelId) as Row[];
		return rows.map(mapRender);
	}

	updateRenderPrompt(id: string, prompt: string): void {
		this.db.prepare('UPDATE renders SET prompt_used = ? WHERE id = ?').run(prompt, id);
	}

	markRenderDone(id: string, imageUrl: string, costUsd: number): void {
		this.db.prepare("UPDATE renders SET status = 'done', image_url = ?, cost_usd = ?, error = NULL WHERE id = ?").run(imageUrl, costUsd, id);
	}

	markRenderFailed(id: string, error: string): void {
		this.db.prepare("UPDATE renders SET status = 'failed', error = ? WHERE id = ?").run(error, id);
	}

	setRenderSelectedPanel(renderId: string, panelId: string): void {
		this.db.prepare('UPDATE renders SET selected_panel_id = ? WHERE id = ?').run(panelId, renderId);
	}

	// ---- settings -------------------------------------------------------

	getSettings(): Record<string, string> {
		const rows = this.db.prepare('SELECT key, value FROM settings').all() as Row[];
		const out: Record<string, string> = {};
		for (const row of rows) {
			const key = str(row.key);
			if (key) out[key] = str(row.value);
		}
		return out;
	}

	setSetting(key: string, value: string, at: string): void {
		this.db
			.prepare(
				`INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
				ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
			)
			.run(key, value, at);
	}

	deleteSetting(key: string): void {
		this.db.prepare('DELETE FROM settings WHERE key = ?').run(key);
	}
}
