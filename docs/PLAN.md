# Lucent: build plan for Claude Code

Dec 1, 2026 · @Blake Ashford

## Goal and handover

Build a single-user Windows desktop app that does inpainting, outpainting and prompt-to-edit through OpenAI's GPT-Image-2.6 API, with reusable characters, clothing, equipment and backgrounds. You supply your own API key. "Lucent" is the app name.

Proposed stack: Electron, React and TypeScript. It keeps everything in one language, including image processing and API calls.

This folder is the repo root. The requirements are in `docs/PLAN.md` and `docs/UX.md`, and the screen designs are in `docs/design/`. Start Claude Code with the prompt below (also in `KICKOFF.txt`):

```text
Read docs/PLAN.md, docs/UX.md and the images in docs/design/. Build the whole
app in one run, M0 to M7, without stopping for review. docs/UX.md is part of
the requirements: its IDs apply to every feature as you build it, and it wins
over the mockups. Read CLAUDE.md and write a task list first. Check the current
OpenAI image API docs before writing the provider. Use the mock provider for
automated tests. If OPENAI_API_KEY is set, run real capability checks, spending
no more than US$5; otherwise mark them not verified. Test and screenshot each
milestone before starting the next. Ask only if truly blocked; otherwise
record the choice in docs/DECISIONS.md. Finish only when the Definition of
done in docs/UX.md is met, and report anything that is not.
```

## Core workflows (must have)

These three come first. Where they differ from later sections, this section wins.

**1. Generate.** Set width and height in pixels (or inches plus DPI), quality, then style, subject and background.

- A legal API size is requested directly, such as 1600 × 2560.
- Otherwise the app requests the nearest larger legal size, then crops or scales to the exact target. For 1920 × 1080 it requests 1920 × 1088 and trims 8 rows.
- Beyond the API limits, it generates a smaller base and extends it by tiled outpainting, or upscales with a warning about softness.
- DPI is written to the exported file; it does not add detail.

**2. Edit a selection.** Select an area, describe the change under Subject or Background and generate. Only the selection and its feathered edge change.

**3. Expand.** Enter a target width and height and choose where the original sits. Leave Subject and Background empty for a natural continuation, or describe what to add.

**Style lock (on by default).** Each image saves its style text and original render. Every selection edit and expansion sends that text plus a reduced copy of the image as a style reference, then colour-matches the seam. This keeps style close but cannot guarantee it, so retry and variants stay one click away.

## Prompt fields and multiple characters

Every prompt screen has three fields: **Style**, **Subject** and **Background**. The split exists only in the UI; the app joins them into one prompt string for the API, and saves each field with the image.

| Field | Behaviour | When left blank |
| --- | --- | --- |
| Style | Set at the first render, then locked and read-only on every edit, expansion and scene | At first render, no style text; the render itself becomes the style reference |
| Subject | What to add or change | Keep the current subject |
| Background | The setting behind the subject | Same as current; on a new image, the model chooses |

**Style lock.** The locked text is inserted word for word by the app, so editing the other fields cannot alter it. Unlocking needs a deliberate click and creates a new version, leaving earlier ones as they were.

**Multiple characters.** A scene holds a list of characters. Each has its own asset, outfit, equipment, action and numbered placement area on the canvas.

- With two or more, the default is one masked pass per character, so each gets only its own references. This costs one request per character.
- A single combined pass is available for characters who touch or overlap. Each request is limited to 16 images, so the app shows the count and trims extra views.
- Characters can be reordered (back to front), duplicated, removed or regenerated one at a time.

## API facts and constraints

The key constraint: a mask only guides the model, so the app must composite results locally to protect untouched pixels. Facts below were checked on 1 December 2026.

