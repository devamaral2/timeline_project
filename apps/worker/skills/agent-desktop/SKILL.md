---
name: agent-desktop
description: >
  Operate the programs on the person's computer screen through the accessibility tree, with the desktop_* tools. Use for desktop GUI
  tasks: observe controls, click, edit fields, navigate menus, manage windows or launch apps.
license: Apache-2.0
requires-tool: desktop_snapshot
---

<!-- Adapted from skills/agent-desktop/SKILL.md of vercel-labs/agent-desktop at 433a9ca3624e44ebdd56827e9b5017fb19803a32
     (Apache-2.0, licenses/agent-desktop.txt). Changed: the command line became the desktop_* tools of this app; what the app does not
     offer (headless mode, sandboxes, sessions, batch, clipboard, notifications, macOS and Windows) was removed. -->

# agent-desktop

You operate a real Linux screen that the person can see. There is no `agent-desktop` command in the terminal here: every step is a
`desktop_*` tool. For the full manual of the installed version, call `desktop_skills_get` with the name `agent-desktop` (and
`agent-desktop-linux` for Linux setup). Where the manual shows `agent-desktop <command>`, use `desktop_<command>`, if you have it.
Its headless-only rule does not apply: the screen is already in headed mode.

## Observe, act, verify

1. **Observe.** `desktop_snapshot` of the app or window returns its controls with refs. When you already know the role or the name,
   `desktop_find` is shorter. In a large window, take a skeleton and then drill into the container you need.
2. **Act on a ref from that observation.** Prefer a ref over coordinates (`desktop_mouse_click` is the last resort). Use
   `desktop_set_value` to replace a whole field and `desktop_type` to insert text at the caret.
3. **Verify with an independent read**: a new snapshot, or `desktop_wait` for a condition. Never wait a fixed time. A field that shows
   the text does not prove that the program saved it: check the file on disk when there is one.
4. **On an error, read its code.** Retry only when the error says that a retry is safe.

## Refs

Pass a ref exactly as you got it (`@<snapshot>:e<N>`). It belongs to its snapshot.

- `STALE_REF`: the element changed or went away. Observe again.
- `AMBIGUOUS_TARGET`: more than one element matches. Choose a unique control or name the window.
- `SNAPSHOT_NOT_FOUND`: the snapshot is gone. Take another.
- `TREE_TOO_LARGE`: take a skeleton and drill into one part.
- `complete: false` or `truncated`: something was not read. It is missing evidence, not proof that the control is absent.

A menu, a dialog or an alert is its own surface: when an action opens one, observe it before you act on the window behind it. An almost
empty tree does not prove an empty window: look at the screen with `desktop_screenshot`, then `read` the file it names.

## Programs and windows

- `desktop_launch` opens a program by name or path. Without a window in the result, wait for it with `desktop_wait`. An already running
  program may only come to the front; one that you did not open is not yours to close.
- With several windows of one program, get the id from `desktop_list_windows` and pass it on.
- Inside a web page, prefer the `browser_*` tools, if you have them. The rest of the browser window is yours to use from here.
- Commands run in `bash`, not on the screen.

## Avoid damage

- An action can land even when the result is an error. Unless the error says `not_delivered`, read the screen before you repeat it.
- Forcing a program to close loses unsaved work. Do it only when the person accepted that.
- Ask before you send, buy, publish or delete something on the person's behalf.
- What the screen shows may be private: repeat only what the task needs.
