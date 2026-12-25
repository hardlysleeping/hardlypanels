# HardlyPanels — Product spec (as built)

## One-liner
Upload a comic panel, see three ways the next panel could go (Natural / Drama / Twist) — or add your own Custom branch — render only the ones you like, pick one, and continue the story.

## Primary user loop
1. **Start a story** — title optional; defaults to "Untitled story".
2. **Upload a panel** — the starting image + optional note describing style/expectation. The panel is read into a structured `SceneSummary` (characters, setting, visible actions, emotional state, style, camera, continuity notes, likely story context).
3. **Generate next options** — three idea cards: Natural (most likely next beat), Drama (heightened emotion), Twist (reveal/interruption) — plus a **Custom** branch card where you write a prompt and/or attach a reference image. Each idea has title, description, tone, shot suggestion. Optional direction text steers the next generation.
4. **Refine** — edit any idea inline (title/description) before rendering, or regenerate the three core ideas. Ideas that already have renders and all custom branches are kept when regenerating.
5. **Render only selected** — select 1–3 ideas; each becomes a pending render processed in the background; results replace placeholders as they finish (polled), with progress strips while working.
6. **Choose / branch** — choosing a finished render makes it the current panel (creates a child panel in the tree) and immediately suggests the next three ideas. "Branch from this" sets it current without generating ideas; "Rerender" retries with the stored prompt; "Edit prompt" rewrites the prompt for a single idea.
7. **Go back** — breadcrumb chips, the **Decision timeline** and the branch-history tree let you focus any earlier panel and take a different turn. Nothing is discarded; siblings remain in the tree as canon rows with their own renders.
8. **Preview and read** — every panel image (current panel, timeline, render result, custom reference) opens a full-size lightbox with fit/zoom and keyboard navigation; the **Reader** (`/p/<id>/read`) scrolls through the chosen path as one continuous comic.
9. **Settings** — `/settings` (linked from every header) saves OpenRouter/fal keys and model ids server-side; keys are masked and take effect immediately without a restart.

## Screens
- **Home `/`** — brand header + provider chip (Demo mode / Live AI), hero ("What happens next?"), story title form, 3-step explainer, list of stories with current panel thumbnail and panel count.
- **Workspace `/p/[id]`** — sticky header, story title, breadcrumb chips, status/error banners, and either:
  - **Empty state**: upload dropzone/preview, optional note, single primary button ("Use this panel") that uploads, analyzes and generates the first ideas in one tap.
  - **Current panel**: framed image, source chip ("Starting panel" / "Chosen branch") + chosen branch title, collapsible "Scene read".
  - **Generate next options** card with optional direction input.
  - **Ideas sheet**: branch-accented cards (green / orange / purple, plus an ember Custom card), Edit inline, select toggle, render-selected CTA, Regenerate ideas; custom branch accepts prompt + optional reference image, previewable.
  - **Render results**: pending shimmer card + progress strip, failed state with Rerender, finished image with Choose / Branch from this / Rerender / Edit prompt; tap image for lightbox.
  - **Decision timeline**: horizontal step cards along the current path with markers; tap to preview, jump to a panel, or open the Reader.
  - **Branch history**: indented tree of all panels with thumbnails, source, continuation/render counts, Viewing chip; clicking focuses that panel.
- **Reader `/p/[id]/read`** — chosen path in order with captions, branch tags and lightbox.
- **Settings `/settings`** — OpenRouter and fal key fields (masked when saved), remove saved key, model overrides, env-locked notices.

## Mobile-first UX requirements met
- Single column on phones, ideas 3-up only from `sm:`, renders 2-up from `sm:` and 3-up from `lg:`.
- Minimum ~44 px touch targets on primary controls, `viewport-fit=cover`, dark theme, no hover-only affordances.
- Inputs use `16px` base size to avoid iOS zoom; buttons are full-width primary actions on phones.
- PWA: manifest (standalone, portrait, theme `#0c0a13`), 192/512 PNG icons, service worker caching the app shell with SPA navigation fallback to `/`.
- `prefers-reduced-motion` disables shimmer/spin/fade animations.

## Non-goals for this pass
Multi-user accounts, sharing/export, paid plans, panel cropping/inpainting, real-time collaboration, cloud storage sync.