| Item | What the app must handle |
| --- | --- |
| Models | `gpt-image-2.6-sunburst` (detail, precise edits) and `gpt-image-2.6-flare` (speed) |
| Endpoints | `POST /v1/images/generations` and `POST /v1/images/edits` |
| Inputs | 1 to 16 images per edit; mask or markup applies to the first |
| Mask | PNG with an alpha channel, same size as the first image. **Fully transparent pixels (alpha 0) mark where the image is edited**; opaque pixels are kept (OpenAI SDK docs). Under 50 MB per the guide, 4 MB per the SDK docstring: keep masks small. Shape is followed loosely |
| Markup | Transparent PNG of drawn annotations, same size as the first image; cannot be combined with a mask |
| Size | Multiples of 16, ratio 1:3 to 3:1, longest edge 3840, 655,360 to 8,294,400 pixels |
| Quality | `auto`, `low`, `medium`, `high`, `xhigh`, `max` |
| Complexity | `low`, `medium`, `high` (default); low suits focused edits |
| Background | `auto`, `opaque`, `transparent` (PNG or WebP) |
| Output | `png`, `jpeg`, `webp`; compression 0 to 100 for JPEG and WebP. GIF and SVG are out of scope |
| Other | `n` 1 to 10; `partial_images` 0 to 3; `moderation` `auto` or `low` |
| Leave out | `input_fidelity` on 2.6 edits |
| Errors and time | `moderation_blocked` error code; complex requests can take up to 2 minutes |
| Cost | Both 2.6 models: text input $5, image input $8, image output $30 per million tokens; each partial image adds 100 output tokens. Output tokens per image are not published as a table, so the app predicts them and learns the real rate from each response |

The official pages disagree in places: the guide lists `xhigh` and `max` for both 2.5 and 2.6, while the reference text names only 2.5; markup is described for 2.5 and 2.6 in the guide and only 2.5 in the reference. Keep a capability table in config and verify each item with a real call in M1. Prices were read from the two model pages on 2 December 2026; keep them editable and calculate actual spend from the `usage` field in each response. Your account may also need API Organization Verification.

## Editing features

Every edit creates a new layer and a history entry; the source is never overwritten.

### Inpaint

Selection tools: brush, eraser, rectangle, lasso, flood select, with grow and feather. Pipeline:

1. Take the selection's bounding box plus context padding (default 35%).
2. Fit that crop to a legal API size, upscaling small crops.
3. Build the mask at the same size, transparent where the edit goes.
4. Send the crop as image 1, with any references after it.
5. Scale the result back and composite it through the feathered selection.
6. Optionally colour-match the seam.

A second mode, **Markup**, lets you draw circles and arrows and sends them as `markup` instead of a mask.

### Outpaint

1. Drag the canvas edges or pick a target ratio.
2. Place the original on the larger canvas and mask the empty area plus a 96 px overlap.
3. For large extensions, work in overlapping tiles, one side at a time, at most 640 px deep per pass so each pass sees plenty of real picture (512 px of context beside the new area).
4. Composite the original pixels back, feathering only the overlap.
5. Each new edge can have its own text ("more red sky" on top). Every pass tells the model where the new area is and not to repeat what is visible. No whole-picture style reference is sent, because the model copies it into the new area (DECISIONS 36, 37).

Tiling also allows final images larger than the API's size limit.

### Prompt to edit

- No mask: describe the change in plain words.
- "Keep" chips (face, pose, lighting, background, text) add explicit preservation lines to the prompt.
- Request several variants and compare them side by side.
- Continue from any earlier version, giving a branching history. Branches are listed in an Image switcher and shown in one History tree, so older versions are always reachable (DECISIONS 38).
- A **restore brush** paints original pixels back over unwanted drift, after auto-aligning the two images.

### Generation and API controls

Text-to-image and transparent assets share the same job panel. The cost is predicted before Generate and shown beside the button.

| Preset | Model | Quality | Complexity |
| --- | --- | --- | --- |
| Draft | Flare | low | low |
| Edit | Sunburst | medium | low |
| Final | Sunburst | high | high |

An Advanced drawer exposes every parameter in the table above, shows the exact request, and estimates cost before sending. A spend ledger totals actual cost by day and project. The Costs view lists every step with its real cost, the pieces it was made of, and a running project total (DECISIONS 39).

