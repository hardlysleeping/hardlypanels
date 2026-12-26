# HardlyPanels handoff

## Product direction

Keep the fast loop the user likes. Upload one panel, see three distinct ideas, render favorites, choose one, continue. Create is for making decisions, Canvas is for exploring forks, Reader is the finished comic. Improve how reliably a chosen image becomes a readable panel. Keep local image backends available but low priority.

## What shipped in this pass

- `/p/[id]/canvas` reuses BranchCanvas. Only consecutive breadcrumb pairs are highlighted. The database's canonical flag identifies parentage and can be true for multiple siblings. Never rewrite those flags just to highlight the Reader path. Preview, pin, compare and collapse are local. Continue here and Insert before set the working panel and return to Create. Insert before preselects the direction. Choosing the rendered result performs the splice.
- `apps/api/src/ai/prompts.ts` requests clean artwork. Vision returns optional lettering, protected areas, a framing preset and story context alongside its usual summary. `panelAnalysisService.ts` caches and coalesces reads. `branchIdeaService.ts` carries recent beats and dialogue into suggestions. Regeneration preserves ideas edited after this migration.
- `packages/shared/src/lettering.ts` defines percent coordinates and validation. `panels.layout_json` holds user edits separately from the summary. Saving an empty letters array deliberately keeps a panel silent. Generated panels default to the vision suggestion after analysis. Uploads keep their original appearance until the user applies a layout. Older artwork may need an explicit vision read. SVG placeholders support manual editing only.
- `LetterEditor.svelte`, `PanelArt.svelte`, `composition.ts` and `stitch.ts` share SVG composition. Preserve the original image for future AI references. Moving text, saving and exporting must never call image generation. One normal vision pass per new panel is the target. Inspect provider request counts before adding calls.

## Next work in order

1. **Evaluate real lettering quality.** Start with existing art and saved or stubbed vision outputs. Check crowded faces, two speakers, long lines, existing text, silent beats and portrait strips at 390px. Verify speaker tails, reading order and overlap in Reader and PNG. No paid provider run was performed in this pass. A configured provider does not prove available credit.
2. **Handle uncertain placements.** Current placement scores rectangles and uses model-supplied mouth anchors. It cannot guarantee a clear tail or correct speaker. Flag ambiguous lines before export, add an easy reflow action and test that manual placements survive later reads. Keep user dialogue and art intact.
3. **Make browser regression checks repeatable.** The isolated Chromium smoke test was temporary. Add a repo-owned test with fixtures for two siblings, inserting before, canvas restore, dragging, reload and PNG pixel checks. Test large stories and narrow screens before adding more controls. The map currently displays raw thumbnails and finished previews in the inspector.
4. **Improve continuity only where examples show drift.** History is bounded to four recent ancestor beats plus the current panel. Keep memory branch-specific. Try a compact carried-forward thread summary if long arcs lose context.

## Run and verify

Use Node 22 with built-in SQLite. Run `npm test` and `npm run build` at the repo root. The shared package resolves through dist, so build shared first when running a workspace command alone. For an isolated demo use `HARDLYPANELS_DATA_DIR="$(mktemp -d)" TEXT_PROVIDER=mock IMAGE_PROVIDER=mock PORT=8898 npm start`. The user's local instance is on 127.0.0.1 port 8897. Keep demo writes out of its data directory. Existing SQLite databases gain two columns on startup through `openDb`.

Acceptance baseline for this pass includes 26 API tests, a clean Svelte check and production builds. Desktop and mobile Chromium checks covered a four-panel mock story, dragging and saving speech, previewing a sibling without moving the path, comparing, collapsing, entering Before mode and downloading a lettered PNG. Live artistic quality remains unverified.
