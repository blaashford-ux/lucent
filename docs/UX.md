# UI and UX requirements

Every item here is a requirement with a pass or fail test, even if no mockup shows it. Where this tab and a mockup differ, this tab wins.

**Anything not listed:** follow Krita for canvas behaviour, InvokeAI for generation and results, and Windows conventions for everything else. Build it, then note the choice in `docs/DECISIONS.md`. Copy the behaviour, not the look.

**Assumed defaults:** mouse first, pen pressure optional, dark theme, 1920 × 1080 screen, usable down to 1280 × 720 at 100 to 200% Windows scaling.

## Window and app

- W1. Menu bar (File, Edit, View, Image, Help) holding every command, each with its shortcut shown.
- W2. Remembers window size, position, monitor, maximised state and panel widths.
- W3. Panels resize by dragging and collapse; View has Reset layout.
- W4. Every icon and non-obvious control has a tooltip with name and shortcut.
- W5. Title shows project, image name and an unsaved or busy marker.
- W6. Closing while a request runs asks first. A crash or restart reopens the last project with nothing lost.
- W7. Disabled controls explain why on hover.

## Canvas and view

- C1. Wheel zooms toward the cursor. Space-drag and middle-drag pan.
- C2. Status bar: image size, zoom (click to type), Fit, 100%, selection size, today's spend.
- C3. New or opened images fit the window. Resizing the window keeps the view centred.
- C4. Transparency shows as a checkerboard.
- C5. The brush shows an outline cursor at true size.
- C6. Hold `\` to see the image before the last change; a split slider compares any two versions.
- C7. Painting and panning stay smooth on a 3840 × 3840 image.

## Selection and brush

- S1. Brush, eraser, rectangle, lasso, polygon and flood select; selection shown as an adjustable tinted overlay.
- S2. Shift adds to a selection, Alt subtracts. Select all, deselect, invert, grow, shrink, feather and clear are available.
- S3. Brush size by slider, typed value, `[` `]` and Shift-drag.
- S4. Selections have their own undo steps and survive a retry, an error or a mode change.
- S5. With no selection, Inpaint explains what to do instead of editing the whole image.

## Generate and results

- G1. Generate shows its estimated cost; it asks to confirm only above your limit.
- G2. While running: elapsed time, partial preview where available, Cancel. Cancel warns the request may still be billed. The app stays usable.
- G3. Jobs queue; each can be removed, and double clicks never send twice.
- G4. Results preview in place with a bar: previous, next, Accept, Retry, Discard. Pan, zoom and compare work; editing waits.
- G5. Discarded and unaccepted results stay in History. Paid output is never deleted silently.
- G6. After a result, prompt, selection and settings remain, ready to adjust and retry.
- G7. Any history item can restore its exact prompt and settings.

## Layers, undo and history

- L1. Each accepted edit is a layer: show or hide, opacity, rename, reorder, duplicate, delete, merge down, flatten.
- L2. Undo and redo cover strokes, selections, layers, canvas size and accept; at least 100 steps.
- L3. Undo never discards a generation from History.
- L4. History shows thumbnails, time, mode, cost and prompt; search, filter, favourite, branch from, delete with confirmation.

## Text fields and forms

- T1. Single-key shortcuts are off while typing.
- T2. Standard editing, right-click menu, spellcheck and text undo work in every field.
- T3. Prompts autosave as typed, with a recent-prompts list.
- T4. Number fields accept typing, arrows and wheel when focused; invalid values show why and the nearest valid value.
- T5. Width and height have swap and ratio-lock buttons and saved size presets.
- T6. Tab order is logical, focus is visible, Enter confirms a dialog and Esc closes it.

## Files

- F1. Projects are folders; autosave is continuous and Ctrl+S saves a named version.
- F2. Open images by dialog, drag-and-drop or paste; copy the image or selection to the clipboard.
- F3. Export PNG, JPEG or WebP with quality, size, DPI and transparency options; remember folder and format; ask before overwriting.
- F4. Recent projects, rename, duplicate, delete to Recycle Bin, Show in Explorer.
- F5. Opening or dropping an image never replaces unsaved work without asking.

## Library and scene composer

- A1. Create, rename, duplicate and delete assets; drag images into labelled view slots; replace or crop a view.
- A2. Search and sort; thumbnails open full size.
- A3. Deleting an asset says where it is used; past images keep their copy.
- A4. Characters can be added, reordered, duplicated and removed; each placement area matches its number and colour.
- A5. If one pass of a multi-character scene fails, earlier passes are kept and that pass can be retried.

## Saved setups and prompts

- P1. Save setup is on every prompt screen and works without generating. Any combination of parts can be ticked; non-empty parts start ticked.
- P2. Each prompt field has a Saved menu: search, insert (replace or append) and save the current text, without leaving the screen.
- P3. Setups view: search, filter by contents, favourite, preview, create, edit, rename, duplicate and delete with confirmation.
- P4. Apply previews what will change, lets each part be ticked and set to replace or add, is one undo step and never generates.
- P5. A locked style is never replaced without a deliberate unlock.
- P6. New project can take several setups in a chosen order, or another project's current settings, and shows the combined result first.
- P7. Setups are available in every project. Editing or deleting one never changes existing projects or past images.
- P8. A loaded setup can be updated from the current screen, after confirmation, or saved as a new one.
- P9. Setups export and import singly or together, images included. A name clash asks to keep both, replace or skip. The API key is never included.
- P10. If a setup needs something missing, the rest applies and the missing items are named.

## Settings, first run and errors

- E1. First run asks for the API key and a projects folder, with a free key check where the API allows one.
- E2. Settings: key (masked, replace, remove), folders, default preset, prices, spend limits, overlay colour, shortcuts.
- E3. Every list and panel has an empty state that says the next action.
- E4. Errors say what happened, whether it may have been billed and what to do, with Retry and copyable details.
- E5. Offline, bad key, rate limit, moderation block, timeout, disk full and missing file each have a tested message.
- E6. Destructive actions are undoable or confirmed.

## Shortcuts

| Action | Keys |
| --- | --- |
| Brush, eraser, move | B, E, V |
| Rectangle, lasso, fill select | R, L, F |
| Brush size | \[ and \], Shift-drag |
| 100%, fit | 1, 2 or Ctrl+0 |
| Select all, deselect, invert | Ctrl+A, Ctrl+Shift+A or Ctrl+D, Ctrl+Shift+I |
| Undo, redo | Ctrl+Z, Ctrl+Y or Ctrl+Shift+Z |
| Generate | Ctrl+Enter |
| Previous, next, accept result | Left, Right, Enter |
| Close result preview (kept in History) | Esc |
| New, open, save version, export | Ctrl+N, Ctrl+O, Ctrl+S, Ctrl+Shift+E |
| Save setup, load setup | Ctrl+Shift+S, Ctrl+Shift+O |
| Copy, paste | Ctrl+C, Ctrl+V |
| Hide panels, shortcut list | Tab on canvas, F1 |

## Definition of done

1. Each ID above has an automated test, or a screenshot where it cannot be automated.
2. `docs/UX-CHECK.md` lists every ID as pass, fail or not verified, with evidence. Nothing is marked pass unrun.
3. Screenshots of every screen at 1280 × 720 and 1920 × 1080, including empty, busy and error states, show no clipping or overlap.
4. A reviewer agent that did not build the app walks through generate, edit a selection, expand, a two-character scene, and saving a setup then starting a new project from it, as a first-time user, and its findings are fixed.
5. The installer runs, and the same five journeys work in the installed app.
