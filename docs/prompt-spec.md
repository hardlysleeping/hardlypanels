# HardlyPanels — Prompt spec

Prompts are built in `apps/api/src/ai/prompts.ts`. All model output is requested as strict JSON with no markdown. Malformed output is coerced, never trusted blindly.

## 1. Panel analysis (vision)

System:
> You are a comic editor reading a single comic panel. Describe only what is visible or strongly implied, in reusable structured form so another artist can continue the story. Return strict JSON with exactly these keys: `{"characters": string[], "setting": string, "visible_actions": string, "emotional_state": string, "style": string, "camera": string, "continuity_notes": string, "likely_story_context": string}`. No markdown, no commentary.

User:
> Analyze this comic panel for continuity and story context. *(optional)* The user added this direction: `<note>`.

The panel image is sent as an image content part (data URL) to the multimodal chat model. Response is passed through `normalizeSceneSummary`: camelCase aliases accepted (`visibleActions`, `emotionalState`, …), characters from arrays or `,`/`;`-separated strings (max 8), every empty field replaced with a sensible default. Stored on the panel as JSON.

## 2. Branch ideas (text)

System:
> You are a comic story breaker proposing what could happen in the NEXT panel of a comic. Given the current panel summary, invent exactly three clearly different, visual, renderable next-panel ideas: natural (the most likely next beat), drama (emotionally heightened continuation), twist (a surprise, reveal or interruption). Each idea must describe ONE new panel image (action, framing, emotional beat), never a full page or dialogue scene. Return strict JSON: `{"ideas":[{"type":"natural|drama|twist","title":string,"description":string,"tone":string,"shot":string}]}`. Titles max 6 words. Descriptions 1–2 sentences, visual and concrete. No markdown, no commentary.

User: `Current panel summary:` followed by the eight labelled fields, then optional `User direction for the next panel: <instruction>`, then `Give the three next-panel ideas (natural, drama, twist).`

Normalization (`normalizeIdeas`): picks the first idea of each type; missing/invalid types are filled from `defaultIdeaDrafts`; unknown types are treated as custom and only used if a core type is absent; output is always `[natural, drama, twist]` in order with non-empty title/description/tone/shot. The branch service additionally replaces any duplicate description with the deterministic fallback for that slot so the three options are always different readings of the scene.

## 3. Render prompt (image edit)

`buildRenderPrompt({ summary, idea, extraDirection?, hasReferenceImage? })`:

> Continue this comic in ONE new single comic panel (not a page, no gutters, no speech balloons unless essential). Use the reference image as the previous panel. Keep the exact same art style, character identity, outfit, setting and emotional continuity. Advance the story by exactly ONE beat.
>
> Continuity from the previous panel:
> `<describeScene(summary)>`
>
> Next beat (`<Natural|Drama|Twist|Custom>` — `<idea.title>`): `<idea.description>`
> Tone: `<tone>`
> Shot suggestion: `<shotSuggestion or summary.camera>`
> *(optional)* Extra direction: `<extraDirection>`
>
> Output: a single finished comic panel image, same characters and style, showing only this next beat.
> *(when `hasReferenceImage`)* Reference image: the attached second image is the basis for this next panel — use its subject, composition or mood as the starting point while keeping the comic continuity above.

`describeScene` lists Characters, Setting, Visible action, Emotional state, Art style, Camera, Continuity notes, Likely story context.

The image provider receives `{ sourceDataUrl, prompt, meta }`:
- **fal** (`blackforestlabs/flux-3/klein/edit-image`): submits `{ prompt, image_urls: [sourceDataUrl, referenceDataUrl?], num_images: 1 }` to `https://queue.fal.run/<model>` with `Authorization: Key <FAL_KEY>`, polls the returned `status_url` every 1.5 s until `COMPLETED` (fails on `FAILED` or timeout), downloads the first image from the returned `response_url`, and records `costUsd` when present.
- **local (OpenAI-compatible image server, default `http://127.0.0.1:8080/v1`)**: POSTs multipart form data to `/images/edits` with the source panel (and optional reference image) as `image` uploads, the prompt, `n=1`, and an optional `model`; optional bearer key. Accepts `data[0].b64_json` or downloads `data[0].url`; cost 0.
- **mock**: deterministic 1024×1024 SVG storyboard card embedding the source panel image (and a reference inset when provided), a branch-coloured header, the idea title and wrapped description; cost 0.

The text provider receives `{ imageDataUrl, note }` for analysis and `{ summary, instruction }` for branches:
- **openrouter (default `google/gemini-2.5-flash-lite`)**: `/chat/completions` with `response_format: { type: 'json_object' }`; the panel is sent as an `image_url` data URL.
- **local (OpenAI-compatible chat server, e.g. LM Studio `http://127.0.0.1:1234/v1`)**: uses `/chat/completions` with the same system/user prompts and the panel as an `image_url` data URL; `response_format` is left off for server compatibility and the reply is parsed with the same loose JSON parser. An empty model id auto-picks the first non-embedding model from `/models`. The model must be vision-capable for panel analysis.
- **mock**: deterministic summary and branch drafts.

## 4. Demo fallbacks (no keys)

- Mock text provider: returns a deterministic summary for any image/note and deterministic natural/drama/twist drafts echoing the instruction when present.
- Generated mock panels (`.svg`) are not sent back to a vision model: `ensureSummaryForPanel` derives their summary from the parent panel's summary plus the chosen idea (`description` as visible action, `tone`, `shotSuggestion`, and a "Just happened: …" story context), so the loop keeps working for any depth.
