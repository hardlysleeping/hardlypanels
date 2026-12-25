import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type Db = DatabaseSync;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS projects (
	id TEXT PRIMARY KEY,
	title TEXT NOT NULL,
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
CREATE TABLE IF NOT EXISTS project_state (
	project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
	current_panel_id TEXT NULL
);
CREATE TABLE IF NOT EXISTS settings (
	key TEXT PRIMARY KEY,
	value TEXT NOT NULL,
	updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_panels_project ON panels(project_id);
CREATE INDEX IF NOT EXISTS idx_ideas_panel ON branch_ideas(panel_id);
CREATE INDEX IF NOT EXISTS idx_renders_panel ON renders(panel_id);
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
	return db;
}
