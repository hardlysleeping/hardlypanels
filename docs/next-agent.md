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

## Next work in order

1. **Evaluate real lettering quality.** Still unverified with a paid provider; start from existing art and stubbed vision outputs. Check crowded faces, two speakers, long lines, existing text, silent beats and portrait strips at 390px. Verify speaker tails, reading order and overlap in Reader and PNG. No paid provider run was performed. A configured provider does not prove available credit.
2. **Continue evaluating uncertain placements** against real samples. Warnings and reflow are in place, but thresholds and the tail-into-another-balloon case need review on actual vision output.
3. **Extend the browser regression test only as needed.** `npm run test:browser` runs `scripts/browser-regression.mjs` against an isolated mock API/UI after `npm run build`; it covers two siblings, canvas preview/pin without moving the working panel, List/Map and reload pan/zoom restore, lettering drag/save/reload, Reader PNG dimensions and white lettering/frame pixels, narrow 390px layout and Insert before. Playwright is resolved from the repo, `PLAYWRIGHT_PATH`, or the local `../ada-bot` fallback. Add large-story checks before adding more controls; the map currently displays raw thumbnails and finished previews in the inspector.
4. **Improve continuity only where examples show drift.** History is bounded to four recent ancestor beats plus the current panel. Keep memory branch-specific. Try a compact carried-forward thread summary if long arcs lose context.

## Run and verify

Use Node 22 with built-in SQLite. Run `npm test` and `npm run build` at the repo root; run `npm run test:browser` after the build to execute the Chromium regression. The shared package resolves through dist, so build shared first when running a workspace command alone. For an isolated demo use `HARDLYPANELS_DATA_DIR="$(mktemp -d)" TEXT_PROVIDER=mock IMAGE_PROVIDER=mock PORT=8898 npm start`. The user's local instance is on 127.0.0.1 port 8897. Keep demo writes out of its data directory. Existing SQLite databases gain two columns on startup through `openDb`.

Acceptance baseline for this pass includes 26 API tests, a clean Svelte check, production builds and the isolated Chromium regression script passing (two siblings, canvas pin/compare and view restore, drag/save/reload lettering, 1200×2400 PNG with white lettering pixels, 390px no horizontal overflow, Insert before splicing canon). Live artistic quality remains unverified.