## Consistency tools

Consistency comes from saved reference images plus fixed wording sent with every request. It will reduce drift, not remove it: OpenAI notes that recurring characters can still vary.

| Asset | Stored | Tools |
| --- | --- | --- |
| Character | Face, front, three-quarter, side, back; fixed traits; never-change list | Turnaround and expression sheet generator; approve and crop each view |
| Clothing | Garment views, materials, colours | Extract from an image onto a transparent background; dress a character |
| Equipment | Item views, scale note, which hand or where worn | Extract, equip, replace |
| Background | Master plate, alternate angles, lighting variants | Place characters by masking into the plate, then composite so the rest stays identical |
| Style | Style references and a style paragraph | Applied across a whole project |

**Scene composer.** Pick characters, outfits, equipment, a background and a style. The app chooses references, numbers them, assigns each a role and shows the prompt before sending:

```text
Image 1: base canvas. Edit only the masked area.
Image 2: style reference. Match rendering, not content.
Image 3: Character A, face. Keep identity exactly.
Image 4: Character A, full body. Keep proportions.
Image 5: Character A outfit. Copy cut, colour and details.
Image 6: Character A equipment. Held in the right hand.
Style: <locked style text, word for word>
Subject: Character A: <fixed traits>. <action>
Background: <background text, or "Same as current.">
Do not change: <never-change list>. No text or watermarks.
```

Rules for the composer:

- Stay within 16 images, dropping extra views before primary ones, and say what was dropped.
- Always start from the approved references, not the last output, to stop drift building up.
- For two or more characters, default to one masked pass per character.
- Version assets, and record which versions each image used.
- A compare view flips between a result and its references; a failed trait can be fixed with a targeted inpaint.

## Saved setups and prompts

A **setup** is a named, reusable bundle of any combination of the parts below. Save one at any time from what is on screen; no generation is needed, and nothing has to be found in History.

| Part | What it holds |
| --- | --- |
| Style | Style text and style reference images |
| Subject | Subject text |
| Background | Background text or background asset |
| Keep and references | Keep chips and reference images |
| Cast | Characters with outfits, equipment, actions, placement areas and pass mode |
| Generation | Preset, model, quality, complexity, variants and advanced settings |
| Size and output | Width, height, DPI, format, transparency; expand target and anchor |

- **Saved prompts** are setups holding only text. Each prompt field has a Saved menu to insert one or save what is typed.
- **Applying** changes only the ticked parts. Text can replace or append; characters and references can replace or add. It is one undo step and never starts a generation.
- **New projects** can start from several setups, applied in order with later ones winning, or from another project's current settings. The combined result is shown before the project is created.
- **Shared library.** Setups and assets are available in every project. A project keeps its own copy of what it uses, so editing or deleting a setup never changes earlier work.
- **Style lock** still holds. A setup cannot silently replace a locked style: that part starts unticked and applying it needs an unlock, which creates a new version.
- **Files.** Export one or many setups, with their images, as an `.imgsetup` file for backup or another PC. It never contains the API key.

## UI design

A dark, canvas-first workspace with one window and a left rail for switching views.

| View | Layout |
| --- | --- |
| Editor | Tool strip, canvas, right panel (mode, prompt, references, preset, cost), history strip below |
| Library | Asset type tabs, card grid, detail panel with reference slots and fixed traits |
| Scene composer | Asset pickers, numbered reference list, assembled prompt, generate |
| History | Version tree, side-by-side and slider compare |
| Setups | Searchable list, parts preview with tick boxes, apply, update, export and import |
| Settings | API key, default preset, price table, spend limit, folders |

Shortcuts: `B` brush, `E` eraser, `L` lasso, `Space` pan, `[` and `]` brush size, `Ctrl+Enter` generate, `Ctrl+Z` undo. Mockups of the Editor, New image, Expand canvas, Scene composer, Library, Setups and New project are in `docs/design/`. History and Settings have no mockups; they are described only in this plan and `docs/UX.md`.

