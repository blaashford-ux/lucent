# Decisions

Choices made where PLAN.md, UX.md and the mockups are silent. Newest last.

| # | Date | Decision | Why |
| --- | --- | --- | --- |
| 1 | 2026-12-01 | App name is Lucent (was "Image Studio"). Setup file extension stays `.imgsetup`. | Owner request; extension is a file format, not a brand. |
| 2 | 2026-12-01 | Electron 45, electron-vite 6, React 19, Zustand, Konva. Custom in-window menu bar (not the native one). | Matches the mockups; commands live in one registry so menus, shortcuts and tests share them. |
| 3 | 2026-12-01 | The live OpenAI docs could not be read in the build environment (network allowlist, request declined). The provider was written from the facts in PLAN.md (checked 2026-12-01). The `complexity` request field name, `partial_images` with `stream`, and SSE event names are **unverified guesses**. | CLAUDE.md asks to check docs first; this was not possible. Names are isolated in `src/providers/openai/body.ts` and `index.ts` so they are one-place fixes. Verify with the capability checks in Settings. |
| 4 | 2026-12-01 | Layers are stored bottom to top in the document; the panel shows them top first. | Matches render order. |
| 5 | 2026-12-01 | Sizes that are not legal are fitted: round up to a multiple of 16, fix ratio, scale up to the minimum pixel count, then crop (centred) or scale to the exact target. Beyond API limits a smaller base is generated and scaled up with a warning, until tiled outpainting (M4) can extend it. | PLAN.md "Core workflows". |
| 6 | 2026-12-01 | The first accepted render on an image sets and locks its style; with blank style text the render itself becomes the style reference. Unlocking then accepting a result with new style text creates a new style version, and old text is kept in `styleHistory`. | PLAN.md style lock. |
| 7 | 2026-12-01 | Keep chips are only added to the prompt when editing an existing image, not for a new image. | They describe things to preserve; meaningless without a source. |
| 8 | 2026-12-01 | Ctrl+N is New image (inside a project). New project has no shortcut. | UX.md lists one "New". |
| 9 | 2026-12-01 | The API key is encrypted with `safeStorage`. Test builds (LUCENT_TEST=1 and not packaged) use a reversible stand-in because the Linux build machine has no keyring. Never active in a packaged app. | Lets key flows be tested without weakening the real app. |
| 10 | 2026-12-01 | A spend ledger is appended to `ledger.jsonl` in the app data folder for every paid result and capability check, so spend totals by day and project across projects. | PLAN.md "spend ledger". |
| 11 | 2026-12-01 | Errors cross IPC as `LUCENT_ERR:{json}` inside the message, because Electron drops error codes. | Lets the UI show what happened, whether it may be billed, and what to do. |
