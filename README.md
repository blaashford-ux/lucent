# Lucent: handover package

## Contents

| File | What it is |
| --- | --- |
| `KICKOFF.txt` | The prompt to paste into Claude Code |
| `CLAUDE.md` | Standing rules, read by Claude Code automatically |
| `docs/PLAN.md` | Build plan |
| `docs/UX.md` | UI and UX requirements and Definition of done |
| `docs/design/` | Seven screen designs (PNG), with HTML sources |

## Start the build

1. Unzip, for example to `C:\dev\lucent`.
2. Install Git, Node.js LTS and Claude Code if you don't have them.
3. Open PowerShell in the folder and run `git init`.
4. Optional, for real API checks: `$env:OPENAI_API_KEY = "your-key"`
5. Run `claude`, then paste the contents of `KICKOFF.txt`.

## Before you walk away

- The US$5 cap is an instruction to Claude Code, not an enforced limit. Use a
  separate OpenAI key and set a budget on its project.
- OpenAI may require API Organization Verification before image models work.
- Claude Code asks permission for commands unless you allow them, so an
  unattended run can stall on a prompt.
- If `sharp` or `better-sqlite3` fail to install, Visual Studio Build Tools may
  be needed.

## Gaps to know about

- No mockups for History or Settings; they are specified in text.
- The model has not been called while preparing this package. API facts were
  taken from documentation on 1 December 2026, and some official pages disagree.
- Style and character consistency can be improved but not guaranteed.

When it finishes, check `docs/UX-CHECK.md` and `docs/DECISIONS.md`.
