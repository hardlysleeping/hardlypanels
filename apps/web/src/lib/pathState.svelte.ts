export interface StoryPathPreset {
	id: string;
	name: string;
	panelIds: string[];
	createdAt: string;
}

interface PathState {
	/** panel ids of the currently picked path, per project */
	selected: Record<string, string[]>;
	presets: Record<string, StoryPathPreset[]>;
}

const STORAGE_KEY = 'hardlypanels:storyPaths:v1';

function loadState(): PathState {
	if (typeof localStorage === 'undefined') return { selected: {}, presets: {} };
	try {
		const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<PathState> | null;
		const selected: Record<string, string[]> = {};
		for (const [projectId, ids] of Object.entries(raw?.selected ?? {})) {
			if (Array.isArray(ids) && ids.every((id) => typeof id === 'string') && ids.length > 0) {
				selected[projectId] = ids;
			}
		}
		const presets: Record<string, StoryPathPreset[]> = {};
		for (const [projectId, list] of Object.entries(raw?.presets ?? {})) {
			if (!Array.isArray(list)) continue;
			const clean = list.filter(
				(preset): preset is StoryPathPreset =>
					!!preset &&
					typeof preset.id === 'string' &&
					typeof preset.name === 'string' &&
					Array.isArray(preset.panelIds) &&
					preset.panelIds.every((id) => typeof id === 'string')
			);
			if (clean.length > 0) presets[projectId] = clean;
		}
		return { selected, presets };
	} catch {
		return { selected: {}, presets: {} };
	}
}

function persist(): void {
	if (typeof localStorage === 'undefined') return;
	try {
		localStorage.setItem(
			STORAGE_KEY,
			JSON.stringify({ selected: pathState.selected, presets: pathState.presets })
		);
	} catch {
		/* storage disabled */
	}
}

export const pathState = $state<PathState>(loadState());

export function selectedPathIds(projectId: string): string[] | null {
	return pathState.selected[projectId] ?? null;
}

export function selectStoryPath(projectId: string, panelIds: string[]): void {
	if (!projectId || panelIds.length === 0) return;
	pathState.selected[projectId] = [...panelIds];
	persist();
}

export function clearStoryPath(projectId: string): void {
	if (!pathState.selected[projectId]) return;
	delete pathState.selected[projectId];
	persist();
}

export function projectPathPresets(projectId: string): StoryPathPreset[] {
	return pathState.presets[projectId] ?? [];
}

export function savePathPreset(
	projectId: string,
	name: string,
	panelIds: string[]
): StoryPathPreset | null {
	if (!projectId || panelIds.length === 0) return null;
	const cleanName = name.trim().slice(0, 60) || `Story timeline ${projectPathPresets(projectId).length + 1}`;
	const preset: StoryPathPreset = {
		id: `preset-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
		name: cleanName,
		panelIds: [...panelIds],
		createdAt: new Date().toISOString()
	};
	const list = pathState.presets[projectId] ?? [];
	pathState.presets[projectId] = [...list, preset];
	persist();
	return preset;
}

export function deletePathPreset(projectId: string, presetId: string): void {
	const list = pathState.presets[projectId] ?? [];
	const next = list.filter((preset) => preset.id !== presetId);
	if (next.length === 0) delete pathState.presets[projectId];
	else pathState.presets[projectId] = next;
	persist();
}
