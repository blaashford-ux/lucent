# Lucent

Single-user Windows desktop app for inpainting, outpainting and prompt-to-edit
using OpenAI GPT-Image-2.6, with reusable characters, clothing, equipment,
backgrounds and styles. "Lucent" is the app name.

## Read first

1. `docs/PLAN.md`: what to build, API constraints, architecture, milestones M0-M7.
2. `docs/UX.md`: required UI behaviour (IDs), shortcuts, Definition of done.
3. `docs/design/*.png`: screen layouts. HTML sources are in `docs/design/source/`.

## Precedence

- In PLAN.md, "Core workflows" wins over later sections.
- UX.md wins over the mockups. Its shortcut table is the full list.
- The mockups show layout only. They are static, with placeholder images and
  prices, and do not show every control (for example, only the Editor shows the
  menu bar). Do not treat a missing control as removed.
- Saved setups and prompts (PLAN.md, UX IDs P1-P10) are core: a user must never
  need an old generation to reuse a prompt or settings.
- History and Settings have no mockups. Build them from PLAN.md and UX.md in the
  same visual language.
- Anything unspecified: Krita for canvas behaviour, InvokeAI for generation and
  results, Windows conventions otherwise. Record it in `docs/DECISIONS.md`.

## Scope

- OpenAI GPT-Image only. Keep the `ImageProvider` interface, but add no other
  vendors.

## Stack

Electron, React, TypeScript, Konva, Zustand, sharp, better-sqlite3, zod,
Vitest, Playwright, electron-builder. Layout: `src/{main,preload,renderer,core,providers}`.

## Non-negotiable rules

- Only the main process touches the API key, network and files. Encrypt the key
  with `safeStorage`. Never log it, commit it or send it to the renderer.
- Context isolation and sandboxing on.
- A mask only guides the model. Composite locally so pixels outside the feathered
  selection stay byte-identical.
- Never overwrite a source image. Save the raw API response before processing.
- Never auto-retry a moderation block. Ask before retrying a timeout.
- The locked style text is inserted word for word.
- Check the current OpenAI image API docs before writing the provider. Keep
  model capabilities and prices in editable config.

## Testing and spend

- Automated tests use the mock provider only.
- Real API calls: capability checks only, only if `OPENAI_API_KEY` is set, US$5
  total at most. Keep a running total in `docs/API-SPEND.md`. Otherwise mark
  those checks not verified.
- Test and screenshot each milestone before starting the next.
- Never mark anything pass in `docs/UX-CHECK.md` without running it.

## Keep up to date

Add build, test and package commands to this file once they exist. Maintain
`docs/DECISIONS.md` and `docs/UX-CHECK.md`.

## Commands

Not set up yet. M0 creates `package.json`; add install, dev, test, e2e, lint and
package commands here when it does.

## Status

Repo is set up and no code is written. Next: M0 (see `docs/PLAN.md`).
