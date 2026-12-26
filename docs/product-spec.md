# HardlyPanels — Product spec (as built)

## One-liner
Upload a comic panel, let a vision model read the scene and script three ways the story could go (Natural / Drama / Twist) — or add your own Custom branch — in either direction, render only the ones you like, pick one, and continue. Stories can be single panels or seamless vertical strips, with a locked story bible keeping characters and style consistent.

## Primary user loop
1. **Start a story** — title optional; defaults to "Untitled story". Choose a **format** in the Story continuity card: single **Panel** or **Vertical strip** (webtoon).
2. **Upload a panel** — the starting image + optional note describing style/expectation. The panel is read by the vision model into a structured `SceneSummary` (characters as identifying visual descriptors, setting, visible actions, emotional state, style, camera, continuity notes, likely story context). Summaries carry provenance (`mock` / `derived` / `live:<revision>`); a stale placeholder summary is re-read from the image once a live model is configured. The first live read auto-fills the **Story continuity** bible (style prompt + cast) when empty.
3. **Generate options** — an After / Before switch chooses whether ideas are for the panel immediately after or immediately before the current one. Generating sends the actual panel image to the vision model, which first reads what is really visible then scripts three concrete idea cards: Natural (most likely next beat), Drama (heightened emotion), Twist (reveal/interruption) — plus a **Custom** branch card where you write a prompt and/or attach a reference image. Each idea has title, description, tone, shot suggestion, and direction. Optional direction text steers the generation. A live model reply missing a core branch is rejected with a friendly error rather than filled with placeholder text.
4. **Refine** — edit any idea inline (title/description) before rendering, or regenerate the three core ideas for that direction. Ideas that already have renders and all custom branches are kept when regenerating; regeneration only replaces unrendered core ideas in that direction.
5. **Render only selected** — select 1–3 ideas; each becomes a pending render processed in the background; results replace placeholders as they finish (polled), with progress strips while working. Prompts carry direction, the story bible (locked style + cast consistency) and format; vertical-strip renders ask for a tall portrait webtoon panel designed to stack seamlessly with the reference panel.
6. **Choose / fork** — choosing a finished render places it in the canonical chain:
   - an **after** idea creates the next panel after the current one and auto-suggests the next ideas;
   - a **before** idea creates the previous panel immediately before the current one and splices it into the chain (`grandparent → new → current`), keeping the old direct edge as a non-canonical alternate fork.
   "Branch from this" sets a render's panel current without generating ideas; "Rerender" retries with the stored prompt; "Edit prompt" rewrites the prompt for a single idea.
7. **Go back / fork anywhere** — breadcrumb chips, the **Decision timeline**, the **Story canvas** and the branch-history list let you focus any earlier panel, fork it forward or backward, and take a different turn. Nothing is discarded; siblings remain as alternate links with their own renders.
8. **Preview and read** — every panel image opens a full-size lightbox with fit/zoom and keyboard navigation; the **Reader** (`/p/<id>/read`) scrolls through the chosen path as one continuous comic. In vertical-strip format it stacks panels seamlessly and offers a **Download stitched strip (.png)** export; panel notes stay available under a collapsible "Panel notes".
9. **Settings** — `/settings` (linked from every header) saves the single **OpenRouter API key** that powers ideas (vision) and renders (image) together, plus local server URLs/models/keys, provider sources and model ids server-side; keys are masked and take effect immediately without a restart.

## Story continuity & consistency
- **Story bible** (per project, editable in the workspace, stored server-side): `stylePrompt` (locked art style description) and `cast` (recurring character descriptions: hair, age, build, outfit, distinguishing traits). Included in every branch-idea prompt and every render prompt.
- **Auto-fill**: the first live vision analysis fills empty `stylePrompt`/`cast` from the panel's observed style and characters; user edits always win afterwards.
- **Reference conditioning**: vision idea generation always sees the current panel image; render/edit providers receive the source panel plus any custom reference; the prompt repeats character and style anchors for continuity.

## Screens
- **Home `/`** — brand header + provider chip (Demo mode / Live AI), hero, story title form, 3-step explainer, list of stories with current panel thumbnail and panel count.
- **Workspace `/p/[id]`** — sticky header, story title, format chip, breadcrumb chips, status/error banners, and either:
  - **Empty state**: upload dropzone/preview, optional note, single primary button ("Use this panel") that uploads, analyzes and generates the first ideas in one tap.
  - **Current panel**: framed image, source chip ("Starting panel" / "Chosen branch") + chosen branch title, collapsible "Scene read".
  - **Branches card**: After/Before segmented switch, generate button ("Generate next options" / "Generate previous options") with optional direction input, **Story continuity** collapsible card (format toggle, style prompt, cast, Save with auto-fill hint).
  - **Ideas sheet**: branch-accented cards (green / orange / purple, plus an ember Custom card) filtered to the active direction, Edit inline, select toggle, render-selected CTA, Regenerate; custom branch accepts prompt + optional reference image, previewable.
  - **Render results**: pending shimmer card + progress strip, failed state with Rerender, finished image with Choose as next / Choose as previous / Branch from this / Rerender / Edit prompt; tap image for lightbox.
  - **Decision timeline**: horizontal step cards along the current path with markers; tap to preview, jump to a panel, or open the Reader.
  - **Story canvas**: pan/zoom horizontal branching board (Detroit: Become Human style) with panel thumbnails as nodes, solid canonical chain edges, dashed alternate forks coloured by branch type, current panel highlighted; "List view" details preserves the indented branch history tree.
- **Reader `/p/[id]/read`** — chosen path in order with captions, branch tags and lightbox; vertical-strip format shows a seamless tall stack plus "Download stitched strip (.png)"; step texts under "Panel notes".
- **Settings `/settings`** — one prominent OpenRouter API key field (one key powers ideas and renders; masked when saved), remove saved key, provider source switches (OpenRouter API / local / placeholder per half), local server URLs/models/keys under a collapsible Local servers section, model overrides, env-locked notices.

## Mobile-first UX requirements met
- Single column on phones, ideas 3-up only from `sm:`, renders 2-up from `sm:` and 3-up from `lg:`.
- Minimum ~44 px touch targets on primary controls, `viewport-fit=cover`, dark theme, no hover-only affordances.
- Inputs use `16px` base size to avoid iOS zoom; buttons are full-width primary actions on phones.
- PWA: manifest (standalone, portrait, theme `#0c0a13`), 192/512 PNG icons, service worker caching the app shell with SPA navigation fallback to `/`.
- `prefers-reduced-motion` disables shimmer/spin/fade animations.

## Non-goals for this pass
Multi-user accounts, sharing/export beyond the stitched PNG download, paid plans, panel cropping/inpainting, trained character LoRAs, real-time collaboration, cloud storage sync.
