import {
	BRANCH_TYPES,
	type BranchIdea,
	type BranchType,
	type CoreBranchType,
	type Panel,
	type Project,
	type ProjectSummary,
	type Render,
	type SceneSummary
} from '@hardlypanels/shared';
import type { Db } from './client.js';

type Row = Record<string, unknown>;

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

export function mapProject(row: Row): Project {
	return {
		id: str(row.id),
		title: str(row.title),
		createdAt: str(row.created_at),
		updatedAt: str(row.updated_at)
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
					referenceImageUrl: strOrNull(row.i_reference_image_url)
				}
			: null
	};
}

const RENDER_SELECT = `
SELECT r.*, i.id AS i_id, i.branch_type AS i_branch_type, i.title AS i_title,
	i.description AS i_description, i.tone AS i_tone, i.shot_suggestion AS i_shot,
	i.reference_image_url AS i_reference_image_url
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
		this.db
			.prepare('INSERT INTO projects (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)')
			.run(project.id, project.title, project.createdAt, project.updatedAt);
		this.db.prepare('INSERT INTO project_state (project_id, current_panel_id) VALUES (?, NULL)').run(project.id);
		return project;
	}

	getProject(id: string): Project | null {
		const row = this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Row | undefined;
		return row ? mapProject(row) : null;
	}

	touchProject(id: string, at: string): void {
		this.db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(at, id);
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

	insertPanel(panel: Panel): Panel {
		this.db
			.prepare(
				`INSERT INTO panels (id, project_id, parent_panel_id, parent_render_id, image_url, source_type, scene_summary, user_note, selected_branch_label, created_at)
				VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
			)
			.run(
				panel.id,
				panel.projectId,
				panel.parentPanelId,
				panel.parentRenderId,
				panel.imageUrl,
				panel.sourceType,
				panel.sceneSummary ? JSON.stringify(panel.sceneSummary) : null,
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

	setPanelSummary(panelId: string, summary: SceneSummary): void {
		this.db.prepare('UPDATE panels SET scene_summary = ? WHERE id = ?').run(JSON.stringify(summary), panelId);
	}

	// ---- branch ideas ---------------------------------------------------

	insertIdeas(ideas: BranchIdea[]): void {
		const stmt = this.db.prepare(
			`INSERT INTO branch_ideas (id, panel_id, branch_type, title, description, shot_suggestion, tone, reference_image_url, created_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
	 * (natural, drama, twist) plus every custom branch, which the user authored.
	 */
	listIdeasForPanel(panelId: string): BranchIdea[] {
		const all = this.listAllIdeasForPanel(panelId);
		const latestCore = new Map<CoreBranchType, BranchIdea>();
		const customIdeas: BranchIdea[] = [];
		for (const idea of all) {
			if (idea.branchType === 'custom') {
				customIdeas.push(idea);
			} else if ((BRANCH_TYPES as readonly string[]).includes(idea.branchType)) {
				latestCore.set(idea.branchType as CoreBranchType, idea);
			}
		}
		const core = BRANCH_TYPES.map((type) => latestCore.get(type)).filter((idea): idea is BranchIdea => !!idea);
		return [...core, ...customIdeas];
	}

	listAllIdeasForPanel(panelId: string): BranchIdea[] {
		const rows = this.db.prepare('SELECT * FROM branch_ideas WHERE panel_id = ? ORDER BY rowid ASC').all(panelId) as Row[];
		return rows.map(mapIdea);
	}

	/** Remove stale generated suggestions that were never rendered; custom user branches stay. */
	deleteUnrenderedIdeas(panelId: string): void {
		this.db
			.prepare(
				`DELETE FROM branch_ideas WHERE panel_id = ? AND branch_type != 'custom' AND id NOT IN (
					SELECT branch_idea_id FROM renders WHERE panel_id = ?
				)`
			)
			.run(panelId, panelId);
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
