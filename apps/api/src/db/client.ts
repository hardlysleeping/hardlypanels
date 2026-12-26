import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type Db = DatabaseSync;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS projects (
	id TEXT PRIMARY KEY,
	title TEXT NOT NULL,
	format TEXT NOT NULL DEFAULT 'panel',
	style_prompt TEXT NOT NULL DEFAULT '',
	cast_json TEXT NOT NULL DEFAULT '[]',
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS panels (
	id TEXT PRIMARY KEY,
	project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
	parent_panel_id TEXT NULL,
	parent_render_id TEXT NULL,
	image_url TEXT NOT NULL,
	source_type TEXT NOT NULL CHECK (source_type IN ('upload', 'generated')),
	scene_summary TEXT NULL,
	summary_source TEXT NULL,
	user_note TEXT NULL,
	selected_branch_label TEXT NULL,
	created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS branch_ideas (
	id TEXT PRIMARY KEY,
	panel_id TEXT NOT NULL REFERENCES panels(id) ON DELETE CASCADE,
	branch_type TEXT NOT NULL,
	title TEXT NOT NULL,
	description TEXT NOT NULL,
	shot_suggestion TEXT NOT NULL DEFAULT '',
	tone TEXT NOT NULL DEFAULT '',
	reference_image_url TEXT NULL,
	direction TEXT NOT NULL DEFAULT 'after',
	versions_json TEXT NOT NULL DEFAULT '[]',
	version_index INTEGER NOT NULL DEFAULT 0,
	created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS renders (
	id TEXT PRIMARY KEY,
	panel_id TEXT NOT NULL REFERENCES panels(id) ON DELETE CASCADE,
	branch_idea_id TEXT NOT NULL,
	prompt_used TEXT NOT NULL DEFAULT '',
	image_url TEXT NULL,
	status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'failed')),
	error TEXT NULL,
	cost_usd REAL NOT NULL DEFAULT 0,
	selected_panel_id TEXT NULL,
	created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS panel_edges (
	id TEXT PRIMARY KEY,
	project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
	from_panel_id TEXT NOT NULL REFERENCES panels(id) ON DELETE CASCADE,
	to_panel_id TEXT NOT NULL REFERENCES panels(id) ON DELETE CASCADE,
	canonical INTEGER NOT NULL DEFAULT 1 CHECK (canonical IN (0, 1)),
	branch_type TEXT NULL,
	created_at TEXT NOT NULL,
	UNIQUE(from_panel_id, to_panel_id)
);
CREATE TABLE IF NOT EXISTS project_state (
	project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
	current_panel_id TEXT NULL
);
CREATE TABLE IF NOT EXISTS settings (
	key TEXT PRIMARY KEY,
	value TEXT NOT NULL,
	updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS spend_events (
	id TEXT PRIMARY KEY,
	created_at TEXT NOT NULL,
	kind TEXT NOT NULL CHECK (kind IN ('text', 'image')),
	operation TEXT NOT NULL,
	provider TEXT NOT NULL,
	model TEXT NOT NULL,
	input_tokens INTEGER NOT NULL DEFAULT 0,
	output_tokens INTEGER NOT NULL DEFAULT 0,
	cost_usd REAL NOT NULL DEFAULT 0,
	cost_source TEXT NOT NULL DEFAULT 'provider'
);
CREATE INDEX IF NOT EXISTS idx_panels_project ON panels(project_id);
CREATE INDEX IF NOT EXISTS idx_spend_events_created ON spend_events(created_at);
CREATE INDEX IF NOT EXISTS idx_ideas_panel ON branch_ideas(panel_id);
CREATE INDEX IF NOT EXISTS idx_renders_panel ON renders(panel_id);
CREATE INDEX IF NOT EXISTS idx_edges_project ON panel_edges(project_id);
CREATE INDEX IF NOT EXISTS idx_edges_from ON panel_edges(from_panel_id);
CREATE INDEX IF NOT EXISTS idx_edges_to ON panel_edges(to_panel_id);
`;

function ensureColumn(db: Db, table: string, column: string, ddl: string): void {
	const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: unknown }>;
	if (!columns.some((col) => col.name === column)) {
		db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
	}
}

export function openDb(dataDir: string): Db {
	fs.mkdirSync(dataDir, { recursive: true });
	const db = new DatabaseSync(path.join(dataDir, 'hardlypanels.db'));
	db.exec('PRAGMA journal_mode = WAL;');
	db.exec('PRAGMA foreign_keys = ON;');
	db.exec(SCHEMA);
	// Lightweight migrations for databases created before these columns existed.
	ensureColumn(db, 'branch_ideas', 'reference_image_url', 'reference_image_url TEXT NULL');
	ensureColumn(db, 'projects', 'format', "format TEXT NOT NULL DEFAULT 'panel'");
	ensureColumn(db, 'projects', 'style_prompt', "style_prompt TEXT NOT NULL DEFAULT ''");
	ensureColumn(db, 'projects', 'cast_json', "cast_json TEXT NOT NULL DEFAULT '[]'");
	ensureColumn(db, 'panels', 'summary_source', 'summary_source TEXT NULL');
	ensureColumn(db, 'branch_ideas', 'direction', "direction TEXT NOT NULL DEFAULT 'after'");
	ensureColumn(db, 'branch_ideas', 'versions_json', "versions_json TEXT NOT NULL DEFAULT '[]'");
	ensureColumn(db, 'branch_ideas', 'version_index', 'version_index INTEGER NOT NULL DEFAULT 0');
	ensureColumn(db, 'panels', 'layout_json', 'layout_json TEXT NULL');
	ensureColumn(db, 'branch_ideas', 'edited', 'edited INTEGER NOT NULL DEFAULT 0');
	ensureColumn(db, 'renders', 'layout_template', "layout_template TEXT NOT NULL DEFAULT 'full'");
	ensureColumn(db, 'renders', 'idea_json', 'idea_json TEXT');
	ensureColumn(db, 'renders', 'partial_json', 'partial_json TEXT NULL');
	ensureColumn(db, 'renders', 'resume_from', 'resume_from TEXT NULL');
	backfillEdges(db);
	// Earlier image renders already stored their OpenRouter cost, so seed the spend log from them.
	db.exec(`
INSERT OR IGNORE INTO spend_events (id, created_at, kind, operation, provider, model, input_tokens, output_tokens, cost_usd, cost_source)
SELECT 'render:' || r.id, r.created_at, 'image', 'render', 'openrouter',
	COALESCE(NULLIF((SELECT value FROM settings WHERE key = 'image_model'), ''), 'google/gemini-3.1-flash-lite-image'),
	0, 0, r.cost_usd, 'provider'
FROM renders r
WHERE r.cost_usd > 0 AND r.idea_json IS NULL
`);
	db.exec(`UPDATE spend_events SET model = 'google/gemini-3.1-flash-lite-image' WHERE model = 'image model'`);
	return db;
}

/** Backfill parent links into the edges table deterministically (one edge per child panel). */
function backfillEdges(db: Db): void {
	db.exec(`
INSERT OR IGNORE INTO panel_edges (id, project_id, from_panel_id, to_panel_id, canonical, branch_type, created_at)
SELECT
	'edge_' || p.id,
	p.project_id,
	p.parent_panel_id,
	p.id,
	1,
	(SELECT i.branch_type FROM renders r JOIN branch_ideas i ON i.id = r.branch_idea_id WHERE r.id = p.parent_render_id),
	p.created_at
FROM panels p
WHERE p.parent_panel_id IS NOT NULL
`);
}
