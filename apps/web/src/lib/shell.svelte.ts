import type { StoryFormat } from '@hardlypanels/shared';

export const projectMeta = $state<Record<string, { title: string; format: StoryFormat }>>({});

export function rememberProjectMeta(id: string, title: string, format: StoryFormat): void {
	if (!id) return;
	const current = projectMeta[id];
	if (current && current.title === title && current.format === format) return;
	projectMeta[id] = { title, format };
}