## Architecture and data

The renderer draws the UI; only the main process touches the API key, network and files.

```text
src/
  main/       job queue, providers, file store, database, secrets
  preload/    typed IPC bridge
  renderer/   React views, Konva canvas, Zustand state
  core/       pure logic: crop and size fitting, masks, compositing,
              tiling, prompt assembly, cost
  providers/  ImageProvider interface; openai/ and mock/
```

Libraries: `sharp` for pixels, `better-sqlite3` for metadata, `zod` for validation, Vitest and Playwright for tests, `electron-builder` for the installer. Call the REST endpoints directly if the SDK lags behind new fields.

| Record | Main fields |
| --- | --- |
| Project | name, folder, default style |
| Asset | type, name, traits, never-change list, version |
| AssetImage | asset, role, file, primary flag |
| Document | canvas size, layers |
| Generation | parent, mode, full request, asset versions, usage, cost, status, files |
| Setup | name, included parts and values, asset versions, files, favourite |

Images are ordinary files in a project folder, with SQLite holding the metadata. Setups and assets sit in a shared library outside any project.

Rules:

- Encrypt the API key with Electron `safeStorage`; never log it or send it to the renderer.
- Enable context isolation and sandboxing.
- Save the raw API response before any processing, so paid output is never lost.
- Retry rate limits and server errors with backoff. Never auto-retry a moderation block.
- Do not auto-retry a timed-out request without asking, as it may already be billed.
- Warn before a job or day exceeds the spend limit.

## Milestones and acceptance tests

Inpainting is usable at M2, and each milestone is tested before the next starts.

| Milestone | Build | Done when |
| --- | --- | --- |
| M0 Shell | App skeleton, project folders, canvas with pan and zoom, mock provider | Opens an image, runs a mock job, reopens the project intact |
| M1 API | Key storage, generate and edit, all parameters, cost ledger | Real calls work, exact target sizes and style text are saved, and the capability table is verified |
| M2 Inpaint | Selection tools, crop and composite, markup mode | Pixels outside the feathered selection are byte-identical, and style lock is applied |
| M3 Prompt edit | Keep chips, variants, history tree, compare, restore brush | Any earlier version can be branched |
| M4 Outpaint | Canvas extend, tiling, seam blending | An image expands to an exact typed size, with and without a prompt, with no visible seam on three test images |
| M5 Library | Four asset types and styles, sheet generator, extract tools, saved setups and prompts, new project from setups | A character with five views is saved and reused, and a new project starts from saved setups without opening any history |
| M6 Composer | Reference selection, prompt assembly, plate placement, cast in setups | Two characters hold identity and the locked style across five scenes, judged by you |
| M7 Release | Installer, backup and export, setup files, error polish | Installs on a clean Windows machine |

Unit-test `core/` thoroughly, especially size fitting, mask alpha and tile joins. Automated tests use only the mock provider; paid capability checks are capped at US$5.

## Risks and open questions

- **Content filtering.** OpenAI filters all prompts and images, and `moderation: low` only relaxes this. Risqué character art may be refused. The provider interface leaves room for a local backend such as InvokeAI later.
- **Seams and drift.** Colour or position may shift between source and result. Alignment, colour matching and the restore brush address this.
- **Cost.** Large reference sets and high quality add up. Draft with Flare first.
- **Stack.** Electron is proposed; Tauri gives a smaller app but adds Rust.
- **Audience.** This plan assumes personal use. Releasing it needs code signing, onboarding and per-user safety identifiers.
- **Later options.** An MCP server so Claude can drive the app, and the Responses API for conversational multi-turn editing.

## Sources

- [OpenAI image generation guide](https://developers.openai.com/api/docs/guides/image-generation)
- [OpenAI image prompting guide](https://developers.openai.com/api/docs/guides/image-prompting)
- [Image generation API reference](https://developers.openai.com/api/reference/resources/images/methods/generate/)
- [Image edit API reference](https://developers.openai.com/api/reference/resources/images/methods/edit/)
