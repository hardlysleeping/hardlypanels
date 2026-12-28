# HardlyPanels handoff

## Product direction

Keep the fast loop the user likes. Upload one panel, see three distinct ideas, render favorites, choose one, continue. Create is for making decisions, Canvas is for exploring forks, Reader is the finished comic. Improve how reliably a chosen image becomes a readable panel. Keep local image backends available but low priority.

## What shipped in this pass

- `/p/[id]/canvas` reuses BranchCanvas. Only consecutive breadcrumb pairs are highlighted. The database's canonical flag identifies parentage and can be true for multiple siblings. Never rewrite those flags just to highlight the Reader path. Preview, pin, compare and collapse are local. Continue here and Insert before set the working panel and return to Create. Insert before preselects the direction. Choosing the rendered result performs the splice.
- `apps/api/src/ai/prompts.ts` requests clean artwork. Vision returns optional lettering, protected areas, a framing preset and story context alongside its usual summary. `panelAnalysisService.ts` caches and coalesces reads. `branchIdeaService.ts` carries recent beats and dialogue into suggestions. Regeneration preserves ideas edited after this migration.
- `packages/shared/src/lettering.ts` defines percent coordinates and validation. `panels.layout_json` holds user edits separately from the summary. Saving an empty letters array deliberately keeps a panel silent. Generated panels default to the vision suggestion after analysis. Uploads keep their original appearance until the user applies a layout. Older artwork may need an explicit vision read. SVG placeholders support manual editing only.
- `LetterEditor.svelte`, `PanelArt.svelte`, `composition.ts` and `stitch.ts` share SVG composition. Preserve the original image for future AI references. Moving text, saving and exporting must never call image generation. One normal vision pass per new panel is the target. Inspect provider request counts before adding calls.

## Uncertain placements follow-up

- `composition.ts` now emits per-line warnings instead of a single generic collision count: overlaps with protected artwork or another line, automatic placement when the scene read has no protected areas, speaker tails hidden inside their own balloon or pointing into another line, and automatic tails that land on no marked face.
- `LetterEditor.svelte` has a `Reflow lines` action that returns the panel to automatic placement. The dialog still blocks save when the layout is too tall; the Reader and webtoon Create views now show a pre-export `Check lettering before export` review driven by `reviewPanelLettering` in `stitch.ts`.
- Manual layout is independent of vision summaries: `flow.test.ts` asserts a saved manual layout survives later live placement refreshes, and a follow-up ideas read keeps it too.

## Release priorities after v0.1.1

1. **Regenerate one cell of a finished page.** Keep the other cells intact, preserve the original page as a selectable version and show an estimate for one image. Failed page retries already reuse saved cells. Finished pages retain only the composed artwork.
2. **Continue lettering checks at 390px.** The browser regression now checks two speakers, tail crossings, a manual collision with a later line, silent edits and Reader/PNG pixel agreement. Set `LETTERING_JPEG` to a local image path and `LETTERING_SCREENSHOT` to a PNG output path to inspect the fixture. The fixed test coordinates matched the square scene but crossed a face on a portrait with different subjects. Use scene-specific face regions and targets for the next pass. Compare Reader and PNG for crowded faces, two speakers, long dialogue, existing text, silent beats and portrait strips. Check reading order, overlaps and speaker tails. Adjust warning thresholds only where examples show a missed collision or false alarm. Paid vision quality is still unverified.
3. **Exercise large stories in the browser regression.** Check Canvas pan, zoom, selection and reload on a long, branching story before adding controls. Keep preview actions independent of the working panel.
4. **Investigate continuity when a branch shows drift.** History currently includes four recent ancestor beats and the current panel. Try a compact branch-specific summary only if a reproducible long arc loses context.

## Run and verify

Use Node 22 with built-in SQLite. Run `npm test` and `npm run build` at the repo root; run `npm run test:browser` after the build to execute the Chromium regression. The shared package resolves through dist, so build shared first when running a workspace command alone. For an isolated demo use `HARDLYPANELS_DATA_DIR="$(mktemp -d)" TEXT_PROVIDER=mock IMAGE_PROVIDER=mock PORT=8898 npm start`. The user's local instance is on 127.0.0.1 port 8897. Keep demo writes out of its data directory. Existing SQLite databases migrate on startup through `openDb`.

Acceptance baseline for this pass includes 45 API tests, a clean Svelte check, production builds and the isolated Chromium regression script passing (two siblings, canvas pin/compare and view restore, drag/save/reload lettering, 1200×2400 PNG with white lettering pixels, 390px no horizontal overflow, Insert before splicing canon). Live artistic quality remains unverified.
