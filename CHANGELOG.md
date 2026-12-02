# Changelog

## 0.1.0 - 2026-12-02

First release. Built and tested against the offline mock provider; no real OpenAI call has been made.

- New image, inpaint, markup, prompt-to-edit and outpaint with local compositing, so pixels outside the feathered selection stay byte-identical.
- Library of characters, clothing, equipment, backgrounds and styles; saved setups and prompts; new project from setups; `.imgsetup` files.
- Scene composer for several characters with numbered references and per-character masked passes.
- History with branching, compare, layers, export, backup, and project spend ledger.
- Cost predicted before Generate (image output, text input, image input), learned from real responses; prices from the model pages.
- OpenAI provider for `gpt-image-2.6-sunburst` and `gpt-image-2.6-flare` (and the 2.5 pair), checked against the API reference on 2026-12-02.

Not verified: any real API call, the capability table, the Windows installer (`npm run package` on Windows), maximised and multi-monitor windows, the native context menu, the Recycle Bin move, and a full disk. See `docs/UX-CHECK.md` and `docs/DECISIONS.md`.
