# Changelog

## 0.2.4 - 2026-12-09

- A saved API key is used straight after starting Lucent. Before, generating said no key was set until Settings had been opened.

## 0.2.3 - 2026-12-05

- Clicking an earlier version (History, the strip under the canvas, or Project images) opens it in the editor, ready to export. A version that is not already an image becomes one; opening it again reuses it.
- Open project starts in the projects folder.
- An uploaded picture (or opened version) now starts in Inpaint, so you can select an area and describe the change without adding it as a reference. There is an Upload image button in the top bar.
- Library sheets and extraction go through the job queue: they can be cancelled and appear in History, Project images and Costs, with their raw responses saved.
- History can be filtered to any one image, or to library items.
- The "Generating…" bar now shows for every generation on every view, including scenes, scene backgrounds, library sheets and extraction.
- Moderation is one global setting (Settings). Advanced settings can override it for one image.

## 0.2.2 - 2026-12-03

- Web access (Settings): use Lucent from a browser on another device over Tailscale, with a password. The PC keeps the API key, files and queue, and must be on with Lucent open.
- One screen works at a time. The other saves, shows "in use", and can take control back.
- From a browser, Open image uploads from that device and Export downloads to it. The API key, provider, spend limits, folders, deleting projects, backups and updates stay on the PC.

Not verified: a second physical device over Tailscale, phones and tablets (no touch layout), and the Windows firewall prompt.

## 0.2.1 - 2026-12-03

- Updates from GitHub releases: the installed app looks shortly after start (and from Help > Check for updates), then downloads and installs only when you click. Versions up to 0.2.0 have no updater, so install the next one by hand once.
- Scene composer: "Change canvas" can generate a background at a chosen size, copy a picture from the project, import a file or use a library plate, and "Canvas size" is there too.
- Scene characters are cut off less and blend better: taller rounded-rectangle areas, an 8% margin and wider edge fade, and prompt lines asking for the whole figure with matching light and shadows. Generating again hides the previous attempt.
- New Images view, and "From project" pickers, to use any picture in the project as a reference or a scene canvas.

Not verified: how a real model fills the new scene areas (mock provider only), and the install step of an update (check and download were run against the published 0.2.0).

## 0.2.0 - 2026-12-02

- Outpaint no longer repeats the subjects: no whole-picture style reference is sent, each pass sees 512 px of real picture, passes are at most 640 px deep, and every pass says where the new area is and not to repeat what is visible. Each new edge can have its own text.
- Branching keeps every version reachable: an Image list in the top bar, one History tree across branches, confirmation before Branch, and a way back.
- New Costs view: each step's real cost (output, text input, image input, per outpaint pass) with a running project total; spend on deleted steps stays in the total.

Tested on Windows 10: typecheck, unit and end-to-end tests pass, the installer builds, and the five journeys and the new outpaint, branching and cost tests pass against the packaged app.

Not verified: the outpaint change against a real model (mock provider only), and installing or uninstalling with the installer.

## 0.1.0 - 2026-12-02

First release. Built and tested against the offline mock provider; no real OpenAI call has been made.

- New image, inpaint, markup, prompt-to-edit and outpaint with local compositing, so pixels outside the feathered selection stay byte-identical.
- Library of characters, clothing, equipment, backgrounds and styles; saved setups and prompts; new project from setups; `.imgsetup` files.
- Scene composer for several characters with numbered references and per-character masked passes.
- History with branching, compare, layers, export, backup, and project spend ledger.
- Cost predicted before Generate (image output, text input, image input), learned from real responses; prices from the model pages.
- OpenAI provider for `gpt-image-2.6-sunburst` and `gpt-image-2.6-flare` (and the 2.5 pair), checked against the API reference on 2026-12-02.

Tested on Windows 10: typecheck, unit and end-to-end tests pass, the installer builds, and the five journeys pass against the packaged app. The installer is not code-signed and uses the default Electron icon.

Not verified: any real API call, the capability table, installing or uninstalling with the installer, maximised and multi-monitor windows, the native context menu, the Recycle Bin move, and a full disk. See `docs/UX-CHECK.md` and `docs/DECISIONS.md`.
