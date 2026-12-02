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
- Web access: any new IPC channel is reachable from a browser unless `src/main/web/policy.ts` blocks it. Check each new one,
  especially if it takes a path or folder.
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

```
npm install
npm run dev            # electron-vite dev server
npm run build          # electron-vite build into out/
npm run typecheck      # tsc --noEmit
npm test               # unit tests (Vitest), pure core/ and main-side logic
npm run test:e2e       # build, then Playwright on the real Electron app. On Linux wrap it: xvfb-run -a npm run test:e2e
npm run package        # Windows NSIS installer into release/ (run this on Windows)
npm run package:dir    # unpacked app for this platform in release/, for the packaged-app journeys
```

Packaged-app check: `npm run package:dir`, then `LUCENT_PACKAGED=1 npx playwright test journeys` (on Linux wrap it in `xvfb-run -a`;
in PowerShell set `$env:LUCENT_PACKAGED='1'` first).
On Windows, run tests from a path with a capital drive letter (`S:\...`, not `s:\...`), or Vitest fails every file before running a test.
UX report (drop `xvfb-run -a` on Windows): `xvfb-run -a npx playwright test --reporter=json > report.json`, then `node scripts/ux-check.mjs report.json`
rewrites `docs/UX-CHECK.md` from the tagged tests (`[W1]` and so on in test titles). Nothing is marked pass unrun.

Releases: bump the version, `npm run package`, then attach the installer, its `.blockmap` and `latest.yml` from `release/` to a GitHub
release tagged `v<version>`. Installed apps update from these; without `latest.yml` they do not see the release.

Test switches (environment): `LUCENT_TEST=1`, `LUCENT_PROVIDER=mock|openai`, `LUCENT_USER_DATA`, `LUCENT_PROJECTS_DIR`,
`LUCENT_OPENAI_BASE_URL` (a local stub), `LUCENT_MOCK_DELAY`, and `LUCENT_TEST_DIALOG_*` overrides for the system file dialogs.

## Layout

- `src/core/`: pure logic with unit tests: size fitting, masks, compositing, colour match, alignment, outpaint tiling,
  prompt assembly, cost, setups (capture, apply, merge), the scene composer, errors.
- `src/providers/`: `ImageProvider`, the OpenAI provider and the offline mock used by every automated test.
- `src/main/`: job queue and pipelines (`pipeline.ts`, `inpaint.ts`, `outpaint.ts`), project store, shared library
  (`library.ts`), secrets, export, IPC, and web access (`web/`; the browser side is `src/renderer/src/web.ts`).
- `src/renderer/`: React views, Konva canvas, Zustand store, selection and markup engines.

## Status

M0 to M7 are built and tested against the mock provider. No real OpenAI call has been made: `docs/API-SPEND.md` is zero.
On Windows 10 (2026-12-02) the typecheck, unit and end-to-end tests passed, the NSIS installer built, and the five journeys passed against the
packaged app. Releases are on GitHub.
Not verified (see `docs/UX-CHECK.md` and `docs/DECISIONS.md`): anything that needs a real key, namely the capability table (all items
"not verified") and output tokens per image (the pre-Generate cost is a guess until real responses teach it); and installing or uninstalling
with the installer. Request fields, prices and mask polarity were taken from the OpenAI docs on 2026-12-02 (DECISIONS 31-35) but never run
against a real key. GIF and SVG are out of scope and removed.
